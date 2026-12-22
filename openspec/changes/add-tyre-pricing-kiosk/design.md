# Design: Tyre pricing lookup kiosk

## Context

Greenfield repository. See `proposal.md` for motivation. The constraints that shape the design:

- Near-zero running cost on Google Cloud for compute and storage.
- One UI for kiosk screens, browsers and phones.
- The inventory is small: a multi-brand tyre showroom carries hundreds to a few thousand SKUs, which is well under 1 MB of JSON.
- Traffic is tiny and bursty: a kiosk, a few phones, an occasional admin.
- Must be testable on a laptop before anything is deployed.

## Goals / Non-Goals

**Goals:**

- Instant search and autocomplete on kiosk hardware, including through a cold start or a network drop.
- A deployment with no fixed monthly cost and no component that runs while idle.
- Uploads that cannot leave the price list half-applied.

**Non-Goals:**

- Scaling to catalogues of hundreds of thousands of SKUs. The whole-catalogue approach is deliberate; it stops being appropriate at roughly 20,000 tyres.
- Per-user roles or an audit trail beyond "last changed by / at".
- Vehicle-to-wheel fitment lookup, service booking, ordering, payments (see proposal).

## Decisions

### 1. One Cloud Run service serves both the UI and the API

A single Node.js container serves static files and `/api/*`. Cloud Run scales to zero, has an always-free monthly allowance (2 million requests, 180,000 vCPU-seconds, 360,000 GiB-seconds) and provides HTTPS on a `run.app` URL.

- *Alternative: Firebase Hosting for static files plus Cloud Functions.* Two deployables, two toolchains, and the same cold-start behaviour for the API. Rejected for complexity; Firebase Hosting can still be put in front later for a custom domain.
- *Alternative: App Engine standard.* Comparable cost, but less portable and no local container parity.
- *Alternative: a small always-on VM (e2-micro free tier).* Free only in three US regions, needs patching, no HTTPS without extra work.

Settings: `min-instances=0`, `max-instances=2`, 256 MiB (the process uses about 30 MiB), 1 vCPU, request-based billing, concurrency 80.

### 2. The inventory is one JSON object in Cloud Storage

The whole inventory is a single document `inventory.json` of the form `{ schemaVersion, updatedAt, updatedBy, items[] }`.

- Reads: each instance keeps the parsed document in memory and revalidates against storage at most every 30 seconds (one metadata call). Customer requests never wait on storage after the first.
- Writes: read-modify-write guarded by the object's generation number (`ifGenerationMatch`). On a precondition failure the mutation is re-applied to the fresh document, up to three times, then refused with HTTP 409. This gives the "no lost update" requirement without a database.
- History: bucket object versioning is enabled with a lifecycle rule keeping the 20 most recent noncurrent versions. That is the undo mechanism for a bad upload.
- Cost: about 1 MB stored and a few thousand operations a month is a fraction of a cent, and free in the US always-free regions.

- *Alternative: Firestore, one document per tyre.* Free tier is 50,000 reads a day; loading a 3,000-tyre catalogue is 3,000 reads, so a handful of cold starts a day would consume it, and a replace-all upload needs batched writes that are not atomic past 500 documents. Rejected.
- *Alternative: Cloud SQL.* Has a fixed monthly cost. Rejected.
- *Alternative: SQLite file on a Cloud Storage volume mount.* No safe concurrent writes. Rejected.

The service talks to the Cloud Storage JSON API directly (three calls: read metadata, download a pinned generation, upload with a precondition) using the instance's metadata-server token.

- *Alternative: the `@google-cloud/storage` SDK.* Tried first. It adds about 40 packages to the image and to cold start for three HTTP calls, and its current major version would not run unauthenticated against the emulator, which blocked local verification. Rejected.

A storage interface with two implementations keeps local and cloud behaviour aligned: `file` (local JSON file, atomic rename, rotating backups, version = content counter) and `gcs` (version = object generation). Selected by `STORAGE=file|gcs`.

