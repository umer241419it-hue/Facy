import json
import os
import sys
import types
import unittest
from pathlib import Path

os.environ.setdefault("TABLE_NAME", "test-table")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "functions" / "attendance"))

if "boto3" not in sys.modules:
    class _Cond:
        def __init__(self, op, *vals):
            self.expression_operator = op
            self._values = vals

        def __and__(self, other):
            return _Cond("AND", self, other)

    class _Key:
        def __init__(self, name):
            self.name = name

        def eq(self, val):
            return _Cond("=", self.name, val)

        def begins_with(self, val):
            return _Cond("begins_with", self.name, val)

        def between(self, low, high):
            return _Cond("between", self.name, low, high)

    class _ClientError(Exception):
        def __init__(self, error_response, operation_name):
            super().__init__(error_response.get("Error", {}).get("Message", ""))
            self.response = error_response
            self.operation_name = operation_name

    boto3_mod = types.ModuleType("boto3")
    boto3_mod.resource = lambda *_a, **_kw: types.SimpleNamespace(Table=lambda _n: None)
    ddb_mod = types.ModuleType("boto3.dynamodb")
    cond_mod = types.ModuleType("boto3.dynamodb.conditions")
    cond_mod.Key = _Key
    types_mod = types.ModuleType("boto3.dynamodb.types")
    types_mod.Binary = bytes
    botocore_mod = types.ModuleType("botocore")
    exc_mod = types.ModuleType("botocore.exceptions")
    exc_mod.ClientError = _ClientError

    sys.modules["boto3"] = boto3_mod
    sys.modules["boto3.dynamodb"] = ddb_mod
    sys.modules["boto3.dynamodb.conditions"] = cond_mod
    sys.modules["boto3.dynamodb.types"] = types_mod
    sys.modules["botocore"] = botocore_mod
    sys.modules["botocore.exceptions"] = exc_mod

import app  # noqa: E402
from botocore.exceptions import ClientError  # noqa: E402
from matching import EMBEDDING_DIM  # noqa: E402


class FakeTable:
    def __init__(self, page_size=100):
        self.items = {}
        self.page_size = page_size
        self.scan_called = False

    def put_item(self, Item, ConditionExpression=None):
        key = (Item["PK"], Item["SK"])
        if ConditionExpression == "attribute_not_exists(PK)" and key in self.items:
            raise ClientError(
                {"Error": {"Code": "ConditionalCheckFailedException", "Message": "Exists"}},
                "PutItem",
            )
        self.items[key] = dict(Item)

    def get_item(self, Key):
        item = self.items.get((Key["PK"], Key["SK"]))
        return {"Item": dict(item)} if item else {}

    def delete_item(self, Key):
        self.items.pop((Key["PK"], Key["SK"]), None)

    def scan(self, **kwargs):
        self.scan_called = True
        raise AssertionError("Scan must never be called")

    def query(self, KeyConditionExpression, ExclusiveStartKey=None):
        pk_val, sk_op, sk_vals = self._parse_kce(KeyConditionExpression)
        matched = []
        for (pk, sk), item in sorted(self.items.items()):
            if pk != pk_val:
                continue
            if sk_op == "begins_with" and not sk.startswith(sk_vals[0]):
                continue
            if sk_op == "between" and not (sk_vals[0] <= sk <= sk_vals[1]):
                continue
            matched.append(dict(item))

        start = ExclusiveStartKey["idx"] if ExclusiveStartKey else 0
        end = start + self.page_size
        page = matched[start:end]
        resp = {"Items": page}
        if end < len(matched):
            resp["LastEvaluatedKey"] = {"idx": end}
        return resp

    @staticmethod
    def _parse_kce(expr):
        # And(Equals(PK, val), BeginsWith/Between(SK, ...))
        left, right = expr._values
        pk_val = left._values[1]
        sk_op = right.expression_operator
        sk_vals = right._values[1:]
        return pk_val, sk_op, sk_vals


def make_event(route, sub, body=None, path_params=None, query_params=None):
    return {
        "routeKey": route,
        "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub}}}},
        "body": json.dumps(body) if body is not None else None,
        "pathParameters": path_params,
        "queryStringParameters": query_params,
    }


class AppRoleAndTenantTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeTable(page_size=2)
        app.table = self.fake
        self.fake.put_item(
            Item={"PK": "USER#sub-admin-101", "SK": "PROFILE", "orgId": "101", "role": "admin"}
        )
        self.fake.put_item(
            Item={"PK": "USER#sub-kiosk-101", "SK": "PROFILE", "orgId": "101", "role": "kiosk"}
        )
        self.fake.put_item(
            Item={"PK": "USER#sub-viewer-101", "SK": "PROFILE", "orgId": "101", "role": "viewer"}
        )
        self.fake.put_item(
            Item={"PK": "USER#sub-admin-102", "SK": "PROFILE", "orgId": "102", "role": "admin"}
        )

    def test_kiosk_refused_everywhere_except_recognize_and_me(self):
        vec = [0.01] * EMBEDDING_DIM
        res = app.handler(make_event("POST /attendance/recognize", "sub-kiosk-101", {"embedding": vec}), None)
        self.assertEqual(res["statusCode"], 200)

        me = app.handler(make_event("GET /me", "sub-kiosk-101"), None)
        self.assertEqual(me["statusCode"], 200)

        for route, body, pp, qp in [
            ("GET /employees", None, None, None),
            ("POST /employees", {"name": "A", "employeeCode": "1", "consent": True, "embeddings": [vec, vec, vec]}, None, None),
            ("DELETE /employees/{id}", None, {"id": "e1"}, None),
            ("GET /attendance/today", None, None, None),
            ("GET /attendance/reports", None, None, {"from": "2026-11-01", "to": "2026-11-05"}),
        ]:
            resp = app.handler(make_event(route, "sub-kiosk-101", body, pp, qp), None)
            self.assertEqual(resp["statusCode"], 403, f"Expected 403 for kiosk on {route}")

    def test_viewer_allowed_reads_and_refused_writes_and_recognize(self):
        vec = [0.01] * EMBEDDING_DIM
        for route, qp in [
            ("GET /me", None),
            ("GET /employees", None),
            ("GET /attendance/today", None),
            ("GET /attendance/reports", {"from": "2026-11-01", "to": "2026-11-05"}),
        ]:
            resp = app.handler(make_event(route, "sub-viewer-101", query_params=qp), None)
            self.assertEqual(resp["statusCode"], 200, f"Expected 200 for viewer on {route}")

        for route, body, pp in [
            ("POST /employees", {"name": "A", "employeeCode": "1", "consent": True, "embeddings": [vec, vec, vec]}, None),
            ("DELETE /employees/{id}", None, {"id": "e1"}),
            ("POST /attendance/recognize", {"embedding": vec}, None),
        ]:
            resp = app.handler(make_event(route, "sub-viewer-101", body, pp), None)
            self.assertEqual(resp["statusCode"], 403, f"Expected 403 for viewer on {route}")

    def test_company_102_cannot_read_or_delete_company_101(self):
        vec = [0.02] * EMBEDDING_DIM
        create_res = app.handler(
            make_event(
                "POST /employees",
                "sub-admin-101",
                {
                    "name": "Alice 101",
                    "employeeCode": "E101",
                    "consent": True,
                    "embeddings": [vec, vec, vec],
                    "orgId": "999",  # must be ignored
                },
            ),
            None,
        )
        self.assertEqual(create_res["statusCode"], 201)
        emp_id = json.loads(create_res["body"])["id"]

        # Seed attendance for org 101
        self.fake.put_item(
            Item={
                "PK": "ORG#101",
                "SK": f"ATT#2026-11-28#{emp_id}",
                "empId": emp_id,
                "name": "Alice 101",
                "date": "2026-11-28",
                "time": "09:00:00",
            }
        )

        # Company 102 admin sees 0 employees and 0 attendance
        emps_102 = json.loads(app.handler(make_event("GET /employees", "sub-admin-102"), None)["body"])
        self.assertEqual(emps_102, [])

        rep_102 = json.loads(
            app.handler(
                make_event("GET /attendance/reports", "sub-admin-102", query_params={"from": "2026-11-01", "to": "2026-11-30"}),
                None,
            )["body"]
        )
        self.assertEqual(rep_102, [])

        # Company 102 admin deleting emp_id does NOT delete company 101's employee
        app.handler(make_event("DELETE /employees/{id}", "sub-admin-102", path_params={"id": emp_id}), None)
        emps_101 = json.loads(app.handler(make_event("GET /employees", "sub-admin-101"), None)["body"])
        self.assertEqual(len(emps_101), 1)
        self.assertEqual(emps_101[0]["id"], emp_id)

    def test_reports_range_validation_and_pagination_without_scan(self):
        for i in range(5):
            self.fake.put_item(
                Item={
                    "PK": "ORG#101",
                    "SK": f"ATT#2026-11-0{i + 1}#emp{i % 2}",
                    "empId": f"emp{i % 2}",
                    "name": f"User {i}",
                    "date": f"2026-11-0{i + 1}",
                    "time": "09:00:00",
                }
            )

        # > 31 days rejected
        too_long = app.handler(
            make_event("GET /attendance/reports", "sub-viewer-101", query_params={"from": "2026-10-01", "to": "2026-11-01"}),
            None,
        )
        self.assertEqual(too_long["statusCode"], 400)

        # Exactly 31 days inclusive (Nov 1..Dec 1 = 30 diff -> 31 days) allowed + paginated (page_size=2)
        all_items = app.handler(
            make_event("GET /attendance/reports", "sub-viewer-101", query_params={"from": "2026-11-01", "to": "2026-12-01"}),
            None,
        )
        self.assertEqual(all_items["statusCode"], 200)
        self.assertEqual(len(json.loads(all_items["body"])), 5)

        # employeeId filter
        filtered = app.handler(
            make_event(
                "GET /attendance/reports",
                "sub-viewer-101",
                query_params={"from": "2026-11-01", "to": "2026-11-30", "employeeId": "emp1"},
            ),
            None,
        )
        self.assertEqual(len(json.loads(filtered["body"])), 2)
        self.assertFalse(self.fake.scan_called)

    def test_admin_refused_recognize_and_manual_attendance_rules(self):
        vec = [0.03] * EMBEDDING_DIM
        # Admin cannot call /attendance/recognize (kiosk only)
        rec_admin = app.handler(
            make_event("POST /attendance/recognize", "sub-admin-101", {"embedding": vec}),
            None,
        )
        self.assertEqual(rec_admin["statusCode"], 403)

        # Create employee in org 101
        emp_res = app.handler(
            make_event(
                "POST /employees",
                "sub-admin-101",
                {"name": "Bob 101", "employeeCode": "B101", "consent": True, "embeddings": [vec, vec, vec]},
            ),
            None,
        )
        emp_id = json.loads(emp_res["body"])["id"]

        # Kiosk and viewer cannot call /attendance/manual
        for sub in ("sub-kiosk-101", "sub-viewer-101"):
            r = app.handler(
                make_event("POST /attendance/manual", sub, {"employeeId": emp_id}),
                None,
            )
            self.assertEqual(r["statusCode"], 403)

        # Company 102 admin cannot mark company 101 employee
        cross = app.handler(
            make_event("POST /attendance/manual", "sub-admin-102", {"employeeId": emp_id}),
            None,
        )
        self.assertEqual(cross["statusCode"], 404)

        # Company 101 admin marks manual attendance
        first = app.handler(
            make_event("POST /attendance/manual", "sub-admin-101", {"employeeId": emp_id}),
            None,
        )
        self.assertEqual(first["statusCode"], 200)
        first_body = json.loads(first["body"])
        self.assertEqual(first_body["status"], "marked")
        self.assertEqual(first_body["method"], "manual")
        self.assertEqual(first_body["markedBy"], "sub-admin-101")

        # Repeat on same day returns already marked
        second = app.handler(
            make_event("POST /attendance/manual", "sub-admin-101", {"employeeId": emp_id}),
            None,
        )
        self.assertEqual(second["statusCode"], 200)
        self.assertEqual(json.loads(second["body"])["status"], "already_marked")

    def test_max_20_employees_per_company(self):
        vec = [0.04] * EMBEDDING_DIM
        for i in range(20):
            self.fake.put_item(
                Item={
                    "PK": "ORG#101",
                    "SK": f"EMP#e{i:02d}",
                    "id": f"e{i:02d}",
                    "name": f"Emp {i}",
                    "employeeCode": f"C{i:02d}",
                }
            )
        over_limit = app.handler(
            make_event(
                "POST /employees",
                "sub-admin-101",
                {"name": "Emp 21", "employeeCode": "C21", "consent": True, "embeddings": [vec, vec, vec]},
            ),
            None,
        )
        self.assertEqual(over_limit["statusCode"], 400)


if __name__ == "__main__":
    unittest.main()
