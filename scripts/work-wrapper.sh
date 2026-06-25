#!/bin/bash
# work-wrapper.sh - Logs task execution to experiments.md
# Usage: work-wrapper.sh <task_name> <client_id> [node_script args...]

TASK_NAME="$1"
CLIENT_ID="$2"
shift 2

START_TIME=$(date +%s)
cd /root/.openclaw/workspace

# Run the task
node "$@" 2>&1
EXIT_CODE=$?

END_TIME=$(date +%s)
DURATION=$((END_TIME - START_TIME))

# Log to experiments.md
TIMESTAMP=$(date -I)
echo "- [${TIMESTAMP}] **${TASK_NAME}**: ${EXIT_CODE} (duration: ${DURATION}s${CLIENT_ID:+, client: ${CLIENT_ID}})" >> /root/self-evolving/experiments.md