### 3. Search runs in the client, from the same module the server uses

The public catalogue is downloaded once (`GET /api/catalogue`, gzip, ETag) and searched in the browser. One dependency-free ES module, `web/shared/search.js`, implements matching, facet counting, suggestions and sorting. The browser imports it directly; the server imports the same file to implement `/api/tyres` and `/api/suggest` for non-browser clients. One implementation means the kiosk and a future mobile app cannot disagree.

Why client-side: every keystroke and facet tap responds in under a frame with no round trip, a scaled-to-zero backend never delays an interaction, and the kiosk keeps working offline. At 5,000 tyres a full facet recount is a few milliseconds.

- *Alternative: server-side search on each keystroke.* Cold starts of 1 to 2 seconds would be visible to customers, and it burns free-tier requests. Rejected as the primary path, kept as an API.
- *Alternative: a search service (Algolia, Typesense, Elasticsearch).* Cost and operational weight out of proportion to the data size.

Facet semantics: values within a facet are OR-ed, facets are AND-ed, and each facet's counts are computed with every other facet's filters applied (disjunctive faceting). Free text is tokenised; every token must prefix-match a word of the tyre's searchable text, which includes the size in the forms `205/55R16`, `2055516`, `205`, `55`, `16`, `R16`.

### 4. Zero-build front end, installable as a PWA

Plain HTML, CSS and ES modules, no bundler or framework. The UI is two screens; a build step would add a toolchain to maintain with no benefit for the user. A service worker caches the application shell and the page keeps the last catalogue, which delivers the offline requirement and makes start-up independent of a cold backend. The shell is served stale-while-revalidate: from the cache at once, refreshed in the background. Two reloads must bypass it, and the page deletes the cached shell before them: an idle kiosk picking up a new version, and an expired IAP session (the reload has to reach IAP to renew the session). A `modulepreload` hint removes the request waterfall for the shared search module. A web manifest makes it installable on phones. All fonts and assets are local, so a strict `default-src 'self'` content security policy holds.

Kiosk mode is the same page with `?kiosk=1` (optionally `&idle=<seconds>`), which enables idle reset and suppresses selection and context menus. Locking the device to the page is the job of the browser's own kiosk flag (`chromium --kiosk <url>`), documented in the README.

"Mobile apps" is met by the installable responsive web app plus the public JSON API. A store-distributed native app is not built in this change.

### 5. Access: Identity-Aware Proxy in front of everything

The Cloud Run service is deployed with `--no-allow-unauthenticated --iap`. IAP is built into Cloud Run, needs no load balancer and has no charge. It signs every visitor in with Google and admits only accounts holding `roles/iap.httpsResourceAccessor` on the service. This was the owner's choice over a split design (public finder plus protected admin): prices are not public.

Two lists, both plain email addresses set at deploy time:

- `IAP_USERS`: may open the finder. Staff, and the account the kiosk browser is signed in to.
- `ADMIN_EMAILS`: may also manage the inventory. The deploy script grants these finder access too.

The app does not simply trust that IAP is there. Every request must carry IAP's signed assertion (`x-goog-iap-jwt-assertion`), which the service verifies itself: ES256 signature against Google's published keys, issuer, expiry, and an audience equal to this exact service (`/projects/NUMBER/locations/REGION/services/NAME`). A request without a valid assertion gets 401 for every path, so a service accidentally made public still serves nothing. The unsigned `x-goog-authenticated-user-email` header is ignored. The verified email is the admin identity and is what "last changed by" records. Verification uses `node:crypto` directly; no library is added.

In this mode there are no passwords, no session cookie and no secrets, so Secret Manager is not used. The custom-header check on state-changing admin requests stays as cross-site protection.

Password sign-in (scrypt hashes, signed eight-hour cookie, sign-in throttling) remains as `AUTH_MODE=password`, the default, so the system runs locally with no Google setup. It is not what the deploy script ships.

