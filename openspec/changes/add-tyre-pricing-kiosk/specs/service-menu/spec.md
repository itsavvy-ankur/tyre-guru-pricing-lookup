## Purpose

Shows customers the services the showroom offers, such as tyre fitting, puncture repair, wheel alignment and balancing, with what each one costs.

## ADDED Requirements

### Requirement: Service listing
The system SHALL list the showroom's services grouped by service type, each with its name, description, price, what the price is charged per, and roughly how long it takes where recorded.

#### Scenario: Viewing services
- **WHEN** the customer opens the services view
- **THEN** every active service is listed with its type, name, description and price, ordered by service type

#### Scenario: Charging unit
- **WHEN** a service is recorded as 150 "per tyre"
- **THEN** it is shown as 150 with "per tyre" beside the price

### Requirement: Service price presentation
The system SHALL show a service with a price of zero as "Free", and SHALL prefix the price with "From" for services marked as having a starting price.

#### Scenario: Free service
- **WHEN** a service has price 0
- **THEN** it is shown as "Free" rather than as a zero amount

#### Scenario: Starting price
- **WHEN** a service is marked as a "from" price of 1,200
- **THEN** it is shown as "From 1,200"

### Requirement: Finding a service
The system SHALL let a customer narrow services by service type and by typing words that appear in a service's name, type or description, and sort them by service type (the default) or by price.

#### Scenario: Filter by type
- **WHEN** the customer selects the service type "Wheel alignment"
- **THEN** only wheel alignment services are listed

#### Scenario: Typing
- **WHEN** the customer types "punct"
- **THEN** only services whose name, type or description contains a word starting with "punct" are listed

### Requirement: Hidden services
The system SHALL NOT show services that an administrator has marked inactive.

#### Scenario: Inactive service
- **WHEN** an administrator marks a service inactive
- **THEN** it no longer appears in the customer services view
