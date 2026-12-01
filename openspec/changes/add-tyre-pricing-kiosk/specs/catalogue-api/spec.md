## Purpose

Exposes the public tyre catalogue, search and suggestions as a read-only JSON API so that the web interface, the kiosk and any future native mobile app share one source of prices.

## ADDED Requirements

### Requirement: Catalogue download
The API SHALL return the complete public catalogue in one JSON response together with a version identifier, the time of the last change, and the display settings (currency, locale, price note). The response SHALL contain only active tyres.

#### Scenario: Fetching the catalogue
- **WHEN** a client requests the catalogue
- **THEN** it receives every active tyre with its public fields, the catalogue version and the display settings

### Requirement: Conditional requests
The API SHALL support conditional catalogue requests so that a client holding the current version receives a "not modified" response with no body.

#### Scenario: Unchanged catalogue
- **WHEN** a client sends the entity tag it received earlier and the inventory has not changed
- **THEN** the API responds 304 with no body

#### Scenario: Changed catalogue
- **WHEN** the inventory has changed since the client's entity tag was issued
- **THEN** the API responds 200 with the new catalogue and a new entity tag

### Requirement: Server-side search
The API SHALL offer a search operation accepting free text, facet filters, price range, in-stock flag, sort order and paging, and returning the matching tyres, the total count and the facet counts, with the same semantics as the customer interface.

#### Scenario: Filtered search
- **WHEN** a client requests tyres with brand "Michelin" and rim 16
- **THEN** the response lists matching tyres, their total, and counts for every facet

#### Scenario: Invalid parameter
- **WHEN** a client sends a non-numeric price bound or an unknown sort order
- **THEN** the API responds 400 with a message naming the invalid parameter

### Requirement: Suggestion lookup
The API SHALL offer a suggestion operation that returns autocomplete suggestions for a text fragment, each with its kind, value, label and result count.

#### Scenario: Suggesting
- **WHEN** a client requests suggestions for "bri"
- **THEN** the response includes a brand suggestion for "Bridgestone" with a count

### Requirement: Public data boundary
Public API responses SHALL NOT include stock quantities, inactive tyres, internal notes, or who last changed a record. Availability SHALL be expressed only as in stock or not.

#### Scenario: Stock is not disclosed
- **WHEN** a client fetches a tyre with 7 units in stock
- **THEN** the response states that it is in stock and contains no quantity

### Requirement: Health check
The API SHALL expose a health operation that reports whether the service can read its inventory.

#### Scenario: Healthy service
- **WHEN** the health operation is called and the inventory is readable
- **THEN** it responds 200
