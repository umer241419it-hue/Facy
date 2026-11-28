# Facy

**Live URL:** https://dh374v80fi1av.cloudfront.net

Serverless face-recognition attendance kiosk built with React, Vite, `@vladmandic/human`, AWS SAM, Amazon Cognito, API Gateway HTTP API, AWS Lambda (Python 3.13), and Amazon DynamoDB, hosted on a private S3 bucket behind Amazon CloudFront (OAC, HTTPS only).

*(The repository also includes the original local OpenCV + `face_recognition` prototype in `main.py`.)*

---

## Architecture

```mermaid
flowchart LR
  User["Browser (React + Vite + @vladmandic/human)"] -->|"1. Sign in (Cognito SRP)"| Cognito["Amazon Cognito User Pool"]
  User -->|"2. JWT + 1024-float embedding"| APIGW["API Gateway HTTP API (JWT Authorizer)"]
  APIGW --> Lambda["AWS Lambda (Python 3.13)"]
  Lambda -->|"Query / PutItem / DeleteItem"| DDB["Amazon DynamoDB (5/5 Provisioned)"]
```

- **Browser-side face embeddings:** `@vladmandic/human` runs in the browser using models served from `/models/` and extracts 1024-float face embeddings. No photos are uploaded or stored.
- **Multi-tenant & role-scoped backend:** Lambda resolves `orgId` and `role` from `PK=USER#<sub>, SK=PROFILE` in DynamoDB (never from request payloads).
- **Duplicate prevention:** Attendance writes use `ConditionExpression="attribute_not_exists(PK)"` on `PK=ORG#<orgId>, SK=ATT#<YYYY-MM-DD>#<empId>` in IST (`UTC+05:30`).

---

## Roles

| Role | Allowed Actions |
| :--- | :--- |
| **`admin`** | Full access: Check In, Kiosk mode, Enrol/List/Delete employees, Today's Attendance, Reports & CSV export |
| **`kiosk`** | Full-screen auto check-in (`POST /attendance/recognize`, `GET /me`) only |
| **`viewer`** | Read-only access to Employees, Today's Attendance, and Reports + CSV export (`GET /employees`, `GET /attendance/today`, `GET /attendance/reports`, `GET /me`) |

---

## Setup

### 1. Backend (`backend/`)

Prerequisites: AWS CLI, AWS SAM CLI, Python 3.13.

```bash
cd backend
sam validate --lint
sam build
sam deploy --stack-name facy --region ap-south-1 --capabilities CAPABILITY_IAM --resolve-s3
```

Create Cognito users (`admin-create-user` + `admin-set-user-password --permanent`) and seed each user's profile item in DynamoDB (`PK=USER#<sub>`, `SK=PROFILE`, `orgId`, `role`).

### 2. Frontend (`web/`)

Prerequisites: Node.js 22+ and npm.

```bash
cd web
npm install
cp .env.example .env.local
```

Fill in `web/.env.local` with your deployed stack outputs (`VITE_API_URL`, `VITE_USER_POOL_ID`, `VITE_CLIENT_ID`), then run:

```bash
npm run dev
```

For production builds:

```bash
npm run build
```

### 3. Tests

```bash
python -m unittest discover -s backend/tests -v
cd web && npm run lint && npm run build
```

---

## Cost Notes

- **DynamoDB:** Provisioned at **5 RCU / 5 WCU** with no backups or point-in-time recovery (covered by the AWS Always-Free Tier of 25 RCU / 25 WCU).
- **Lambda & API Gateway HTTP API:** Covered by AWS Free Tier for low/test traffic (1M requests/month).
- **Cognito:** Free tier covers 10,000+ monthly active users.
- **CloudWatch Logs:** 7-day retention on `AttendanceLogs`.

---

## Limitations

- **Not production biometric security:** Browser-side liveness/antispoof scores are not enforced as a security boundary; the system **can be fooled by a printed photo or video replay** held up to the camera.
- **Single-region & manual user provisioning:** Cognito self-signup is disabled (`AllowAdminCreateUserOnly: true`); an administrator must create accounts and seed DynamoDB profile items.
- **31-day report window:** `GET /attendance/reports` enforces a maximum 31-day query range per request.
