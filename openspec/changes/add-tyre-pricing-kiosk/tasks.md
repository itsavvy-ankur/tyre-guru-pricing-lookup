# Tasks

## 1. Project setup

- [x] 1.1 Create `package.json` (ES modules, Node 22+), install dependencies, and verify `npm ci` succeeds
- [x] 1.2 Add `.gitignore`, `.dockerignore` and `.env.example`, and verify no secrets or local data are tracked by `git status`

## 2. Search engine (tyre-search)

- [x] 2.1 Implement the shared search module (text matching, disjunctive facet counts, size parsing, price and stock filters, sorting) and verify with `test/search.test.js`
- [x] 2.2 Implement suggestions that respect active filters and verify with suggestion cases in `test/search.test.js`

## 3. Inventory domain and storage (inventory-management)

- [x] 3.1 Implement tyre normalisation, validation and deterministic SKU generation, and verify with `test/inventory.test.js`
- [x] 3.2 Implement CSV and XLSX parsing with flexible headers and a combined size column, and verify with `test/import.test.js`
- [x] 3.3 Implement import diffing (merge and replace), all-or-nothing behaviour and CSV export, and verify the export/re-import round trip in `test/import.test.js`
- [x] 3.4 Implement the file store and the repository with cached reads and conflict-retried writes, and verify concurrent edits both persist in `test/store.test.js`
- [x] 3.5 Implement the Cloud Storage store with generation preconditions and verify it against a local storage emulator

## 4. HTTP service (catalogue-api, admin-access)

- [x] 4.1 Implement configuration loading with production start-up checks and verify the missing-secret failure in `test/api.test.js`
- [x] 4.2 Implement password hashing, signed sessions and sign-in throttling, and verify with `test/auth.test.js`
- [x] 4.3 Implement public endpoints (catalogue with ETag, search, suggest, health) and verify the public data boundary in `test/api.test.js`
- [x] 4.4 Implement admin endpoints (session, CRUD, import preview and apply, export, template) and verify 401, CSRF and validation behaviour in `test/api.test.js`
- [x] 4.5 Add security headers and static file serving, and verify the headers in `test/api.test.js`

## 5. Customer interface (tyre-search, kiosk-experience)

- [x] 5.1 Build the tyre finder page (search box with autocomplete, size picker, facet panel, filter chips, result cards, detail view, sorting) and verify each tyre-search scenario in a browser
- [x] 5.2 Add responsive layouts and verify at 360x740, 1080x1920 and 1920x1080 with screenshots
- [x] 5.3 Add kiosk mode with idle reset and verify the reset fires after the configured idle period (`e2e/browser.mjs`)
- [x] 5.4 Add the service worker, manifest and background catalogue refresh, and verify the page loads and searches with the server stopped

## 6. Admin interface (admin-access, inventory-management)

- [x] 6.1 Build sign-in and the inventory table with filtering and paging, and verify sign-in, sign-out and the signed-out view in a browser
- [x] 6.2 Build add, edit and delete dialogs and verify an edited price appears in the customer interface
- [x] 6.3 Build the import dialog with preview, mode selection and replace confirmation, and verify with the sample CSV and an XLSX file

## 7. Hosting

- [x] 7.1 Write the `Dockerfile` and verify the image builds and serves the app locally with file storage
- [x] 7.2 Write `deploy/deploy.sh` (APIs, bucket with versioning, secrets, service account, Cloud Run) and verify it passes `bash -n` and `shellcheck` if available
- [x] 7.3 Write `README.md` covering local run, tests, admin usage, file format, kiosk setup, deployment, costs and rollback, and verify each documented local command runs as written

## 8. Integration

- [x] 8.1 Run the full automated test suite and verify it passes
- [x] 8.2 Run `openspec validate add-tyre-pricing-kiosk --strict` and verify it passes

## 9. Alloy wheels and services

