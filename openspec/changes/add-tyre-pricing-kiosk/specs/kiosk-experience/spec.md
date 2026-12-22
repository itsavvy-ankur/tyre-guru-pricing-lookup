## Purpose

Defines how the customer interface behaves on the showroom kiosk, on desktop browsers and on phones, so one interface serves every client and an unattended kiosk always returns to a usable state.

## ADDED Requirements

### Requirement: Responsive layout
The customer interface SHALL be usable without horizontal scrolling on viewports from 320 CSS pixels wide up to large landscape and portrait kiosk displays, adapting the filter panel and result grid to the space available.

#### Scenario: Phone
- **WHEN** the interface is opened on a 360-pixel-wide phone
- **THEN** results are shown in a single column and filters open in a full-screen panel

#### Scenario: Landscape kiosk
- **WHEN** the interface is opened on a 1920x1080 display
- **THEN** filters stay visible beside a multi-column result grid

### Requirement: Switching between catalogues
The customer interface SHALL let a customer switch between tyres, alloy wheels and services with one touch, SHALL keep each catalogue's search and filters while the customer looks at another, and SHALL NOT offer a catalogue that has no entries.

#### Scenario: Looking at alloys and coming back
- **WHEN** a customer filters tyres to one brand, opens alloy wheels, then returns to tyres
- **THEN** the tyre brand filter is still applied

#### Scenario: Nothing uploaded for a catalogue
- **WHEN** the showroom has uploaded tyres but no alloy wheels or services
- **THEN** only the tyre finder is shown, with no catalogue switcher

### Requirement: Touch operation
Every interactive control in the customer interface SHALL be operable by touch alone and SHALL present a touch target of at least 44 by 44 CSS pixels.

#### Scenario: Selecting a filter by touch
- **WHEN** a customer taps a facet value on a touch screen
- **THEN** the filter is applied without requiring hover, right-click or a keyboard

### Requirement: Kiosk mode
The system SHALL provide a kiosk mode, enabled through the address used to open the interface, in which the interface offers no links that leave the tyre finder and suppresses text selection and context menus.

#### Scenario: Opening in kiosk mode
- **WHEN** the interface is opened with the kiosk parameter
- **THEN** no link to the admin area or to any external site is present

### Requirement: Idle reset
In kiosk mode the system SHALL return to its initial state after a period without customer interaction: the tyre finder in its default price grid, with typed text, filters, sort order and view choice cleared in every catalogue and any detail view closed. The period SHALL default to 90 seconds and SHALL be configurable.

#### Scenario: Customer walks away
- **WHEN** a customer leaves filters applied and nobody touches the kiosk for the idle period
- **THEN** the interface shows the full tyre price grid with no filters and the search box empty

#### Scenario: Continued use
- **WHEN** a customer keeps interacting with the kiosk
- **THEN** the interface is not reset

### Requirement: Fresh prices without attendance
The customer interface SHALL pick up inventory changes made by administrators without anyone reloading the page, within five minutes of the change.

#### Scenario: Price changed during the day
- **WHEN** an administrator changes a tyre's price while the kiosk is running
- **THEN** the kiosk shows the new price within five minutes with no manual action

### Requirement: Fast start for returning visitors
On a device that has opened it before, the customer interface SHALL appear and be searchable without waiting for the server, using the copy and catalogue it already has, and SHALL fetch any newer version and prices in the background.

#### Scenario: Server asleep
- **WHEN** a returning visitor opens the interface while the server is still starting
- **THEN** the interface appears within about a second from the device's copy and prices refresh once the server responds

#### Scenario: New version deployed
- **WHEN** a new version is deployed and an idle kiosk notices it
- **THEN** the kiosk reloads from the server, not from its stored copy, and runs the new version

#### Scenario: Sign-in expired
- **WHEN** the visitor's sign-in has expired
- **THEN** the next page load, automatic or by hand, goes to the server so that the visitor passes through sign-in again

### Requirement: Offline tolerance
After it has loaded once, the customer interface SHALL keep working from the most recently received catalogue when the network or the service is unavailable, and SHALL indicate that prices may be out of date.

#### Scenario: Network drops
- **WHEN** the kiosk loses its connection after loading the catalogue
- **THEN** search, filtering and pricing continue to work and an "offline" notice is shown

#### Scenario: Restart while offline
- **WHEN** the kiosk browser is restarted without a connection
- **THEN** the interface opens and shows the last catalogue it received

### Requirement: Sign-in expiry
When the visitor's Google sign-in expires while the interface is open, the interface SHALL keep working from the catalogue it has, SHALL say that sign-in has expired, and SHALL renew the sign-in by itself when nobody is using it, without looping if renewal fails.

#### Scenario: Kiosk sign-in lapses overnight
- **WHEN** the kiosk's sign-in expires while it is idle and the Google account is still signed in to the browser
- **THEN** the kiosk reloads itself, sign-in is renewed without anyone touching it, and prices refresh again

#### Scenario: Renewal needs a person
- **WHEN** sign-in cannot be renewed without someone entering a password
- **THEN** the interface keeps showing the last prices with a notice, and tries again no more often than every five minutes

### Requirement: Installable on phones
The customer interface SHALL be installable to a phone or tablet home screen and SHALL open full-screen when launched from there.

#### Scenario: Add to home screen
- **WHEN** a customer adds the interface to their phone's home screen and launches it
- **THEN** it opens without browser chrome and shows the tyre finder

### Requirement: Accessibility
The customer interface SHALL be operable with a keyboard, SHALL expose names and states of controls to assistive technology, and SHALL keep text contrast at or above WCAG 2.1 AA.

#### Scenario: Keyboard autocomplete
- **WHEN** a user types in the search box and presses the down arrow and Enter
- **THEN** the highlighted suggestion is applied as a filter
