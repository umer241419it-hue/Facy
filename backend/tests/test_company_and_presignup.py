import importlib.util
import json
import os
import sys
import types
import unittest
from pathlib import Path

os.environ.setdefault("TABLE_NAME", "test-table")
os.environ.setdefault("USER_POOL_ID", "ap-south-1_testpool")

ROOT = Path(__file__).resolve().parents[1] / "functions"
sys.path.insert(0, str(ROOT / "attendance"))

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
    boto3_mod.client = lambda *_a, **_kw: None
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

if not hasattr(sys.modules["boto3"], "client"):
    sys.modules["boto3"].client = lambda *_a, **_kw: None

from botocore.exceptions import ClientError  # noqa: E402


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


presignup_app = load_module("presignup_app", ROOT / "presignup" / "app.py")
company_app = load_module("company_app", ROOT / "company" / "app.py")


class FakeTableAndClient:
    def __init__(self):
        self.items = {}
        self.events = []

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
        self.events.append(("ddb_delete", Key["PK"], Key["SK"]))
        self.items.pop((Key["PK"], Key["SK"]), None)

    def update_item(self, Key, UpdateExpression, ExpressionAttributeValues):
        key = (Key["PK"], Key["SK"])
        item = dict(self.items.get(key) or {"PK": Key["PK"], "SK": Key["SK"]})
        if ":d" in ExpressionAttributeValues:
            item["displayName"] = ExpressionAttributeValues[":d"]
        if ":c" in ExpressionAttributeValues:
            item["companyName"] = ExpressionAttributeValues[":c"]
        self.items[key] = item

    def query(self, KeyConditionExpression, ExclusiveStartKey=None):
        left, right = KeyConditionExpression._values
        pk_val = left._values[1]
        sk_prefix = right._values[1]
        matched = [
            dict(item)
            for (pk, sk), item in sorted(self.items.items())
            if pk == pk_val and sk.startswith(sk_prefix)
        ]
        return {"Items": matched}

    def transact_write_items(self, TransactItems):
        for entry in TransactItems:
            put = entry["Put"]
            raw_item = {k: v["S"] for k, v in put["Item"].items()}
            key = (raw_item["PK"], raw_item["SK"])
            if put.get("ConditionExpression") == "attribute_not_exists(PK)" and key in self.items:
                raise ClientError(
                    {"Error": {"Code": "TransactionCanceledException", "Message": "Cancelled"}},
                    "TransactWriteItems",
                )
        for entry in TransactItems:
            raw_item = {k: v["S"] for k, v in entry["Put"]["Item"].items()}
            self.items[(raw_item["PK"], raw_item["SK"])] = raw_item


class FakeCognito:
    def __init__(self, events):
        self.users = {}
        self.counter = 0
        self.events = events

    def admin_create_user(self, UserPoolId, Username, UserAttributes, MessageAction):
        self.counter += 1
        sub = f"sub-team-{self.counter}"
        self.users[Username] = {"sub": sub, "MessageAction": MessageAction, "attrs": UserAttributes}
        return {"User": {"Attributes": [{"Name": "sub", "Value": sub}]}}

    def admin_set_user_password(self, UserPoolId, Username, Password, Permanent):
        self.events.append(("cognito_set_pw", Username, Permanent))

    def admin_delete_user(self, UserPoolId, Username):
        self.events.append(("cognito_delete", Username))
        self.users.pop(Username, None)


def make_event(route, sub, body=None, path_params=None):
    return {
        "routeKey": route,
        "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub}}}},
        "body": json.dumps(body) if body is not None else None,
        "pathParameters": path_params,
    }


