import json
import os
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import Binary
from botocore.exceptions import ClientError

from matching import find_best_match, pack_embedding, unpack_embedding, validate_embedding

table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
IST = timezone(timedelta(hours=5, minutes=30))
MAX_EMPLOYEES = 20

ROUTE_ROLES = {
    "GET /me": {"admin", "kiosk", "viewer"},
    "POST /attendance/recognize": {"kiosk"},
    "POST /attendance/manual": {"admin"},
    "GET /attendance/today": {"admin", "viewer"},
    "GET /attendance/reports": {"admin", "viewer"},
    "GET /employees": {"admin", "viewer"},
    "POST /employees": {"admin"},
    "DELETE /employees/{id}": {"admin"},
}


def reply(status, body):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, default=str),
    }


def parse_json(event):
    raw = event.get("body")
    if not raw:
        return None
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except (json.JSONDecodeError, TypeError):
        return None


def get_member(event):
    sub = event["requestContext"]["authorizer"]["jwt"]["claims"]["sub"]
    return table.get_item(Key={"PK": f"USER#{sub}", "SK": "PROFILE"}).get("Item")


def query_all(pk, sk_condition):
    items = []
    kwargs = {"KeyConditionExpression": Key("PK").eq(pk) & sk_condition}
    while True:
        result = table.query(**kwargs)
        items.extend(result.get("Items", []))
        last_key = result.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key
    return items


def handle_me(org_id, role, member):
    meta = table.get_item(Key={"PK": f"ORG#{org_id}", "SK": "META"}).get("Item") or {}
    return reply(
        200,
        {
            "orgId": org_id,
            "role": role,
            "displayName": member.get("displayName", ""),
            "companyName": meta.get("companyName", ""),
        },
    )


def enrich_marked_by(items):
    cache = {}
    for item in items:
        if item.get("markedByName"):
            continue
        marker_sub = item.get("markedBy")
        if marker_sub:
            if marker_sub not in cache:
                prof = table.get_item(Key={"PK": f"USER#{marker_sub}", "SK": "PROFILE"}).get("Item") or {}
                cache[marker_sub] = prof.get("displayName") or prof.get("username") or "Admin"
            item["markedByName"] = cache[marker_sub]
        else:
            item["markedByName"] = "Admin" if item.get("method") == "manual" else "Kiosk"
    return items


def handle_today(org_id):
    today = datetime.now(IST).date().isoformat()
    items = query_all(f"ORG#{org_id}", Key("SK").begins_with(f"ATT#{today}#"))
    return reply(200, enrich_marked_by(items))


def handle_reports(org_id, event):
    params = event.get("queryStringParameters") or {}
    from_str = (params.get("from") or "").strip()
    to_str = (params.get("to") or "").strip()
    employee_id = (params.get("employeeId") or "").strip()

    try:
        from_date = date.fromisoformat(from_str)
        to_date = date.fromisoformat(to_str)
    except ValueError:
        return reply(400, {"error": "Valid from and to dates (YYYY-MM-DD) are required"})

    if from_date > to_date:
        return reply(400, {"error": "from date must be on or before to date"})
    if (to_date - from_date).days > 30:
        return reply(400, {"error": "Date range cannot exceed 31 days"})

    items = query_all(
        f"ORG#{org_id}",
        Key("SK").between(f"ATT#{from_str}#", f"ATT#{to_str}#\uffff"),
    )
    if employee_id:
        items = [item for item in items if item.get("empId") == employee_id]

    return reply(200, enrich_marked_by(items))


def handle_create_employee(org_id, event):
    body = parse_json(event)
    if body is None:
        return reply(400, {"error": "Invalid JSON body"})

    name = body.get("name")
    code = body.get("employeeCode")
    consent = body.get("consent")
    embeddings = body.get("embeddings")

    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
        return reply(400, {"error": "Valid name is required"})
    if not isinstance(code, str) or not code.strip() or len(code.strip()) > 50:
        return reply(400, {"error": "Valid employeeCode is required"})
    if consent is not True:
        return reply(400, {"error": "Consent must be true"})
    if not isinstance(embeddings, list) or len(embeddings) != 3:
        return reply(400, {"error": "Exactly 3 embeddings are required"})
    if not all(validate_embedding(e) for e in embeddings):
        return reply(400, {"error": "Each embedding must contain 1024 finite numbers"})

    existing_employees = query_all(f"ORG#{org_id}", Key("SK").begins_with("EMP#"))
    if len(existing_employees) >= MAX_EMPLOYEES:
        return reply(400, {"error": f"Maximum {MAX_EMPLOYEES} employees per company"})

    emp_id = uuid.uuid4().hex[:12]
    clean_name = name.strip()
    clean_code = code.strip()
    now_iso = datetime.now(IST).isoformat(timespec="seconds")
    packed = [Binary(pack_embedding(e)) for e in embeddings]

    pk = f"ORG#{org_id}"
    table.put_item(
        Item={
            "PK": pk,
            "SK": f"EMP#{emp_id}",
            "id": emp_id,
            "name": clean_name,
            "employeeCode": clean_code,
            "consent": True,
            "createdAt": now_iso,
        }
    )
    table.put_item(
        Item={
            "PK": pk,
            "SK": f"FACE#{emp_id}",
            "id": emp_id,
            "name": clean_name,
            "employeeCode": clean_code,
            "embeddings": packed,
        }
    )
    return reply(201, {"id": emp_id, "name": clean_name, "employeeCode": clean_code})


def handle_list_employees(org_id):
    raw_items = query_all(f"ORG#{org_id}", Key("SK").begins_with("EMP#"))
    items = [
        {
            "id": item.get("id", ""),
            "name": item.get("name", ""),
            "employeeCode": item.get("employeeCode", ""),
            "createdAt": item.get("createdAt", ""),
        }
        for item in raw_items
    ]
    return reply(200, items)


