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

Plain HTML, CSS and ES modules, no bundler or framework. The UI is two screens; a build step would add a toolchain to maintain with no benefit for the user. A service worker caches the application shell and the last catalogue, which delivers the offline requirement and makes kiosk start-up independent of a cold backend. A web manifest makes it installable on phones. All fonts and assets are local, so a strict `default-src 'self'` content security policy holds.

Kiosk mode is the same page with `?kiosk=1` (optionally `&idle=<seconds>`), which enables idle reset and suppresses selection and context menus. Locking the device to the page is the job of the browser's own kiosk flag (`chromium --kiosk <url>`), documented in the README.

"Mobile apps" is met by the installable responsive web app plus the public JSON API. A store-distributed native app is not built in this change.

### 5. Admin authentication: password accounts and a signed session cookie

Admin accounts are configured as `ADMIN_USERS` (`username:scrypt-hash` pairs) from Secret Manager. Sign-in verifies with scrypt in constant time and issues an HMAC-SHA256 signed cookie carrying username and expiry: `HttpOnly`, `SameSite=Strict`, `Secure` in production, scoped to `/api/admin`, eight-hour lifetime. Sessions are stateless, so they survive scale-to-zero and work across instances. State-changing admin requests must also carry a custom header, which browsers will not send cross-site without a CORS preflight that the service never approves.

Sign-in throttling is per instance and in memory (5 failures per address per 15 minutes). With at most two instances the effective limit is at worst doubled, which is acceptable for scrypt-protected passwords.

- *Alternative: Identity-Aware Proxy.* Requires an external HTTPS load balancer, which has a fixed monthly cost. Rejected.
- *Alternative: Google Sign-In / Firebase Auth with an email allow-list.* Free and arguably better long-term, but needs OAuth consent-screen setup in the owner's Google account before anything can be tested. Deferred; the session layer is isolated in one module so it can be swapped.

In production the service refuses to start without `ADMIN_USERS` and `SESSION_SECRET`. Outside production it falls back to a documented development account and logs a warning.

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

### 8. Assumptions made without confirmation

- Currency and locale default to INR and `en-IN`; both are environment settings.
- Default region is `asia-south1` (Mumbai) for latency. Cloud Storage's always-free 5 GB applies only to `us-east1`, `us-west1` and `us-central1`; in Mumbai the bucket is billed, at well under one cent a month for this data. Deploying with `REGION=us-central1` makes storage strictly free at the cost of roughly 250 ms extra latency on the catalogue refresh, which the customer never waits on.
- Visual identity (dark charcoal with an amber accent) is a placeholder until brand assets are supplied.

## Risks / Trade-offs

- [Cold start of 1 to 3 seconds after idle] → The service worker serves the shell and last catalogue immediately; only the background refresh waits.
- [Whole-document writes mean a large upload and a single edit can collide] → Generation preconditions with retry; a collision is retried or reported, never lost.
- [In-memory cache means an instance can serve data up to 30 seconds old after another instance writes] → Accepted; the instance that performed the write updates its own cache immediately, and the admin UI always reads fresh.
- [Shared admin passwords are weaker than federated sign-in] → scrypt hashes, throttling, eight-hour sessions, secrets in Secret Manager; migration path to Google Sign-In noted above.
- [A kiosk left offline for days shows stale prices] → An "offline, prices may be out of date" notice with the time of the last update; the footer always advises confirming with staff.
- [Public catalogue endpoint lets a competitor download the price list] → Inherent to a public price lookup; stock quantities and internal notes are withheld.

## Migration Plan

1. Run locally with file storage and sample data; run the automated tests.
2. Run the container locally to confirm image parity.
3. Run `deploy/deploy.sh` against the Google Cloud project: it enables APIs, creates the bucket (versioned), the secrets, the service account and the Cloud Run service.
4. Sign in to the admin area and upload the real inventory.
5. Point the kiosk browser at `https://<service-url>/?kiosk=1`.

Rollback: redeploy the previous Cloud Run revision (`gcloud run services update-traffic`); restore a previous inventory with `gcloud storage cp gs://<bucket>/inventory.json#<generation> gs://<bucket>/inventory.json`.

## Verification status

- Automated tests, the browser checks and the production container (against a Cloud Storage emulator) pass locally.
- Not yet verified: the deployment script against a real project, and the storage backend against real Cloud Storage rather than the emulator.

## Open Questions

- Should prices be labelled as inclusive of GST and should fitting charges be shown? The footer note is a configuration value (`PRICE_NOTE`) so this needs no code change.
- Custom domain: Firebase Hosting rewrite to Cloud Run is free; a decision is only needed when a domain is chosen.
