# Facy

**Live URL:** https://dh374v80fi1av.cloudfront.net

Serverless face-recognition attendance kiosk built with React, Vite, `@vladmandic/human`, AWS SAM, Amazon Cognito, API Gateway HTTP API, AWS Lambda (Python 3.13), and Amazon DynamoDB, hosted on a private S3 bucket behind Amazon CloudFront (OAC, HTTPS only).

*(The repository also includes the original local OpenCV + `face_recognition` prototype in `main.py`.)*

---

## Try it in 5 minutes

1. **Register a company:** Open the app, stay on the **Company admin** tab, and click **Register new company**. Enter your work email and a password (minimum 8 characters with uppercase, lowercase, number, and symbol), then click **Create admin account**.
2. **Verify your email:** Enter the verification code sent to your email and click **Verify email**.
3. **Sign in & note your Company ID:** Sign in on the **Company admin** tab. On first sign-in, `POST /companies` creates your company and displays your 6-digit **Company ID** in the top bar (and in the **Profile** menu).
4. **Enrol an employee:** Open the **Enrol** tab and allow **camera permission** when the browser prompts. Enter a name and employee code, check the **face consent** box (*"Employee consents to face embedding storage (no photos saved)"*), click **Capture Sample** 3 times, then click **Save Employee** (only 1024-number face embeddings are stored—never photos).
5. **Create a kiosk account:** Open the **Team** tab, enter a username (e.g., `frontdesk`), choose role **`kiosk`**, set a password, and click **Create Team Account**.
6. **Check in as the kiosk:** Click the **Profile** icon (top right) → **Sign out**. Switch to the **Team account** tab, enter your **Company ID**, the kiosk **username**, and password, and click **Sign in**. Allow **camera permission**; when one steady face appears in the oval guide, Facy automatically marks attendance.
7. **Clean up the test employee:** Sign out, sign back in on the **Company admin** tab, open **Enrol**, and click **Delete** next to the test employee to remove both their profile and stored face embeddings.

---

## Screenshots

![Two-tab sign-in screen](docs/screenshots/login.png)
*Two-tab sign-in screen for Company Admin and Team Account login, with self-registration and password reset.*

![Admin Enrol screen](docs/screenshots/admin-enrol.png)
*Admin Enrol screen with the browser camera guide, consent toggle, and enrolled employee list.*

![Full-screen Facy Kiosk](docs/screenshots/kiosk.png)
*Full-screen Facy Kiosk view for automatic face check-in.*

![Today's Attendance table](docs/screenshots/today.png)
*Today's Attendance (IST) showing check-in method, who marked attendance, and time.*

![Attendance Reports and CSV export](docs/screenshots/reports.png)
*Attendance Reports with 31-day date range filtering, employee filter, and CSV export.*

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
| **`admin`** | Company ID display, edit display/company name (`PATCH /me`), Manual Check-In (`POST /attendance/manual`), Enrol/List/Delete employees (max 20), Manage `kiosk`/`viewer` team accounts (max 5), Today's Attendance, Reports & CSV export |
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

Prerequisites: Node.js 22+ and npm. See [web/README.md](web/README.md) for local commands.

### 3. Tests

```bash
python -m unittest discover -s backend/tests -v
cd web && npm run lint && npm run build
```

---

## Cost Notes

AWS free-tier allowances depend on account age and plan type (accounts created from July 2025 onward use AWS's 6-month / credit-based [AWS Free Tier](https://aws.amazon.com/free/) model, while older accounts use the 12-month + Always Free model). Even at low traffic, hosting is **not** guaranteed to cost \$0—usage beyond free allowances or after time-limited tiers expire is billed at standard rates:

| Service | Free Allowance | Allowance Type | Official Pricing |
| :--- | :--- | :--- | :--- |
| **AWS Lambda** | 1M requests + 400,000 GB-seconds/month | Ongoing (Always Free) | [Lambda Pricing](https://aws.amazon.com/lambda/pricing/) |
| **Amazon DynamoDB** | 25 GB storage + 25 RCU / 25 WCU (`Table` uses 5/5 provisioned, no backups/PITR) | Ongoing (Always Free) | [DynamoDB Pricing](https://aws.amazon.com/dynamodb/pricing/) |
| **Amazon CloudFront** | 1 TB data transfer out + 10M HTTP/HTTPS requests/month | Ongoing (Always Free) | [CloudFront Pricing](https://aws.amazon.com/cloudfront/pricing/) |
| **Amazon CloudWatch** | 5 GB log ingestion + 5 GB archive storage (`AttendanceLogs` & `CompanyLogs` use 7-day retention) | Ongoing (Always Free) | [CloudWatch Pricing](https://aws.amazon.com/cloudwatch/pricing/) |
| **Amazon Cognito** | Free tier MAUs (10,000 MAUs on Essentials/Lite; 50,000 on legacy) | Ongoing (tier-dependent) | [Cognito Pricing](https://aws.amazon.com/cognito/pricing/) |
| **Amazon S3** | 5 GB Standard storage + 20,000 GET / 2,000 PUT requests/month | Expires after 12 months (or Free Plan) | [S3 Pricing](https://aws.amazon.com/s3/pricing/) |
| **API Gateway (HTTP API)** | 1M HTTP API calls/month | Expires after 12 months (or Free Plan) | [API Gateway Pricing](https://aws.amazon.com/api-gateway/pricing/) |

---

## Limitations

- **Not production biometric security:** Browser-side liveness/antispoof scores are not enforced as a security boundary; the system **can be fooled by a printed photo or video replay** held up to the camera.
- **Account & employee caps:** Maximum 5 team accounts and 20 employees per company.
- **31-day report window:** `GET /attendance/reports` enforces a maximum 31-day query range per request.
