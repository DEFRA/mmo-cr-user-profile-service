# 2. Invitation tokens and notifier port

Date: 2026-12-14

## Status

Accepted

## Context

Admin-created users must be invited and then link their Entra External ID identity (CRAR-468, Step 06). No
email provider is approved yet.

## Decision

- Tokens are 32 random bytes (base64url). Only the SHA-256 hash is stored; the plain token is passed once to the notifier.
- Invitations have a status (pending, superseded, failed, revoked, accepted) and an expiry (`INVITATION_EXPIRY_DAYS`).
- Acceptance claims the invitation atomically, then links the identity guarded by `status: invited` and no identity.
- Delivery goes through an injectable notifier port (`server.app.invitationNotifier`). The default `none` fails closed
  and records the invitation as `failed`; `log` logs a generic line without recipient or token.

## Consequences

- Invitations are not delivered until a provider adapter is approved and configured.
- Audit writes are not transactional with state changes.
