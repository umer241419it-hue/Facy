import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

TABLE_NAME = os.environ["TABLE_NAME"]
USER_POOL_ID = os.environ["USER_POOL_ID"]

dynamodb_resource = boto3.resource("dynamodb")
dynamodb_client = boto3.client("dynamodb")
table = dynamodb_resource.Table(TABLE_NAME)
cognito = boto3.client("cognito-idp")
IST = timezone(timedelta(hours=5, minutes=30))

MAX_TEAM_ACCOUNTS = 5
USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,31}$")
VALID_TEAM_ROLES = {"kiosk", "viewer"}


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


def get_sub(event):
    return event["requestContext"]["authorizer"]["jwt"]["claims"]["sub"]


def get_member(sub):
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


def handle_create_company(sub):
    now_iso = datetime.now(IST).isoformat(timespec="seconds")

    for _ in range(5):
        org_id = str(secrets.randbelow(900000) + 100000)
        try:
            dynamodb_client.transact_write_items(
                TransactItems=[
                    {
                        "Put": {
                            "TableName": TABLE_NAME,
                            "Item": {
                                "PK": {"S": f"USER#{sub}"},
                                "SK": {"S": "PROFILE"},
                                "orgId": {"S": org_id},
                                "role": {"S": "admin"},
                            },
                            "ConditionExpression": "attribute_not_exists(PK)",
                        }
                    },
                    {
                        "Put": {
                            "TableName": TABLE_NAME,
                            "Item": {
                                "PK": {"S": f"ORG#{org_id}"},
                                "SK": {"S": "META"},
                                "orgId": {"S": org_id},
                                "createdBy": {"S": sub},
                                "createdAt": {"S": now_iso},
                            },
                            "ConditionExpression": "attribute_not_exists(PK)",
                        }
                    },
                ]
            )
            return reply(201, {"orgId": org_id, "role": "admin"})
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "TransactionCanceledException":
                raise
            if get_member(sub):
                return reply(409, {"error": "User already belongs to a company"})

    return reply(500, {"error": "Unable to allocate company ID, please retry"})


def handle_list_accounts(org_id):
    raw_items = query_all(f"ORG#{org_id}", Key("SK").begins_with("ACCT#"))
    items = [
        {
            "username": item.get("username", ""),
            "role": item.get("role", ""),
            "createdAt": item.get("createdAt", ""),
        }
        for item in raw_items
    ]
    return reply(200, items)


def handle_create_account(org_id, event):
    body = parse_json(event)
    if body is None:
        return reply(400, {"error": "Invalid JSON body"})

    raw_username = body.get("username")
    role = body.get("role")
    password = body.get("password")

    if not isinstance(raw_username, str):
        return reply(400, {"error": "Valid username is required"})
    username = raw_username.strip().lower()
    if not USERNAME_RE.match(username):
        return reply(
            400,
            {"error": "Username must be 1-32 lowercase letters, numbers, '.', '_' or '-'"},
        )
    if role not in VALID_TEAM_ROLES:
        return reply(400, {"error": "Role must be kiosk or viewer"})
    if not isinstance(password, str) or len(password) < 8:
        return reply(400, {"error": "Password must be at least 8 characters"})

    existing = query_all(f"ORG#{org_id}", Key("SK").begins_with("ACCT#"))
    if len(existing) >= MAX_TEAM_ACCOUNTS:
        return reply(400, {"error": f"Maximum {MAX_TEAM_ACCOUNTS} team accounts per company"})
    if any(item.get("username") == username for item in existing):
        return reply(409, {"error": "Username already exists in this company"})

    cognito_username = f"{username}@{org_id}.facy.invalid"
    try:
        created = cognito.admin_create_user(
            UserPoolId=USER_POOL_ID,
            Username=cognito_username,
            UserAttributes=[
                {"Name": "email", "Value": cognito_username},
                {"Name": "email_verified", "Value": "true"},
            ],
            MessageAction="SUPPRESS",
        )
    except ClientError as exc:
        code = exc.response["Error"]["Code"]
        if code == "UsernameExistsException":
            return reply(409, {"error": "Account already exists"})
        return reply(400, {"error": exc.response["Error"].get("Message", "Unable to create account")})

    attrs = (created.get("User") or {}).get("Attributes") or []
    sub = next((a["Value"] for a in attrs if a.get("Name") == "sub"), "")
    if not sub:
        cognito.admin_delete_user(UserPoolId=USER_POOL_ID, Username=cognito_username)
        return reply(500, {"error": "Created user missing sub attribute"})

    try:
        cognito.admin_set_user_password(
            UserPoolId=USER_POOL_ID,
            Username=cognito_username,
            Password=password,
            Permanent=True,
        )
    except ClientError as exc:
        cognito.admin_delete_user(UserPoolId=USER_POOL_ID, Username=cognito_username)
        return reply(400, {"error": exc.response["Error"].get("Message", "Invalid password")})

    now_iso = datetime.now(IST).isoformat(timespec="seconds")
    table.put_item(
        Item={
            "PK": f"USER#{sub}",
            "SK": "PROFILE",
            "orgId": org_id,
            "role": role,
            "username": username,
        }
    )
    table.put_item(
        Item={
            "PK": f"ORG#{org_id}",
            "SK": f"ACCT#{username}",
            "username": username,
            "role": role,
            "userSub": sub,
            "createdAt": now_iso,
        }
    )
    return reply(201, {"username": username, "role": role, "createdAt": now_iso})


