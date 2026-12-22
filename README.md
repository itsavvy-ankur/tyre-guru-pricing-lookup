# Tyrex by TyreGuru: tyre, alloy and service pricing lookup

A touch-friendly finder for tyres, alloy wheels and tyre services on the showroom kiosk, customers' phones and desktop browsers, with an
admin area for maintaining the price list. When deployed, everything sits behind Google sign-in and
only the Google accounts you list can open it. Built to run on Google Cloud for close
to nothing, and to run identically on a laptop.

- **Customers** see tyres as a price grid: sizes down the side, brands across the top, the cheapest
  price in each cell. Tap a price for every model; tap **List** for cards with the full filters
  (brand, size, tyre type, vehicle, price and more, with autocomplete and live facet counts).
- **Alloy wheels** have the same price grid, narrowed by wheel size and bolt pattern (PCD), and a
  list view filtered by brand, finish and width, with per-wheel and set prices.
- **Services** such as tyre fitting, puncture repair, wheel alignment and balancing are listed with
  their prices, filterable by service type.
- **Staff** upload each catalogue as CSV or Excel, preview exactly what will change, and edit
  individual entries.
- **One container** serves the UI and the API on Cloud Run, behind Identity-Aware Proxy. The inventory
  is one JSON object in Cloud Storage.

Requirements, design decisions and the task list are in [`openspec/`](openspec/changes/add-tyre-pricing-kiosk/).

## Run it locally

Needs Node.js 22 or newer. No Google Cloud account required.

```sh
npm ci
npm run seed     # loads sample tyres, alloy wheels and services into .data/inventory.json
npm start        # http://localhost:8080
```

| Page | Address |
| --- | --- |
| Finder (tyres, alloys, services) | http://localhost:8080/ |
| Kiosk mode | http://localhost:8080/?kiosk=1 |
| Admin | http://localhost:8080/admin/ (local sign-in: `admin` / `tyrex-admin`) |

The sample data (235 tyres, 115 alloy wheels, 16 services) uses real tyre lines and wheel brands, but
the **wheel designs, every price and every stock level are invented**; replace them through the admin
upload. `npm run seed -- --force` restores the sample data at any time.

