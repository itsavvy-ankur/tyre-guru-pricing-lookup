#!/usr/bin/env bash
# Deploys the pricing lookup to Google Cloud Run behind Identity-Aware Proxy (IAP), with the
# inventory in Cloud Storage. Nothing is reachable without signing in with an allowed Google account.
# Safe to run repeatedly: existing resources are reused, and each run ships a new revision.
#
#   PROJECT_ID=my-project ./deploy/deploy.sh
#
# Who gets in (comma-separated email addresses; Gmail accounts are fine):
#   IAP_USERS     may open the finder: staff, and the account the kiosk is signed in to
#                 (default: the gcloud account running this script)
#   ADMIN_EMAILS  may also manage the inventory; each is given finder access too
#                 (default: the gcloud account running this script)
#
# Optional:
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

cd "$(dirname "$0")/.."
gc() { gcloud --project "$PROJECT_ID" --quiet "$@"; }
step() { printf '\n==> %s\n' "$*"; }

DEPLOYER="$(gcloud config get-value account 2>/dev/null)"
ADMIN_EMAILS="${ADMIN_EMAILS:-$DEPLOYER}"
IAP_USERS="${IAP_USERS:-$DEPLOYER}"
[ -n "$ADMIN_EMAILS" ] || { echo "Set ADMIN_EMAILS (no gcloud account is active)." >&2; exit 1; }
# Admins need to get through the front door as well: the allowed list is the union of both.
ALLOWED="$(printf '%s,%s' "$IAP_USERS" "$ADMIN_EMAILS" | tr ',' '\n' | tr '[:upper:]' '[:lower:]' | sed 's/[[:space:]]//g' | grep . | sort -u)"

PROJECT_NUMBER="$(gc projects describe "$PROJECT_ID" --format 'value(projectNumber)')"
IAP_AUDIENCE="/projects/${PROJECT_NUMBER}/locations/${REGION}/services/${SERVICE}"

step "Enabling APIs"
gc services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  iap.googleapis.com storage.googleapis.com cloudresourcemanager.googleapis.com

step "Inventory bucket gs://${BUCKET}"
if ! gc storage buckets describe "gs://${BUCKET}" >/dev/null 2>&1; then
  gc storage buckets create "gs://${BUCKET}" --location "$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
# Object versioning is the undo for a bad upload; keep the 20 most recent old versions.
lifecycle="$(mktemp)"
policy="$(mktemp)"
trap 'rm -f "$lifecycle" "$policy"' EXIT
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

step "Building and deploying ${SERVICE} to Cloud Run (${REGION}) behind IAP"
deploy() {
  # "^|^" makes "|" the list delimiter so values may contain commas.
  gc run deploy "$SERVICE" --source . --region "$REGION" \
    --service-account "$SA_EMAIL" --no-allow-unauthenticated --iap \
    --min-instances 0 --max-instances 2 --concurrency 80 \
    --cpu 1 --memory 256Mi --timeout 60 --cpu-throttling \
    --set-env-vars "^|^STORAGE=gcs|GCS_BUCKET=${BUCKET}|AUTH_MODE=iap|IAP_AUDIENCE=${IAP_AUDIENCE}|ADMIN_EMAILS=$(printf '%s' "$ADMIN_EMAILS" | tr -d '[:space:]')|CURRENCY=${CURRENCY}|LOCALE=${LOCALE}|SHOWROOM_NAME=${SHOWROOM_NAME}|PRICE_NOTE=${PRICE_NOTE}"
}
# On a brand-new project the build account's permissions can take a few minutes to take effect
# after the APIs are first enabled, so the first build may be refused. Give it time and retry.
for attempt in 1 2 3 4; do
  if deploy; then break; fi
  [ "$attempt" -lt 4 ] || { echo "Deployment failed after 4 attempts." >&2; exit 1; }
  echo "Deployment attempt ${attempt} failed; retrying in 90 seconds..."
  sleep 90
done

step "Letting IAP call the service"
# IAP checks who the visitor is, then calls Cloud Run as its own service agent.
gc beta services identity create --service iap.googleapis.com >/dev/null
gc run services add-iam-policy-binding "$SERVICE" --region "$REGION" \
  --member "serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" \
  --role roles/run.invoker >/dev/null

step "Granting access through IAP"
failed=""
for email in $ALLOWED; do
  if gc iap web add-iam-policy-binding --resource-type cloud-run --service "$SERVICE" --region "$REGION" \
      --member "user:${email}" --role roles/iap.httpsResourceAccessor >/dev/null; then
    echo "  allowed: ${email}"
  else
    failed="${failed} ${email}"
  fi
done

step "Limiting stored container images"
# Source deploys push images to this repository; keep only the three most recent.
cat > "$policy" <<'JSON'
[
  { "name": "keep-recent", "action": { "type": "Keep" }, "mostRecentVersions": { "keepCount": 3 } },
  { "name": "delete-older", "action": { "type": "Delete" }, "condition": { "olderThan": "1d" } }
]
JSON
gc artifacts repositories set-cleanup-policies cloud-run-source-deploy --location "$REGION" --policy "$policy" --no-dry-run >/dev/null \
  || echo "Could not set the image cleanup policy; old images can be removed by hand in Artifact Registry."

URL="$(gc run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')"
cat <<DONE

Deployed behind Identity-Aware Proxy.
  Finder:  ${URL}/
  Kiosk:   ${URL}/?kiosk=1
  Admin:   ${URL}/admin/

  Inventory admins: ${ADMIN_EMAILS}

The inventory starts empty: sign in to the admin area and upload a file for each of
tyres, alloy wheels and services.

DONE

# Accounts outside the project's organization (every @gmail.com address) are only admitted when IAP
# uses a custom OAuth client. Google offers no API to create one, so check and explain the console step.
oauth_client() {
  gc iap settings get "$@" --format 'value(accessSettings.oauthSettings.clientId)' 2>/dev/null || true
}
if [ -z "$(oauth_client --resource-type cloud-run --service "$SERVICE" --region "$REGION")" ] \
    && [ -z "$(oauth_client)" ]; then
  cat <<STEP

ACTION NEEDED (once per project): IAP is still using Google's default sign-in client, which only
admits accounts inside the project's organization. Gmail accounts will see "You don't have access"
until a custom OAuth client is attached:

  1. Open https://console.cloud.google.com/run/detail/${REGION}/${SERVICE}/security?project=${PROJECT_ID}
  2. Under IAP click "Edit policy", then "Configure in IAP".
  3. If asked, "Configure consent screen" with audience External. If the consent screen is already
     Internal, change it at https://console.cloud.google.com/auth/audience?project=${PROJECT_ID}
     ("Make external").
  4. Choose "Custom OAuth", click "Auto generate credentials", then "Save".
  5. On https://console.cloud.google.com/auth/audience?project=${PROJECT_ID}, either click
     "Publish app" or add every allowed Gmail address under "Test users".

Then re-run this script; this message disappears once the client is in place. See README: Sign-in.
STEP
fi
[ -z "$failed" ] || { echo "WARNING: could not grant access to:${failed}" >&2; exit 1; }
