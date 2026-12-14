# 1. Dual-tenant Entra JWT authentication

Date: 2026-12-14

## Status

Accepted

## Context

The Web Administration Portal PRD (CRAR-468, section 3) requires the service to accept access tokens from
Microsoft Entra External ID (end users) and the Entra ID workforce tenant (staff). The service was an
unauthenticated mock. JWT cryptography must not be hand-rolled.

## Decision

Validate bearer tokens with `jose` (approved for CRAR-468 Step 02) in a Hapi `entra-jwt` strategy.

- The unverified `iss` only selects the configured tenant (exact match); unknown issuer gives 401.
- Verification uses only the selected tenant's issuer, audience, algorithm allow-list, `exp`/`nbf` and its own
  OIDC metadata and JWKS cache. Tenants never share keys.
- `kind` (`user` or `staff`) comes from the verified tenant; the stable subject comes from `ENTRA_USER_ID_CLAIM`.
  Token role/group claims never grant capabilities.
- Fail closed: partial staff configuration or equal issuers stop startup; incomplete user configuration never
  authenticates. Tokens are never logged; only a failure category is logged.
- The existing role-definitions and user-roles lookups require a valid JWT only (PRD F-A.6).

## Consequences

### Positive

- Maintained library, isolated tenants, no privilege escalation through claims.

### Negative / Trade-offs

- Existing lookup consumers must now send a valid bearer token (a breaking change to the previously anonymous mock;
  `/identity/token-claims` stays anonymous).
- The service-credential mechanism referenced by the PRD does not exist in this repository and is not added here.

### Compliance & Governance

- DEFRA security standards, OWASP ASVS. None — fully compliant.