class PreSignUpAndCompanyTests(unittest.TestCase):
    def setUp(self):
        self.ddb = FakeTableAndClient()
        self.cognito = FakeCognito(self.ddb.events)
        company_app.table = self.ddb
        company_app.dynamodb_client = self.ddb
        company_app.cognito = self.cognito

    def test_presignup_blocks_reserved_domain_only_on_self_signup(self):
        with self.assertRaises(Exception):
            presignup_app.handler(
                {
                    "triggerSource": "PreSignUp_SignUp",
                    "request": {"userAttributes": {"email": "frontdesk@101.facy.invalid"}},
                },
                None,
            )

        # AdminCreateUser allows .facy.invalid
        evt = {
            "triggerSource": "PreSignUp_AdminCreateUser",
            "request": {"userAttributes": {"email": "frontdesk@101.facy.invalid"}},
        }
        self.assertEqual(presignup_app.handler(evt, None), evt)

        # Normal admin email allowed on self signup
        normal = {
            "triggerSource": "PreSignUp_SignUp",
            "request": {"userAttributes": {"email": "owner@company.com"}},
        }
        self.assertEqual(presignup_app.handler(normal, None), normal)

    def test_create_company_one_per_user(self):
        res = company_app.handler(make_event("POST /companies", "sub-new-owner"), None)
        self.assertEqual(res["statusCode"], 201)
        body = json.loads(res["body"])
        self.assertEqual(body["role"], "admin")
        org_id = body["orgId"]
        self.assertIn((f"USER#sub-new-owner", "PROFILE"), self.ddb.items)
        self.assertIn((f"ORG#{org_id}", "META"), self.ddb.items)

        # Second call refused
        again = company_app.handler(make_event("POST /companies", "sub-new-owner"), None)
        self.assertEqual(again["statusCode"], 409)

    def test_team_accounts_roles_limits_delete_order_and_isolation(self):
        self.ddb.put_item(Item={"PK": "USER#sub-a1", "SK": "PROFILE", "orgId": "101", "role": "admin"})
        self.ddb.put_item(Item={"PK": "USER#sub-a2", "SK": "PROFILE", "orgId": "102", "role": "admin"})
        self.ddb.put_item(Item={"PK": "USER#sub-k1", "SK": "PROFILE", "orgId": "101", "role": "kiosk"})
        self.ddb.put_item(Item={"PK": "USER#sub-v1", "SK": "PROFILE", "orgId": "101", "role": "viewer"})

        # Kiosk & viewer cannot access /accounts
        for sub in ("sub-k1", "sub-v1"):
            self.assertEqual(company_app.handler(make_event("GET /accounts", sub), None)["statusCode"], 403)

        # Admin role disallowed for team accounts
        bad_role = company_app.handler(
            make_event("POST /accounts", "sub-a1", {"username": "boss", "role": "admin", "password": "Password1!"}),
            None,
        )
        self.assertEqual(bad_role["statusCode"], 400)

        # Create 5 team accounts (uppercased username normalized to lower)
        for i in range(5):
            r = company_app.handler(
                make_event(
                    "POST /accounts",
                    "sub-a1",
                    {
                        "username": f"Desk{i}",
                        "role": "kiosk" if i % 2 == 0 else "viewer",
                        "password": "Password1!",
                    },
                ),
                None,
            )
            self.assertEqual(r["statusCode"], 201)

        self.assertIn("desk0@101.facy.invalid", self.cognito.users)
        self.assertEqual(self.cognito.users["desk0@101.facy.invalid"]["MessageAction"], "SUPPRESS")

        # 6th team account rejected (max 5)
        sixth = company_app.handler(
            make_event("POST /accounts", "sub-a1", {"username": "desk5", "role": "kiosk", "password": "Password1!"}),
            None,
        )
        self.assertEqual(sixth["statusCode"], 400)

        # Company 102 admin cannot list, reset, or delete company 101's desk0
        list_102 = json.loads(company_app.handler(make_event("GET /accounts", "sub-a2"), None)["body"])
        self.assertEqual(list_102, [])
        self.assertEqual(
            company_app.handler(
                make_event("POST /accounts/{username}/reset-password", "sub-a2", {"password": "Password2!"}, {"username": "desk0"}),
                None,
            )["statusCode"],
            404,
        )
        self.assertEqual(
            company_app.handler(
                make_event("DELETE /accounts/{username}", "sub-a2", path_params={"username": "desk0"}),
                None,
            )["statusCode"],
            404,
        )

        # Delete desk0 by company 101 admin: removes DynamoDB membership BEFORE Cognito delete
        self.ddb.events.clear()
        del_res = company_app.handler(
            make_event("DELETE /accounts/{username}", "sub-a1", path_params={"username": "desk0"}),
            None,
        )
        self.assertEqual(del_res["statusCode"], 200)
        self.assertEqual(self.ddb.events[0][0], "ddb_delete")
        self.assertEqual(self.ddb.events[-1], ("cognito_delete", "desk0@101.facy.invalid"))

    def test_patch_me_admin_only_and_company_scoped(self):
        self.ddb.put_item(Item={"PK": "USER#sub-a1", "SK": "PROFILE", "orgId": "101", "role": "admin"})
        self.ddb.put_item(Item={"PK": "USER#sub-a2", "SK": "PROFILE", "orgId": "102", "role": "admin"})
        self.ddb.put_item(Item={"PK": "USER#sub-k1", "SK": "PROFILE", "orgId": "101", "role": "kiosk"})
        self.ddb.put_item(Item={"PK": "USER#sub-v1", "SK": "PROFILE", "orgId": "101", "role": "viewer"})

        # Team accounts cannot PATCH /me
        for sub in ("sub-k1", "sub-v1"):
            r = company_app.handler(
                make_event("PATCH /me", sub, {"displayName": "Hacker", "companyName": "X"}),
                None,
            )
            self.assertEqual(r["statusCode"], 403)

        # Admin updates own displayName and companyName (orgId in body ignored)
        ok = company_app.handler(
            make_event(
                "PATCH /me",
                "sub-a1",
                {"displayName": "Umer", "companyName": "Facy Labs", "orgId": "102"},
            ),
            None,
        )
        self.assertEqual(ok["statusCode"], 200)
        body = json.loads(ok["body"])
        self.assertEqual(body["orgId"], "101")
        self.assertEqual(body["displayName"], "Umer")
        self.assertEqual(body["companyName"], "Facy Labs")
        self.assertNotIn(("ORG#102", "META"), self.ddb.items)


if __name__ == "__main__":
    unittest.main()