Locally the finder is open and the admin area uses that development password, so nothing needs a
Google account. The deployed service works differently: see [Sign-in](#sign-in).

### Tests

```sh
npm test
```

75 tests covering search, validation, import, storage, authentication and the HTTP API for all three
catalogues. They need no
network. One of them exercises the Cloud Storage backend and is skipped unless an emulator is running:

```sh
docker run -d --rm --name fake-gcs -p 4443:4443 fsouza/fake-gcs-server -scheme http -public-host localhost:4443
STORAGE_EMULATOR_HOST=http://localhost:4443 npm test
docker rm -f fake-gcs
```

Browser checks (95 assertions across desktop, phone, portrait kiosk, offline and admin) are separate
because they download a browser. See the header of [`e2e/browser.mjs`](e2e/browser.mjs).

### Run the production container locally

```sh
docker build -t tyre-pricing-lookup .
docker run --rm -p 8080:8080 -e NODE_ENV=development -v "$PWD/.data:/app/.data" tyre-pricing-lookup
```

`NODE_ENV=development` enables the development sign-in. Without it the container expects production
settings: either the Google sign-in settings the deploy script supplies, or `ADMIN_USERS` and
`SESSION_SECRET` for password sign-in.

## Using the admin area

The admin area has a tab for each catalogue: **Tyres**, **Alloy wheels** and **Services**. Each is
uploaded, exported and edited on its own, and changing one never touches the others. A catalogue with
no entries is simply not offered to customers.

**Upload file** accepts CSV or Excel `.xlsx` (first sheet). Column headings are matched ignoring case,
spaces and order, and common alternatives are understood. **Download a template** in the upload dialog
gives a correctly headed file for the catalogue you are on.

### Tyres

| Field | Accepted headings | Notes |
| --- | --- | --- |
| Brand (required) | brand, make, manufacturer | |
| Model (required) | model, pattern, tread, product, name | |
| Size (required) | size, tyre size | e.g. `205/55 R16 91V`; fills width, profile, rim, load index and speed rating |
| ...or separately | width, profile / aspect ratio, rim / rim size / diameter, load index, speed rating | Explicit columns win over the size column |
| Price (required) | price, selling price, offer price, our price, sale price | `₹`, `Rs.` and thousands commas are ignored |
| MRP | mrp, list price | Defaults to the price; may not be lower than it |
| SKU | sku, code, item code, product code, part no | Generated from brand, model and size when blank |
| Tyre type | type, tyre type, category | e.g. Touring, Performance, All-Terrain |
| Vehicle | vehicle type, vehicle, segment | e.g. Hatchback, Sedan, SUV |
| Run-flat | run flat, rft | yes / no |
| Stock | stock, qty, quantity | Customers only ever see "In stock" or "On order" |
| Shown | active, status | `no` or `inactive` hides the tyre from customers |
| Notes | notes, remarks, comments | Internal only |

### Alloy wheels

| Field | Accepted headings | Notes |
| --- | --- | --- |
| Brand (required) | brand, make, manufacturer | |
| Design (required) | model, design, style, name | |
| Size (required) | size, wheel size | e.g. `17x7.5` or `7.5J x 17`; fills diameter and width |
| ...or separately | diameter / dia / inch / rim, width / wheel width | Diameter 10 to 26 inches; width optional |
| Bolt pattern | pcd, bolt pattern | `5x114.3`; `5X114.3`, `5 x 114.3` and `5-114.3` are stored the same way |
| Offset | offset, et | Millimetres, e.g. `40` or `ET40` |
| Centre bore | centre bore, center bore, cb | Millimetres |
| Finish | finish, colour, color | e.g. Gloss Black |
| Price (required), MRP, SKU, Stock, Shown, Notes | as for tyres | |

Customers are reminded to confirm fitment with staff; the system does not match wheels to car models.

### Services

| Field | Accepted headings | Notes |
| --- | --- | --- |
| Service type (required) | category, service type, type, group | e.g. Wheel alignment; becomes the filter customers see |
| Name (required) | name, service, title | |
| Price (required) | price, charges, rate | `0` is shown to customers as "Free" |
| Description | description, details | Shown to customers |
| Unit | unit, per | e.g. `per tyre`, `per vehicle` |
| From price | price from, from | `yes` shows the price as "From ₹..." |
| Duration | duration, minutes, mins, time | Shown as "About 30 min" |
| SKU, Shown, Notes | as for tyres | Services have no stock |

### How uploads behave

Every upload is previewed first: how many entries would be added, updated, left alone and removed, plus
every problem row with its row number. **An upload is applied only if every row is valid.**

- **Merge** adds and updates the entries in the file and leaves the rest alone. It only touches the columns
  the file has, so a sheet with just SKU, brand, model, size and price updates prices without disturbing
  stock, tyre type or notes.
- **Replace** makes that catalogue exactly match the file, and asks you to confirm the number removed.

**Export CSV** downloads the current catalogue in a form you can edit and upload again.

Customers' screens pick up changes within about two minutes without anyone touching them.

## Kiosk setup

Sign the kiosk's browser in to a Google account that is on the allowed list (a dedicated showroom
account is best, and it does not need to be an admin). Then open the finder with `?kiosk=1`. That
turns on:

- automatic reset to the tyre finder, with every filter cleared, after 90 seconds without a touch
  (change with `&idle=120`),
- larger text and controls, no text selection, no context menu, no links out of the app,
- self-reload when a new version is deployed and nobody is using the screen.

Locking the device to the page is the browser's job. With Chrome or Chromium:

```sh
chromium --kiosk --noerrdialogs --disable-pinch --overscroll-history-navigation=0 \
  "https://YOUR-SERVICE-URL/?kiosk=1"
```

After the first visit the page opens straight from the device's own copy, even while the server is
waking up, and fetches newer prices and any new version in the background.

Do not use incognito or guest mode: the kiosk needs to stay signed in to its Google account, and it
keeps the last price list in browser storage so it can start and keep working when the network is down.
If its Google sign-in ever lapses it keeps showing the last prices with a notice and tries to renew by
itself; if that needs a password, someone has to sign it in again. When it is offline it says so and shows the time of
the prices it has.

On phones the same address works in any browser, for allowed accounts, and can be added to the home
screen as an app.

## Deploy to Google Cloud

Prerequisites: a Google Cloud project with billing enabled and the `gcloud` CLI signed in
(`gcloud auth login`) as an owner of the project.

