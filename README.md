# mmo-cr-user-profile-service

Core delivery platform Node.js Backend Template.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Local development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Testing](#testing)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Update dependencies](#update-dependencies)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [API endpoints](#api-endpoints)
- [Development helpers](#development-helpers)
  - [MongoDB Locks](#mongodb-locks)
  - [Proxy](#proxy)
- [Docker](#docker)
  - [Development image](#development-image)
  - [Production image](#production-image)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Requirements

### Node.js

Please install [Node.js](http://nodejs.org/) `>= v24` and [npm](https://nodejs.org/) `>= v11`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd mmo-cr-user-profile-service
nvm use
```

## Local development

### Setup

Install application dependencies:

```bash
npm install
```

### Environment variables

Copy `.env.example` to `.env` (git-ignored; loaded by `npm run dev`) and replace the placeholder Entra values. The file lists every setting from `src/config.js` with its default. Authentication fails closed until `ENTRA_USER_ID_CLAIM` and the tenant settings are set, and `INITIAL_SERVICE_MANAGERS` is needed to bootstrap the first administrator.

### Git hooks

Install git hooks (optional)

```bash
npm run git:hooks
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

### Testing

To test the application run:

```bash
npm run test
```

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json).
To view them in your command line run:

```bash
npm run
```

### Update dependencies

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## API endpoints

| Endpoint                                       | Description                                                                                   |
| :--------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| `GET: /health`                                 | Health                                                                                        |
| `GET: /example    `                            | Example API (remove as needed)                                                                |
| `GET: /example/<id>`                           | Example API (remove as needed)                                                                |
| `POST: /identity/token-claims`                 | Mock User Profile Service — Entra token-claims enrichment (unauthenticated, development mock) |
| `GET: /users/<entraObjectId>/roles`            | User roles from the stored user's `userVessels` (valid JWT required)                          |
| `GET: /roles-definitions/services/<serviceId>` | Mock User Profile Service — role-to-capability definitions (valid JWT required, dev mock)     |
| `POST/GET: /v1/staff`                          | Staff provisioning (staff token with `user-profile.staff.manage`)                             |
| `GET: /v1/staff/<id>`                          | Retrieve a staff member (`user-profile.staff.manage`)                                         |
| `PUT: /v1/staff/<id>/roles`                    | Replace a staff member's roles (`user-profile.staff.manage`)                                  |
| `POST: /v1/staff/<id>/deactivation`            | Deactivate / reactivate (`.../reactivation`) staff (`user-profile.staff.manage`)              |

See [docs/mock-user-profile-service.md](./docs/mock-user-profile-service.md) for the full mock contract,
request/response examples and security limitations.

## Authentication (Microsoft Entra)

The role-lookup endpoints require a valid bearer JWT (signature, algorithm, exact issuer, exact audience,
`exp`, `nbf`). Two tenants are supported: Entra External ID (`kind: user`) and the workforce tenant
(`kind: staff`). The principal kind is derived from the verified tenant, never from token claims.
See [ADR 0001](docs/adr/0001-dual-tenant-entra-jwt-authentication.md).

| Variable                                  | Purpose                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| `ENTRA_USER_ISSUER`                       | External ID issuer (falls back to deprecated `ENTRA_ISSUER`)             |
| `ENTRA_USER_AUDIENCE`                     | External ID audience (falls back to deprecated `ENTRA_AUDIENCE`)         |
| `ENTRA_USER_OIDC_METADATA_URL`            | External ID OIDC discovery URL (falls back to `ENTRA_OIDC_METADATA_URL`) |
| `ENTRA_STAFF_ISSUER`                      | Workforce issuer; all three staff values together, or none (staff off)   |
| `ENTRA_STAFF_AUDIENCE`                    | Workforce audience accepted by this service                              |
| `ENTRA_STAFF_OIDC_METADATA_URL`           | Workforce OIDC discovery URL                                             |
| `ENTRA_ALLOWED_ALGORITHMS`                | Shared algorithm allow-list, default `RS256`                             |
| `ENTRA_USER_ID_CLAIM`                     | Stable subject claim (for example `oid`); authentication fails if unset  |
| `ENTRA_REQUEST_TIMEOUT_MS`                | Metadata/JWKS timeout, default `2000`                                    |
| `ENTRA_METADATA_REFRESH_INTERVAL_SECONDS` | Per-tenant metadata refresh, default `3600`                              |
| `ENTRA_MINIMUM_REFRESH_INTERVAL_SECONDS`  | Minimum per-tenant refresh interval, default `60`                        |

Startup fails for partial staff configuration or when both tenants share an issuer. Incomplete user
configuration never authenticates (fail closed). `POST /identity/token-claims` and `/health` remain anonymous.

### Temporary staff authentication bypass (integration testing only)

`STAFF_AUTH_BYPASS_ENABLED` (default `false`; must be exactly `true` or `false`, anything else stops startup)
lets Admin UI integration tests call every staff-only route without a token. It is **only** honoured when
`ENVIRONMENT` is `local`, `dev` or `test`; in `prod` and every other environment it is ignored and a startup
warning records the refusal. When active, staff-only routes (those using the `entra-staff-jwt` strategy) skip
Entra token verification and staff authorisation and run as the fixed principal `staff-auth-bypass`, which holds
every staff capability. External-user routes, service-credential routes and `/health` are unaffected. Audit
entries are attributed to `staff-auth-bypass`. Only enable it in an approved, network-isolated deployment; every
caller that can reach the service is then a full administrator. See
[ADR 0006](docs/adr/0006-temporary-staff-auth-bypass.md). Remove it once the Admin UI sends real tokens.

## Staff, admin roles and capabilities

Staff are provisioned **locally** (collection `staff`); Entra groups and token role claims never grant
capabilities. Eight admin roles and their capability mapping (PRD section 4) are stored in `admin-roles`
and inserted at startup only if missing, so operator changes are preserved. A staff member's capabilities
are the deduplicated union of their roles. Errors on `/v1` use `{ "error": { "code", "message", "details" } }`.

Runbook: set `INITIAL_SERVICE_MANAGERS='[{"email":"a@example.org","displayName":"A Person"}]'` to provision
the first Service Manager(s) idempotently at startup (no manual database edits). On first sign-in the
record is linked to the token subject id by email (`email` or `preferred_username` claim). Business
operations append events (for example `STAFF_PROVISIONED`) to `audit-events`.

### Staff identity and role lookup

- `GET /v1/staff/me` (any active provisioned staff) returns `{ id, displayName, email, roles, capabilities }`.
  Unprovisioned callers get 403 `STAFF_NOT_PROVISIONED`; deactivated get 403 `STAFF_DEACTIVATED`.
- `GET /v1/admin-roles` (any staff) lists roles; `capabilities` are included only for holders of
  `user-profile.staff.manage`.
- `GET /users/{id}/roles` no longer resolves staff subjects; staff identifiers return an empty role list.

## Users (admin API)

Staff-only (`kind: staff`) endpoints, capability-checked against locally stored roles:

| Endpoint                   | Capability                                                   |
| -------------------------- | ------------------------------------------------------------ |
| `POST /v1/users`           | `users.manage` or `users.create`                             |
| `GET /v1/users`            | `users.read`                                                 |
| `GET /v1/users/{userId}`   | `users.read` (`ETag` carries `version`)                      |
| `PATCH /v1/users/{userId}` | `users.manage`; requires `If-Match` (428 missing, 412 stale) |

- Validation errors are 422 listing every field (`details: [{ field, code, message }]`); duplicate email (case-insensitive, including deactivated users) is 409 `ALREADY_IN_USE`.
- `GET /v1/users` supports `s`, `status`, `assistedDigital`, `administration`, `ids` (max 100, ignores other filters), `notLinkedToVesselId`, `view=lookup`, `page`, `pageSize` (max 100, default 10) and `sort` (`fullName`, `createdAt`, `status`, `-` prefix). Deactivated users are excluded unless `s` is non-empty or `status=deactivated`.
- Callers without `users.read-contact-details` never receive `email`, `telephone` or the invitation recipient (returned `null` with `contactDetailsRestricted: true`) and search by name only. Responses containing contact details are `Cache-Control: no-store`.
- Deactivated users cannot be amended (409 `USER_DEACTIVATED`).
- `userVessels` (optional on create and `PATCH`; max 100) is an array of `{ id, legacyId, role }` strings, all required and no other keys. Users without it remain valid; the property is omitted from responses when absent.
- `GET /users/{id}/roles` matches `{id}` to the user's `id` and returns `roles` as `<userVessels.id>--<userVessels.role>` (sorted), plus `principalId`, `kind: "user"`, `displayName`, `status`, `capabilities: []` and `vesselLinks: [{ vesselId, role }]` derived from `userVessels`. Unknown users, users without `userVessels` and deactivated users get `roles: []`. `/identity/token-claims` still uses the mock JSON.
- FDST "limited" amendment/deactivation is not defined in the PRD (R-4.5), so callers holding only `amend-limited` / `deactivate-limited` get 403 `ROLE_NOT_PERMITTED` until the permitted fields and conditions are agreed.
- User numbers come from an atomic counter (`counters` collection). Search uses an escaped, bounded `contains` match over normalised name, email and telephone fields; revisit with a text/n-gram index if volumes require it.

### User lifecycle and invitations

| Endpoint                                     | Capability / caller                                         |
| -------------------------------------------- | ----------------------------------------------------------- |
| `POST /v1/users/{userId}/deactivation`       | `users.deactivate` (`deactivate-limited` alone gets 403)    |
| `POST /v1/users/{userId}/reactivation`       | `users.deactivate`; restores the previous status            |
| `POST /v1/users/{userId}/invitations`        | `users.manage`; resends, superseding any pending invitation |
| `POST /v1/users/{userId}/invitations/revoke` | `users.manage`; idempotent                                  |
| `POST /v1/invitations/accept`                | End-user (`kind: user`) token; body `{ "token": "..." }`    |

- Creating a user with an email issues an invitation. Only the SHA-256 hash of the token is stored (`invitations` collection); see ADR 0002.
- Acceptance links the token's subject to the user (409 `IDENTITY_ALREADY_LINKED` if already used); unknown token 404, used/revoked/superseded 410 `INVITATION_NOT_USABLE`, past expiry 410 `INVITATION_EXPIRED`.
- A send failure never fails the request: the invitation is recorded `failed` and the account status is unchanged.
- Config: `INVITATION_EXPIRY_DAYS` (default 7) and `INVITATION_NOTIFIER` (`none` fails closed, recording `failed`; `log` logs a generic line only). No email provider is integrated yet.

## Vessel links

| Endpoint                           | Capability                                                             |
| ---------------------------------- | ---------------------------------------------------------------------- |
| `POST /v1/vessel-links`            | `vessel-links.manage`, or `manage-skipper` for `Skipper (Master)` only |
| `GET /v1/vessel-links`             | `users.read`; requires `userId` or `vesselId`; sorted by `linkedAt`    |
| `DELETE /v1/vessel-links/{linkId}` | Same rules as create; hard delete, history kept in the audit log       |

- Body `{ userId, vesselId, role }`, role `Owner (Nominee)` or `Skipper (Master)`; one link per user and vessel (409 `LINK_ALREADY_EXISTS`); unknown vessel 422 `UNKNOWN_VESSEL`; inactive 422 `VESSEL_INACTIVE`; deactivated user 409 `USER_DEACTIVATED`; a restricted caller gets 403 `ROLE_NOT_PERMITTED`.
- Links are not used by `GET /users/{id}/roles` (see `userVessels`). Removing a link never touches catch records.
- Vessels are validated through an injectable Reference Data client (`server.app.referenceDataClient`). The HTTP contract and credential are not yet approved, so the default fails closed with 503 `REFERENCE_DATA_UNAVAILABLE` and links cannot be created in a live environment until an adapter is provided.

## Audit log and history

| Endpoint                             | Caller / capability                                   |
| ------------------------------------ | ----------------------------------------------------- |
| `POST /v1/audit-events`              | Service credential only (`user-profile.audit.write`)  |
| `GET /v1/audit-events`               | Staff `user-profile.audit.read`                       |
| `GET /v1/users/{userId}/history`     | Staff `users.read` (default page size 10)             |
| `GET /v1/vessels/{vesselId}/history` | Staff `user-profile.audit.read` (default page size 5) |

- **Service credentials** are Entra client-credentials (app-only) tokens from the staff tenant whose application id (`azp`/`appid`) is listed in `ENTRA_SERVICE_ALLOWED_APP_IDS` (comma-separated). They are classified `kind: service`, never inherit staff capabilities, and cannot call staff routes. Empty disables service access.
- Ingestion accepts one event or `{ "events": [...] }` (max 500). Responses are `202` (all accepted, including duplicates) or `207` with per-event `results` (`accepted`, `duplicate`, `rejected` with `INVALID_EVENT` or `OCCURRED_AT_IN_FUTURE`). Events are idempotent on `eventId` (unique index, upsert with `$setOnInsert`); `subjectUser` is enriched with `userNumber` and `displayName` from the user store. `details` is limited to 4 KB and rejected if keys look like contact details or secrets.
- Query: `s`, `from`/`to` (`YYYY-MM-DD`, whole days in Europe/London, inclusive; malformed gives 400 `INVALID_DATE`), `performedBy`, repeatable `recordType` (`user`, `vessel`, `trip`; `service` events only when unfiltered), `page`, `pageSize` (default 10, max 100). Sorted by `occurredAt` descending then ingestion order. `s` is an escaped, case-insensitive `contains` scan; revisit with a search index if volumes need it.
- Events are append-only: the API exposes no update or delete. This service writes its own events in the central schema after the business change; a failed audit write fails the operation. See ADR 0003 for the transactionality caveat.
- `AUDIT_RETENTION_YEARS` (default 7, to be confirmed) is informational; the application never deletes events.

### Operations: database role

The application's database user must only have `insert` and `find` on `audit-events` (and `createIndex`/`collMod` at deploy time only). A restricted role example is in `compose/mongo/20-audit-role.js`; production grants are managed by the platform team and must be verified before go-live (PRD AC-8.3).

## Notes

| Endpoint         | Capability                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `GET /v1/notes`  | `notes.read` (plus `users.read` for `subjectType=user`); newest first, default `pageSize` 50 |
| `POST /v1/notes` | `notes.write`; optional `Idempotency-Key` header                                             |

- Query/body: `subjectType` (`user` or `vessel`), `subjectId`, and for POST `text` (trimmed, 1-2,000 characters, plain text stored inert; consumers must output-encode). Empty gives 422 `{ field: "text", code: "REQUIRED", message: "Enter a note" }`.
- Notes are immutable (no edit/delete) and allowed on deactivated users. Vessels are validated through the Reference Data port (422 `UNKNOWN_VESSEL`); unknown users are 404.
- `Idempotency-Key` is scoped to the author: a repeat of the same request returns the original note (`200`, no new note or audit event); reuse with a different request is 409 `IDEMPOTENCY_KEY_REUSED`.
- Each note emits `NOTE_ADDED` (the audit event carries the note id, never the text). Trip notes belong to the Catch Recording Service.

## Service notice

A single global message shown on the public service pages.

| Endpoint                       | Access                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/service-notice`       | Anonymous. `{ message, updatedAt }` (both `null` when none). `Cache-Control: public, max-age=60` and an `ETag`; `If-None-Match` returns `304` |
| `GET /v1/service-notice/admin` | `service-notice.write`; adds `updatedBy { displayName, role }`                                                                                |
| `PUT /v1/service-notice`       | `service-notice.write`; `{ message }` trimmed, 1-500 characters (422 `REQUIRED` / `TOO_LONG`)                                                 |
| `DELETE /v1/service-notice`    | `service-notice.write`; clears the message (204)                                                                                              |

Only the Service Manager role holds `service-notice.write`. Messages are plain text; consumers must output-encode. Updates and clears are audited (`SERVICE_NOTICE_UPDATED`, `SERVICE_NOTICE_CLEARED`, record type `service`).

## Assisted access

Helpline and operations staff open the Catch Recording client as a user for a limited time (PRD U-10).

| Endpoint                                  | Access                                                                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /v1/users/{userId}/assisted-access` | `assisted-access.create`; `201 { grantId, expiresAt, user, launchUrl }`; `409 USER_DEACTIVATED`; `503` if no launch URL is configured                                                |
| `GET /v1/assisted-access/{grantId}`       | Service credential only (allow-listed app). `{ grantId, status: active\|expired\|revoked, staff, user, expiresAt }`; cacheable until `expiresAt` or 60 s, `no-store` when not active |
| `DELETE /v1/assisted-access/{grantId}`    | The staff member who created the grant, or a Service Manager; `204`, idempotent                                                                                                      |

- A staff member holds one active grant per user; a new request revokes the previous one (concurrent requests leave one active grant, the loser gets `409 ASSISTED_ACCESS_CONFLICT`).
- A grant only identifies the staff member and the user. It carries no capabilities and never confers staff capabilities on the user; a deactivated user's grants are reported as `revoked`.
- `ASSISTED_ACCESS_STARTED` / `ASSISTED_ACCESS_ENDED` are audited against the user record with the staff member as actor.
- Configuration: `ASSISTED_ACCESS_LAUNCH_URL` (Catch Recording client address; `grantId` is added as a query parameter) and `ASSISTED_ACCESS_LIFETIME_MINUTES` (default 60, maximum 240). Grants are kept for 30 days after expiry (TTL index).
- The grant-validation contract is taken from the PRD; the Catch Recording Service must be updated to call `GET /v1/assisted-access/{grantId}` with its service credential.

## Development helpers

### MongoDB Locks

If you require a write lock for Mongo you can acquire it via `server.locker` or `request.locker`:

```javascript
async function doStuff(server) {
  const lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  try {
    // do stuff
  } finally {
    await lock.free()
  }
}
```

Keep it small and atomic.

You may use **using** for the lock resource management.
Note test coverage reports do not like that syntax.

```javascript
async function doStuff(server) {
  await using lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  // do stuff

  // lock automatically released
}
```

Helper methods are also available in `/src/helpers/mongo-lock.js`.

### Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the proxy environment variables when deployed.

Node.js 24 uses these variables to route outbound HTTP(S) requests through the proxy:

NODE_USE_ENV_PROXY=1
HTTPS_PROXY=...
NO_PROXY=...

No additional proxy configuration is required in the service.

## Logging

Significant functions log through `src/common/helpers/logging/trace-log.js` (`logInfo`, `logWarn`, `logDebug`,
`logError`), which writes bracketed messages `[JOURNEY][REFERENCE][ENTITY][JS_FUNCTION][MESSAGE][extra...]`, for example:

```js
logInfo({
  journey: 'PROFILE',
  entity: 'ACCOUNT',
  fn: 'amendUser',
  message: 'SUCCESS',
  data: { version: 3 }
})
// [PROFILE][ACCOUNT][amendUser][SUCCESS][{"version":3}]
```

This service holds personal data: only outcomes, counts, versions, status codes and durations are logged. Never log
names, emails, phone numbers, addresses, user/subject ids, role or vessel ids, request bodies, tokens or Mongo
filters/updates. See [ADR 0004](docs/adr/0004-structured-traceable-log-message-format.md).

The log structure `[JOURNEY][REFERENCE][ENTITY][JS_FUNCTION]` reaches OpenSearch exactly as written, and everything
after it is masked for personal data first:

- **Structure tokens** must not contain words the CDP log pipeline masks: `user`, `USER`, `username`, `name`, `Name`,
  `NAME` (and surname/firstname/lastname), `address`, `street`, `postcode`, `pass` or `password`. Where a function name
  contains one, log a clear alias instead (for example `credential` for `password`, `account` for `user`).
  `src/common/helpers/logging/log-structure.cdp.test.js` fails the build if a token would be masked.
- **MESSAGE and data** (and `error.message` / `error.stack` in `logError`) have email addresses, UK phone numbers,
  postcodes, National Insurance numbers, bearer tokens/JWTs, URI credentials and MongoDB duplicate-key values masked
  by `pii-mask.js`, then go through the CDP pipeline as they are. CDP may mask further words there; that is expected.
- Expected client errors (4xx Boom) are logged by `logFailure` as a warning with only the status code and API error
  code; server errors and unexpected errors are logged as errors.

## Docker

Build:

```bash
docker build --no-cache --tag mmo-cr-user-profile-service .
```

Run:

```bash
docker run -e PORT=3001 -p 3001:3001 mmo-cr-user-profile-service
```

### Docker Compose

A local environment with:

- Floci for AWS services (S3, SQS, SNS etc)
- Redis
- MongoDB
- This service.
- A commented out frontend example.

```bash
docker compose up --build -d
```

Mock AWS resources can be created when Floci starts up by editing the scripts in `./compose/floci/start.d/`.
MongoDB records can also be created when Mongo starts by editing the scripts in `./compose/mongo/`.

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

Instructions for setting up SonarCloud can be found in [sonar-project.properties](./sonar-project.properties)

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
