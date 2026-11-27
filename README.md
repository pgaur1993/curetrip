# CureTrip.com — Patient Intake Website

A 6-step patient form that saves everything to AWS:

| Step | Data collected |
|---|---|
| 1. Basic info | Full name, date of birth, gender, blood group, nationality |
| 2. Contact | Email, phone, alternate phone, preferred contact method, emergency contact |
| 3. Location | Address, city, state, country, postal code |
| 4. Medical issue | Condition, symptoms, since when, severity, diagnosed by, preferred destination, medications, allergies |
| 5. Treatment history | Any number of past treatments (hospital, doctor, procedure, date, outcome) |
| 6. Documents | Up to 10 files (PDF/JPG/PNG/WEBP/DOC/DOCX, 10 MB each) + consent |

## Architecture

```
Browser ──(multipart form)──▶ Node.js / Express (server.js)
                                 ├─▶ Amazon S3        patients/<patientId>/<file>   (private, encrypted)
                                 └─▶ Amazon DynamoDB  table CureTripPatients        (one item per patient)
```

Each DynamoDB item looks like:

```json
{
  "patientId": "6f1c…", "createdAt": "2026-11-26T10:00:00Z", "status": "NEW",
  "basic":    { "fullName": "…", "dateOfBirth": "…", … },
  "contact":  { "email": "…", "phone": "…", … },
  "location": { "city": "…", "country": "…", … },
  "medical":  { "condition": "…", "severity": "…", … },
  "treatmentHistory": [ { "hospital": "…", "treatment": "…", … } ],
  "documents": [ { "key": "patients/6f1c…/…-report.pdf", "bucket": "…", "name": "report.pdf", "size": 12345 } ],
  "consent": true
}
```

## Run it locally (no AWS needed)

```powershell
npm install
copy .env.example .env
# edit .env and set STORAGE_MODE=local
npm start
```

Open http://localhost:3000. Submissions go to `data/patients/*.json`, files to `uploads/`.

## Connect to AWS

1. Install the AWS CLI and run `aws configure`.
2. Create the table, bucket and IAM policy:
   ```powershell
   .\aws\setup.ps1 -Region ap-south-1 -Bucket curetrip-patient-docs-<unique-suffix>
   ```
3. In `.env` set `STORAGE_MODE=aws` and the `AWS_REGION`, `DYNAMODB_TABLE`, `S3_BUCKET` values the script prints.
4. `npm start` — submissions now land in DynamoDB and S3.

## Admin dashboard

Open http://localhost:3000/admin. Set `ADMIN_USER` and a long random `ADMIN_PASSWORD` in `.env`
(the dashboard is switched off until a password is set). The browser asks for them on first visit.

- All submissions with counts per status, search, and status/severity filters
- Click a patient to see every field, treatment history and documents
- Documents open via a private S3 link that expires after 5 minutes
- Set a case status (New → Contacted → In review → In treatment → Closed) and keep internal notes

If an existing `aws/curetrip-app-policy.json` was attached before the dashboard existed, re-run the
setup script's policy step (or add `dynamodb:GetItem`, `dynamodb:Scan`, `dynamodb:UpdateItem` and
`s3:GetObject`) so the dashboard can read data.

## Deploying

Any Node host on AWS works. The simplest options:

- **AWS App Runner** or **Elastic Beanstalk (Node.js)**: point at this repo, set the env vars, attach an instance role with `aws/curetrip-app-policy.json`.
- **EC2**: `npm ci && npm start` behind nginx, with an IAM instance role.

Then point the `curetrip.com` domain at it (Route 53) and add an HTTPS certificate (AWS Certificate Manager). **Never run this without HTTPS in production** — it carries medical data.

## Security & compliance notes

- S3 bucket is private, blocks all public access, encrypts at rest, and keeps versions.
- DynamoDB is encrypted at rest with point-in-time recovery.
- The app's IAM policy can add, read and update patients and documents, but cannot delete them.
- The admin area uses one shared password over HTTP Basic auth. That is fine for a small team behind HTTPS; for more staff, move to per-user logins (e.g. Amazon Cognito) with an audit log.
- Health data is regulated (HIPAA in the US, DPDP Act in India, GDPR in the EU). Before going live, sign the AWS BAA if you serve US patients, write a privacy policy, and decide on a data-retention period.
- Not included yet: login for patients, email/SMS confirmations, CAPTCHA/rate limiting against spam.
