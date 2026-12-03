## Purpose

Lets a customer find tyres that fit their vehicle and see what they cost, by narrowing the catalogue across several dimensions at once or by typing what they know.

## ADDED Requirements

### Requirement: Price grid
The system SHALL show tyres by default as a price grid with tyre sizes as rows and brands as columns. Each cell SHALL show the lowest price among that brand's matching tyres in that size, the number of models, and whether any is in stock, and the cell with the lowest price in each size SHALL be highlighted. The grid SHALL respect every active filter and the typed search.

#### Scenario: Reading a size
- **WHEN** the customer looks at the row for 205/55 R16
- **THEN** each brand column shows the cheapest 205/55 R16 tyre from that brand, a dash where the brand has none, and the cheapest brand in that row is highlighted

#### Scenario: Several models in one cell
- **WHEN** the customer taps a cell that covers two or more models
- **THEN** every model from that brand in that size is listed with its price and set-of-4 price, and choosing one opens its full detail

#### Scenario: Narrowing the grid
- **WHEN** the customer chooses rim size 16 and tyre type Performance, or types "michelin"
- **THEN** only matching sizes remain as rows and only brands with a matching tyre remain as columns

#### Scenario: All sizes
- **WHEN** no rim size is chosen
- **THEN** every size is listed, grouped under a heading for each rim size

#### Scenario: Switching to the list
- **WHEN** the customer chooses "List"
- **THEN** tyres are shown as cards with the full filter panel, and the choice is kept until the customer starts again or the kiosk resets

### Requirement: Faceted filtering
The system SHALL let a customer narrow the catalogue by brand, width, profile (aspect ratio), rim diameter, tyre type, vehicle type, speed rating and run-flat capability. Values selected within one facet SHALL be combined with OR; different facets SHALL be combined with AND.

#### Scenario: Two brands and one rim size
- **WHEN** the customer selects brands "Michelin" and "Bridgestone" and rim diameter 16
- **THEN** the results contain only 16-inch tyres made by Michelin or Bridgestone

#### Scenario: Removing a filter
- **WHEN** the customer removes one active filter
- **THEN** the results widen to reflect the remaining filters without reloading the page

### Requirement: Facet counts
The system SHALL show, next to every facet value, the number of tyres that selecting it would yield given the filters active in the other facets, and SHALL NOT offer values that would yield zero results unless they are already selected.

#### Scenario: Counts follow other facets
- **WHEN** the customer selects rim diameter 17
- **THEN** each brand shows the number of its 17-inch tyres and brands with none are not offered

#### Scenario: Counts within the same facet stay selectable
- **WHEN** the customer has selected brand "Michelin"
- **THEN** other brands still show the counts they would add, so a second brand can be selected

### Requirement: Search by tyre size
The system SHALL let a customer find tyres by size, either by choosing width, profile and rim diameter step by step or by typing the size as printed on a tyre sidewall.

#### Scenario: Step-by-step size
- **WHEN** the customer chooses width 205
- **THEN** only the profiles available with width 205 are offered next, and then only the matching rim diameters

#### Scenario: Typed sidewall size
- **WHEN** the customer types "205/55 R16", "205 55 16" or "2055516"
- **THEN** the results contain exactly the tyres of size 205/55 R16

### Requirement: Free-text search
The system SHALL match typed text against brand, model, size, tyre type, vehicle type and SKU, ignoring letter case, and SHALL require every typed word to match.

#### Scenario: Brand and model fragments
- **WHEN** the customer types "mich pil"
- **THEN** the results contain Michelin tyres whose model includes a word starting with "pil"

#### Scenario: Nothing matches
- **WHEN** the typed text and filters match no tyre
- **THEN** the system states that nothing matches and offers a single action that clears all filters

### Requirement: Autocomplete suggestions
The system SHALL suggest matching brands, sizes, models, tyre types and vehicle types while the customer types, each labelled with its kind and the number of tyres it would yield. Choosing a suggestion SHALL apply it as a filter.

#### Scenario: Suggesting a brand
- **WHEN** the customer types "bri"
- **THEN** "Bridgestone" is suggested as a brand with its tyre count
- **AND** choosing it adds a Bridgestone brand filter and clears the typed text

#### Scenario: Suggestions respect active filters
- **WHEN** rim diameter 15 is already selected and the customer types "2"
- **THEN** only sizes available with a 15-inch rim are suggested

### Requirement: Price presentation
The system SHALL show each tyre's selling price per tyre in the configured currency. Where the list price (MRP) is higher than the selling price, the system SHALL also show the list price and the percentage saved. The tyre detail view SHALL show the price for one, two and four tyres.

#### Scenario: Discounted tyre
- **WHEN** a tyre has MRP 8,000 and selling price 7,200
- **THEN** it shows 7,200 as the price, 8,000 struck through, and "10% off"

#### Scenario: Set price
- **WHEN** the customer opens the detail view of a tyre priced at 7,200
- **THEN** it shows 14,400 for two tyres and 28,800 for four

### Requirement: Price and availability filters
The system SHALL let a customer limit results to a price range and to tyres that are in stock. Exact stock quantities SHALL NOT be shown to customers.

#### Scenario: In stock only
- **WHEN** the customer turns on "In stock only"
- **THEN** tyres with zero stock are removed from the results

#### Scenario: Availability label
- **WHEN** a tyre with zero stock is displayed
- **THEN** it is labelled as available on order, and no quantity is shown for any tyre

### Requirement: Sorting
The system SHALL let a customer sort results by price ascending, price descending, or brand, and SHALL default to price ascending.

#### Scenario: Price high to low
- **WHEN** the customer chooses "Price: high to low"
- **THEN** the most expensive matching tyre is listed first

### Requirement: Hidden tyres
The system SHALL NOT show tyres that an administrator has marked inactive anywhere in the customer experience, including facet counts and suggestions.

#### Scenario: Inactive tyre
- **WHEN** an administrator marks a tyre inactive
- **THEN** it no longer appears in customer results, counts or suggestions
