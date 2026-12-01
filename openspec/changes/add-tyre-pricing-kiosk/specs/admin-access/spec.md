## Purpose

Controls who can reach the system at all and who can change prices: when deployed, everyone signs in with an allowed Google account and only listed admins manage the inventory.

## ADDED Requirements

### Requirement: Google sign-in for the whole deployment
A deployed instance SHALL serve nothing, including the customer finder, to a visitor who has not signed in with a Google account that the operator has allowed. Personal Gmail accounts SHALL be usable as allowed accounts.

#### Scenario: Not signed in
- **WHEN** someone opens any address of the deployed service without being signed in
- **THEN** they are sent to Google sign-in and receive no page or data from the service

#### Scenario: Signed in but not allowed
- **WHEN** someone signs in with a Google account that is not on the allowed list
- **THEN** access is refused and no page or data from the service is returned

#### Scenario: Allowed Gmail account
- **WHEN** someone signs in with an allowed @gmail.com account
- **THEN** the finder opens

### Requirement: Inventory admin list
Among signed-in visitors, only accounts on a separate admin list SHALL be able to read internal inventory data or change the inventory. Other allowed accounts, such as the one a kiosk is signed in to, SHALL be limited to the customer finder.

#### Scenario: Kiosk account opens the admin page
- **WHEN** an allowed account that is not an admin opens the admin page
- **THEN** it is told that the account is not an inventory admin and is shown no inventory data

#### Scenario: Non-admin calls an admin operation
- **WHEN** an allowed account that is not an admin calls any admin operation
- **THEN** the system responds 403 and the inventory is unchanged

#### Scenario: Admin
- **WHEN** an account on the admin list opens the admin page
- **THEN** the inventory screen is shown without a separate password

### Requirement: Verified identity
The service SHALL establish who a visitor is only from identity information that is cryptographically signed by the sign-in layer for this specific service, and SHALL refuse requests whose identity is missing, unsigned, expired, altered, or issued for another service.

#### Scenario: Forged identity header
- **WHEN** a request reaches the service carrying an unsigned or altered claim to be an admin
- **THEN** the request is refused with 401

#### Scenario: Sign-in layer bypassed
- **WHEN** the service is reached without passing through the sign-in layer
- **THEN** every request is refused, including requests for the customer finder

### Requirement: Changes are attributed
Every inventory change SHALL be recorded against the Google account that made it.

#### Scenario: Editing a price
- **WHEN** an admin changes a price
- **THEN** the entry records that admin's email address and the time

### Requirement: Cross-site request protection
State-changing admin requests SHALL be rejected when they do not originate from the admin interface.

#### Scenario: Cross-site request
- **WHEN** another website causes an admin's browser to submit a state-changing request
- **THEN** the request is refused and the inventory is unchanged

### Requirement: Password sign-in for local use
When run outside a deployment, the system SHALL offer username and password sign-in to the admin area, with passwords held only as salted slow hashes, identical responses for unknown users and wrong passwords, refusal after five failed attempts from one address within fifteen minutes, and sessions that expire after eight hours in a cookie that page scripts cannot read. The customer finder SHALL be open in this mode.

#### Scenario: Local sign-in
- **WHEN** a developer signs in to the local admin area with the development account
- **THEN** the inventory screen is shown

#### Scenario: Wrong credentials
- **WHEN** an unknown username or a wrong password is submitted
- **THEN** the system responds with the same generic failure in both cases

#### Scenario: Brute force
- **WHEN** five failed sign-ins arrive from one address within fifteen minutes
- **THEN** further attempts from that address are refused until the period has passed

#### Scenario: Tampered session
- **WHEN** a request presents a session cookie whose contents were altered
- **THEN** the request is refused with 401

### Requirement: No insecure defaults in deployment
A deployed instance SHALL refuse to start unless its sign-in settings are complete: with Google sign-in, the identity of the service and at least one admin account; with password sign-in, admin accounts and a session signing secret. Built-in development credentials SHALL be available only when running locally.

#### Scenario: Missing admin list
- **WHEN** the service starts with Google sign-in and no admin accounts configured
- **THEN** it exits with an error naming the missing setting

#### Scenario: Missing configuration with password sign-in
- **WHEN** the service starts in production mode with password sign-in and no admin accounts configured
- **THEN** it exits with an error naming the missing setting
