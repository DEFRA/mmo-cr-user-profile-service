# 4. Structured traceable log message format

Date: 2026-12-16

## Status

Accepted

## Context

Support and operations need to trace a request through the service from logs alone. Free-form messages are
inconsistent and hard to search. This service holds personal data, so logging must be consistent and
conservative. The same pattern was adopted by the Catch Recording Service
(DEFRA/mmo-cr-catch-recording-service#37).

## Decision

Significant code logs through one utility, `src/common/helpers/logging/trace-log.js` (`logInfo`, `logWarn`,
`logDebug`, `logError`), producing bracketed messages:

`[JOURNEY][REFERENCE][ENTITY][JS_FUNCTION][MESSAGE][extra...]`

For example `[USER-PROFILE][USER][amendUser][SUCCESS][{"version":3}]`. `REFERENCE` is omitted when none is known;
this service logs no business reference. Brackets and line breaks in values are stripped (prevents log forging);
objects are written as JSON.

**Tokens are free-form literal strings**, written as file-local constants or inline and chosen per function
(upper-kebab-case recommended). There is no shared token registry.

**When to log:** significant functions (I/O, state changes, auth/access decisions) log `SUCCESS` at the end of the
`try` and `FAILURE` in the `catch` (via `logError`), then rethrow the same error. Levels: info for state changes and
lifecycle, debug for reads, warn for expected denials, error for unexpected failures.

**Only safe metadata is logged:** outcome, counts, version, status code, duration.

**Never log:** tokens, Authorization headers, names, emails, phone numbers, addresses, user ids, subject/oid ids,
role ids (which contain vessel ids), vessel ids, profile bodies, Mongo filters or update documents. MongoDB driver
error messages (which can embed duplicate-key values) are redacted by `logError`; only the error name and code are kept.

**Security events:** authentication and authorisation events (`plugins/auth.js`, `serviceAuthorisation.js`,
`staffAuthorisation.js`) log only an allow-listed reason code, token-failure category, capability name and status code.
Validation failures (`failAction`) log only the error type and issue count, never the Joi message.

## Consequences

### Positive

- Consistent, searchable logs from one small utility, with PII kept out by construction.

### Negative / Trade-offs

- Logs carry no per-user identifier, so tracing one user's activity relies on request tracing ids rather than the
  message body.

### Compliance & Governance

- Aligned with the security instructions (no PII or secrets in logs). None — fully compliant.

See [ADR 0005](./0005-cdp-safe-log-messages.md) for how messages are kept safe from CDP log obfuscation and how
personal data is redacted from errors.
