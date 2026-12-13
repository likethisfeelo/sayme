#!/usr/bin/env bash
# sayme-diary 배포 스크립트 (AWS CLI v2 필요)
#   ./deploy.sh all | table | code | env | api | smoke
set -euo pipefail
cd "$(dirname "$0")"

REGION="${REGION:-ap-northeast-2}"
FUNCTION_NAME="${FUNCTION_NAME:-sayme-diary}"
TABLE_NAME="${TABLE_NAME:-sayme-diary}"
ROLE_NAME="${ROLE_NAME:-sayme-auth-signup-role-2kzbkq9b}"
REST_API_ID="${REST_API_ID:-h1l7cj53v9}"
STAGE_NAME="${STAGE_NAME:-dev}"
RUNTIME="${RUNTIME:-nodejs20.x}"
USER_POOL_ID="${COGNITO_USER_POOL_ID:-ap-northeast-2_egqvLgHX0}"
CLIENT_ID="${COGNITO_CLIENT_ID:-4e5k8vs12cuudmka7m4mnjdkum}"
MEMBER_GROUP="${DIARY_GROUP:-diary}"

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
LAMBDA_ARN="arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:${FUNCTION_NAME}"
log() { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }

step_table() {
  log "DynamoDB 테이블 ${TABLE_NAME}"
  if aws dynamodb describe-table --table-name "$TABLE_NAME" --region "$REGION" >/dev/null 2>&1; then
    echo "이미 존재함 - 건너뜀"
  else
    aws dynamodb create-table --region "$REGION" --table-name "$TABLE_NAME" \
      --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S AttributeName=gsi1pk,AttributeType=S AttributeName=gsi1sk,AttributeType=S \
      --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE \
      --billing-mode PAY_PER_REQUEST \
      --global-secondary-indexes '[{"IndexName":"gsi1","KeySchema":[{"AttributeName":"gsi1pk","KeyType":"HASH"},{"AttributeName":"gsi1sk","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"}}]' >/dev/null
    aws dynamodb wait table-exists --table-name "$TABLE_NAME" --region "$REGION"
    echo "생성 완료"
  fi
  log "IAM 인라인 정책 → ${ROLE_NAME}"
  cat > /tmp/sayme-diary-policy.json <<JSON
{ "Version": "2012-10-17", "Statement": [ { "Effect": "Allow",
  "Action": ["dynamodb:PutItem","dynamodb:GetItem","dynamodb:Query","dynamodb:DeleteItem"],
  "Resource": ["arn:aws:dynamodb:${REGION}:${ACCOUNT_ID}:table/${TABLE_NAME}","arn:aws:dynamodb:${REGION}:${ACCOUNT_ID}:table/${TABLE_NAME}/index/*"] } ] }
JSON
  aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name sayme-diary-access --policy-document file:///tmp/sayme-diary-policy.json
  log "Cognito 그룹 '${MEMBER_GROUP}' (승인된 사용자)"
  aws cognito-idp get-group --user-pool-id "$USER_POOL_ID" --group-name "$MEMBER_GROUP" --region "$REGION" >/dev/null 2>&1 \
    || aws cognito-idp create-group --user-pool-id "$USER_POOL_ID" --group-name "$MEMBER_GROUP" --description "일기 프로그램 승인된 사용자" --region "$REGION" >/dev/null
  echo "OK  (승인: aws cognito-idp admin-add-user-to-group --user-pool-id $USER_POOL_ID --group-name $MEMBER_GROUP --username <username>)"
}

step_code() {
  log "패키징"
  npm ci --omit=dev >/dev/null
  rm -f function.zip
  zip -qr function.zip index.js lib package.json node_modules
  ROLE_ARN=$(aws iam get-role --role-name "$ROLE_NAME" --query Role.Arn --output text)
  if aws lambda get-function --function-name "$FUNCTION_NAME" --region "$REGION" >/dev/null 2>&1; then
    aws lambda update-function-code --function-name "$FUNCTION_NAME" --zip-file fileb://function.zip --region "$REGION" >/dev/null
  else
    aws lambda create-function --function-name "$FUNCTION_NAME" --runtime "$RUNTIME" --handler index.handler \
      --zip-file fileb://function.zip --role "$ROLE_ARN" --timeout 20 --memory-size 256 --region "$REGION" >/dev/null
  fi
  aws lambda wait function-updated --function-name "$FUNCTION_NAME" --region "$REGION"
  echo "완료"
}

