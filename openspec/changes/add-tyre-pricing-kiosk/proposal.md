# Proposal: Tyre pricing lookup kiosk for Tyrex by TyreGuru

## Why

Customers walking into the Tyrex by TyreGuru showroom have no self-service way to find out which tyres fit their car and what they cost; every enquiry needs a staff member and a spreadsheet. A touch-friendly lookup on the showroom kiosk (and on customers' own phones) lets them explore the range across brands, sizes and tyre types, while staff keep the price list current without a developer.

## What Changes

- Add a customer-facing tyre finder: faceted search across brand, size (width / profile / rim), tyre type, vehicle type, speed rating, run-flat, price and availability, with autocomplete and per-tyre and set pricing.
- Add an alloy wheel finder alongside it: filter by wheel size, bolt pattern (PCD), brand and finish, with per-wheel and set pricing.
- Add a services menu: tyre fitting, puncture repair, wheel alignment, balancing and similar, each with its price.
- Add a kiosk mode for the showroom screen: large touch targets, automatic reset after inactivity, no way to navigate out of the app, and continued operation through short network outages.
- Add one responsive, installable web UI that serves kiosk screens, desktop browsers and phones, plus a public JSON API so a native mobile app can use the same catalogue.
- Add a password-protected admin area where staff upload tyres, alloy wheels and services as CSV or Excel files (validated and previewed before they are applied) and add, edit or remove individual entries.
- Add a hosting setup for Google Cloud that scales to zero and stays within always-free quotas at showroom traffic levels, and that runs identically on a laptop for testing before deployment.

Out of scope for this change: matching alloy wheels to a specific car model, service booking, online ordering or payment, customer accounts, vehicle registration lookup, and multi-branch inventories.

## Capabilities

### New Capabilities

- `tyre-search`: Faceted tyre search with autocomplete, sorting and price presentation for customers.
- `alloy-search`: Faceted alloy wheel search with autocomplete and per-wheel and set pricing.
- `service-menu`: The list of showroom services with prices that customers can browse and filter.
- `kiosk-experience`: Behaviour of the customer UI across kiosk screens, browsers and phones, including kiosk mode, idle reset and offline tolerance.
- `catalogue-api`: Public read-only API that exposes the three catalogues, search and suggestions to any client.
- `admin-access`: Authentication and session protection for the admin area.
- `inventory-management`: Batch upload, single-item editing, export and safety guarantees for the tyre, alloy wheel and service catalogues.
- `hosting`: Deployment, cost and local-run constraints for the system.

### Modified Capabilities

None. This is the first change in the repository.

## Impact

- New Node.js service (HTTP API plus static web UI) packaged as one container.
- New Google Cloud resources: one Cloud Run service, one Cloud Storage bucket, two Secret Manager secrets, one Artifact Registry repository.
- New runtime dependencies: `express`, `compression`, `csv-parse`, `read-excel-file`. Cloud Storage is reached through its JSON API directly, with no SDK.
- Staff process change: the price list is maintained through the admin area instead of being shared as a spreadsheet.
