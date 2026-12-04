# Deploying to AWS Lambda (short-lived, free tier)

The container runs on AWS Lambda through the Lambda Web Adapter, which is
copied into the image by the `Dockerfile`. The FastAPI app is unchanged.
Lambda's filesystem is read-only apart from `/tmp`, so the image sets
`PROCESSED_DIR=/tmp/processed` and the processed CSV is rebuilt at each cold start.

All commands use a named profile so they never touch a work account.
Set `AWS_EXPECTED_ACCOUNT_ID` to your personal account ID (for example in your
git-ignored `.vscode/settings.json` under `terminal.integrated.env.windows`); the
first block stops if the signed-in account differs.

```powershell
$env:AWS_PROFILE = "personal"
$env:AWS_REGION = "eu-north-1"
$account = aws sts get-caller-identity --query Account --output text
if (-not $env:AWS_EXPECTED_ACCOUNT_ID) { throw "Set AWS_EXPECTED_ACCOUNT_ID to your personal account ID first" }
if ($account -ne $env:AWS_EXPECTED_ACCOUNT_ID) { throw "Wrong AWS account ($account); expected the personal account" }
$repo = "$account.dkr.ecr.$env:AWS_REGION.amazonaws.com/bike-network-analytics"
```

## Build and push

The ECR repository `bike-network-analytics` was created in the console, so there
is no `create-repository` step. `--provenance=false` avoids an attestation
manifest list, which Lambda rejects.

```powershell
aws ecr get-login-password | docker login --username AWS --password-stdin "$account.dkr.ecr.$env:AWS_REGION.amazonaws.com"
docker build --platform linux/amd64 --provenance=false -t "${repo}:v0.3" .
docker push "${repo}:v0.3"
```

## Create the function

```powershell
aws iam create-role --role-name bike-forecast-lambda `
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam attach-role-policy --role-name bike-forecast-lambda `
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole

aws lambda create-function --function-name bike-forecast `
  --package-type Image --code ImageUri="${repo}:v0.3" `
  --role "arn:aws:iam::${account}:role/bike-forecast-lambda" `
  --memory-size 1536 --timeout 30 --architectures x86_64

aws lambda put-function-concurrency --function-name bike-forecast --reserved-concurrent-executions 2
aws lambda create-function-url-config --function-name bike-forecast --auth-type NONE
aws lambda add-permission --function-name bike-forecast --statement-id public-url `
  --action lambda:InvokeFunctionUrl --principal "*" --function-url-auth-type NONE
```

The `create-function-url-config` output contains the public URL. Expect a slow
first request (cold start) while pandas, XGBoost and the metrics load.

If a new account's reserved-concurrency call is rejected for leaving too little
unreserved capacity, skip it and rely on the budget alert instead.

## Tear down

```powershell
aws lambda delete-function-url-config --function-name bike-forecast
aws lambda delete-function --function-name bike-forecast
aws ecr delete-repository --repository-name bike-network-analytics --force
aws iam detach-role-policy --role-name bike-forecast-lambda --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
aws iam delete-role --role-name bike-forecast-lambda
aws logs delete-log-group --log-group-name /aws/lambda/bike-forecast
```

Then delete the budget in the console and confirm nothing remains.
