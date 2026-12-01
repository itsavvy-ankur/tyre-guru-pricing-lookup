## Purpose

Protects inventory administration so that only authorised showroom staff can view internal stock data or change prices.

## ADDED Requirements

### Requirement: Authenticated admin area
Every admin operation that reads or changes inventory SHALL require an authenticated admin session. Unauthenticated requests SHALL be refused without revealing inventory data.

#### Scenario: No session
- **WHEN** a request without a valid session calls any inventory admin operation
- **THEN** the system responds 401 and returns no inventory data

#### Scenario: Opening the admin page signed out
- **WHEN** a signed-out person opens the admin page
- **THEN** only a sign-in form is shown

### Requirement: Sign-in with username and password
The system SHALL sign an administrator in with a username and password checked against configured admin accounts. Passwords SHALL be stored only as salted, slow hashes. A failed sign-in SHALL NOT reveal whether the username exists.

#### Scenario: Correct credentials
- **WHEN** an administrator submits a valid username and password
- **THEN** a session is established and the inventory screen is shown

#### Scenario: Wrong credentials
- **WHEN** an unknown username or a wrong password is submitted
- **THEN** the system responds with the same generic failure in both cases

### Requirement: Sign-in throttling
The system SHALL limit repeated failed sign-in attempts from one network address, refusing further attempts for a cooling-off period after five failures within fifteen minutes.

#### Scenario: Brute force
- **WHEN** five failed sign-ins arrive from one address within fifteen minutes
- **THEN** further attempts from that address are refused with a "too many attempts" response until the period has passed

### Requirement: Session protection
Admin sessions SHALL expire after eight hours, SHALL be held in a cookie that page scripts cannot read and that is not sent on cross-site requests, and SHALL be transmitted only over HTTPS when deployed. State-changing admin requests SHALL be rejected when they do not originate from the admin interface.

#### Scenario: Expired session
- **WHEN** an administrator acts more than eight hours after signing in
- **THEN** the request is refused with 401 and the sign-in form is shown

#### Scenario: Cross-site request
- **WHEN** another website causes the administrator's browser to submit a state-changing request
- **THEN** the request is refused and the inventory is unchanged

#### Scenario: Tampered session
- **WHEN** a request presents a session cookie whose contents were altered
- **THEN** the request is refused with 401

### Requirement: Sign-out
The system SHALL let an administrator end their session explicitly.

#### Scenario: Signing out
- **WHEN** an administrator signs out
- **THEN** subsequent admin requests from that browser are refused until they sign in again

### Requirement: No insecure defaults in deployment
A deployed instance SHALL refuse to start when admin accounts or the session signing secret are not configured. Built-in development credentials SHALL be available only when running locally.

#### Scenario: Missing configuration in production
- **WHEN** the service starts in production mode without admin accounts configured
- **THEN** it exits with an error naming the missing setting
