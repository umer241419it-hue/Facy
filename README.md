# Facy

**Live URL:** https://dh374v80fi1av.cloudfront.net

Serverless face-recognition attendance kiosk built with React, Vite, `@vladmandic/human`, AWS SAM, Amazon Cognito, API Gateway HTTP API, AWS Lambda (Python 3.13), and Amazon DynamoDB, hosted on a private S3 bucket behind Amazon CloudFront (OAC, HTTPS only).

*(The repository also includes the original local OpenCV + `face_recognition` prototype in `main.py`.)*

---

## Architecture

```mermaid
flowchart LR
  User["Browser (React + Vite + @vladmandic/human)"] -->|"1. Sign in / Sign up (Cognito SRP)"| Cognito["Amazon Cognito User Pool"]
  Cognito -.->|"PreSignUp trigger"| PreSignUp["PreSignUp Lambda"]
  User -->|"2. JWT + requests"| APIGW["API Gateway HTTP API (JWT Authorizer)"]
  APIGW --> Attendance["Attendance Lambda"]
  APIGW --> Company["Company Lambda"]
  Company -->|"AdminCreateUser / SetPassword / Delete"| Cognito
  Attendance -->|"Query / PutItem / DeleteItem"| DDB["Amazon DynamoDB (5/5 Provisioned)"]
  Company -->|"TransactWrite / Query / Delete"| DDB
```

- **Account model:**
  - **Company admin:** Self-registers with email verification (and forgot-password reset), then creates a company (`POST /companies`) with a random 6-digit Company ID in a single conditional DynamoDB transaction (one company per user).
  - **Team accounts (`kiosk` / `viewer`):** Created, listed, password-reset, and deleted by the company admin (`CompanyFunction`), using `<username>@<companyId>.facy.invalid` in Cognito (`MessageAction="SUPPRESS"`, permanent password). Self-signup with `.facy.invalid` is blocked by `PreSignUpFunction`.
- **Browser-side face embeddings:** `@vladmandic/human` runs in the browser using models served from `/models/` and extracts 1024-float face embeddings. No photos are uploaded or stored.
- **Multi-tenant & role-scoped backend:** Both Lambdas resolve `orgId` and `role` strictly from `PK=USER#<sub>, SK=PROFILE` in DynamoDB (never from request payloads).
- **Duplicate prevention:** Attendance writes (both face check-in and manual check-in) use `ConditionExpression="attribute_not_exists(PK)"` on `PK=ORG#<orgId>, SK=ATT#<YYYY-MM-DD>#<empId>` in IST (`UTC+05:30`).

---

## Roles & Limits

| Role | Allowed Actions |
| :--- | :--- |
| **`admin`** | Company ID display, Manual Check-In (`POST /attendance/manual`), Enrol/List/Delete employees (max 20), Manage `kiosk`/`viewer` team accounts (max 5), Today's Attendance, Reports & CSV export |
| **`kiosk`** | Full-screen auto face check-in (`POST /attendance/recognize`, `GET /me`) only |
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
- **S3 & CloudFront:** Private S3 bucket (`WebBucket`) + standard pay-as-you-go CloudFront distribution (`WebDistribution`) using `cloudfront.net` (covered by AWS Free Tier: 5 GB S3, 1 TB CloudFront data transfer out/month).
- **CloudWatch Logs:** 7-day retention on `AttendanceLogs` and `CompanyLogs`.

---

## Limitations

- **Not production biometric security:** Browser-side liveness/antispoof scores are not enforced as a security boundary; the system **can be fooled by a printed photo or video replay** held up to the camera.
- **Account & employee caps:** Maximum 5 team accounts and 20 employees per company.
- **31-day report window:** `GET /attendance/reports` enforces a maximum 31-day query range per request.
