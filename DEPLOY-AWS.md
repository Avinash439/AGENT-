# Deploying Tatkal Booking Agent on AWS

This guide covers the full path from a local Docker image to a production deployment on **AWS ECS Fargate**, with secrets in **AWS Secrets Manager**, persistent storage on **Amazon EFS**, logs in **CloudWatch**, and a scheduled trigger via **Amazon EventBridge**.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Prerequisites](#2-prerequisites)
3. [Step 1 — Build and Push Image to ECR](#3-step-1--build-and-push-image-to-ecr)
4. [Step 2 — Store Secrets in AWS Secrets Manager](#4-step-2--store-secrets-in-aws-secrets-manager)
5. [Step 3 — Create an EFS File System (Persistent SQLite)](#5-step-3--create-an-efs-file-system-persistent-sqlite)
6. [Step 4 — Create an ECS Cluster](#6-step-4--create-an-ecs-cluster)
7. [Step 5 — Create the ECS Task Definition](#7-step-5--create-the-ecs-task-definition)
8. [Step 6 — Create the ECS Service (always-on agent)](#8-step-6--create-the-ecs-service-always-on-agent)
9. [Step 7 — Schedule Tatkal Booking with EventBridge](#9-step-7--schedule-tatkal-booking-with-eventbridge)
10. [Step 8 — View Logs in CloudWatch](#10-step-8--view-logs-in-cloudwatch)
11. [Step 9 — CI/CD with GitHub Actions](#11-step-9--cicd-with-github-actions)
12. [Cost Estimate](#12-cost-estimate)
13. [Tear Down](#13-tear-down)

---

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│  AWS Region: ap-south-1 (Mumbai)                                │
│                                                                 │
│  ┌──────────────┐     ┌──────────────────────────────────────┐ │
│  │  EventBridge │────▶│  ECS Fargate Task: tatkal-scheduler  │ │
│  │  (cron       │     │  Fires at 09:59 AM IST daily         │ │
│  │   09:59 UTC) │     └──────────────┬───────────────────────┘ │
│  └──────────────┘                    │                          │
│                                      ▼                          │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  Amazon EFS  (SQLite DB + logs)                           │  │
│  └───────────────────────────────────────────────────────────┘  │
│                                                                 │
│  ┌──────────────┐     ┌──────────────────────────────────────┐ │
│  │  ECR         │     │  AWS Secrets Manager                 │ │
│  │  (Docker     │     │  IRCTC creds, OpenAI key,            │ │
│  │   image)     │     │  Telegram token …                    │ │
│  └──────────────┘     └──────────────────────────────────────┘ │
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  CloudWatch Logs  /ecs/tatkal-*                          │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

**Key design decisions:**
- **Fargate** — no EC2 instances to manage; ephemeral task containers.
- **EFS** — SQLite lives on a shared NFS mount, survives task restarts.
- **Secrets Manager** — credentials never baked into the image or task env.
- **EventBridge cron** — replaces the `scripts/schedule-tatkal.js` sleep loop; AWS wakes the task at exactly the right second.

---

## 2. Prerequisites

| Tool | Install |
|---|---|
| AWS CLI v2 | `brew install awscli` |
| Docker Desktop | [docs.docker.com](https://docs.docker.com/get-docker/) |
| `jq` | `brew install jq` |
| An AWS account | IAM user/role with `AdministratorAccess` (or scoped policy below) |

```bash
# Verify
aws --version        # aws-cli/2.x
docker --version     # Docker 26.x
aws sts get-caller-identity   # should return your account ID
```

Set your working variables (paste these into your shell or `.bashrc`):

```bash
export AWS_REGION="ap-south-1"           # change to your preferred region
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR_REPO="tatkal-booking-agent"
export CLUSTER_NAME="tatkal-cluster"
export IMAGE_TAG="latest"
```

---

## 3. Step 1 — Build and Push Image to ECR

### 3.1 Create the ECR repository (once)

```bash
aws ecr create-repository \
  --repository-name "$ECR_REPO" \
  --region "$AWS_REGION" \
  --image-scanning-configuration scanOnPush=true
```

### 3.2 Authenticate Docker to ECR

```bash
aws ecr get-login-password --region "$AWS_REGION" \
  | docker login \
      --username AWS \
      --password-stdin \
      "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
```

### 3.3 Build and push

```bash
cd /path/to/IRCTC

docker build \
  --platform linux/amd64 \
  --target production \
  -t "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_REPO}:${IMAGE_TAG}" \
  .

docker push \
  "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_REPO}:${IMAGE_TAG}"
```

> **Apple Silicon (M1/M2/M3):** always pass `--platform linux/amd64` because Fargate runs on x86_64 by default. For native arm64 Fargate tasks, change the platform and use `--platform linux/arm64`.

---

## 4. Step 2 — Store Secrets in AWS Secrets Manager

Each secret is stored as a plain-text string (not JSON) so ECS can inject it directly as an environment variable.

```bash
# Helper function
put_secret() {
  aws secretsmanager create-secret \
    --name "tatkal/$1" \
    --secret-string "$2" \
    --region "$AWS_REGION" 2>/dev/null \
  || aws secretsmanager put-secret-value \
    --secret-id "tatkal/$1" \
    --secret-string "$2" \
    --region "$AWS_REGION"
  echo "  ✓  tatkal/$1"
}

# Required
put_secret openai_api_key      "sk-..."
put_secret irctc_username      "your_irctc_username"
put_secret irctc_password      "your_irctc_password"

# Optional — notifications
put_secret telegram_bot_token  "7xxxxxxxxxx:AAH..."
put_secret telegram_chat_id    "123456789"
put_secret smtp_user           "you@gmail.com"
put_secret smtp_pass           "your_app_password"
put_secret notify_email        "you@gmail.com"
put_secret twilio_account_sid  "ACxxxx"
put_secret twilio_auth_token   "xxxx"
put_secret twilio_wa_from      "whatsapp:+14155238886"
put_secret twilio_wa_to        "whatsapp:+91XXXXXXXXXX"
```

Note the ARNs — you'll need them in the task definition:

```bash
aws secretsmanager list-secrets --region "$AWS_REGION" \
  --query "SecretList[?starts_with(Name,'tatkal/')].{Name:Name,ARN:ARN}" \
  --output table
```

---

## 5. Step 3 — Create an EFS File System (Persistent SQLite)

```bash
# Create EFS
EFS_ID=$(aws efs create-file-system \
  --performance-mode generalPurpose \
  --throughput-mode bursting \
  --region "$AWS_REGION" \
  --tags Key=Name,Value=tatkal-efs \
  --query "FileSystemId" --output text)
echo "EFS ID: $EFS_ID"

# Wait for it to be available
aws efs wait file-system-available --file-system-id "$EFS_ID" --region "$AWS_REGION"

# Create an access point — agent writes to /app/data
EFS_AP_ID=$(aws efs create-access-point \
  --file-system-id "$EFS_ID" \
  --root-directory "Path=/tatkal,CreationInfo={OwnerUid=1001,OwnerGid=1001,Permissions=755}" \
  --posix-user "Uid=1001,Gid=1001" \
  --region "$AWS_REGION" \
  --query "AccessPointId" --output text)
echo "EFS Access Point: $EFS_AP_ID"
```

> You must also create an **EFS Mount Target** in each subnet your Fargate tasks run in, and attach a security group that allows **NFS (TCP 2049)** inbound from the Fargate task security group. See the [EFS Mount Target docs](https://docs.aws.amazon.com/efs/latest/ug/accessing-fs.html).

---

## 6. Step 4 — Create an ECS Cluster

```bash
aws ecs create-cluster \
  --cluster-name "$CLUSTER_NAME" \
  --capacity-providers FARGATE FARGATE_SPOT \
  --default-capacity-provider-strategy \
    capacityProvider=FARGATE,weight=1 \
  --region "$AWS_REGION"
```

---

## 7. Step 5 — Create the ECS Task Definition

Save the file below as `aws/task-definition.json`, then substitute your real values for the placeholders in `<angle-brackets>`.

```json
{
  "family": "tatkal-scheduler",
  "networkMode": "awsvpc",
  "requiresCompatibilities": ["FARGATE"],
  "cpu": "1024",
  "memory": "2048",
  "executionRoleArn": "arn:aws:iam::<ACCOUNT_ID>:role/ecsTaskExecutionRole",
  "taskRoleArn":      "arn:aws:iam::<ACCOUNT_ID>:role/ecsTaskRole",
  "containerDefinitions": [
    {
      "name": "tatkal-scheduler",
      "image": "<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com/tatkal-booking-agent:latest",
      "essential": true,
      "command": [
        "node", "scripts/schedule-tatkal.js",
        "--from",       "SBC",
        "--to",         "SC",
        "--date",       "<TRAVEL_DATE>",
        "--class",      "3A",
        "--passengers", "avinash",
        "--hour",       "10",
        "--minute",     "0"
      ],
      "environment": [
        { "name": "NODE_ENV",     "value": "production" },
        { "name": "HEADLESS",     "value": "true" },
        { "name": "DB_PATH",      "value": "/app/data/tatkal.db" },
        { "name": "LOG_DIR",      "value": "/app/logs" },
        { "name": "AWS_REGION",   "value": "<REGION>" }
      ],
      "secrets": [
        { "name": "OPENAI_API_KEY",       "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/openai_api_key" },
        { "name": "IRCTC_USERNAME",       "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/irctc_username" },
        { "name": "IRCTC_PASSWORD",       "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/irctc_password" },
        { "name": "TELEGRAM_BOT_TOKEN",   "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/telegram_bot_token" },
        { "name": "TELEGRAM_CHAT_ID",     "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/telegram_chat_id" },
        { "name": "SMTP_USER",            "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/smtp_user" },
        { "name": "SMTP_PASS",            "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/smtp_pass" },
        { "name": "NOTIFY_EMAIL",         "valueFrom": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/notify_email" }
      ],
      "mountPoints": [
        {
          "sourceVolume": "tatkal-data",
          "containerPath": "/app/data",
          "readOnly": false
        },
        {
          "sourceVolume": "tatkal-logs",
          "containerPath": "/app/logs",
          "readOnly": false
        }
      ],
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": {
          "awslogs-group":         "/ecs/tatkal-scheduler",
          "awslogs-region":        "<REGION>",
          "awslogs-stream-prefix": "ecs",
          "awslogs-create-group":  "true"
        }
      }
    }
  ],
  "volumes": [
    {
      "name": "tatkal-data",
      "efsVolumeConfiguration": {
        "fileSystemId": "<EFS_ID>",
        "rootDirectory": "/",
        "transitEncryption": "ENABLED",
        "authorizationConfig": {
          "accessPointId": "<EFS_AP_ID>",
          "iam": "ENABLED"
        }
      }
    },
    {
      "name": "tatkal-logs",
      "efsVolumeConfiguration": {
        "fileSystemId": "<EFS_ID>",
        "rootDirectory": "/",
        "transitEncryption": "ENABLED",
        "authorizationConfig": {
          "accessPointId": "<EFS_AP_ID>",
          "iam": "ENABLED"
        }
      }
    }
  ]
}
```

Register it:

```bash
# Substitute placeholders first
sed \
  -e "s/<ACCOUNT_ID>/$AWS_ACCOUNT_ID/g" \
  -e "s/<REGION>/$AWS_REGION/g" \
  -e "s/<EFS_ID>/$EFS_ID/g" \
  -e "s/<EFS_AP_ID>/$EFS_AP_ID/g" \
  -e "s/<TRAVEL_DATE>/$(date -v+1d +%Y-%m-%d)/g" \
  aws/task-definition.json > /tmp/task-def-rendered.json

aws ecs register-task-definition \
  --cli-input-json file:///tmp/task-def-rendered.json \
  --region "$AWS_REGION"
```

### IAM Roles

**ecsTaskExecutionRole** — AWS-managed policy `AmazonECSTaskExecutionRolePolicy` + inline policy to read secrets:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["secretsmanager:GetSecretValue"],
      "Resource": "arn:aws:secretsmanager:<REGION>:<ACCOUNT_ID>:secret:tatkal/*"
    }
  ]
}
```

**ecsTaskRole** — inline policy to write to EFS and CloudWatch:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["elasticfilesystem:ClientMount","elasticfilesystem:ClientWrite"],
      "Resource": "arn:aws:elasticfilesystem:<REGION>:<ACCOUNT_ID>:file-system/<EFS_ID>"
    },
    {
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup","logs:CreateLogStream","logs:PutLogEvents"],
      "Resource": "arn:aws:logs:<REGION>:<ACCOUNT_ID>:log-group:/ecs/tatkal-*"
    }
  ]
}
```

---

## 8. Step 6 — Create the ECS Service (always-on agent)

> **Note:** The Tatkal agent is interactive (reads from stdin). On AWS, run it as a **scheduled one-off task** via EventBridge (Step 7) rather than a long-running service. Skip this step unless you are building a web-facing API wrapper around the agent.

If you do want an always-on service (e.g., for a Telegram-bot front-end):

```bash
aws ecs create-service \
  --cluster "$CLUSTER_NAME" \
  --service-name tatkal-agent \
  --task-definition tatkal-scheduler \
  --desired-count 1 \
  --launch-type FARGATE \
  --network-configuration \
    "awsvpcConfiguration={subnets=[<SUBNET_ID>],securityGroups=[<SG_ID>],assignPublicIp=ENABLED}" \
  --region "$AWS_REGION"
```

---

## 9. Step 7 — Schedule Tatkal Booking with EventBridge

EventBridge replaces the `sleep` loop in `scripts/schedule-tatkal.js`. It wakes a new Fargate task at the precise moment.

### 9.1 Create an EventBridge rule

Tatkal window opens at **10:00 AM IST = 04:30 AM UTC**. Launch the task 1 minute early at **04:29 AM UTC**.

```bash
# Create the schedule rule
aws events put-rule \
  --name "tatkal-daily-booking" \
  --schedule-expression "cron(29 4 * * ? *)" \
  --state ENABLED \
  --description "Fire Tatkal booking agent at 04:29 UTC (10:29 IST) daily" \
  --region "$AWS_REGION"
```

### 9.2 Allow EventBridge to launch ECS tasks

```bash
# Get the rule ARN
RULE_ARN=$(aws events describe-rule \
  --name tatkal-daily-booking \
  --region "$AWS_REGION" \
  --query "Arn" --output text)

# IAM role that EventBridge assumes to run ECS tasks (create if not exists)
aws iam create-role \
  --role-name ecsEventsRole \
  --assume-role-policy-document '{
    "Version":"2012-10-17",
    "Statement":[{
      "Effect":"Allow",
      "Principal":{"Service":"events.amazonaws.com"},
      "Action":"sts:AssumeRole"
    }]
  }' 2>/dev/null

aws iam attach-role-policy \
  --role-name ecsEventsRole \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonEC2ContainerServiceEventsRole
```

### 9.3 Add the ECS task as the rule target

```bash
TASK_DEF_ARN=$(aws ecs describe-task-definition \
  --task-definition tatkal-scheduler \
  --region "$AWS_REGION" \
  --query "taskDefinition.taskDefinitionArn" --output text)

EVENTS_ROLE_ARN=$(aws iam get-role \
  --role-name ecsEventsRole \
  --query "Role.Arn" --output text)

aws events put-targets \
  --rule tatkal-daily-booking \
  --region "$AWS_REGION" \
  --targets "[
    {
      \"Id\": \"TatkalSchedulerTask\",
      \"Arn\": \"arn:aws:ecs:${AWS_REGION}:${AWS_ACCOUNT_ID}:cluster/${CLUSTER_NAME}\",
      \"RoleArn\": \"${EVENTS_ROLE_ARN}\",
      \"EcsParameters\": {
        \"TaskDefinitionArn\": \"${TASK_DEF_ARN}\",
        \"TaskCount\": 1,
        \"LaunchType\": \"FARGATE\",
        \"NetworkConfiguration\": {
          \"awsvpcConfiguration\": {
            \"Subnets\": [\"<SUBNET_ID>\"],
            \"SecurityGroups\": [\"<SG_ID>\"],
            \"AssignPublicIp\": \"ENABLED\"
          }
        },
        \"PlatformVersion\": \"LATEST\"
      }
    }
  ]"
```

> **Travel date per-run:** because the travel date changes daily, use a Lambda function as the EventBridge target (instead of ECS directly) that reads the desired date from SSM Parameter Store or DynamoDB, then calls `ecs:RunTask` with the right `--date` argument. See the bonus section below.

---

## 10. Step 8 — View Logs in CloudWatch

```bash
# Tail live logs from the scheduler
aws logs tail /ecs/tatkal-scheduler \
  --follow \
  --region "$AWS_REGION"

# Search for PNR in all booking logs
aws logs filter-log-events \
  --log-group-name /ecs/tatkal-scheduler \
  --filter-pattern "PNR" \
  --region "$AWS_REGION" \
  --query "events[*].message" \
  --output text
```

---

## 11. Step 9 — CI/CD with GitHub Actions

Save as `.github/workflows/deploy.yml` in your repository.

```yaml
name: Build and Deploy to ECR

on:
  push:
    branches: [main]

env:
  AWS_REGION:    ap-south-1
  ECR_REPO:      tatkal-booking-agent
  IMAGE_TAG:     ${{ github.sha }}

jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
      contents: read

    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials (OIDC)
        uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::${{ secrets.AWS_ACCOUNT_ID }}:role/GitHubActionsRole
          aws-region:     ${{ env.AWS_REGION }}

      - name: Login to Amazon ECR
        id: ecr-login
        uses: aws-actions/amazon-ecr-login@v2

      - name: Build and push Docker image
        run: |
          IMAGE_URI="${{ steps.ecr-login.outputs.registry }}/${{ env.ECR_REPO }}:${{ env.IMAGE_TAG }}"
          docker build --platform linux/amd64 --target production -t "$IMAGE_URI" .
          docker push "$IMAGE_URI"
          # Also tag as latest
          docker tag "$IMAGE_URI" \
            "${{ steps.ecr-login.outputs.registry }}/${{ env.ECR_REPO }}:latest"
          docker push \
            "${{ steps.ecr-login.outputs.registry }}/${{ env.ECR_REPO }}:latest"

      - name: Update ECS task definition with new image
        id: task-def
        uses: aws-actions/amazon-ecs-render-task-definition@v1
        with:
          task-definition: aws/task-definition.json
          container-name: tatkal-scheduler
          image: "${{ steps.ecr-login.outputs.registry }}/${{ env.ECR_REPO }}:${{ env.IMAGE_TAG }}"

      - name: Register updated task definition
        run: |
          aws ecs register-task-definition \
            --cli-input-json file://${{ steps.task-def.outputs.task-definition }}
```

> **GitHub OIDC role** — create an IAM role `GitHubActionsRole` that trusts `token.actions.githubusercontent.com` and has `ecr:*` and `ecs:RegisterTaskDefinition` permissions. [AWS guide](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_create_for-idp_oidc.html).

---

## 12. Cost Estimate

Assumptions: ap-south-1, 1 task/day, ~5 min run time, 1 vCPU / 2 GB.

| Service | Usage | Approx. monthly cost |
|---|---|---|
| ECS Fargate | 1 vCPU × 0.083 hr/day × 30 days | ~$0.10 |
| Fargate memory | 2 GB × 0.083 hr/day × 30 days | ~$0.03 |
| ECR | ~1 GB stored | ~$0.10 |
| EFS | < 1 MB stored | ~$0.01 |
| Secrets Manager | 11 secrets × $0.40/mo | ~$4.40 |
| CloudWatch Logs | < 1 MB/day | ~$0.03 |
| **Total** | | **~$4.67 / month** |

> Secrets Manager dominates. If cost matters, migrate secrets to **SSM Parameter Store** (Standard, free tier) — change `secretsmanager:GetSecretValue` to `ssm:GetParameters` in the task definition's `secrets` block.

---

## 13. Tear Down

```bash
# 1. Disable and delete EventBridge rule
aws events remove-targets --rule tatkal-daily-booking --ids TatkalSchedulerTask --region "$AWS_REGION"
aws events delete-rule    --name tatkal-daily-booking --region "$AWS_REGION"

# 2. Deregister all task definition revisions
for REV in $(aws ecs list-task-definitions \
    --family-prefix tatkal-scheduler \
    --region "$AWS_REGION" \
    --query "taskDefinitionArns[]" --output text); do
  aws ecs deregister-task-definition --task-definition "$REV" --region "$AWS_REGION"
done

# 3. Delete ECS cluster
aws ecs delete-cluster --cluster "$CLUSTER_NAME" --region "$AWS_REGION"

# 4. Delete EFS
aws efs delete-access-point --access-point-id "$EFS_AP_ID" --region "$AWS_REGION"
aws efs delete-file-system  --file-system-id  "$EFS_ID"    --region "$AWS_REGION"

# 5. Delete ECR repository (and all images)
aws ecr delete-repository \
  --repository-name "$ECR_REPO" \
  --force \
  --region "$AWS_REGION"

# 6. Delete secrets
for S in openai_api_key irctc_username irctc_password \
         telegram_bot_token telegram_chat_id \
         smtp_user smtp_pass notify_email; do
  aws secretsmanager delete-secret \
    --secret-id "tatkal/$S" \
    --force-delete-without-recovery \
    --region "$AWS_REGION"
done
```

---

## Bonus — Lambda shim for dynamic travel dates

If you want EventBridge to pass a different travel date each day, create a small Lambda:

```python
# lambda/trigger_booking.py
import boto3, datetime, os, json

ecs = boto3.client('ecs', region_name=os.environ['AWS_REGION'])

def handler(event, context):
    travel_date = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()

    ecs.run_task(
        cluster=os.environ['CLUSTER_NAME'],
        taskDefinition='tatkal-scheduler',
        launchType='FARGATE',
        overrides={
            'containerOverrides': [{
                'name': 'tatkal-scheduler',
                'command': [
                    'node', 'scripts/schedule-tatkal.js',
                    '--from', os.environ.get('SCHED_FROM', 'SBC'),
                    '--to',   os.environ.get('SCHED_TO',   'SC'),
                    '--date', travel_date,
                    '--class', os.environ.get('SCHED_CLASS', '3A'),
                    '--passengers', os.environ.get('SCHED_PASSENGERS', 'avinash'),
                    '--hour', '10', '--minute', '0',
                ]
            }]
        },
        networkConfiguration={
            'awsvpcConfiguration': {
                'subnets':        [os.environ['SUBNET_ID']],
                'securityGroups': [os.environ['SG_ID']],
                'assignPublicIp': 'ENABLED',
            }
        }
    )
    return {'statusCode': 200, 'body': json.dumps({'date': travel_date})}
```

Point the EventBridge rule at this Lambda instead of directly at ECS.

---

*For questions or issues, check CloudWatch Logs at `/ecs/tatkal-scheduler` first.*
