# Changelog

## Unreleased

- hardened production-like Docker images and edge proxy configuration;
- added immutable release preflight and documented drain/rollback procedure;
- added configuration-only and opt-in full MongoDB backup/restore scripts with
  isolated restore verification;
- made the `auth_sessions.expiresAt` TTL index upgrade-safe for databases that
  were created before TTL was enabled;
- documented V1 operational runbooks and the bounded in-memory queue loss
  window.

This work is not a production release until the owner-provisioned staging,
HTTPS, secret-store, notification, browser E2E, and approval gates are signed
off in `docs/PROJECT_COMPLETION_CHECKLIST.md`.
