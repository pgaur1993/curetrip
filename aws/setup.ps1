# Creates the AWS resources CureTrip needs. Requires the AWS CLI (https://aws.amazon.com/cli/)
# and `aws configure` run once with an admin-capable profile.
#
# Usage:  .\aws\setup.ps1 -Region ap-south-1 -Bucket curetrip-patient-docs-<something-unique>

param(
  [string]$Region = "ap-south-1",
  [string]$Table  = "CureTripPatients",
  [Parameter(Mandatory = $true)][string]$Bucket
)

$ErrorActionPreference = "Stop"

Write-Host "1/5 Creating DynamoDB table $Table (on-demand, encrypted)..."
aws dynamodb create-table `
  --region $Region `
  --table-name $Table `
  --attribute-definitions AttributeName=patientId,AttributeType=S `
  --key-schema AttributeName=patientId,KeyType=HASH `
  --billing-mode PAY_PER_REQUEST `
  --sse-specification Enabled=true | Out-Null
aws dynamodb wait table-exists --region $Region --table-name $Table

Write-Host "2/5 Enabling point-in-time recovery (backups)..."
aws dynamodb update-continuous-backups --region $Region --table-name $Table `
  --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true | Out-Null

Write-Host "3/5 Creating private S3 bucket $Bucket..."
if ($Region -eq "us-east-1") {
  aws s3api create-bucket --bucket $Bucket --region $Region | Out-Null
} else {
  aws s3api create-bucket --bucket $Bucket --region $Region `
    --create-bucket-configuration LocationConstraint=$Region | Out-Null
}

Write-Host "4/5 Blocking all public access + default encryption + versioning..."
aws s3api put-public-access-block --bucket $Bucket --public-access-block-configuration `
  "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
aws s3api put-bucket-encryption --bucket $Bucket --server-side-encryption-configuration `
  '{\"Rules\":[{\"ApplyServerSideEncryptionByDefault\":{\"SSEAlgorithm\":\"AES256\"}}]}'
aws s3api put-bucket-versioning --bucket $Bucket --versioning-configuration Status=Enabled

Write-Host "5/5 Writing least-privilege IAM policy to aws\curetrip-app-policy.json..."
$account = (aws sts get-caller-identity --query Account --output text)
$policy = @"
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "Patients",
      "Effect": "Allow",
      "Action": ["dynamodb:PutItem", "dynamodb:GetItem", "dynamodb:Scan", "dynamodb:UpdateItem"],
      "Resource": "arn:aws:dynamodb:${Region}:${account}:table/${Table}"
    },
    {
      "Sid": "Documents",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::${Bucket}/patients/*"
    }
  ]
}
"@
$policy | Out-File -Encoding ascii "$PSScriptRoot\curetrip-app-policy.json"

Write-Host ""
Write-Host "Done. Put these in your .env:"
Write-Host "  AWS_REGION=$Region"
Write-Host "  DYNAMODB_TABLE=$Table"
Write-Host "  S3_BUCKET=$Bucket"
Write-Host ""
Write-Host "Attach aws\curetrip-app-policy.json to the IAM role/user the website runs as."