step_env() {
  log "환경변수"
  aws lambda update-function-configuration --function-name "$FUNCTION_NAME" --region "$REGION" \
    --environment "Variables={COGNITO_USER_POOL_ID=${USER_POOL_ID},COGNITO_CLIENT_ID=${CLIENT_ID},DIARY_TABLE=${TABLE_NAME},DIARY_GROUP=${MEMBER_GROUP}}" >/dev/null
  aws lambda wait function-updated --function-name "$FUNCTION_NAME" --region "$REGION"
  echo "완료"
}

ensure_resource() {
  local parent="$1" part="$2" id
  id=$(aws apigateway get-resources --rest-api-id "$REST_API_ID" --region "$REGION" --limit 500 \
        --query "items[?parentId=='${parent}' && pathPart=='${part}'].id | [0]" --output text)
  if [ -z "$id" ] || [ "$id" = "None" ]; then
    id=$(aws apigateway create-resource --rest-api-id "$REST_API_ID" --region "$REGION" --parent-id "$parent" --path-part "$part" --query id --output text)
  fi
  echo "$id"
}
ensure_any_proxy() {
  local rid="$1"
  aws apigateway get-method --rest-api-id "$REST_API_ID" --resource-id "$rid" --http-method ANY --region "$REGION" >/dev/null 2>&1 \
    || aws apigateway put-method --rest-api-id "$REST_API_ID" --resource-id "$rid" --http-method ANY --authorization-type NONE --region "$REGION" >/dev/null
  aws apigateway put-integration --rest-api-id "$REST_API_ID" --resource-id "$rid" --http-method ANY \
    --type AWS_PROXY --integration-http-method POST --region "$REGION" \
    --uri "arn:aws:apigateway:${REGION}:lambda:path/2015-03-31/functions/${LAMBDA_ARN}/invocations" >/dev/null
}

step_api() {
  log "API Gateway ${REST_API_ID} 라우트 /diary"
  ROOT_ID=$(aws apigateway get-resources --rest-api-id "$REST_API_ID" --region "$REGION" --query "items[?path=='/'].id | [0]" --output text)
  BASE_ID=$(ensure_resource "$ROOT_ID" "diary")
  PROXY_ID=$(ensure_resource "$BASE_ID" "{proxy+}")
  ensure_any_proxy "$BASE_ID"
  ensure_any_proxy "$PROXY_ID"
  aws lambda add-permission --function-name "$FUNCTION_NAME" --region "$REGION" \
    --statement-id "apigw-${REST_API_ID}-diary" --action lambda:InvokeFunction --principal apigateway.amazonaws.com \
    --source-arn "arn:aws:execute-api:${REGION}:${ACCOUNT_ID}:${REST_API_ID}/*/*/diary*" >/dev/null 2>&1 || echo "(권한 이미 있음)"
  aws apigateway create-deployment --rest-api-id "$REST_API_ID" --stage-name "$STAGE_NAME" --region "$REGION" --description "diary $(date +%F)" >/dev/null
  echo "배포 완료: https://${REST_API_ID}.execute-api.${REGION}.amazonaws.com/${STAGE_NAME}/diary"
}

step_smoke() {
  log "스모크 테스트 (비로그인 → 401 기대)"
  curl -s -o /dev/null -w "GET /me → HTTP %{http_code}\n" "https://${REST_API_ID}.execute-api.${REGION}.amazonaws.com/${STAGE_NAME}/diary/me"
}

case "${1:-all}" in
  table) step_table ;; code) step_code ;; env) step_env ;; api) step_api ;; smoke) step_smoke ;;
  all) step_table; step_code; step_env; step_api; step_smoke ;;
  *) echo "사용법: $0 [all|table|code|env|api|smoke]"; exit 1 ;;
esac
