## Purpose

Constrains how the system is run so that it costs close to nothing on Google Cloud at showroom traffic levels and can be fully exercised on a developer machine before it is deployed.

## ADDED Requirements

### Requirement: Scale-to-zero compute
The deployed system SHALL consume no billable compute while it is receiving no requests, and SHALL cap the number of concurrently running instances.

#### Scenario: Showroom closed
- **WHEN** no request arrives overnight
- **THEN** no instance is running and no compute charge accrues

#### Scenario: Traffic spike
- **WHEN** traffic exceeds what the configured maximum number of instances can serve
- **THEN** no additional instances are started beyond the cap

### Requirement: Low-cost storage
The deployed system SHALL keep its data in storage that has no fixed monthly charge and is billed only for bytes stored and operations performed. Reading the catalogue for customers SHALL NOT require a storage read on every request.

#### Scenario: Repeated customer searches
- **WHEN** many customer requests arrive within a short time
- **THEN** storage is consulted at most once per refresh interval per instance

### Requirement: Single deployable unit
The web interface and the API SHALL be served by one deployable unit from one origin, with no separate load balancer, database server or always-on component required, including for sign-in.

#### Scenario: Deploying
- **WHEN** an operator runs the documented deployment command against a Google Cloud project
- **THEN** one service serves the customer interface, the admin interface and the API over HTTPS, behind Google sign-in

### Requirement: No credentials in the image
The source repository and the container image SHALL NOT contain any password, password hash or signing secret used by a deployed instance. A deployment that uses Google sign-in SHALL need no stored secrets at all.

#### Scenario: Inspecting the image
- **WHEN** the container image or repository is inspected
- **THEN** it contains no credential used by a deployed instance

### Requirement: Access managed by the operator
The operator SHALL be able to allow and remove Google accounts, and to change which of them are inventory admins, by re-running the deployment or a single command, without changing code.

#### Scenario: Adding a staff member
- **WHEN** the operator adds an email address to the allowed list and redeploys
- **THEN** that account can sign in and open the finder

#### Scenario: Removing an admin
- **WHEN** the operator removes an email address from the admin list and redeploys
- **THEN** that account can no longer change the inventory

### Requirement: Quick cold start
A newly started instance SHALL accept requests without first loading components that only some requests need, and SHALL load the inventory and any identity-verification keys in the background as soon as it is accepting requests.

#### Scenario: First catalogue request on a new instance
- **WHEN** the first catalogue request reaches an instance that started a moment earlier
- **THEN** it is answered from data loaded during start-up rather than waiting for storage

#### Scenario: Spreadsheet support
- **WHEN** an instance starts
- **THEN** spreadsheet parsing is not loaded until an administrator uploads a file

### Requirement: Local run
The complete system SHALL run on a developer machine with a single command and no Google Cloud account, storing inventory in a local file, and SHALL be loadable with sample data.

#### Scenario: First local start
- **WHEN** a developer installs dependencies and runs the documented start command
- **THEN** the customer and admin interfaces are available on localhost with sample tyres

#### Scenario: Local container
- **WHEN** a developer builds and runs the container image locally
- **THEN** it behaves the same as the deployed service, using local file storage

### Requirement: Automated verification
The repository SHALL include automated tests covering search behaviour, inventory validation and import, authentication and the HTTP API, runnable with a single command without network access.

#### Scenario: Running the tests
- **WHEN** a developer runs the documented test command
- **THEN** all tests run locally and report success or failure

### Requirement: Browser security headers
Responses SHALL carry headers that restrict scripts and styles to the service's own origin, forbid framing by other sites, and disable content-type sniffing.

#### Scenario: Injected script source
- **WHEN** a page from the service attempts to load a script from another origin
- **THEN** the browser blocks it under the content security policy