```sh
PROJECT_ID=your-project-id \
IAP_USERS=kiosk.showroom@gmail.com,staff.member@gmail.com \
ADMIN_EMAILS=owner@gmail.com \
./deploy/deploy.sh
```

Both lists default to the account running the script. The script is safe to re-run; run it again to
ship a new version or to change who has access. It:

1. enables the Cloud Run, Cloud Build, Artifact Registry, Identity-Aware Proxy and Cloud Storage APIs,
2. creates a private, versioned bucket for the inventory (20 old versions kept),
3. creates a service account that can touch only that bucket,
4. builds the container and deploys it to Cloud Run behind Identity-Aware Proxy (scale to zero, at most
   2 instances, 256 MiB, no public access),
5. grants each listed account access through IAP,
6. prints the addresses for the finder, the kiosk and the admin area.

On a brand-new project the first build can be refused while permissions settle; the script waits and
retries. The deployed inventory starts empty: sign in to the admin area and upload a file for each
catalogue you want to offer.

### Sign-in

Nothing is served to anyone who has not signed in with an allowed Google account, not even the finder.

| List | Who | Can do |
| --- | --- | --- |
| `IAP_USERS` | Staff, and the account the kiosk is signed in to | Open the finder |
| `ADMIN_EMAILS` | Owners and whoever maintains prices | Open the finder and manage the inventory |

Admins are given finder access automatically, so they only need to be in `ADMIN_EMAILS`. There are no
passwords to manage: Google handles sign-in, and each change records the email of the admin who made it.

**One-time console step for Gmail accounts.** Accounts outside the project's organization (which
includes every `@gmail.com` address) are only let through when IAP uses a custom OAuth client, and
Google only lets you create one in the console. Until it is done, listed Gmail accounts see Google's
"You don't have access" page. The deploy script checks for the client and prints these steps if it is
missing:

1. In the Google Cloud console open **Cloud Run**, select the service, open **Security**, and under
   **IAP** click **Edit policy**, then **Configure in IAP**.
2. If asked, **Configure consent screen** with audience **External**. If the consent screen already
   exists as Internal, switch it under **Google Auth Platform > Audience > Make external**.
3. Choose **Custom OAuth**, click **Auto generate credentials**, then **Save**.
4. Under **Google Auth Platform > Audience**, either **Publish app** or add every allowed Gmail address
   as a **test user**. While the app is in Testing, only test users can sign in.

To confirm it took effect:

```sh
gcloud iap settings get --resource-type cloud-run --service tyre-pricing-lookup --region asia-south1 \
  --format 'value(accessSettings.oauthSettings.clientId)'      # prints a client ID once configured
```

To add or remove someone later, re-run the script with the new lists, or for a single account:

```sh
gcloud iap web add-iam-policy-binding --resource-type cloud-run --service tyre-pricing-lookup \
  --region asia-south1 --member user:someone@gmail.com --role roles/iap.httpsResourceAccessor
gcloud iap web remove-iam-policy-binding --resource-type cloud-run --service tyre-pricing-lookup \
  --region asia-south1 --member user:someone@gmail.com --role roles/iap.httpsResourceAccessor
```

Re-running the script adds accounts but never removes them; use the second command to take someone
off. Changing who is an admin always means re-running the script with a new `ADMIN_EMAILS`.

The service also checks Google's signed proof of identity on every request itself, so if the sign-in
layer were ever switched off by mistake the service would refuse everything rather than become public.

### What it costs

| Resource | Use | Always-free allowance |
| --- | --- | --- |
| Cloud Run | Scales to zero. A catalogue request takes a few milliseconds of CPU. | 2 million requests, 180,000 vCPU-seconds and 360,000 GiB-seconds a month |
| Identity-Aware Proxy | Google sign-in in front of the service | No charge when enabled directly on Cloud Run |
| Cloud Storage | One object of well under 1 MB, plus 20 old versions | 5 GB a month, but only in `us-east1`, `us-west1` and `us-central1` |
| Artifact Registry | 3 images of roughly 60 MB compressed | 0.5 GB |
| Cloud Build | A two-minute build per deploy | 2,500 build-minutes a month |

At showroom traffic this stays inside the free allowances. The one exception is the bucket when
deployed to the default region, Mumbai (`asia-south1`), where storage is not in the free tier: that is
a fraction of a cent a month for this much data. Use `REGION=us-central1` to make it strictly free in
exchange for a slower background price refresh (customers never wait on it).

