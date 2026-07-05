# Lambda shim — injects dynamic travel date each day before running ECS task.
# Deploy: zip lambda.zip trigger_booking.py && aws lambda create-function ...
# See DEPLOY-AWS.md "Bonus" section for full instructions.
import boto3
import datetime
import os
import json


ecs = boto3.client('ecs', region_name=os.environ['AWS_REGION'])


def handler(event, context):
    """
    Called by EventBridge at 04:29 UTC (10:29 AM IST) daily.
    Overrides the --date argument with tomorrow's date before running the ECS task.
    """
    travel_date = (
        datetime.date.today() + datetime.timedelta(days=1)
    ).isoformat()

    response = ecs.run_task(
        cluster=os.environ['CLUSTER_NAME'],
        taskDefinition='tatkal-scheduler',
        launchType='FARGATE',
        overrides={
            'containerOverrides': [{
                'name': 'tatkal-scheduler',
                'command': [
                    'node', 'scripts/schedule-tatkal.js',
                    '--from',       os.environ.get('SCHED_FROM', 'SBC'),
                    '--to',         os.environ.get('SCHED_TO',   'SC'),
                    '--date',       travel_date,
                    '--class',      os.environ.get('SCHED_CLASS', '3A'),
                    '--passengers', os.environ.get('SCHED_PASSENGERS', 'avinash'),
                    '--hour',       '10',
                    '--minute',     '0',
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

    task_arn = response['tasks'][0]['taskArn'] if response.get('tasks') else 'unknown'
    print(f"Started ECS task {task_arn} for travel date {travel_date}")
    return {
        'statusCode': 200,
        'body': json.dumps({'task_arn': task_arn, 'travel_date': travel_date})
    }
