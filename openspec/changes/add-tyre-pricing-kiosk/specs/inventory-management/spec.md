## Purpose

Lets showroom staff keep the tyre inventory and price list current, in bulk from a spreadsheet or one tyre at a time, without risking a half-applied or corrupted price list.

## ADDED Requirements

### Requirement: Tyre record
Each tyre SHALL have a unique SKU, brand, model, width, rim diameter and selling price, and MAY have profile, load index, speed rating, tyre type, vehicle type, run-flat flag, list price (MRP), stock quantity, active flag and internal notes. The system SHALL record when each tyre was last changed and by whom.

#### Scenario: Minimal record
- **WHEN** a tyre is saved with only SKU, brand, model, width, rim diameter and selling price
- **THEN** it is accepted, with MRP equal to the selling price, stock zero and active set

### Requirement: Alloy wheel record
Each alloy wheel SHALL have a unique SKU, brand, design, wheel size (diameter) and selling price, and MAY have wheel width, bolt pattern (PCD), offset, centre bore, finish, list price (MRP), stock quantity, active flag and internal notes. Bolt patterns SHALL be stored in one canonical form however they are typed.

#### Scenario: Bolt pattern spelling
- **WHEN** wheels are saved with bolt patterns written "5X114.3", "5 x 114.3" and "5-114.3"
- **THEN** all three are stored as "5x114.3" and appear as one value to customers

#### Scenario: Combined size
- **WHEN** an uploaded row gives the size as "17x7.5" or "7.5J x 17"
- **THEN** the wheel is recorded with diameter 17 and width 7.5

### Requirement: Service record
Each service SHALL have a unique SKU, service type, name and price, and MAY have a description, a charging unit, a "from" price flag, a duration in minutes, an active flag and internal notes. A price of zero SHALL be accepted for services.

#### Scenario: Free service
- **WHEN** a service is saved with price 0
- **THEN** it is accepted

#### Scenario: Missing type
- **WHEN** a service is submitted without a service type
- **THEN** it is rejected with a message identifying the service type field

### Requirement: Separate catalogues
Tyres, alloy wheels and services SHALL be managed as three separate catalogues. Every inventory management capability (listing, single-entry editing, batch upload with preview, merge and replace, export and template) SHALL be available for each, and a change to one catalogue SHALL NOT alter the others.

#### Scenario: Replacing services
- **WHEN** an administrator replaces the services catalogue from a file
- **THEN** the tyres and alloy wheels are unchanged

#### Scenario: Upload to the wrong catalogue
- **WHEN** an administrator uploads a tyre sheet while managing alloy wheels
- **THEN** the upload is refused or reported with row errors, and nothing is changed

### Requirement: Validation
The system SHALL reject a tyre whose required fields are missing, whose numeric fields are not numbers within plausible tyre ranges, whose selling price is not greater than zero, or whose MRP is lower than its selling price, and SHALL name each offending field.

#### Scenario: MRP below selling price
- **WHEN** a tyre is submitted with MRP 5,000 and selling price 5,500
- **THEN** it is rejected with a message identifying the MRP field

#### Scenario: Implausible width
- **WHEN** a tyre is submitted with width 2055
- **THEN** it is rejected with a message identifying the width field

### Requirement: Batch upload
The system SHALL let an administrator upload an inventory file in CSV or Excel (.xlsx) format. Column headings SHALL be matched regardless of letter case, spacing and order, and a single "size" column such as "205/55 R16 91V" SHALL be accepted in place of separate size columns.

#### Scenario: Excel file with a size column
- **WHEN** an administrator uploads an .xlsx file whose columns are Brand, Model, Size, MRP and Price
- **THEN** each row is read into a tyre with width, profile, rim, load index and speed rating taken from the size

#### Scenario: Unrecognised file
- **WHEN** an administrator uploads a file that is neither CSV nor .xlsx, or that lacks the required columns
- **THEN** the upload is refused with a message listing the missing columns

