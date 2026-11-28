# Milestone 26 — Authentication & Security Domain Foundations

Implemented a domain-only foundation for staff/buyer identity and session security:
- User creation checks required identifiers, normalized username/email uniqueness, and role membership.
- Password-policy validator requires 12+ characters, lowercase, uppercase, number, and symbol. It validates policy only; it does not store or hash passwords.
- Account enable/disable status workflow requires a reason for disabling and tracks status history. Disabling indicates that active sessions should be revoked.
- Login eligibility checks active status and recent failed-attempt lockout windows.
- Auth-attempt record helper avoids storing raw passwords; IP is represented only as optional caller-provided tag.
- Session creation, expiry, idle timeout, revocation and role validation.
- Role authorization helper uses the existing permission matrix and denies unknown actions.
- Safe user view strips common credential/secret fields.

## Production caveat
These are pure helpers, not a deployed authentication service. Production must enforce checks on the server and implement password hashing (Argon2id/bcrypt), HTTPS, secure HttpOnly/SameSite cookies, CSRF protection, database-backed sessions and lockout state, session rotation, MFA where appropriate, and audit logging. Never rely on client-side role checks or store passwords in browser storage.