- [x] 9.1 Describe each catalogue once in `server/kinds.js` and make the import pipeline, repository and admin routes generic, and verify the existing tyre tests still pass
- [x] 9.2 Add alloy wheel and service validation, public views and spreadsheet headings, and verify with `test/catalogues.test.js`
- [x] 9.3 Add per-catalogue search schemas (facets, suggestions, sorts) to the shared search module and verify alloy and service search in `test/catalogues.test.js`
- [x] 9.4 Add public search for alloys and services and include all three catalogues in the catalogue response, and verify the public data boundary in `test/catalogues.test.js`
- [x] 9.5 Add catalogue tabs, alloy cards and detail view, and the services list to the customer interface, and verify with the alloy and service checks in `e2e/browser.mjs`
- [x] 9.6 Add catalogue tabs, per-catalogue tables, forms and upload help to the admin interface, and verify add, edit and upload for alloys and services in `e2e/browser.mjs`
- [x] 9.7 Add sample alloy wheels and services and seed all three catalogues, and verify `npm run seed` reports each
- [x] 9.8 Update `README.md` with the alloy and service file formats and verify `openspec validate add-tyre-pricing-kiosk --strict` passes

## 10. Google sign-in (Identity-Aware Proxy)

- [x] 10.1 Verify IAP's signed assertion in the service (signature, issuer, audience, expiry) and verify forged, stale and misdirected assertions are refused in `test/iap.test.js`
- [x] 10.2 Add `AUTH_MODE=iap` with an admin email list, refuse every request without a valid assertion, and verify visitor, non-admin and admin behaviour in `test/iap.test.js`
- [x] 10.3 Make both interfaces handle an expired sign-in (notice, rate-limited self-reload) and the admin page handle a non-admin account, and verify the local browser checks still pass
- [x] 10.4 Rewrite `deploy/deploy.sh` to deploy behind IAP with allowed and admin email lists and no secrets, and verify it passes `shellcheck`
- [x] 10.5 Deploy to `tyrex-tyreguru-dev` and verify unauthenticated requests are redirected to Google sign-in, a non-IAP token is refused, and the service started in IAP mode
- [ ] 10.6 Sign in through IAP in a browser with an allowed Gmail account and verify the finder and admin area load (needs the one-time console step for outside-organization users)

## 11. Price grid

- [x] 11.1 Add a price grid view (sizes as rows, brands as columns, cheapest price per cell, cheapest brand per size highlighted, drill-down to models) as the default for tyres, with a List option, and verify grid shape, highlighting and drill-down in `e2e/browser.mjs`
- [x] 11.2 Enable the same grid for alloy wheels with wheel size and bolt pattern buttons, and verify alloy grid filtering and single-design drill-down in `e2e/browser.mjs`
- [x] 11.3 Fit the grid without scrolling for one rim size on 1920x1080 and 1080x1920 kiosks, keep the size column fixed while brands scroll on phones, and verify each in `e2e/browser.mjs`
- [x] 11.4 Deploy to `tyrex-tyreguru-dev` in `asia-south1` and verify the service starts and still refuses unauthenticated requests

## 12. Load time and cold start

- [x] 12.1 Serve the page shell from the service worker cache at once and refresh it in the background, and verify the page appears in under 1.5 s while the server takes 3 s in `e2e/browser.mjs`
- [x] 12.2 Clear the cached shell before reloading for a new version or an expired sign-in, and verify both reloads reach the server in `e2e/browser.mjs`
- [x] 12.3 Load spreadsheet parsers on first upload and the dummy password hash on first password sign-in, and verify uploads still pass and local start-up time drops
- [x] 12.4 Load the inventory and IAP signing keys in the background after the server starts listening, and verify with `test/warmup.test.js` and `test/iap.test.js`
- [x] 12.5 Add a `modulepreload` hint for the shared search module on the customer and admin pages
- [x] 12.6 Make a request that joins a failed shared inventory load retry on its own, and verify in `test/warmup.test.js`
- [x] 12.7 Deploy to `tyrex-tyreguru-dev` and compare cold-start time with the earlier 1.2 to 1.9 s in the Cloud Run logs

## Workflow follow-up

- Archive this change with `openspec archive add-tyre-pricing-kiosk` after deployment, which creates the main specs under `openspec/specs/`.
