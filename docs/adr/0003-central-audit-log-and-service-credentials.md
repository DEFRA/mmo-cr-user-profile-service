# 3. Central audit log and service credentials

Date: 2026-12-14

## Status

Accepted

## Context

PRD U-8 requires a central, append-only audit log with service-credential-only ingestion. The repository had no
service-credential mechanism, and local and test MongoDB is standalone (no multi-document transactions).

## Decision

- Service callers authenticate with Entra client-credentials tokens from the existing staff tenant (`idtyp: app`)
  whose application id is allow-listed in `ENTRA_SERVICE_ALLOWED_APP_IDS`. They resolve to `kind: service` and hold
  only service-only capabilities (`user-profile.audit.write`); staff routes reject them and service routes reject staff.
- Events are stored in the PRD event schema, idempotent on a unique `eventId`. This service writes its own events
  with the same writer after the business change. An audit failure fails the operation.
- Immutability is provided by the absence of any update/delete API plus a restricted database role (documented, with
  a local init script).

## Consequences

- Business change and audit event are not atomic: a crash between them can leave a change without an event.
  Accepted risk; move to a replica set and a transaction (or outbox) when the platform topology is confirmed.
- Per-app capabilities are not configurable: every allow-listed app can ingest events. Split the allow-list if a
  finer scope is needed.
- Production database role grants cannot be enforced from this repository.