Free allowances and prices change. Check the [Cloud Run](https://cloud.google.com/run/pricing) and
[Cloud Storage](https://cloud.google.com/storage/pricing) pricing pages, and set a
[budget alert](https://cloud.google.com/billing/docs/how-to/budgets) of a few dollars on the project.

### Undoing a bad upload

Every change creates a new version of the inventory object; the previous 20 are kept.

```sh
gcloud storage ls -a gs://YOUR-BUCKET/inventory.json                     # list versions
gcloud storage cp "gs://YOUR-BUCKET/inventory.json#GENERATION" gs://YOUR-BUCKET/inventory.json
```

Locally, the same history is in `.data/backups/`.

### Rolling back a release

```sh
gcloud run revisions list --service tyre-pricing-lookup --region asia-south1
gcloud run services update-traffic tyre-pricing-lookup --region asia-south1 --to-revisions REVISION=100
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | Listening port |
| `STORAGE` | `file` | `file` or `gcs` |
| `DATA_FILE` | `.data/inventory.json` | Inventory file when `STORAGE=file` |
| `GCS_BUCKET` | | Bucket when `STORAGE=gcs` |
| `GCS_ACCESS_TOKEN` | | Only for using a real bucket from a laptop: `$(gcloud auth print-access-token)` |
| `AUTH_MODE` | `password` | `password` (local) or `iap` (deployed, behind Identity-Aware Proxy) |
| `IAP_AUDIENCE` | | With `iap`: `/projects/NUMBER/locations/REGION/services/NAME`, set by the deploy script |
| `ADMIN_EMAILS` | | With `iap`: comma-separated emails of inventory admins |
| `ADMIN_USERS` | development account | With `password`: `username:hash` pairs from `npm run hash-password`; required in production |
| `SESSION_SECRET` | development value | With `password`: 32+ random characters; required in production |
| `CURRENCY`, `LOCALE` | `INR`, `en-IN` | Price formatting |
| `SHOWROOM_NAME` | `Tyrex by TyreGuru` | Page title |
| `PRICE_NOTE` | "Prices are per tyre. Please confirm..." | Footer note, e.g. to say whether GST and fitting are included |

## API for other clients

The same catalogue is available to a native mobile app or any other client. All responses are JSON.
On the deployed service these sit behind Google sign-in like everything else, so a client must
authenticate through Identity-Aware Proxy.

| Operation | Purpose |
| --- | --- |
| `GET /api/catalogue` | Whole public catalogue (`items` = tyres, `alloys`, `services`) with display settings. Supports `If-None-Match`. |
| `GET /api/tyres?q=&brand=&width=&aspect=&rim=&type=&vehicleType=&speedRating=&priceMin=&priceMax=&inStock=&runFlat=&sort=&page=&pageSize=` | Search with facet counts. Repeat a parameter or use commas for several values. |
| `GET /api/alloys?q=&diameter=&pcd=&brand=&finish=&width=&priceMin=&priceMax=&inStock=&sort=&page=&pageSize=` | Alloy wheel search with facet counts. |
| `GET /api/services?q=&category=&sort=` | Services, optionally filtered by type. |
| `GET /api/suggest?q=&kind=tyre\|alloy\|service` | Autocomplete suggestions; accepts the same filters. |
| `GET /api/health` | Health check |

Stock quantities, hidden entries and internal notes are never returned by these operations.

## Project layout

```
server/            HTTP app, catalogue definitions, validation, import, storage, authentication
web/               Customer UI (no build step), service worker, manifest
web/shared/        Search engine used by both the browser and the server
web/admin/         Admin UI
data/              Sample tyres, alloy wheels and services
scripts/           seed, hash-password, sample and icon generators
test/              Automated tests (npm test)
e2e/               Browser checks (optional)
deploy/            Google Cloud deployment script
openspec/          Requirements, design and tasks
```

## Not included yet

- Matching alloy wheels or tyres to a car by registration or model. Fitment is confirmed by staff.
- Service booking, ordering, payments and customer accounts.
- A public, no-sign-in finder for customers' own phones. The deployment is private by choice; a
  separate public service from the same image is the way to add one.
- A custom domain. The service is reachable on its `run.app` address; Firebase Hosting can front it for free.