Consequences accepted with this choice:

- Customers cannot use the finder on their own phones unless their account is added. The kiosk needs a showroom Google account signed in to its browser.
- IAP sessions follow the Google login session. When one lapses, background requests get a 401 or a redirect; the page keeps the catalogue it has, shows a notice, and reloads itself when idle (at most every five minutes) so the browser passes through Google sign-in again.
- The project is inside an organization, and Gmail accounts are outside it. IAP needs a custom OAuth client for outside users, which Google only lets you create from the console (an "Auto generate credentials" click). That one step is not scriptable.

- *Alternative: split into a public finder service and an IAP-protected admin service.* Recommended originally because it keeps phone access; declined by the owner.
- *Alternative: IAP on an external load balancer.* Same protection with a fixed monthly cost. Rejected.
- *Alternative: Google Sign-In inside the app.* Needs an OAuth client, consent screen and session handling in our code, and leaves the static files public. Rejected.

### 6. Import pipeline

`file bytes -> rows (csv-parse or read-excel-file) -> header mapping -> per-row normalisation and validation -> diff against current inventory -> apply`. The same pipeline runs for preview and apply; preview simply stops before the write. Any row error or duplicate SKU aborts the whole import. The file is sent as the raw request body (limit 5 MB), which avoids a multipart parser.

SKUs missing from a file are generated deterministically as an upper-case slug of brand, model, size, load index and speed rating, so re-uploading a sheet is idempotent.

### 7. Three catalogues, one pipeline

Tyres, alloy wheels and services differ only in their fields, so each is described once and everything else is shared:

- `server/kinds.js` registers each catalogue: its fields, validator, public view, spreadsheet heading aliases, required columns and template row. The import pipeline, the admin routes (`/api/admin/{tyres|alloys|services}/...`) and storage are written against that description.
- `web/shared/search.js` holds a schema per catalogue: its facets, searchable words, suggestion kinds and sort orders. `search` and `suggest` take the catalogue as a parameter.
- The stored document holds three lists (`items` for tyres, kept under its original name, plus `alloys` and `services`). A write replaces one list and carries the other two through unchanged, under the same generation precondition.
- The customer UI and the admin UI each have a small per-catalogue table (filter groups, card and detail renderers; table columns and form fields) and are otherwise generic.

- *Alternative: one "product" list with a type column.* One spreadsheet would then need columns for every kind, and a replace upload of tyres could delete the alloys. Rejected.
- *Alternative: a separate stored object per catalogue.* Three reads per refresh and three versions to reconcile for one catalogue response. Rejected while the whole inventory is well under 1 MB.

Services are a price list, not a booking system: they have no stock, may be free, and may carry a "from" price and a charging unit ("per tyre", "per vehicle"). Alloy fitment is recorded as size, bolt pattern, offset and centre bore; matching wheels to a car model is left to staff, and the detail view says so.

### 8. Price grid as the default view

Tyres and alloy wheels open as a grid: sizes down the side, brands across the top, the cheapest price in each cell. Showroom staff and customers think "what does my size cost from each brand", which a grid answers at a glance and a card list does not. The grid is rendered from the same search result as the cards, so search text and every filter apply to both. The grid's two button rows (rim size and tyre type; wheel size and bolt pattern) are single-choice shortcuts onto the existing facets.

- 37 sizes across one screen do not fit, so rows are sizes (scroll down) and brands are columns (10 fit across a kiosk); choosing a rim size gives at most 8 rows, which fits a 1080p kiosk without scrolling.
- The full filter panel is hidden in grid mode to give the grid the full width; "List" restores it.
- Cells show the cheapest price only, not a range, to keep the grid scannable.

### 9. Assumptions made without confirmation