### Requirement: Generated SKU
When an uploaded row has no SKU, the system SHALL derive one from brand, model, size, load index and speed rating, so that uploading the same sheet again updates the same tyres.

#### Scenario: Re-uploading a sheet without SKUs
- **WHEN** the same file without a SKU column is uploaded twice in merge mode
- **THEN** the second upload reports every row as unchanged and creates no duplicates

### Requirement: Upload preview
Before any upload changes the inventory, the system SHALL show the administrator how many tyres would be added, updated, left unchanged and removed, and every row that failed validation with its row number and reason.

#### Scenario: Preview
- **WHEN** an administrator selects a file and asks for a preview
- **THEN** the counts and row errors are shown and the inventory is unchanged

### Requirement: Merge and replace modes
The system SHALL offer two upload modes: merge, which adds new SKUs and updates existing ones while leaving unlisted tyres untouched; and replace, which makes the inventory exactly match the file. Replace SHALL require explicit confirmation naming the number of tyres to be removed.

#### Scenario: Merge
- **WHEN** a file with 10 rows is merged into an inventory of 100 tyres, 4 of which share SKUs with the file
- **THEN** the inventory has 106 tyres, 4 updated and 6 added

#### Scenario: Merge with a partial sheet
- **WHEN** a merged file has no tyre type, vehicle, stock or notes columns
- **THEN** existing tyres keep their tyre type, vehicle, stock and notes, and only the columns present in the file are updated

#### Scenario: Replace
- **WHEN** a file with 10 rows replaces an inventory of 100 tyres and the administrator confirms
- **THEN** the inventory has exactly those 10 tyres

### Requirement: All-or-nothing upload
An upload SHALL be applied only when every row is valid and no SKU appears twice in the file. Otherwise no change SHALL be made.

#### Scenario: One bad row
- **WHEN** a file of 500 rows contains one row with a missing price
- **THEN** nothing is changed and the row number and reason are reported

#### Scenario: Duplicate SKU in file
- **WHEN** two rows in a file carry the same SKU
- **THEN** nothing is changed and both row numbers are reported

### Requirement: Single-tyre editing
The system SHALL let an administrator add a tyre, edit any field of an existing tyre except its SKU, and delete a tyre after confirmation.

#### Scenario: Changing a price
- **WHEN** an administrator edits a tyre's selling price and saves
- **THEN** the new price is stored and is the price customers subsequently see

#### Scenario: Adding a duplicate SKU
- **WHEN** an administrator adds a tyre whose SKU already exists
- **THEN** the addition is refused and the existing tyre is unchanged

### Requirement: Inventory listing for administrators
The system SHALL show administrators the whole inventory, including inactive tyres and stock quantities, with text filtering and paging.

#### Scenario: Finding a tyre to edit
- **WHEN** an administrator types part of a SKU, brand, model or size in the admin filter
- **THEN** only matching tyres are listed

### Requirement: Export and template
The system SHALL let an administrator download the current inventory as a CSV file that can be uploaded again unchanged, and a blank template with the expected column headings.

#### Scenario: Round trip
- **WHEN** an administrator exports the inventory and uploads the file in replace mode
- **THEN** the preview reports every tyre as unchanged

### Requirement: Concurrent change safety
When two changes are made at nearly the same time, the system SHALL NOT silently discard either one: each SHALL be applied on top of the other or be refused with a message asking the administrator to retry.

#### Scenario: Simultaneous edits
- **WHEN** two administrators save edits to different tyres at the same moment
- **THEN** both edits are present in the inventory afterwards

### Requirement: Recoverable history
The system SHALL retain previous versions of the inventory so that an erroneous upload can be undone by an operator.

#### Scenario: Bad replace
- **WHEN** an administrator replaces the inventory with the wrong file
- **THEN** the previous inventory version still exists in storage and can be restored
