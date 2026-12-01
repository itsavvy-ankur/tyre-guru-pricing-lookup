#!/usr/bin/env bash
# Deploys the tyre pricing lookup to Google Cloud Run with Cloud Storage for the inventory.
# Safe to run repeatedly: existing resources are reused, and each run ships a new revision.
#
#   PROJECT_ID=my-project ./deploy/deploy.sh
#
# Optional environment:
#   REGION     Cloud Run and bucket region          (default asia-south1)
#   SERVICE    Cloud Run service name               (default tyre-pricing-lookup)
#   BUCKET     Inventory bucket name                (default <project>-tyre-inventory)
#   CURRENCY, LOCALE, SHOWROOM_NAME, PRICE_NOTE     display settings
set -euo pipefail

: "${PROJECT_ID:?Set PROJECT_ID to your Google Cloud project id}"
REGION="${REGION:-asia-south1}"
SERVICE="${SERVICE:-tyre-pricing-lookup}"
BUCKET="${BUCKET:-${PROJECT_ID}-tyre-inventory}"
CURRENCY="${CURRENCY:-INR}"
LOCALE="${LOCALE:-en-IN}"
SHOWROOM_NAME="${SHOWROOM_NAME:-Tyrex by TyreGuru}"
PRICE_NOTE="${PRICE_NOTE:-Prices are per tyre. Please confirm the final price and availability with our staff.}"

SA_NAME="tyre-pricing-run"
SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
SECRET_USERS="tyre-admin-users"
SECRET_SESSION="tyre-session-secret"

cd "$(dirname "$0")/.."
gc() { gcloud --project "$PROJECT_ID" --quiet "$@"; }
step() { printf '\n==> %s\n' "$*"; }

step "Enabling APIs"
gc services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com storage.googleapis.com

step "Inventory bucket gs://${BUCKET}"
if ! gc storage buckets describe "gs://${BUCKET}" >/dev/null 2>&1; then
  gc storage buckets create "gs://${BUCKET}" --location "$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
# Object versioning is the undo for a bad upload; keep the 20 most recent old versions.
lifecycle="$(mktemp)"
trap 'rm -f "$lifecycle"' EXIT
cat > "$lifecycle" <<'JSON'
{ "rule": [ { "action": { "type": "Delete" }, "condition": { "numNewerVersions": 20 } } ] }
JSON
gc storage buckets update "gs://${BUCKET}" --versioning --lifecycle-file "$lifecycle"

step "Service account ${SA_EMAIL}"
if ! gc iam service-accounts describe "$SA_EMAIL" >/dev/null 2>&1; then
  gc iam service-accounts create "$SA_NAME" --display-name "Tyre pricing lookup (Cloud Run)"
  sleep 10 # new service accounts take a moment to become usable in IAM bindings
fi
gc storage buckets add-iam-policy-binding "gs://${BUCKET}" \
  --member "serviceAccount:${SA_EMAIL}" --role roles/storage.objectUser >/dev/null

step "Secrets"
if ! gc secrets describe "$SECRET_SESSION" >/dev/null 2>&1; then
  openssl rand -base64 48 | tr -d '\n' | gc secrets create "$SECRET_SESSION" --replication-policy automatic --data-file=-
fi
if ! gc secrets describe "$SECRET_USERS" >/dev/null 2>&1; then
  echo "No admin account exists yet. Choose the first admin's sign-in details."
  read -r -p "Admin username: " admin_user
  read -r -s -p "Admin password (10+ characters): " admin_password
  echo
  [ -d node_modules ] || npm ci --omit=dev >/dev/null
  entry="$(node scripts/hash-password.js "$admin_user" "$admin_password")"
  printf '%s' "$entry" | gc secrets create "$SECRET_USERS" --replication-policy automatic --data-file=-
fi
for secret in "$SECRET_USERS" "$SECRET_SESSION"; do
  gc secrets add-iam-policy-binding "$secret" \
    --member "serviceAccount:${SA_EMAIL}" --role roles/secretmanager.secretAccessor >/dev/null
done

step "Building and deploying ${SERVICE} to Cloud Run (${REGION})"
# "^|^" makes "|" the list delimiter so values may contain commas.
gc run deploy "$SERVICE" --source . --region "$REGION" \
  --service-account "$SA_EMAIL" --allow-unauthenticated \
  --min-instances 0 --max-instances 2 --concurrency 80 \
  --cpu 1 --memory 256Mi --timeout 60 --cpu-throttling \
  --set-env-vars "^|^STORAGE=gcs|GCS_BUCKET=${BUCKET}|CURRENCY=${CURRENCY}|LOCALE=${LOCALE}|SHOWROOM_NAME=${SHOWROOM_NAME}|PRICE_NOTE=${PRICE_NOTE}" \
  --set-secrets "ADMIN_USERS=${SECRET_USERS}:latest,SESSION_SECRET=${SECRET_SESSION}:latest"

step "Limiting stored container images"
# Source deploys push images to this repository; keep only the three most recent.
policy="$(mktemp)"
cat > "$policy" <<'JSON'
[
  { "name": "keep-recent", "action": { "type": "Keep" }, "mostRecentVersions": { "keepCount": 3 } },
  { "name": "delete-older", "action": { "type": "Delete" }, "condition": { "olderThan": "1d" } }
]
JSON
gc artifacts repositories set-cleanup-policies cloud-run-source-deploy --location "$REGION" --policy "$policy" --no-dry-run \
  || echo "Could not set the image cleanup policy; old images can be removed by hand in Artifact Registry."
rm -f "$policy"

URL="$(gc run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')"
cat <<DONE

Deployed.
  Finder:       ${URL}/
  Kiosk:        ${URL}/?kiosk=1
  Admin:        ${URL}/admin/

The inventory starts empty: sign in to the admin area and upload a file for each of
tyres, alloy wheels and services.
DONE
