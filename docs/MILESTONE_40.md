# MEDNOVA Milestone 40 — Authentication Security Foundation

Adds reusable authentication primitives: strict password policy (12–128 chars, upper/lower/digit/special), scrypt salted password hashes, constant-time hash verification, SHA-256 session-token fingerprints, login eligibility based on status/lockout, and safe user projection that excludes credential fields.

Migration `004_auth_hardening.sql` adds failed login counter and lockout timestamp, plus indexes. Migration runner updated to include it.

## Verification and limitations
Unit tests verify policy, hashing, verification, lockout eligibility, and credential redaction. This is a foundation, not a complete production authentication system: login/logout routes, session persistence/revocation enforcement, admin user-management routes, MFA, and live database migration validation remain to be integrated/tested.