def handle_delete_employee(org_id, event):
    emp_id = (event.get("pathParameters") or {}).get("id", "").strip()
    if not emp_id:
        return reply(400, {"error": "Employee id is required"})

    pk = f"ORG#{org_id}"
    table.delete_item(Key={"PK": pk, "SK": f"EMP#{emp_id}"})
    table.delete_item(Key={"PK": pk, "SK": f"FACE#{emp_id}"})
    return reply(200, {"deleted": emp_id})


def handle_recognize(org_id, member, event):
    body = parse_json(event)
    if body is None:
        return reply(400, {"error": "Invalid JSON body"})

    embedding = body.get("embedding")
    if not validate_embedding(embedding):
        return reply(400, {"error": "Embedding must contain 1024 finite numbers"})

    raw_faces = query_all(f"ORG#{org_id}", Key("SK").begins_with("FACE#"))
    employees = []
    for item in raw_faces:
        raw_samples = item.get("embeddings") or []
        samples = [unpack_embedding(blob) for blob in raw_samples]
        employees.append(
            {
                "id": item["id"],
                "name": item["name"],
                "employeeCode": item.get("employeeCode", ""),
                "samples": samples,
            }
        )

    match = find_best_match(embedding, employees)
    if not match:
        return reply(200, {"status": "unrecognized", "matched": False})

    now = datetime.now(IST)
    today = now.date().isoformat()
    time_str = now.strftime("%H:%M:%S")
    marked_by_name = member.get("username") or "Kiosk"

    try:
        table.put_item(
            Item={
                "PK": f"ORG#{org_id}",
                "SK": f"ATT#{today}#{match['id']}",
                "empId": match["id"],
                "name": match["name"],
                "employeeCode": match["employeeCode"],
                "date": today,
                "time": time_str,
                "method": "face",
                "markedByName": marked_by_name,
                "score": Decimal(str(round(match["score"], 4))),
            },
            ConditionExpression="attribute_not_exists(PK)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return reply(
                200,
                {
                    "status": "already_marked",
                    "message": "already marked",
                    "matched": True,
                    "empId": match["id"],
                    "name": match["name"],
                    "employeeCode": match["employeeCode"],
                    "date": today,
                    "score": round(match["score"], 4),
                },
            )
        raise

    return reply(
        200,
        {
            "status": "marked",
            "matched": True,
            "empId": match["id"],
            "name": match["name"],
            "employeeCode": match["employeeCode"],
            "date": today,
            "time": time_str,
            "score": round(match["score"], 4),
        },
    )


def handle_manual_attendance(org_id, sub, member, event):
    body = parse_json(event)
    if body is None:
        return reply(400, {"error": "Invalid JSON body"})

    emp_id = body.get("employeeId")
    if not isinstance(emp_id, str) or not emp_id.strip():
        return reply(400, {"error": "Valid employeeId is required"})
    clean_emp_id = emp_id.strip()

    emp = table.get_item(Key={"PK": f"ORG#{org_id}", "SK": f"EMP#{clean_emp_id}"}).get("Item")
    if not emp:
        return reply(404, {"error": "Employee not found"})

    now = datetime.now(IST)
    today = now.date().isoformat()
    time_str = now.strftime("%H:%M:%S")
    claims = (event.get("requestContext") or {}).get("authorizer", {}).get("jwt", {}).get("claims", {})
    marked_by_name = (
        member.get("displayName")
        or claims.get("email")
        or member.get("username")
        or sub
    )

    try:
        table.put_item(
            Item={
                "PK": f"ORG#{org_id}",
                "SK": f"ATT#{today}#{clean_emp_id}",
                "empId": clean_emp_id,
                "name": emp.get("name", ""),
                "employeeCode": emp.get("employeeCode", ""),
                "date": today,
                "time": time_str,
                "method": "manual",
                "markedBy": sub,
                "markedByName": marked_by_name,
            },
            ConditionExpression="attribute_not_exists(PK)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return reply(
                200,
                {
                    "status": "already_marked",
                    "message": "already marked",
                    "empId": clean_emp_id,
                    "name": emp.get("name", ""),
                    "employeeCode": emp.get("employeeCode", ""),
                    "date": today,
                },
            )
        raise

    return reply(
        200,
        {
            "status": "marked",
            "empId": clean_emp_id,
            "name": emp.get("name", ""),
            "employeeCode": emp.get("employeeCode", ""),
            "date": today,
            "time": time_str,
            "method": "manual",
            "markedBy": sub,
        },
    )


def handler(event, context):
    member = get_member(event)
    if not member:
        return reply(403, {"error": "No company for this user"})

    role = member.get("role")
    route = event.get("routeKey") or ""
    allowed = ROUTE_ROLES.get(route)
    if allowed is None:
        return reply(404, {"error": "Route not found"})
    if role not in allowed:
        return reply(403, {"error": "Forbidden for this role"})

    org_id = str(member["orgId"])
    sub = event["requestContext"]["authorizer"]["jwt"]["claims"]["sub"]

    if route == "GET /me":
        return handle_me(org_id, role, member)
    if route == "GET /attendance/today":
        return handle_today(org_id)
    if route == "GET /attendance/reports":
        return handle_reports(org_id, event)
    if route == "POST /attendance/recognize":
        return handle_recognize(org_id, member, event)
    if route == "POST /attendance/manual":
        return handle_manual_attendance(org_id, sub, member, event)
    if route == "POST /employees":
        return handle_create_employee(org_id, event)
    if route == "GET /employees":
        return handle_list_employees(org_id)
    if route == "DELETE /employees/{id}":
        return handle_delete_employee(org_id, event)

    return reply(404, {"error": "Route not found"})