- Currency and locale default to INR and `en-IN`; both are environment settings.
- Default region is `asia-south1` (Mumbai) for latency. Cloud Storage's always-free 5 GB applies only to `us-east1`, `us-west1` and `us-central1`; in Mumbai the bucket is billed, at well under one cent a month for this data. Deploying with `REGION=us-central1` makes storage strictly free at the cost of roughly 250 ms extra latency on the catalogue refresh, which the customer never waits on.
- Visual identity (dark charcoal with an amber accent) is a placeholder until brand assets are supplied.

### 10. Cold-start trimming

Measured on Cloud Run, a cold start (instance start to listening) took 1.2 to 1.9 s before these changes and 0.96 s after, and the first catalogue call on a new instance a further 250 to 350 ms. The server therefore:

- loads `read-excel-file` and `csv-parse` only when a file is uploaded, and computes the dummy password hash only on first password sign-in (never behind IAP); locally this halves time-to-listening (median 550 ms to 237 ms);
- after listening, loads the inventory and fetches Google's IAP signing keys in the background, so the first requests are answered from memory. With request-based billing Cloud Run only gives an instance CPU while it serves a request, so this helps when a visitor's request triggered the start and does little for instances started by a deploy (observed: a deploy-started warm-up stalled for 46 s and timed out). A request that joins a stalled or failed load therefore retries on its own instead of inheriting the failure.

Not done, by choice: a minimum instance (removes cold starts but has a running cost), replacing Express, and Node's compile cache (both need measurement against the effort).

## Risks / Trade-offs

- [Cold start of 1 to 3 seconds after idle] → The service worker serves the shell and last catalogue immediately; only the background refresh waits.
- [Whole-document writes mean a large upload and a single edit can collide] → Generation preconditions with retry; a collision is retried or reported, never lost.
- [In-memory cache means an instance can serve data up to 30 seconds old after another instance writes] → Accepted; the instance that performed the write updates its own cache immediately, and the admin UI always reads fresh.
- [A kiosk whose Google session ends needs a person to sign in again] → It keeps showing the last prices with a notice; use a dedicated showroom account that stays signed in on that device.
- [Anyone on the allowed list can read all prices] → Intended; the list is short and operator-managed. Internal notes and stock quantities stay admin-only.
- [A kiosk left offline for days shows stale prices] → An "offline, prices may be out of date" notice with the time of the last update; the footer always advises confirming with staff.

## Migration Plan

1. Run locally with file storage and sample data; run the automated tests.
2. Run the container locally to confirm image parity.
3. Run `deploy/deploy.sh` against the Google Cloud project: it enables APIs, creates the bucket (versioned) and the service account, deploys the Cloud Run service behind IAP and grants the listed accounts access.
   Then, once per project, allow users outside the organization in the console (Security > Identity-Aware Proxy).
4. Sign in to the admin area and upload the real inventory.
5. Sign the kiosk browser in to an allowed Google account and point it at `https://<service-url>/?kiosk=1`.

Rollback: redeploy the previous Cloud Run revision (`gcloud run services update-traffic`); restore a previous inventory with `gcloud storage cp gs://<bucket>/inventory.json#<generation> gs://<bucket>/inventory.json`.

## Verification status

- Automated tests, the browser checks and the production container (against a Cloud Storage emulator) pass locally.
- Deployed to `tyrex-tyreguru-dev` (asia-south1). Verified there: every unauthenticated request is redirected to Google sign-in, a request with an ordinary Google identity token is refused by IAP, only the IAP service agent can invoke the service, and the service started in IAP mode with the expected audience. The storage code was exercised against the real bucket, including both precondition failures.
- Not yet verified: a person signing in through IAP in a browser. That first sign-in is also the first time the service checks a real IAP assertion and reads the bucket as its own service account.

## Open Questions

- Should prices be labelled as inclusive of GST and should fitting charges be shown? The footer note is a configuration value (`PRICE_NOTE`) so this needs no code change.
- Custom domain: Firebase Hosting rewrite to Cloud Run is free; a decision is only needed when a domain is chosen.
