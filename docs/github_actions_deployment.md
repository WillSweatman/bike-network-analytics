# Deploying through GitHub Actions

A release builds the image, pushes it to ECR and redeploys the ECS service.
Releases are made by release-please from the Conventional Commits on `main` (see
"Releasing" below). The deploy signs in to AWS as a dedicated IAM user,
`personal-github-deploy`, whose access keys are stored as GitHub Actions
secrets.

The workflows live in `.github/workflows/`: `release-please.yml` makes the
releases and `deploy.yml` deploys them.

## Why access keys and not OIDC

OIDC would be better: it issues short-lived credentials and stores nothing in
GitHub. The AWS Free plan blocks it, so this guide uses long-lived keys, kept
safe by limiting what they can do:

- The user is dedicated to this deploy and has no console access.
- Its policy allows only this ECR repository and this ECS service.
- The keys live in GitHub secrets, which forks and pull requests cannot read.
- Only someone with write access to the repository can publish a release.

If the account is upgraded, switch to OIDC and delete the user.

## One-off AWS setup

Create the user in the console (IAM, Users, Create user, no console access) or,
if your CLI profile is allowed IAM calls, with the commands below. Run the guard
block from `aws_lambda_deployment.md` first so `$account` is set and verified.

```powershell
aws iam create-user --user-name personal-github-deploy
```

Attach a policy scoped to this project:

```powershell
$policy = @"
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":"ecr:GetAuthorizationToken","Resource":"*"},
 {"Effect":"Allow","Action":["ecr:BatchCheckLayerAvailability","ecr:InitiateLayerUpload","ecr:UploadLayerPart","ecr:CompleteLayerUpload","ecr:PutImage","ecr:BatchGetImage","ecr:GetDownloadUrlForLayer"],
  "Resource":"arn:aws:ecr:eu-north-1:${account}:repository/bike-network-analytics"},
 {"Effect":"Allow","Action":["ecs:DescribeTaskDefinition","ecs:RegisterTaskDefinition"],"Resource":"*"},
 {"Effect":"Allow","Action":["ecs:UpdateService","ecs:DescribeServices"],
  "Resource":"arn:aws:ecs:eu-north-1:${account}:service/bike-network-cluster/bike-network-task-service-a45g4j1p"},
 {"Effect":"Allow","Action":"iam:PassRole","Resource":"arn:aws:iam::${account}:role/ecsTaskExecutionRole",
  "Condition":{"StringEquals":{"iam:PassedToService":"ecs-tasks.amazonaws.com"}}}
]}
"@
aws iam put-user-policy --user-name personal-github-deploy `
  --policy-name deploy --policy-document $policy
```

Create an access key. The secret is shown once, so copy it straight into
GitHub and nowhere else (not a file, not a chat):

```powershell
aws iam create-access-key --user-name personal-github-deploy
```

In GitHub, go to Settings, Secrets and variables, Actions, and add two
repository **secrets** (not variables):

- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`

## Releasing

The version is worked out from the commit types on `main` since the last
release, never typed by hand:

- `feat:` raises the minor number (0.3.1 to 0.4.0)
- `fix:` and `perf:` raise the patch number (0.3.1 to 0.3.2)
- a breaking change (`feat!:` or a `BREAKING CHANGE:` footer) also raises the
  minor number, because the version is held below 1.0 until the first public
  release
- `docs:`, `ci:`, `build:`, `chore:` and the like do not cause a release

release-please keeps one open pull request, titled `chore: release <version>`,
and updates it every time something is merged to `main`. It recalculates the
version from all the commits so far (the highest change wins, so a `fix:` and a
`feat:` together give one minor bump), then rewrites `pyproject.toml`,
`uv.lock` and `CHANGELOG.md` in that pull request.

To release, merge that pull request. That tags the commit, creates the GitHub
release and starts the deploy. The page footer shows the tag and the commit it
was built from, and the image in ECR is tagged with the commit SHA, so every
deployment is traceable.

The commit history must use Conventional Commits, as in `AGENTS.md`. If pull
requests are squash-merged, the pull request title is the commit, so it must
follow the same format. To force a particular number, add a `Release-As: 0.5.0`
footer to a commit.

One-off setting: in the repository, go to Settings, Actions, General and tick
"Allow GitHub Actions to create and approve pull requests". Without it
release-please cannot open the release pull request.

The deploy workflow also checks that the release tag is `v` followed by the
`pyproject.toml` version, and stops before any AWS calls if not. That is a
backstop for a release made by hand, which still deploys when published.

## Finding the service address

Every deployment starts a new Fargate task, and each task gets a new public IP,
so the address changes after each release. The security group allows only your
own IP, so check that has not changed either. Run the guard block from
`aws_lambda_deployment.md` first.

```powershell
$task = aws ecs list-tasks --cluster bike-network-cluster `
  --service-name bike-network-task-service-a45g4j1p `
  --desired-status RUNNING --query "taskArns[0]" --output text
$query = "tasks[0].attachments[0].details[?name=='networkInterfaceId']"
$eni = aws ecs describe-tasks --cluster bike-network-cluster --tasks $task `
  --query "$query.value | [0]" --output text
aws ec2 describe-network-interfaces --network-interface-ids $eni `
  --query "NetworkInterfaces[0].Association.PublicIp" --output text
```

Then open `http://<that ip>:8000`. A fixed address would need a load balancer or
a DNS record kept up to date, which is extra cost and setup, so it is left out
for now. The workflow deliberately does not print the IP, because the logs of a
public repository are public.

## Rolling back

Every deployment registers a new task definition revision, and the service
points at one of them. Rolling back means pointing it at an earlier revision.
Nothing is rebuilt, because the old revision still references its old image in
ECR. Run the guard block from `aws_lambda_deployment.md` first.

```powershell
# Which revision is running now, and which exist
aws ecs describe-services --cluster bike-network-cluster `
  --services bike-network-task-service-a45g4j1p `
  --query "services[0].taskDefinition" --output text
aws ecs list-task-definitions --family-prefix bike-network-task --sort DESC

# Move the service back to an earlier revision
aws ecs update-service --cluster bike-network-cluster `
  --service bike-network-task-service-a45g4j1p `
  --task-definition bike-network-task:REVISION
```

The page footer shows the release and commit the running task was built from,
so check it after the rollback. The next release deploys over the top of it as
normal.

To roll back through git instead, publish a new version tag on the old commit
(for example `v0.3.2` on the `v0.3.0` code). This rebuilds, but the history
shows exactly what happened.

## Rotating the keys

Create a second key, update both GitHub secrets, run a deployment to confirm it
works, then delete the old key:

```powershell
aws iam list-access-keys --user-name personal-github-deploy
aws iam create-access-key --user-name personal-github-deploy
aws iam delete-access-key --user-name personal-github-deploy --access-key-id OLD_KEY_ID
```

If a key is ever exposed, delete it straight away and create a new one.

## Tear down

```powershell
aws iam list-access-keys --user-name personal-github-deploy
aws iam delete-access-key --user-name personal-github-deploy --access-key-id KEY_ID
aws iam delete-user-policy --user-name personal-github-deploy --policy-name deploy
aws iam delete-user --user-name personal-github-deploy
```

Then delete the two GitHub secrets.
