# Milestone 15 — Audit log foundation

## Added
- Local audit-entry helper with timestamps, generated IDs, actor/role, action, entity, entity ID, and bounded details.
- Sensitive-key redaction for fields such as password, token, secret, authorization, card, bank, proof, and credential.
- Newest-first append with a maximum of 500 entries.
- Search, summary counts, and CSV export helpers.
- Admin audit workspace and local storage integration for UI notification/toast events.

## Limitations
- This is a device-local demo log, not a server-side immutable audit trail.
- UI toast events are recorded; not every domain mutation is directly instrumented yet.
- Browser storage can be edited or cleared by the device owner and is not tamper-resistant.
- Production needs authenticated actor identity, server-side event capture, access controls, durable storage, and append-only protections.
