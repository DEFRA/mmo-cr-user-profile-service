# 6. Temporary staff authentication bypass for Admin UI integration testing

Date: 2026-12-31

## Status

Accepted (temporary — remove once the Admin UI sends real workforce Entra tokens). Ticket: CRAR-561.

## Context

Staff Entra authentication ([ADR 0001](./0001-dual-tenant-entra-jwt-authentication.md)) is implemented in this
service, but the Admin UI integration is not ready. Admin UI integration tests need to exercise every staff
route, including creating staff and test users and assigning roles, without a workforce token and without
first provisioning a staff member with the right roles.

Constraints: external-user (Entra External ID) behaviour must not change; the bypass must be off by default
and must never be activatable in production; DEFRA Secure by Design means a deliberately privileged mode needs
explicit, fail-closed controls and a documented exposure risk.

Alternatives considered:

- A global bypass of the `entra-jwt` strategy. Rejected: it would also open external-user and service routes.
- A per-route `auth: false` evaluated at import (as `AUTH_BYPASS_TOKEN_VERIFICATION` does for two lookup
  routes). Rejected: it also needs a per-route capability bypass and cannot be tested without module reloads.
- Minting a mock staff token or seeding a staff member. Rejected by the ticket: no fabricated identity or role
  claims may be needed to pass authorisation.

## Decision

Add `STAFF_AUTH_BYPASS_ENABLED` (config `auth.staffBypassEnabled`, default `false`). When it is `true` **and**
`ENVIRONMENT` is one of `local`, `dev` or `test`, every staff-only route skips Entra token verification and
staff authorisation and gets full administrator access.

- **Boundary:** staff-only routes are exactly those built with the `entra-staff-jwt` strategy (via the
  `protectedRoute` and `anyStaffRoute` helpers). The boundary is the route definition, so no header, claim,
  query or body field can move a request across it. External-user routes (`entra-jwt`), service-credential
  routes and the existing role-lookup flag are untouched.
- **Strategy:** `entra-staff-jwt` delegates to the existing bearer authentication when the bypass is inactive.
  When active it authenticates without reading the token and issues credentials marked with a private
  `Symbol` that token claims cannot carry.
- **Authorisation:** `requireStaffCapability` recognises those credentials only on the `entra-staff-jwt`
  strategy while the bypass is still active, and sets `request.app.staff` to a fixed principal
  (`staff-auth-bypass`, "Staff auth bypass (integration test)") holding every capability granted by any seeded
  admin role. It is not an authorisation gate; handlers need an actor and capability set to run. Audit entries
  record this principal, so actions taken in this mode are identifiable.
- **Fail closed:** the flag accepts only the exact strings `true` or `false`; any other value stops startup.
  Absent means off. The permitted environments are fixed in code, so configuration cannot widen them. In `prod`
  (or any other environment) a `true` flag is ignored and a startup warning records the refusal.
- **Observability:** startup logs a warning when the bypass is active or refused, and each bypassed request logs
  a warning.

## Consequences

### Positive

- Admin UI integration tests can exercise all staff functionality now.
- With the flag off the previous behaviour is unchanged. Removal is one module, one strategy and one config key.

### Negative / Trade-offs

- While active, any caller who can reach a staff route is a full administrator. Mitigation: environment
  allow-list, off by default, and the requirement that an enabled deployment is network isolated and approved.
  Do not enable it on a publicly reachable or shared environment without explicit approval.
- Audit trails show actions as `staff-auth-bypass` rather than a person.

### Compliance & Governance

- DEFRA Secure by Design; DEFRA security standards (no debug backdoors in production). This is a time-boxed,
  non-production exception: record approval with the service owner before enabling it in `dev` or `test`.
  Raise a formal exception via Delivery Architecture (`delivery.architecture@defra.gov.uk`) if it is ever
  required outside the permitted environments.