def handle_reset_password(org_id, event):
    raw_username = (event.get("pathParameters") or {}).get("username", "")
    username = raw_username.strip().lower()
    if not USERNAME_RE.match(username):
        return reply(400, {"error": "Valid username is required"})

    body = parse_json(event)
    if body is None:
        return reply(400, {"error": "Invalid JSON body"})
    password = body.get("password")
    if not isinstance(password, str) or len(password) < 8:
        return reply(400, {"error": "Password must be at least 8 characters"})

    acct = table.get_item(Key={"PK": f"ORG#{org_id}", "SK": f"ACCT#{username}"}).get("Item")
    if not acct:
        return reply(404, {"error": "Account not found"})

    cognito_username = f"{username}@{org_id}.facy.invalid"
    try:
        cognito.admin_set_user_password(
            UserPoolId=USER_POOL_ID,
            Username=cognito_username,
            Password=password,
            Permanent=True,
        )
    except ClientError as exc:
        return reply(400, {"error": exc.response["Error"].get("Message", "Password reset failed")})

    return reply(200, {"username": username, "reset": True})


def handle_delete_account(org_id, event):
    raw_username = (event.get("pathParameters") or {}).get("username", "")
    username = raw_username.strip().lower()
    if not USERNAME_RE.match(username):
        return reply(400, {"error": "Valid username is required"})

    acct = table.get_item(Key={"PK": f"ORG#{org_id}", "SK": f"ACCT#{username}"}).get("Item")
    if not acct:
        return reply(404, {"error": "Account not found"})

    # Remove membership first so API access stops immediately
    user_sub = acct.get("userSub", "")
    if user_sub:
        table.delete_item(Key={"PK": f"USER#{user_sub}", "SK": "PROFILE"})
    table.delete_item(Key={"PK": f"ORG#{org_id}", "SK": f"ACCT#{username}"})

    cognito_username = f"{username}@{org_id}.facy.invalid"
    try:
        cognito.admin_delete_user(UserPoolId=USER_POOL_ID, Username=cognito_username)
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "UserNotFoundException":
            raise

    return reply(200, {"deleted": username})


def handle_patch_me(org_id, sub, event):
    body = parse_json(event)
    if body is None:
        return reply(400, {"error": "Invalid JSON body"})

    has_display = "displayName" in body
    has_company = "companyName" in body
    if not has_display and not has_company:
        return reply(400, {"error": "Provide displayName or companyName"})

    if has_display:
        val = body.get("displayName")
        if not isinstance(val, str) or len(val.strip()) > 80:
            return reply(400, {"error": "displayName must be a string up to 80 characters"})
        table.update_item(
            Key={"PK": f"USER#{sub}", "SK": "PROFILE"},
            UpdateExpression="SET displayName = :d",
            ExpressionAttributeValues={":d": val.strip()},
        )

    if has_company:
        val = body.get("companyName")
        if not isinstance(val, str) or len(val.strip()) > 100:
            return reply(400, {"error": "companyName must be a string up to 100 characters"})
        table.update_item(
            Key={"PK": f"ORG#{org_id}", "SK": "META"},
            UpdateExpression="SET companyName = :c",
            ExpressionAttributeValues={":c": val.strip()},
        )

    updated_member = get_member(sub) or {}
    meta = table.get_item(Key={"PK": f"ORG#{org_id}", "SK": "META"}).get("Item") or {}
    return reply(
        200,
        {
            "orgId": org_id,
            "role": "admin",
            "displayName": updated_member.get("displayName", ""),
            "companyName": meta.get("companyName", ""),
        },
    )


def handler(event, context):
    sub = get_sub(event)
    route = event.get("routeKey") or ""

    if route == "POST /companies":
        return handle_create_company(sub)

    member = get_member(sub)
    if not member:
        return reply(403, {"error": "No company for this user"})
    if member.get("role") != "admin":
        return reply(403, {"error": "Forbidden for this role"})

    org_id = str(member["orgId"])

    if route == "PATCH /me":
        return handle_patch_me(org_id, sub, event)

    if route == "GET /accounts":
        return handle_list_accounts(org_id)
    if route == "POST /accounts":
        return handle_create_account(org_id, event)
    if route == "POST /accounts/{username}/reset-password":
        return handle_reset_password(org_id, event)
    if route == "DELETE /accounts/{username}":
        return handle_delete_account(org_id, event)

    return reply(404, {"error": "Route not found"})
