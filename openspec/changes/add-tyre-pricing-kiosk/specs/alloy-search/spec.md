## Purpose

Lets a customer browse the alloy wheels the showroom sells, narrow them to the ones that could fit their car, and see what they cost.

## ADDED Requirements

### Requirement: Alloy wheel price grid
The system SHALL show alloy wheels by default as a price grid with wheel sizes (diameter and width) as rows, grouped by diameter, and brands as columns, with the same cell content, highlighting and drill-down as the tyre price grid. Wheel size and bolt pattern (PCD) SHALL be selectable directly above the grid.

#### Scenario: Wheels that fit a bolt pattern
- **WHEN** the customer chooses bolt pattern 5x114.3 and wheel size 17
- **THEN** the grid shows only 17-inch sizes, and each brand cell shows that brand's cheapest 5x114.3 wheel

#### Scenario: One design in a cell
- **WHEN** the customer taps a cell that covers a single design
- **THEN** that wheel's detail view opens directly

### Requirement: Alloy wheel filtering
The system SHALL let a customer narrow alloy wheels by wheel size (diameter), bolt pattern (PCD), brand, finish and wheel width, with the same combination rules and live counts as tyre search: values within one facet are combined with OR, different facets with AND, and each value shows the number of wheels it would yield.

#### Scenario: Size and bolt pattern
- **WHEN** the customer selects wheel size 17 and bolt pattern 5x114.3
- **THEN** the results contain only 17-inch wheels with a 5x114.3 bolt pattern
- **AND** the brand and finish facets list only values available among those wheels

#### Scenario: Unavailable combinations
- **WHEN** the customer selects wheel size 20
- **THEN** bolt patterns that no 20-inch wheel has are not offered

### Requirement: Alloy wheel text search and suggestions
The system SHALL match typed text against alloy brand, design, finish, size, bolt pattern and SKU, and SHALL suggest matching brands, designs, wheel sizes, bolt patterns and finishes, each labelled with its kind and count. Choosing a suggestion SHALL apply it as a filter.

#### Scenario: Typing a bolt pattern
- **WHEN** the customer types "5x114"
- **THEN** "5x114.3" is suggested as a bolt pattern with its wheel count
- **AND** choosing it adds that bolt pattern as a filter

#### Scenario: Mixed words
- **WHEN** the customer types "silver 17"
- **THEN** the results contain only 17-inch wheels with a silver finish

### Requirement: Alloy wheel pricing
The system SHALL show each alloy wheel's selling price per wheel, with list price and percentage saved where the list price is higher. The detail view SHALL show the price for one wheel, a set of four and a set of five, the wheel's fitment details, and a reminder to confirm fitment with staff.

#### Scenario: Set prices
- **WHEN** the customer opens a wheel priced at 9,000
- **THEN** it shows 36,000 for a set of four and 45,000 for a set of five

#### Scenario: Fitment details
- **WHEN** the customer opens a wheel's detail view
- **THEN** it shows the wheel size, width, bolt pattern, offset, centre bore and finish that are recorded for it
- **AND** it advises confirming with staff that the wheel fits the customer's car

### Requirement: Alloy wheel availability, price range and sorting
The system SHALL let a customer limit alloy wheels to a price range and to wheels in stock, and sort them by price ascending (the default), price descending, or brand. Exact stock quantities SHALL NOT be shown.

#### Scenario: In stock only
- **WHEN** the customer turns on "In stock only" on the alloy wheels view
- **THEN** wheels with zero stock are removed from the results

### Requirement: Hidden alloy wheels
The system SHALL NOT show alloy wheels that an administrator has marked inactive anywhere in the customer experience.

#### Scenario: Inactive wheel
- **WHEN** an administrator marks a wheel inactive
- **THEN** it no longer appears in customer results, counts or suggestions
