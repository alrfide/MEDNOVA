# MEDNOVA Milestone 10 — Commercial Establishment Profiles

## Implemented in the browser prototype
- Create local demo profiles for pharmacies, hospitals, medical centers, clinics, laboratories, and other commercial organizations.
- Store contact, phone, email, commercial registration, tax number, city, address, delivery address, and notes.
- Required-field validation and optional email validation.
- Duplicate phone and commercial-registration detection within local records.
- Search by name, type, phone, registration, and city.
- View full profile detail, toggle active/inactive, and export demo records to CSV.
- Summary counts for total, active, inactive profiles.
- Buyer account has a read-only example establishment profile.

## Storage and limitations
Profiles are stored in browser localStorage under `mednova_demo_customers`. They are not shared between devices/users, are not server-side protected, and are not linked to orders, invoices, or payment ledgers yet. The buyer self-profile is static demonstration data and is not an authenticated tenant profile. CSV export is local browser functionality.

## Files
- `apps/web/src/domain/customers.mjs`: normalization, validation, summary helpers.
- `tests/customers.test.mjs`: Node tests for valid input, required fields, duplicates, email, summary counts.
- `apps/web/src/main.tsx`: customer management UI.
