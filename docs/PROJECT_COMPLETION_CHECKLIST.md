# Centralized Log Monitoring System — Master Completion Checklist

Last prepared: 2026-08-23

## 1. Purpose

This document is the master list of work required to take the **Centralized Log Monitoring System** from its current implementation state to a complete, production-ready V1, with a clearly separated optional V2 architecture-evolution path.

It is derived from the canonical specifications:

1. `00_PROJECT_CONTEXT.md`
2. `01_PRODUCT_REQUIREMENTS.md`
3. `02_SYSTEM_ARCHITECTURE.md`
4. `03_DOMAIN_AND_FLOWS.md`
5. `04_DATABASE.md`
6. `05_API.md`
7. `06_CODEBASE_GUIDE.md`
8. `07_DEVELOPMENT_AND_TESTING.md`
9. `08_DEPLOYMENT_AND_OPERATIONS.md`
10. `09_ROADMAP_AND_DECISIONS.md`

The current implementation report states that Phases 3–8 are substantially implemented, including bulk persistence, retention, search, analytics, live tail, alerts, and notification adapters. Because the canonical roadmap still describes some of these as planned work, the first required action is an implementation-to-documentation audit.

---

## 2. Definition of “Complete”

### 2.1 V1 complete

V1 is complete when the system can be deployed and operated as a secure single-instance modular monolith with:

- management authentication and project-scoped authorization;
- API-key-authenticated single and batch log ingestion;
- bounded in-memory admission and explicit backpressure;
- asynchronous batching and MongoDB bulk persistence;
- project/level retention with MongoDB TTL;
- indexed search and opaque cursor pagination;
- trace/request correlation;
- MongoDB aggregation dashboards;
- authenticated and bounded WebSocket live tail;
- threshold alert rules with cooldown;
- durable alert occurrences;
- at least one real notification adapter plus mock mode;
- audit logging for sensitive operations;
- health, readiness, Prometheus metrics, and platform health visibility;
- meaningful automated tests and repeatable load tests;
- hardened Docker deployment;
- backup and restore procedures that have been exercised;
- documented incident runbooks;
- integration with at least one real source application, preferably LINE Smart Queue Assistant.

### 2.2 V1 limitation that must remain explicit

In the default V1 architecture:

> `202 Accepted` means the event was admitted to the bounded process-memory queue. It does not mean the event is durable in MongoDB.

If the backend process crashes before the persistence worker flushes the event, that event may be lost.

V1 must not claim:

- zero log loss;
- exactly-once ingestion;
- durable admission;
- multi-instance ingestion correctness.

### 2.3 V2 complete

V2 is optional and begins only after V1 measurements justify architectural evolution.

Possible V2 goals:

- durable broker admission;
- replay;
- independent ingress and persistence scaling;
- consumer groups;
- at-least-once delivery;
- multi-instance deployment;
- coordinated alert evaluation;
- MongoDB replica-set or sharding evaluation.

Kafka, RabbitMQ, Redis, Kubernetes, Elasticsearch, OpenSearch, and microservices are not required for V1 completion.

---

## 3. Status Legend

- `[x]` Reported as implemented; must still be verified against code and tests.
- `[ ]` Not yet complete or not proven complete.
- `[~]` Partially complete or requires hardening.
- `[!]` Blocking issue for production readiness.
- `[V2]` Optional post-V1 evolution.

---

# PART A — BASELINE RE-AUDIT AND DOCUMENT CONSISTENCY

## 4. Phase A1 — Verify the Actual Repository State

### Objective

Prove which reported capabilities are actually implemented and passing.

### Tasks

- [x] Inspect the complete backend and frontend source tree.
- [x] Inspect current Git status and repository history.
- [x] Confirm whether the repository has been initialized with Git.
- [x] Verify all build scripts referenced by documentation actually exist.
- [x] Verify current Java and Spring Boot versions.
- [x] Verify current Node.js, React, Vite, and TypeScript setup.
- [x] Verify MongoDB and Testcontainers versions.
- [x] Verify all environment-property names match `.env.example` and Spring configuration.
- [x] Verify no real secret exists in source, history, fixtures, logs, or screenshots.
- [x] Map every implemented feature to its canonical requirement and API contract.

Evidence: `docs/project/FEATURE_MATRIX.md`, `backend/build.gradle`,
`frontend/package.json`, `.env.example`, `compose.yaml`, and the controller/source
tree audit on 2026-08-02. The secret scan found committed development defaults
(`example_password`, placeholder JWT secret) and the static `demo-api-key`
fallback was removed. A 2026-08-18 all-revision high-confidence credential
pattern scan found no AWS/GitHub/OpenAI/Slack token or private-key material;
remaining password/secret matches are configuration keys, placeholders, tests,
or credential-handling code rather than deployable credentials.

Build evidence (2026-08-18): the multi-module `backend/clean test --no-parallel`
and `backend/build --no-parallel` pass, including the Java SDK, demo, and Spring
Boot starter modules. The earlier generated-test-output lock is no longer
present.

### Reported Phase 3 items to verify

- [x] `MongoTemplate.bulkOps(BulkMode.UNORDERED, LogEventDocument.class)`
- [x] max-wait batching
- [x] atomic `offerAll` batch admission
- [x] retention resolver
- [x] TTL index
- [x] compound indexes
- [x] graceful shutdown drain
- [x] Micrometer ingestion metrics

### Reported Phase 4 items to verify

- [x] bounded time-range search
- [x] filtering
- [x] opaque cursor based on `timestamp + _id`
- [x] log detail endpoint
- [x] trace/request correlation
- [x] React Log Explorer

### Reported Phase 5 items to verify

- [x] MongoDB aggregation pipelines
- [x] time-series analytics
- [x] severity distribution
- [x] top services
- [x] top fingerprints
- [x] dashboard UI

### Reported Phase 6 items to verify

- [x] WebSocket/STOMP endpoint
- [x] live-tail publishing
- [x] frontend reconnect/pause/clear behavior
- [x] bounded browser buffer

### Reported Phase 7–8 items to verify

- [x] alert-rule CRUD
- [x] threshold/window evaluation
- [x] cooldown
- [x] durable alert occurrence
- [x] acknowledgement
- [x] mock notification sender
- [x] Telegram sender
- [x] notification retry endpoint

### Exit criteria

- [x] A feature matrix exists showing `Requirement -> Implementation -> Tests -> Status`.
- [x] Every “implemented” claim is supported by source and a passing test or manual verification.
- [x] Gaps are added to this checklist rather than hidden by documentation edits.

Evidence (2026-08-23): feature matrix and the canonical-doc audit were
updated. The initial default multi-context test run had one
order/isolation-sensitive API-key failure; the backend application task
`./gradlew :test --no-parallel` subsequently passed, and the latest isolated
`clean test build` passed 132 tests. WebSocket and management API behavior is
covered by targeted authorization tests; real browser and external integration
evidence remains separately marked as blocked or partial below.

---

## 5. Phase A2 — Synchronize Canonical Documentation

### Tasks

- [x] Update `00_PROJECT_CONTEXT.md` with the actual current product state.
- [x] Mark completed requirements in `01_PRODUCT_REQUIREMENTS.md` without weakening them.
- [x] Update `02_SYSTEM_ARCHITECTURE.md` to match real package/runtime boundaries.
- [x] Update `03_DOMAIN_AND_FLOWS.md` with actual alert and notification states.
- [x] Update `04_DATABASE.md` with actual collection names, fields, indexes, and TTL configuration.
- [x] Update `05_API.md` with every real route and actual response shape.
- [x] Update `06_CODEBASE_GUIDE.md` to match the repository layout.
- [x] Update `07_DEVELOPMENT_AND_TESTING.md` with real commands only.
- [x] Update `08_DEPLOYMENT_AND_OPERATIONS.md` with the real Compose/runtime topology.
- [x] Update `09_ROADMAP_AND_DECISIONS.md` so completed phases are not still shown as future work.
- [x] Add new ADRs only for real architectural decisions.
- [x] Ensure `README.md` gives a working local-development path.
- [x] Ensure `AGENT.md` points agents to the correct paths and commands.

### Exit criteria

- [x] No known contradiction remains between code, tests, configuration, and canonical docs.
- [x] A new developer can start the system using only `README.md` and `.env.example`.

Evidence (2026-08-25): the checklist path and operational commands are
canonical in `docs/agent/AGENT.md`; docs 00–09 were re-audited against source,
configuration, tests, and the current Compose topology. The audit corrected
the organization materialization policy and the project-boundary `403` versus
nested-resource `404` semantics across `04_DATABASE.md`, `05_API.md`, and
`07_DEVELOPMENT_AND_TESTING.md`. `05_API.md` now inventories every implemented
controller route and documents the serialized response shape, status, nullable
fields, one-time API-key secret behavior, health dashboard object, and the
direct (non-envelope) log-search/analytics/alert responses. The backend full
test gate passed after this audit; owner-controlled browser/provider contracts
remain separately marked below and are not represented as local completion.

---

# PART B — SECURITY, AUTHORIZATION, AND TENANT ISOLATION

## 6. Phase B1 — Management Authentication

### Tasks

- [x] Verify email/password login is implemented.
- [x] Use a secure password hash.
- [x] Validate inactive/disabled user behavior.
- [x] Implement short-lived access tokens.
- [x] Decide and document refresh/session strategy.
- [x] Implement logout/revocation behavior.
- [x] Prevent account enumeration in authentication errors.
- [x] Add login rate limiting.
- [x] Add authentication audit events where appropriate.
- [x] Ensure frontend never stores long-lived secrets insecurely.

### Tests

- [x] valid login;
- [x] invalid password;
- [x] disabled account;
- [x] expired token;
- [x] malformed token;
- [x] logout/revocation;
- [x] rate-limit behavior.

### Exit criteria

- [x] Every management endpoint is protected except explicitly public health/login/refresh routes.
- [x] Authentication errors expose no sensitive details.

Evidence (2026-08-18): `AuthenticationService` implements case-insensitive
email/legacy-username login, BCrypt verification, generic invalid credential
responses, active-account checks, token-bucket login throttling, and safe audit
actions. Access JWTs default to 15 minutes. A random opaque refresh token is
stored only as a SHA-256 hash in TTL-indexed `auth_sessions` and sent as an
HttpOnly SameSite cookie; refresh rotates the session and logout revokes it,
which also invalidates its access JWT. `SecurityConfig` requires JWT auth for
all management APIs except login/refresh and public health/ingestion boundaries.
The React `AuthProvider`, protected router, login page, shared authorized HTTP
client, and Live Tail client keep access tokens only in process memory and
restore sessions through the cookie. `AuthControllerTest`, `JwtServiceTest`,
and `AuthFlow.test.tsx` cover the listed paths. Backend `:test` and frontend
lint/typecheck/test/build gates passed on this slice.

---

## 7. Phase B2 — Organization, Project, and Role Authorization

### Required roles

At minimum, define and enforce capabilities equivalent to:

- `ORGANIZATION_ADMIN`
- `PROJECT_OPERATOR`
- `VIEWER`

### Tasks

- [x] Verify organizations exist as tenant boundaries.
- [x] Verify users are linked through memberships.
- [x] Verify project access is derived from membership.
- [x] Centralize authorization checks.
- [x] Ensure request-body `organizationId`, `projectId`, or role never grants authority.
- [x] Restrict project creation/update/deactivation to allowed roles.
- [x] Restrict API-key creation/rotation/revocation.
- [x] Restrict retention changes.
- [x] Restrict alert-rule mutation.
- [x] Restrict acknowledgement and notification retry.
- [x] Return forbidden/not-found semantics without revealing foreign tenant data.
- [x] Add project-scoped repository/query methods that cannot accidentally query globally.

### Required cross-project tests

- [x] foreign-project log search;
- [x] foreign-project log detail;
- [x] foreign-project analytics;
- [x] foreign-project alert rules;
- [x] foreign-project alerts;
- [x] foreign-project API keys;
- [x] foreign-project live-tail subscription;
- [x] viewer mutation rejection;
- [x] operator organization-management rejection.

### Exit criteria

- [x] Every management read and write is explicitly scoped to an authorized organization/project.
- [x] Cross-project tests pass for all resource types.

Evidence (2026-08-23): `OrganizationAuthorizationService` now requires an
existing active organization document in addition to the current user and
matching JWT organization claim; `OrganizationManagementService` no longer
creates an organization from an arbitrary selector. `ProjectAuthorizationService`
requires the selected project to resolve by `(projectId, organizationId)` before
it evaluates administrator or membership capability, so a stale membership
cannot cross tenants. `ProjectSecurityInterceptor` rejects unknown principals,
foreign project selectors, and viewer mutations before controller dispatch.
Project, alert, API-key, log-search, analytics, and project-activity queries all
carry an explicit organization/project scope. Ingestion additionally rejects a
key whose project is missing, inactive, or belongs to another organization.
`Phase9SecurityTest` passes 12/12 cross-resource authorization cases;
`ProjectAuthorizationServiceTest`, `OrganizationAuthorizationServiceTest`,
and `ApiKeyAuthenticationFilterTest` cover stale/missing tenant boundaries,
foreign memberships, missing projects, and mismatched key organization scope.
The organization and project controller suites cover operator/viewer
mutation rejection and foreign-organization isolation. WebSocket
authorization remains covered by the B4 interceptor/registry/publisher tests.
Retention changes require current-organization `MANAGE` permission and
`ProjectControllerTest` verifies a project operator cannot mutate them.
Validation: backend `./gradlew :test --no-parallel` passed all 20 tests,
`./gradlew :build --no-parallel` and multi-module `./gradlew assemble` passed;
frontend lint, typecheck, test, and build passed with existing warnings only.

---

## 8. Phase B3 — API-Key Security

### Tasks

- [x] Generate high-entropy API-key secrets.
- [x] Use a stable public lookup identifier.
- [x] Store only a secure hash of the secret.
- [x] Return the raw key only once at creation/rotation.
- [x] Never return raw secret through list/detail APIs.
- [x] Implement active/revoked lifecycle.
- [x] Implement rotation that invalidates the old key.
- [x] Scope every key to exactly the allowed project(s).
- [x] Do not support environment scope in V1; the absence is documented and project scope is exact.
- [x] Record safe `lastUsedAt`.
- [x] Rate-limit ingestion per API key.
- [x] Audit creation, rotation, and revocation.
- [x] Redact `X-API-Key` from every platform log.

### Tests

- [x] valid key;
- [x] malformed key;
- [x] unknown public identifier;
- [x] incorrect secret;
- [x] revoked key;
- [x] rotated old key;
- [x] foreign project supplied in payload is ignored as an authority;
- [x] list API never contains secret.
- [x] management rejects a project document outside the principal's organization.

### Exit criteria

- [x] A leaked database does not immediately reveal usable ingestion keys.
- [x] Source applications cannot select another project through request data.

Evidence (2026-08-23): `ApiKeyService` generates a 96-bit public lookup id and
256-bit random secret, stores only BCrypt `hashedSecret`, and exposes raw material
only through create/rotate results. `ApiKeyController` maps list/revoke responses
to metadata DTOs and requires `ORGANIZATION_ADMIN`; repository operations include
`projectId`. `ApiKeyAuthenticationFilter` validates the scoped key, applies a
per-key token bucket, and never logs the header; `IngestionService` takes project
and organization from the authenticated principal, not request data. Lifecycle
actions write safe CREATE/ROTATE/REVOKE audit summaries and throttle `lastUsedAt`
writes.

Tests: `ApiKeyServiceTest` covers high entropy/hash-only storage, valid/malformed/
unknown/incorrect/revoked keys, last-used throttling, rotation, and foreign-scope
revoke; `ApiKeyAuthenticationFilterTest` covers the 429 per-key burst boundary,
missing-project rejection, and mismatched organization scope;
`Phase9SecurityTest` covers admin CRUD, metadata-only list, old-key invalidation,
foreign project authorization, organization-document scope, and a payload
project selector that cannot change the key scope. The canonical multi-module
backend `clean test --no-parallel` and `build --no-parallel` gates now pass with
the SDK test task included.

---

## 9. Phase B4 — WebSocket/STOMP Security

### Blocking priority

The previous `/topic/projects/{projectId}/livetail` model was not sufficient as
an authorization boundary by itself. The implementation now uses session-targeted
user destinations and server-side authorization before a subscription is recorded.

### Tasks

- [x] Authenticate WebSocket connection or STOMP `CONNECT`.
- [x] Validate token expiry and signature.
- [x] Resolve user memberships at subscription time.
- [x] Authorize the selected project server-side.
- [x] Prevent arbitrary foreign-project topic subscription.
- [x] Validate requested service/environment/level filters.
- [x] Bound subscriptions per session.
- [x] Bound connections per user/IP where appropriate.
- [x] Bound outbound queues.
- [x] Define slow-client drop/disconnect policy.
- [x] Increment authorization-failure and dropped-event metrics.
- [x] Remove session/subscription state on disconnect.
- [x] Validate allowed WebSocket origins.

### Tests

- [x] authenticated allowed subscription;
- [x] unauthenticated rejection;
- [x] expired JWT rejection;
- [x] foreign project rejection;
- [x] viewer read allowed;
- [x] duplicate subscription limit;
- [x] disconnect cleanup;
- [x] service/environment/level filtering.

### Exit criteria

- [x] A browser cannot receive a foreign project’s events by constructing a topic name.
- [x] Slow clients cannot block ingestion or grow server memory without bound.

Evidence: `StompAuthChannelInterceptor` rejects missing/invalid JWTs, all public
project topics, unknown STOMP commands, invalid filters, and unauthorized
projects. `ProjectAuthorizationService` is consulted on every subscription;
`LiveTailSubscriptionRegistry` caps sessions/subscriptions and removes them on
`DISCONNECT` or `SessionDisconnectEvent`. `LiveTailPublisher` fans out only to
matching session-targeted user destinations. `WebSocketConfig` bounds inbound and
outbound executor queues plus transport message/send buffers, while publisher
metrics count sent/dropped events. `StompAuthChannelInterceptorTest`,
`LiveTailSubscriptionRegistryTest`, and `LiveTailPublisherTest` cover the
security, cleanup, filtering, and backpressure decisions.

---

## 10. Phase B5 — Input Limits, Redaction, and Privacy

### Tasks

- [x] Enforce maximum HTTP body size.
- [x] Enforce maximum batch count.
- [x] Enforce message length.
- [x] Enforce stack-trace length.
- [x] Enforce context serialized size.
- [x] Enforce context depth.
- [x] Enforce context/tag key count and key length.
- [x] Prevent context from overriding reserved fields.
- [x] Add configurable sensitive-field redaction.
- [x] Redact credentials from platform internal logs.
- [x] Distinguish source application stack traces from platform stack traces.
- [x] Document personal-data expectations for source applications.
- [x] Add retention/privacy guidance for IDs, payload fragments, and stack traces.

### Exit criteria

- [x] A single request cannot allocate uncontrolled memory through deeply nested or oversized data.
- [x] Known credential fields do not appear in internal logs or metrics.

Evidence (2026-08-02): `PayloadLimitFilter` rejects oversized fixed-length and
chunked ingestion bodies with `413`; `IngestionPayloadSanitizer` enforces the
batch, scalar, exception, context, tag, collection, key, depth, and serialized
size bounds before queue admission. `SensitiveDataRedactor` applies configurable
credential-key and text-pattern redaction before events reach the queue, Live
Tail, or MongoDB; persistence, worker, and Telegram diagnostics log only safe
exception type/message fields. Validation counters are bounded aggregate metrics
and do not contain request values. `SensitiveDataRedactorTest`,
`IngestionPayloadSanitizerTest`, `PayloadLimitFilterTest`,
`IngestionControllerTest`, and `BatchIngestionControllerTest` cover the
behavior. The existing `202` admission contract, bounded in-memory queue,
worker batch persistence, and documented pre-MongoDB loss window are unchanged.

---

# PART C — COMPLETE PRODUCT MANAGEMENT FEATURES

## 11. Phase C1 — Organization and User Management

### Tasks

- [x] organization detail API;
- [x] organization settings update;
- [x] list users/memberships;
- [x] invite/create management user;
- [x] change membership role;
- [x] disable/remove membership;
- [x] protect final organization-admin ownership;
- [x] audit all membership changes;
- [x] frontend organization/user management pages;
- [x] loading, empty, error, retry, and confirmation states.

### Exit criteria

- [x] An organization can be administered without direct MongoDB edits or seed changes.

Evidence (2026-08-02): `OrganizationController`,
`OrganizationManagementService`, `OrganizationAuthorizationService`, and the
`organizations` document implement current-organization detail/settings,
member listing, BCrypt-hashed user creation, role/status changes, soft removal,
and final-admin protection. Legacy users retain a project-membership fallback;
new organization roles are persisted on `users.organizationRole`. Every
successful organization or membership mutation writes an organization-scoped
audit record without passwords. `OrganizationPage` and
`organizationApi.ts` provide settings/member management with loading, empty,
error/retry, and confirmation states. `OrganizationManagementServiceTest` and
`OrganizationControllerTest` cover service and Mongo-backed HTTP behavior;
`OrganizationPage.test.tsx` covers the empty state. The B1 login/session UI now
protects the console, and an explicitly enabled local-profile bootstrap creates
the first organization administrator idempotently without a MongoDB edit. See
the B1 evidence for the current validation gates.

---

## 12. Phase C2 — Project Management

### Tasks

- [x] create project;
- [x] stable unique project key/slug;
- [x] list authorized projects;
- [x] project detail;
- [x] update name/environments/settings;
- [x] soft deactivate project;
- [x] prevent ingestion into inactive project;
- [x] retention configuration;
- [x] service discovery summary;
- [x] recent ingestion summary;
- [x] project-management frontend;
- [x] audit project changes.

### Exit criteria

- [x] A new monitored application can be onboarded through project APIs/UI.

Evidence (2026-08-02): Project, ProjectRepository,
ProjectManagementService, ProjectController, and
ProjectActivityRepository implement organization-scoped project creation,
stable key validation, authorized listing/detail, settings and retention
updates, soft deactivation, service discovery, and 24-hour activity summaries.
ApiKeyAuthenticationFilter rejects keys for an inactive project with
409 PROJECT_INACTIVE. Project mutations write safe PROJECT or
PROJECT_RETENTION audit events. ProjectManagementServiceTest and
ProjectControllerTest cover validation, role boundaries, foreign-organization
isolation, Mongo activity summaries, audit records, and inactive ingestion.
The ProjectsPage/projectApi.ts implementation includes loading, empty,
error/retry, edit, retention, and deactivation-confirmation states. Frontend
lint, typecheck, Vitest, and production build pass in the current workspace.
Backend targeted validation passed with:
backend/gradlew.bat test --tests
com.example.logmonitor.project.application.ProjectManagementServiceTest
--tests com.example.logmonitor.project.api.ProjectControllerTest --tests
com.example.logmonitor.auth.config.ApiKeyAuthenticationFilterTest -x
:sdk:log-monitoring-java-sdk:test --rerun-tasks.

---

## 13. Phase C3 — API-Key Management UI

### Tasks

- [x] list key metadata;
- [x] create key;
- [x] one-time secret display;
- [x] copy confirmation and warning;
- [x] rotate key;
- [x] revoke key;
- [x] show last-used timestamp and status;
- [x] never retain raw key in browser storage;
- [x] confirmation for destructive actions.

### Exit criteria

- [x] Project admins can complete a safe API-key lifecycle without database access.

Evidence (2026-08-02): `frontend/src/pages/apikeys/ApiKeysPage.tsx` and
`apiKeyApi.ts` implement project selection, metadata-only inventory, create,
one-time secret warning/copy/dismiss flow, rotate, revoke, status, last-used
display, retry states, and destructive-action confirmations. Raw secrets are
held only in transient component state; they are not placed in `localStorage`
or the metadata query cache. `ApiKeysPage.test.tsx` covers metadata leakage,
one-time display/copy/dismiss, browser-storage safety, and confirmation gates.
The backend Phase9 security suite passed 12/12 tests after adding the
organization-document boundary check. The latest multi-module backend test
passed 132 tests. Frontend lint, typecheck, Vitest, and production build
now pass in the current workspace; the authenticated shared HTTP client attaches
the in-memory access JWT to the lifecycle calls.

---

## 14. Phase C4 — Retention Management UI

### Tasks

- [x] show project default retention;
- [x] show per-level overrides;
- [x] validate ranges;
- [x] show estimated storage implications where practical;
- [x] explain TTL cleanup is asynchronous;
- [x] audit changes;
- [x] ensure updates affect only future event `expireAt` unless a backfill feature is explicitly designed.

### Exit criteria

- [x] Retention policy is understandable and configurable without misleading users about exact deletion time.

Evidence (2026-08-18): the authenticated project administration UI displays
the stored default and DEBUG/INFO/WARN/ERROR/FATAL overrides, accepts blank
override inheritance, and enforces whole-day values from 1 through 3650 before
submission. It presents a clearly labeled event-day planning ratio rather than
a false byte estimate, explains asynchronous MongoDB TTL cleanup, and states
that updates affect future events without rewriting existing `expireAt` values.
The existing backend command validates the same ranges, updates the in-process
resolver, and writes a `PROJECT_RETENTION` audit event. Component and controller
tests cover the UI payload and operator mutation rejection.

---

## 15. Phase C5 — Alert Operations Completion

### Tasks

- [x] validate rule filter combinations;
- [x] validate window/threshold/cooldown ranges;
- [x] prevent duplicate or conflicting rules where applicable;
- [x] add occurrence detail view;
- [x] acknowledgement actor/time;
- [x] delivery status/attempt history;
- [x] audited retry;
- [x] prevent retry from creating a second occurrence;
- [x] optional resolve state only if product semantics are defined;
- [x] provider error sanitization;
- [x] alert rule and occurrence project isolation.

### Exit criteria

- [x] Operators can understand why an alert triggered and whether notification delivery succeeded.

Evidence (2026-08-18): `AlertService` normalizes bounded filter lists, validates
level/window/threshold/cooldown values, and rejects case-insensitive duplicate
rule names within a project. `AlertOccurrence` now stores first acknowledgement
actor/time plus a backward-compatible delivery-attempt history. Provider names
and errors are redacted and length-bounded before persistence, including thrown
adapter failures. Acknowledgement and retry write organization/project-scoped
audit events; retry dispatches and saves the existing occurrence only. The
React alert pages select an authorized project, expose rule filters and numeric
bounds, and show occurrence trigger window/value, acknowledgement, and attempt
history. `resolved` remains intentionally absent because no V1 resolution
semantics are defined. `AlertServiceTest`, `AlertsPage.test.tsx`,
`AlertRulesPage.test.tsx`, and the existing `Phase9SecurityTest` cover these
behaviors and project-scoped nested lookups. Validation passed with backend
`clean test` and `build` across the application, Java SDK, example, and starter;
frontend lint/typecheck, 12/12 Vitest tests, and production build also passed.

---

# PART D — DATA, QUERY, AND INDEX HARDENING

## 16. Phase D1 — Verify MongoDB Documents and Indexes

### Tasks

- [x] confirm actual `log_events` schema;
- [x] confirm `receivedAt` and client `timestamp` are distinct;
- [x] confirm server-controlled `expireAt`;
- [x] confirm `organizationId`, `projectId`, and `apiKeyId`;
- [x] confirm optional `eventId`;
- [x] confirm fingerprint strategy;
- [x] confirm exception/context/tag bounds;
- [x] verify TTL index metadata;
- [x] verify critical compound indexes;
- [x] verify unique indexes for configuration collections;
- [x] remove redundant indexes only after measurement;
- [x] add integration tests for index initialization.

### Exit criteria

- [x] The documented schema and actual Mongo collections/indexes match exactly.

Evidence (2026-08-18): `MongoSchemaAndIndexIntegrationTest` starts MongoDB 7,
persists a fully populated event through `LogEventPersistenceService`, and
asserts the raw snake-case BSON fields, distinct producer/server timestamps,
server-anchored TTL value, tenant/API-key authority fields, fingerprint, nested
exception, context, and tags. It also reads `listIndexes()` to verify the
absolute `expire_at` TTL metadata, all critical log query indexes, alert rule
and occurrence indexes, and unique configuration indexes. Missing
project/environment and project/service indexes were added. Exception details
now persist in the documented shape rather than under a compatibility `value`
wrapper. `LogEventTest` proves a future producer timestamp cannot extend
retention. D2 query-plan and write-impact evidence was completed before any
index-removal decision; all current indexes remain retained.

---

## 17. Phase D2 — Query Plan Review

### Required query plans

- [x] project + recent time;
- [x] project + environment + time;
- [x] project + service + time;
- [x] project + level + time;
- [x] project + trace ID;
- [x] project + request ID;
- [x] time-series aggregation;
- [x] severity aggregation;
- [x] top service aggregation;
- [x] top fingerprint aggregation.

### Tasks

- [x] run `explain("executionStats")`;
- [x] record index selected;
- [x] record documents examined;
- [x] record documents returned;
- [x] detect unexpected `COLLSCAN`;
- [x] measure write impact of index count;
- [x] document the final index decision.

### Exit criteria

- [x] Dominant queries are index-compatible and measured.
- [x] Index choices are based on evidence, not only documentation.

Evidence (2026-08-18): `MongoQueryPlanIntegrationTest` uses MongoDB 7 and
executes all ten required search/analytics shapes with `executionStats`. The
six search plans selected `idx_logs_proj_time`,
`idx_logs_proj_environment_time`, `idx_logs_proj_service_time`,
`idx_logs_proj_level_time`, `idx_logs_proj_trace`, and
`idx_logs_proj_request`, examining 100/40/40/40/14/9 documents respectively;
all returned the same count under the capped test query and none used
`COLLSCAN`. The four aggregation plans examined 120/120/120/80 documents;
the first three selected `idx_logs_proj_time`, while top fingerprints selected
`idx_logs_proj_level_time`, with no collection scan. The test also performed
five paired 1,000-document write rounds after warm-up: the nine-secondary-index
`log_events` collection had a 54.446 ms median versus 33.636 ms for the
baseline collection (1.619x in this local sample). Because each retained index
supports a measured dominant query and the write measurement is directional,
no index was removed; production-like load evidence is required before future
pruning.

---

## 18. Phase D3 — Search Behavior Hardening

### Tasks

- [x] enforce required/default time range;
- [x] enforce maximum range;
- [x] enforce maximum page size;
- [x] validate opaque cursor;
- [x] test equal timestamps;
- [x] test deletion/expiry between pages;
- [x] ensure newest-first ordering is deterministic;
- [x] return summary projection for list;
- [x] return full detail only from detail endpoint;
- [x] document text-search limitations;
- [x] prevent regex/query abuse;
- [x] keep exact trace/request lookup project-scoped.

### Exit criteria

- [x] Search remains predictable with large collections and malformed client input.

Evidence (2026-08-18): `LogQueryService` now defaults omitted bounds to one
hour, enforces a configurable 168-hour maximum (with a 31-day hard cap), and
rejects invalid ranges and page sizes with stable error codes. Limits default
to 50 and reject values above the configured/server maximum instead of silently
clamping. Cursors are strictly decoded and malformed values return
`400 INVALID_CURSOR`; the seek predicate remains
`timestamp DESC, _id DESC`, so equal timestamps are deterministic and a
deleted/expired prior-page record does not break the next page. List queries
use an explicit summary projection, while detail queries retain full event
fields and both paths remain project-scoped. Message search is bounded and
escapes input as a literal case-insensitive pattern, preventing user regex
execution. `LogQueryServiceTest` covers these behaviors, including a foreign
project sharing the same trace ID. The React Log Explorer now fetches the
project-scoped detail endpoint only after an operator selects a summary row.

---

## 19. Phase D4 — Analytics Hardening

### Tasks

- [x] validate bucket selection;
- [x] enforce maximum analytics range;
- [x] auto-select bucket where appropriate;
- [x] enforce top-N caps;
- [x] ensure early `$match`;
- [x] avoid raw event loading into Java;
- [x] verify empty result behavior;
- [x] verify timezone semantics use UTC internally;
- [x] verify top fingerprint treatment of missing fingerprints;
- [x] add performance regression tests.

### Exit criteria

- [x] Dashboard queries remain bounded and use MongoDB aggregation effectively.

Evidence: `AnalyticsService` validates the project/time range, supported
intervals, bucket count, and configured top-N limits before executing
project-scoped aggregations. Histogram grouping uses `$dateTrunc` in UTC
after an early `$match`; only grouped buckets are mapped in Java. Missing
fingerprints become `UNKNOWN_ERROR`. `AnalyticsServiceTest` covers these
guards, empty results, UTC alignment, and the D4 regression set. The D2
`MongoQueryPlanIntegrationTest` provides the real-MongoDB `executionStats`
regression evidence for representative analytics pipelines.

---

## 20. Phase D5 — Event Duplicate Policy

### Tasks

- [x] decide whether duplicate telemetry is tolerated in V1;
- [x] document `eventId` semantics;
- [x] measure producer retry behavior;
- [x] decide whether `(projectId, eventId)` uniqueness is needed;
- [x] avoid adding a unique index without benchmark;
- [x] ensure API never claims exactly-once behavior.

### Exit criteria

- [x] Duplicate behavior is explicit and consistent for SDK and direct API clients.

Evidence (2026-08-18): V1 accepts repeated client `eventId` values as separate
immutable log documents; Mongo `_id` remains server-generated and no unique
`(project_id,event_id)` index is added. `05_API.md`, `04_DATABASE.md`,
`03_DOMAIN_AND_FLOWS.md`, and ADR-014 document the same rule for single,
batch, direct-client, and SDK ingestion. `MongoSchemaAndIndexIntegrationTest`
verifies duplicate storage, while `LogMonitoringClientTest` measures the
bounded `503` to `202` retry harness and verifies a stable event ID/body.
The result is an explicit at-least-once/duplicate-tolerant boundary, never an
exactly-once claim.

---

# PART E — RELIABILITY, FAILURE HANDLING, AND SELF-OBSERVABILITY

## 21. Phase E1 — Persistence Failure Injection

### Scenarios

- [x] temporary MongoDB connection failure;
- [x] prolonged MongoDB outage;
- [x] bulk-write transient failure;
- [x] retry success;
- [x] retry exhaustion;
- [x] worker exception;
- [x] process shutdown with queued events;
- [x] queue saturation;
- [x] recovery after MongoDB returns.

### Verify

- [x] retries are bounded;
- [x] request threads never sleep for persistence retry;
- [x] worker remains alive where safe;
- [x] queue stays bounded;
- [x] backpressure returns `503`;
- [x] terminal failure metrics increment;
- [x] payloads/secrets are not dumped;
- [x] readiness behavior matches the documented model;
- [x] remaining queue depth is recorded during shutdown.

### Exit criteria

- [x] Failure behavior is proven through automated or reproducible tests, not assumed.

Evidence (2026-08-18): `LogEventPersistenceServiceTest` proves transient
recovery and three-attempt retry exhaustion while checking failure counters and
redaction. `PersistenceWorkerTest` proves worker continuity after an exception
and records queue depth/events at shutdown. `IngestionQueueTest` proves the
concurrent all-or-reject admission boundary, and
`IngestionControllerBackpressureTest` proves `503` plus `Retry-After: 1`.
`MongoSchemaAndIndexIntegrationTest` uses a real MongoDB container to prove
bounded outage behavior and recovery after restart. The
`MongoHealthReadinessIntegrationTest` proves the configured readiness group
changes from `UP/200` to `DOWN/503` when MongoDB stops. The request path only
queues events; persistence retries run in the worker/service path, and logs
record safe exception metadata without payloads or credentials.

---

## 22. Phase E2 — Graceful Shutdown and Deployment Drain

### Tasks

- [x] readiness becomes unavailable before shutdown;
- [x] new ingestion is rejected/stopped;
- [x] queue producers stop;
- [x] workers drain;
- [x] partial batch flushes;
- [x] shutdown has a configured deadline;
- [x] unfinished event count is recorded;
- [x] WebSocket sessions close cleanly;
- [x] notification operations stop safely;
- [x] MongoDB resources close.

### Exit criteria

- [x] SIGTERM (or the platform-equivalent JVM shutdown path) is tested.
- [x] A deployment does not hang indefinitely.

Evidence (2026-08-18): `GracefulShutdownCoordinator` publishes
`ReadinessState.REFUSING_TRAFFIC` before closing `IngestionQueue` admission.
`GracefulShutdownIntegrationTest` proves readiness `UP/200` to
`OUT_OF_SERVICE/503`, rejects new ingestion with
`INGESTION_SHUTTING_DOWN`, and verifies Spring closes the managed Mongo client.
`PersistenceWorkerTest` proves partial-batch flush and bounded worker shutdown;
`ingestion.worker.shutdown.queue_depth` and
`ingestion.worker.shutdown.unfinished_events` record drain state. The live-tail
registry clears sessions/subscriptions on context close, while `AlertService`
does not start a new provider call after shutdown and Telegram calls have a
bounded HTTP timeout. `server.shutdown=graceful`, `SHUTDOWN_TIMEOUT`, and
`SHUTDOWN_TIMEOUT_MS` provide deployment deadlines. The process smoke script
passes on Windows using the test-profile JVM shutdown trigger; its POSIX path
sends `SIGTERM` and checks the same shutdown markers.

---

## 23. Phase E3 — Platform Metrics Completion

### Required metric areas

- [x] HTTP rate/latency/status;
- [x] ingestion received;
- [x] ingestion accepted;
- [x] validation rejected;
- [x] backpressure rejected;
- [x] queue depth/capacity;
- [x] worker active;
- [x] batch size;
- [x] persistence duration;
- [x] persistence retries;
- [x] persistence failures;
- [x] failed events;
- [x] MongoDB command duration/errors;
- [x] live-tail sessions/subscriptions/sent/dropped;
- [x] WebSocket authorization failures;
- [x] alert evaluations;
- [x] alerts triggered;
- [x] notification success/failure/retry;
- [x] JVM memory/GC/threads;
- [x] process CPU.

### Rules

- [x] no high-cardinality labels;
- [x] no IDs/messages/trace IDs as tags;
- [x] metrics endpoint protected at infrastructure edge;
- [x] metric names documented.

### Exit criteria

- [x] The platform can diagnose its own queue, worker, MongoDB, WebSocket, and alert health.

Evidence (2026-08-18): Spring Boot HTTP metrics and JVM/process binders are
verified through the random-port `SystemStatusEndpointTest`. Ingestion queue
metrics now use the documented `ingestion.*` names, including received,
accepted, validation, backpressure, shutdown rejection, depth, capacity,
worker activity, and batch size. `LogEventPersistenceService` exposes
`ingestion.persistence.duration`, retries, failures, and failed event counts.
`MongoCommandMetricsListener` records bounded `mongodb.command.duration` and
`mongodb.command.errors` tags without database, collection, IDs, or messages.
Alert evaluation, trigger, delivery success/failure, and retry counters are
covered by `AlertServiceTest`; Mongo command wiring is covered by
`MongoCommandMetricsIntegrationTest`. The edge allowlist example is
`ops/nginx/actuator-metrics.conf`; production deployments must replace its
private-network examples with the Prometheus scraper allowlist.

---

## 24. Phase E4 — Platform Health Dashboard

### Tasks

Create an operator-only page showing:

- [x] ingestion accepted/sec;
- [x] ingestion rejected/sec;
- [x] queue depth/capacity percentage;
- [x] worker activity;
- [x] batch size;
- [x] MongoDB persistence latency;
- [x] persistence failures;
- [x] heap/GC summary;
- [x] active WebSocket sessions;
- [x] live-tail drops;
- [x] alert delivery failures;
- [x] readiness/dependency state.

### Exit criteria

- [x] Platform operators do not need to inspect raw Prometheus output for common incidents.

Evidence (2026-08-18): `GET /api/v1/system/health-dashboard` returns a
low-cardinality operator snapshot for cumulative ingestion/persistence/live-tail/
alert counters, queue and worker gauges, batch/persistence summaries, JVM and
CPU signals, and readiness dependency statuses. The endpoint verifies the
current user is an active `ORGANIZATION_ADMIN`; the frontend `PlatformHealthPage`
is hidden from non-operators, polls every five seconds, and derives accepted /
rejected rates from consecutive snapshots. `SystemStatusControllerTest`,
`OperatorRoute.test.tsx`, and `PlatformHealthPage.test.tsx` cover the boundary
and dashboard rendering. Frontend gates (`lint`, `typecheck`, `test`, `build`)
pass.

---

## 25. Phase E5 — Platform External Monitoring

### Tasks

- [x] configure an external uptime/readiness check;
- [x] define alerts for API unavailability;
- [x] define queue-depth alert;
- [x] define persistence-failure alert;
- [x] define backpressure alert;
- [x] define MongoDB unavailable alert;
- [x] define heap/GC alert;
- [x] define alert-delivery-failure alert;
- [x] avoid relying only on the monitored platform to alert about itself.

### Exit criteria

- [x] A total platform failure can still be detected externally.

Evidence (2026-08-18): `.github/workflows/external-platform-readiness.yml`
executes the independent `check-readiness.ps1` probe every five minutes when
the repository variable `PLATFORM_READINESS_URL` is configured. The Prometheus
baseline in `ops/monitoring/prometheus/scrape-config.example.yml` combines
backend metrics with an independent Blackbox Exporter readiness target, and
`ops/monitoring/prometheus/platform-alerts.yml` covers API/readiness outage,
queue pressure, backpressure, persistence/Mongo failures, heap/GC pressure, and
alert-delivery failures. The GitHub workflow and Prometheus/Blackbox deployment
must remain outside the backend failure boundary; setting the repository
variable and deploying these monitoring components are environment actions
that cannot be performed from this local checkout.

---

# PART F — JAVA SOURCE SDK AND REAL APPLICATION INTEGRATION

## 26. Phase F1 — Java SDK

### Public responsibilities

- [x] configure endpoint;
- [x] configure API key;
- [x] configure service/environment;
- [x] send structured event;
- [x] convert `Throwable` safely;
- [x] include trace/request IDs;
- [x] include bounded context/tags;
- [x] batch events;
- [x] bounded local queue;
- [x] bounded retry with exponential backoff and jitter;
- [x] handle `Retry-After`;
- [x] distinguish retryable and non-retryable HTTP responses;
- [x] expose dropped/failed metrics or callbacks;
- [x] bounded `close()`/flush;
- [x] never claim durable server persistence after `202`.

### SDK result semantics

At minimum:

- [x] accepted by server admission;
- [x] rejected by local SDK queue;
- [x] rejected by server validation/auth;
- [x] retry exhausted;
- [x] dropped according to policy.

### Tests

- [x] default field injection;
- [x] exception truncation;
- [x] batch formation;
- [x] local queue capacity;
- [x] 202 handling;
- [x] 401/403 non-retry;
- [x] 429/503 retry;
- [x] timeout retry;
- [x] shutdown flush;
- [x] no unbounded memory.

### Exit criteria

- [x] A Java application can integrate without writing custom HTTP/batching/retry code.

Evidence (2026-08-18): `LogMonitoringClient` now provides endpoint/API-key and
service/environment configuration, structured `LogEventPayload` submission,
safe throwable conversion, generated-or-propagated trace/request IDs, bounded
context/tags, fixed-capacity batching, bounded exponential backoff with jitter,
integer/RFC 1123 `Retry-After` handling, retry classification, and a callback
result contract. `LogSubmissionOutcome` distinguishes local queue admission,
server admission, server rejection, retry exhaustion, and policy drops. The
client explicitly describes `202` as admission to the server's bounded
process-memory queue rather than durable persistence. `LogMonitoringClientTest`
covers 12 in-process HTTP scenarios, and
`sdk/log-monitoring-java-sdk/README.md` documents the consumer integration.

---

## 27. Phase F2 — Spring Boot SDK Integration

### Optional but recommended

- [x] configuration properties;
- [x] auto-configuration;
- [x] conditional enablement;
- [x] bean lifecycle shutdown;
- [x] health/metric hooks;
- [x] safe disabled/no-op mode for local tests;
- [x] example YAML configuration.

### Exit criteria

- [x] A Spring Boot application can integrate using configuration and dependency injection.

Evidence (2026-08-18): `LogMonitoringProperties` maps every bounded
`LogMonitoringClientConfig` setting and defaults `enabled=false`. The starter
publishes `LogMonitoringAutoConfiguration` through Boot's imports metadata,
creates a closing-aware `LogMonitoringClient` only when explicitly enabled,
and otherwise provides `LogMonitoringOperations` through a network-free
`NoopLogMonitoringOperations`. `LogMonitoringHealthIndicator` reports safe
enabled/no-op and queue details, while `LogMonitoringMetricsListener` exposes
low-cardinality outcome counters and queue gauges when Micrometer is present.
`LogMonitoringAutoConfigurationTest` covers default no-op behavior, enabled
property binding, health/metrics, context shutdown, and all SDK bound mappings;
`sdk/log-monitoring-spring-boot-starter/README.md` contains the complete YAML
example and the `202` server-admission limitation.

---

## 28. Phase F3 — LINE Smart Queue Assistant Integration

### Tasks

- [ ] create a dedicated Log Monitoring project;
- [~] create separate API keys for local/staging/production;
- [x] add SDK dependency/configuration;
- [x] propagate `traceId` and `requestId`;
- [x] instrument high-value failures;
- [x] avoid logging sensitive LINE/payment credentials;
- [ ] verify events appear in Log Explorer;
- [ ] verify trace correlation;
- [ ] verify dashboard counts;
- [ ] verify Live Tail;
- [ ] configure a low test threshold alert;
- [ ] verify notification;
- [ ] verify cooldown;
- [ ] verify API-key revocation/rotation procedure.

### Recommended event types

- [x] `AUTH_LOGIN_FAILED`
- [x] `ORDER_CREATE_FAILED`
- [x] `PAYMENT_WEBHOOK_FAILED`
- [x] `QUEUE_CREATE_FAILED`
- [x] `QUEUE_TRANSITION_CONFLICT`
- [x] `LINE_PUSH_FAILED`
- [x] `EMAIL_DELIVERY_FAILED`
- [x] `DATABASE_QUERY_SLOW`
- [x] `SCHEDULER_JOB_FAILED`

### Exit criteria

- [~] LINE Smart Queue is a real end-to-end consumer of the monitoring platform.

Evidence (2026-08-18): LINE Smart Queue Assistant `main` commit
`cfe947ed68f27ee215b0b3738c1182951b08c65c` contains a native Node 20 source
adapter under `apps/api/src/modules/log-monitoring/`. It is disabled by
default, uses the batch ingestion contract with `X-API-Key`, propagates the
request/trace context, bounds queue/batch/retry/flush behavior, sanitizes
context and exceptions, and emits all nine recommended failure event types
from auth, queue, staff, orders, payments, LINE, email, scheduler, and DB
paths. The target repository passed 116 API suites/709 tests, 11 frontend
files/17 tests, lint, typecheck, format check, and production build. The
staging smoke command is `npm run log-monitoring:verify` from that repository.

Manual platform acceptance is `BLOCKED_EXTERNAL`: this workspace has no
owner-provisioned Log Monitoring project/API keys or running backend/provider
endpoint, so Log Explorer, trace correlation, dashboard/Live Tail delivery,
alert notification/cooldown, and key rotation cannot be truthfully marked as
verified. The source configuration is prepared for one project-scoped key per
environment without committing any secret.

---

# PART G — AUTOMATED TESTING AND QUALITY GATES

## 29. Phase G1 — Backend Test Completion

### Unit tests

- [x] event normalization;
- [x] retention resolution;
- [x] fingerprinting;
- [x] cursor encode/decode;
- [x] alert threshold boundary;
- [x] cooldown;
- [x] notification retry policy;
- [x] redaction;
- [x] role/capability decisions.

### Concurrency tests

- [x] bounded single admission;
- [x] atomic batch admission;
- [x] concurrent batch producers;
- [x] max-size flush;
- [x] max-wait flush;
- [x] interruption;
- [x] retry exhaustion;
- [x] shutdown drain.

### MongoDB integration tests

- [x] TTL index metadata;
- [x] compound indexes;
- [x] bulk write;
- [x] cursor pagination;
- [x] search filters;
- [x] trace/request query;
- [x] analytics pipelines;
- [x] alert-rule/occurrence persistence;
- [x] project isolation.

### API tests

- [x] success/error envelopes;
- [x] stable error codes;
- [x] auth;
- [x] roles;
- [x] API-key lifecycle;
- [x] ingestion validation;
- [x] search limits;
- [x] alert operations.

### Exit criteria

- [x] A clean backend test run passes using isolated MongoDB.

Evidence (2026-08-23): from `backend`,
`$env:MONGODB_URI='mongodb://root:example_password@localhost:27017/log_monitor_test?authSource=admin'; ./gradlew clean test build --no-daemon --no-parallel` completed `BUILD SUCCESSFUL` with 30 actionable tasks and 132 tests passing. The run includes the MongoDB schema/index, query-plan, health/readiness, shutdown, API, alert, persistence, authorization, and SDK module suites. Boundary tests cover exact alert thresholds, below-threshold suppression, cooldown expiry, interruption-safe persistence retry backoff, missing-project API-key rejection, and organization/project tenant isolation.

---

## 30. Phase G2 — Frontend Test Completion

### Tasks

- [x] authentication state;
- [x] protected routes;
- [x] project selector;
- [x] log filters;
- [x] cursor load-more;
- [x] detail drawer;
- [x] empty/error/retry states;
- [x] dashboard charts;
- [x] live-tail connection states;
- [x] pause/resume/clear;
- [x] bounded browser buffer;
- [x] alert rule forms;
- [x] acknowledgement/retry;
- [x] role-based action visibility;
- [x] API-key one-time secret screen.

### Exit criteria

- [x] Critical UI behaviors are tested beyond build/typecheck.

Evidence (2026-08-23): frontend Vitest now covers Log Explorer cursor
pagination, filter/detail, empty/error states, and Live Tail connection,
pause/resume buffering, filtering, clearing, and bounded history behavior.
The full frontend run passed 11 files/17 tests; lint, typecheck, and Vite
production build also passed.

---

## 31. Phase G3 — Browser E2E

### Required path

- [ ] login;
- [ ] create/select project;
- [ ] create API key;
- [ ] ingest single event;
- [ ] ingest batch;
- [ ] view event in search;
- [ ] open detail;
- [ ] search trace ID;
- [ ] view dashboard;
- [ ] connect Live Tail;
- [ ] create alert rule;
- [ ] generate threshold;
- [ ] verify occurrence;
- [ ] acknowledge;
- [ ] retry failed notification;
- [ ] revoke key and verify ingestion rejection.

### Cross-tenant E2E

- [ ] user from organization A cannot read organization B;
- [ ] user cannot subscribe to foreign Live Tail;
- [ ] viewer cannot mutate settings.

### Exit criteria

- [!] The main operator journey passes in a real browser.

Evidence (2026-08-18): the G3 local-run prerequisite is now explicit. The
Vite development proxy accepts `VITE_BACKEND_URL` for REST and WebSocket
forwarding, and Live Tail accepts `VITE_WS_URL`; this permits the UI to run on
`15173` against a backend on `18080` when the default `8080` port is occupied.
The backend health endpoint returned `200` and the Vite page returned `200`.
Frontend validation passed with 11 test files/17 tests, lint, typecheck, and
production build.
The backend `./gradlew test --no-parallel` and `./gradlew build --no-parallel`
also passed; an initial clean run exposed a transient SDK retry-test timing
failure, and the isolated test followed by the full rerun passed.

The real-browser portion is `BLOCKED_EXTERNAL`: the available browser runtime
failed before opening or interacting with the page on repeated attempts with
`failed to write kernel assets: The system cannot find the path specified.
(os error 3)`. A second attempt on 2026-08-18 reached the trusted browser
client import but was rejected with `Importing module "node:process" is not
allowed in node_repl`; no page interaction occurred. Consequently no G3
required-path or cross-tenant checkbox is marked complete, and the runtime
error must be resolved before claiming the operator journey or tenant-
isolation E2E evidence.

---

## 32. Phase G4 — Static and Supply-Chain Checks

### Tasks

- [x] Java formatting;
- [x] frontend formatting;
- [x] Java static analysis;
- [x] frontend lint;
- [x] typecheck;
- [x] dependency vulnerability scanning;
- [x] secret scanning;
- [x] container/image scanning;
- [~] license review where needed;
- [x] fail CI on high-severity actionable findings;
- [x] document narrow exceptions.

### Exit criteria

- [x] CI blocks known secret leaks and critical dependency problems.

Evidence (2026-08-25): Gitleaks 8.24.2 scanned all 53 repository commits and
the current source with `--config=.gitleaks.toml --redact`; it reported no
leaks after the narrow allowlist was added for the literal local-development
password placeholder in `.env.example`. The allowlist does not suppress whole
files or variable families. Frontend formatting is pinned to Prettier 3.9.6
with `npm run format:check`; all source/config files pass, including Windows
checkout line endings through `endOfLine: auto`. Frontend lint,
typecheck, Vitest 4.1.10 tests (11 files/17 tests), build, and
`npm audit --audit-level=high` pass with zero reported vulnerabilities. OSV
Scanner 2.5.1 also scanned the frontend lockfile with zero findings. The
Vitest upgrade removed the previously reported critical/high Vite/esbuild
dependency findings; the Live Tail test mock was updated to use a constructable
function under Vitest 4.

Backend Checkstyle 10.21.4 runs for the application and all Java subprojects;
`checkstyleMain`, `checkstyleTest`, `check`, and `build` pass after the
upgrade-safe Mongo index migration was added. Spotless 8.10.0 with
`google-java-format` 1.28.0 in AOSP mode formats the application, SDK, starter,
and demo sources, and `spotlessCheck` is part of every Java `check` task. The
rule set is deliberately limited to repository-wide stable checks (UTF-8,
tabs, EOF, and a 240-character ceiling); stricter import/console rules are not
enabled because existing test/example/SDK conventions intentionally use them.
Gradle dependency locking is committed as four `gradle.lockfile` files.
OSV-Scanner scanned 494 directories and all five committed lockfiles with no
known vulnerability findings. Dependabot automation is intentionally disabled;
the direct-push quality workflow retains Gitleaks, npm audit, OSV, and
container scanning. The local
production backend and frontend images built from the release branch and Docker
Scout reported `0C/0H` fixable findings for both; the CI container job uses
Trivy with the same critical/high fixable fail-fast contract. The current
hardening image tags `v0.1.0-b2-hardening` also built successfully, passed
Nginx configuration validation, production Compose config validation, and
Docker Scout `0C/0H` checks for backend (271 packages) and frontend (29
packages). The OSV license inventory is technically generated, but it contains
44 `non-standard` package metadata entries and four `WTFPL` entries that still
require explicit legal/owner review before the license item can be closed.

---

# PART H — PERFORMANCE AND CAPACITY VALIDATION

## 33. Phase H1 — Reproducible Load-Test Suite

### Scenarios

- [x] single-event steady load;
- [x] batch-event steady load;
- [x] burst load;
- [x] queue saturation;
- [x] MongoDB slowdown;
- [x] search under ingestion;
- [x] analytics under ingestion;
- [x] live-tail fan-out;
- [~] alert evaluation under event spikes.

### Record for every run

- [~] hardware/container limits;
- [~] JVM options;
- [~] MongoDB configuration;
- [x] queue capacity;
- [x] worker count;
- [x] batch max size;
- [x] batch max wait;
- [x] dataset/event size;
- [x] duration;
- [x] command;
- [x] result.

### Exit criteria

- [x] Load tests are repeatable through repository scripts.

Evidence (2026-08-23): `ops/load/run-load-test.mjs` is a dependency-free
Node.js 20+ runner with single, batch, burst, saturation, search, analytics,
and concurrent query-under-ingestion scenarios. It records safe runtime
configuration, event-size estimates, status codes, p50/p95/p99, accepted and
rejected counts, and throughput; API keys/JWTs are never emitted. The local
baseline completed single (40/40), batch (4 requests/40 events), burst (40/40),
and saturation (500/500) with HTTP 202 and no rejection on a 16-vCPU Windows
host, default queue 50,000, four workers, batch max size 500, and batch wait
500 ms. The query probes completed 10 search and 10 analytics requests with
HTTP 200. The runner and docs are committed only as scripts/docs; generated
reports remain in ignored `load-test-results/`.

Evidence (2026-08-25 repeatability run): with the local Docker engine and
MongoDB 7.0 healthy, two independent runs used Java 21 on a 16-vCPU Windows
host, queue capacity 50,000, four workers, batch max size 500, and 500 ms max
wait. Each run admitted 100/100 burst events with HTTP 202 and zero rejects;
ten search requests and ten analytics requests all returned HTTP 200. Search
p95 was `259.443 ms` and `92.413 ms`; analytics p95 was `144.819 ms` and
`79.531 ms`. Reports were written to ignored `load-test-results/` paths and
contained no credentials. The runs establish script repeatability and query
availability under a small declared load, not production SLOs.

Evidence (2026-08-27 Mongo slowdown drill): against the healthy local
`log_monitor_mongodb` MongoDB 7.0 container, Java 21, a 16-vCPU Windows host,
queue capacity 50,000, four workers, batch max size 500, and 500 ms max wait,
`ops/load/run-mongodb-slowdown.ps1 -DelayMs 1000 -TotalEvents 100
-Concurrency 64 -TimeoutMs 30000` admitted and persisted `100/100` events with
zero rejected or failed requests. The local-only persistence delay produced
HTTP p95/max `1038.836/1114.184 ms`, persistence average/max
`816.09954/1028.823 ms`, and queue depth `0 -> 6 -> 0`; the delay reset and
drain both completed successfully. This is a bounded local resilience
observation, not a production MongoDB capacity or SLO claim.

Evidence (2026-08-27 Live Tail fan-out drill):
`npm run load:livetail -- --base-url http://localhost:18080 --events 30
--clients 3 --ingestion-concurrency 8 --timeout-ms 10000` connected all `3/3`
STOMP clients, admitted `30/30` HTTP 202 events, and delivered `90/90`
expected messages uniquely with `0` missing, duplicate, invalid, or backend
dropped events. Server-to-client delivery p95/max was `536/537 ms`,
producer-to-client p95/max was `660/665 ms`, and the backend delta recorded
`90` sent and `90` completed handoffs with average/max handoff duration
`367.444101/521.571 ms`. The initial pre-fix run exposed cross-session
duplication; session-specific user-destination routing was corrected and this
rerun is the regression evidence. Alert spike evaluation remains explicit
`not-run` until a notification sink and data-reset policy are available.

---

## 34. Phase H2 — Baseline Performance Results

### Required measurements

- [x] ingestion p50;
- [x] ingestion p95;
- [x] ingestion p99;
- [x] accepted/sec;
- [x] rejected/sec;
- [~] maximum stable throughput;
- [~] queue depth over time;
- [~] worker throughput;
- [x] MongoDB persistence duration;
- [x] average batch size;
- [x] CPU;
- [x] heap;
- [x] GC;
- [x] search p95;
- [x] analytics p95;
- [x] live-tail delivery delay;
- [x] live-tail dropped events.

### Compare

- [x] 1000 single requests vs equivalent batch ingestion;
- [x] batch sizes 100/500 (1000 is above the V1 hard cap) where practical;
- [x] worker counts 2/4/8 where practical;
- [ ] index alternatives where needed.

### Exit criteria

- [x] Claims such as `p95 <= 20 ms` are either demonstrated for a declared environment or clearly marked as unproven targets.

Evidence (2026-08-25 comparison): on the same 16-vCPU Windows host with Java
21, MongoDB 7.0 in the local Compose container, default queue 50,000, four
workers, batch max size 500, and batch max wait 500 ms, the runner processed
1,000 events as 1,000 single requests at p50/p95/p99
`89.842/100.393/113.846 ms` and `87.496` accepted events/sec. Equivalent
batching with size 100 used 10 requests at p50/p95/p99
`142.021/146.383/146.383 ms` and `4,334.959` events/sec; size 500 used two
requests at `104.168/108.018/108.018 ms` and `8,952.135` events/sec. Every
request returned HTTP 202 and no event was rejected. A batch size of 1,000 is
intentionally not measured because the V1 validation hard cap is 500 events;
the comparison therefore covers all practical configured sizes without
claiming an unsupported configuration.

The same bounded saturation scenario was also run with worker counts 2, 4,
and 8. It completed with p95 `153.232/131.844/133.169 ms` and accepted
throughput `105.070/105.351/105.359 events/sec`, respectively. The saturation
scenario generates 5,000 submissions; with the default per-key token bucket
(`100 requests/sec`, burst `200`), the observed rejects are admission-rate
limiting rather than proof of queue failure. This closes the configured worker
comparison only; maximum stable throughput and production worker sizing remain
open until a longer run with explicitly tuned rate limits and telemetry.

A health-dashboard capture after a 1,000-event batch-100 run recorded queue
depth `0` before and after drain, four active workers out of four, average/max
batch `250/355`, 1,000 persisted events, zero persistence failures, average/max
Mongo persistence duration `159.245075/227.0036 ms`, process/system CPU
`0.0262/0.7953`, heap used/max `48,234,496/4,219,469,824 bytes`, and one GC
pause. These values close the existence of the required local measurements;
they are a short single-run snapshot, not a production time series or SLO
claim. Queue depth over time, maximum stable throughput, worker throughput
under a tuned rate limit, and longer CPU/heap/GC behavior remain open.

Evidence (2026-08-27 Live Tail timing/drop capture): the bounded three-client
fan-out run delivered all `90/90` expected messages with no missing or
duplicate deliveries and a backend drop-counter delta of `0`. Measured
server-to-client p50/p95/p99/max was `410/536/537/537 ms`; measured
producer-to-client p50/p95/p99/max was `513/660/665/665 ms`. The backend
`livetail.delivery.duration` timer recorded `90` handoffs with average/max
`367.444101/521.571 ms`. These values close the local delivery/drop
measurement requirement while remaining bounded local observations, not
production SLOs; index alternatives and long-run capacity behavior remain
open.

Evidence (2026-08-23 local baseline): on a 16-vCPU Windows host with Java
21, MongoDB 7.0 in the local Compose container, default queue capacity 50,000,
four workers, batch max size 500, and batch max wait 500 ms, the runner measured
single-event p50/p95/p99 `76.474/118.675/138.267 ms` at `48.043` accepted
events/sec; batch requests of ten events measured `99.288/99.817/99.817 ms` at
`397.765` accepted events/sec; burst measured `118.964/185.457/218.353 ms` at
`114.300` events/sec; and the bounded 500-request saturation run measured
`108.787/159.886/181.195 ms` at `141.796` events/sec with zero rejected
requests. Ten search requests measured p95 `122.545 ms`, and ten analytics
requests measured p95 `140.298 ms`. These are declared local observations,
not production SLO proof. Queue-depth-over-time, worker throughput, MongoDB
write duration, CPU, heap, GC, and Live Tail delivery/drop metrics require
Actuator/Prometheus capture during a longer production-like run.

---

## 35. Phase H3 — Capacity Plan

### Tasks

- [~] estimate average stored event size;
- [~] estimate events/day;
- [x] estimate storage/day;
- [x] calculate active retention volume;
- [~] estimate index size;
- [x] define MongoDB disk threshold alerts;
- [x] define queue-capacity rationale;
- [x] define worker/batch tuning guidance;
- [~] define expected concurrent Live Tail clients;
- [~] define alert volume expectations.

### Exit criteria

- [~] Production sizing is based on expected workload rather than defaults.

Evidence (2026-08-23): `ops/load/estimate-capacity.mjs` now requires declared
events/day and average event bytes, then calculates raw/index/retained storage,
replication-adjusted volume, queue buffer seconds, worker guidance, Live Tail
client load, and alert volume. A documented example using 1,000,000 events/day,
1,500 bytes/event, 30-day retention, 35% index overhead, and one replica
calculated 1.397 GiB raw/day, 1.886 GiB logical/day, and 56.578 GiB active
logical retention. The same example reports a 50,000-event queue as 4,320
seconds at the declared average rate and 352.619 seconds at the measured
141.796 events/sec baseline. `ops/monitoring/prometheus/platform-alerts.yml`
now defines warning/critical MongoDB volume rules at 15%/5% free space and the
scrape example includes a node-exporter target; production must map the
matcher to the actual MongoDB data volume. These are explicit assumptions, not
production facts; event volume, sanitized event-size samples, MongoDB index
stats, Live Tail concurrency, and alert volume still require owner/staging
measurements.

The worker/batch tuning guidance is grounded by the 2026-08-25 local 2/4/8-
worker sweep documented in `08_DEPLOYMENT_AND_OPERATIONS.md`; it keeps four
workers as the default until rate-limit and MongoDB telemetry justify a change.
This is operational guidance, not a production sizing approval.

---

# PART I — DEPLOYMENT, CI/CD, BACKUP, AND OPERATIONS

## 36. Phase I1 — Docker Hardening

### Tasks

- [x] multi-stage backend image;
- [x] production frontend image;
- [x] non-root execution where practical;
- [x] `.dockerignore`;
- [x] health checks;
- [x] JVM container-aware memory configuration;
- [x] explicit CPU/memory limits in production-like deployment;
- [x] persistent MongoDB volume for development baseline;
- [x] MongoDB authentication;
- [x] avoid public MongoDB exposure in production;
- [x] internal network isolation;
- [x] no secrets baked into images;
- [~] immutable image tags for release.

### Exit criteria

- [~] Production-like Compose starts without source-development dependencies or exposed MongoDB.

Evidence (2026-08-23): `backend/Dockerfile` builds the Java 21 multi-module
boot jar and runs it as UID/GID 10001 with container-aware JVM percentages and
a liveness healthcheck. `frontend/Dockerfile` builds with `npm ci`, serves the
SPA through non-root Nginx 1.31.4 Alpine 3.24 on port 8080, and has a healthcheck; its config
proxies API and WebSocket traffic without exposing Actuator. Root/backend/
frontend Docker ignore files exclude build output, dependencies, logs, and
environment files. `compose.production.yaml` requires image references,
secrets, Mongo authentication, internal-only Mongo networking, a persistent
volume, read-only filesystems, tmpfs, dropped capabilities, no-new-privileges,
and CPU/memory limits. The Live Tail default now follows the same-origin
`ws:`/`wss:` edge URL, so the production proxy is usable without a hardcoded
port. The backend and frontend images built successfully locally on
2026-08-23; the Gradle wrapper CRLF normalization is handled inside the backend
build stage. Docker Scout reports zero fixable critical/high CVEs in both
latest local images after upgrading Spring Boot to 3.5.16 and pinning the
Nginx base digest. `nginx -t` passes for the application image when the Compose
`backend` DNS name is supplied.

Compose config validation passes. A full production startup/healthcheck against
protected secret-store values, immutable registry publishing, and target-host
runtime validation remain pending deployment evidence; the committed examples
must not be used as production secrets.

---

## 37. Phase I2 — Reverse Proxy, HTTPS, and Network Security

### Tasks

- [~] configure domain;
- [~] terminate HTTPS;
- [~] redirect or reject insecure HTTP;
- [~] proxy frontend/API/WebSocket correctly;
- [~] validate WebSocket upgrade headers;
- [x] configure CORS for the intended origin;
- [x] configure security headers;
- [~] protect Actuator/Prometheus;
- [x] rate-limit at application and/or edge;
- [x] restrict MongoDB network access.

### Exit criteria

- [ ] The deployed platform is accessed through HTTPS and MongoDB is not publicly reachable.

Evidence (2026-08-23, configuration only): `frontend/nginx.conf` proxies
`/api/`, `/health/readiness`, and the `/ws-logs` upgrade, applies API/IP and
WebSocket connection limits, emits baseline security headers, and returns 404
for `/actuator/`. `ops/nginx/production-edge.conf.example` adds the external
HTTP-to-HTTPS redirect, TLS 1.2/1.3 template, public-edge limits, and explicit
WebSocket forwarding. The production Spring profile requires explicit
`CORS_ALLOWED_ORIGINS` and `LIVETAIL_ALLOWED_ORIGIN_PATTERNS`; an empty
production CORS list remains same-origin only. MongoDB remains on Compose's
internal network without a host port. Certificate/domain provisioning,
`nginx -t` on the target host, external CORS, and runtime WebSocket checks
remain pending staging infrastructure.

---

## 38. Phase I3 — Secrets and Environment Management

### Tasks

- [x] complete `.env.example`;
- [x] separate local/staging/production values;
- [~] use secret manager or protected server environment;
- [ ] rotate any previously exposed credentials;
- [x] document API-key rotation;
- [x] document JWT rotation impact;
- [x] document Telegram/Slack credential rotation;
- [x] prevent frontend `VITE_*` secrets;
- [x] add CI secret scanning.

### Exit criteria

- [~] No production secret is stored in Git or frontend bundles.

Evidence (2026-08-23, static/configuration): `.env.staging.example` and
`.env.production.example` contain placeholders only; the production validator
rejects placeholders, mutable image tags, local MongoDB targets, insecure
cookies, wildcard/non-HTTPS origins, production mock notifications, and
secret-like `VITE_*` variables. The root Docker ignore no longer sends the
production environment example into the backend build context. The existing
`quality-gates.yml` secret-scan job uses Gitleaks, and its container job checks
the Compose model plus the committed production configuration contract.
Actual protected secret-store delivery, credential rotation, image/bundle
inspection, and a clean production validation remain deployment evidence items.

---

## 39. Phase I4 — CI Pipeline

### Required gates

- [x] backend formatting/static checks;
- [x] backend unit/integration tests;
- [x] frontend lint;
- [x] frontend typecheck;
- [x] frontend tests;
- [x] frontend build;
- [!] E2E critical flow;
- [x] dependency audit;
- [x] secret scan;
- [x] container build;
- [x] container scan;
- [~] documentation/contract checks where practical.

### Exit criteria

- [~] A failing critical test or security check prevents release.

Evidence (2026-08-25): quality-gates run `32870116468` passed all five direct-push
jobs: backend tests/static checks/build, frontend format/lint/typecheck/tests/build/
`npm audit`, committed-lockfile dependency/license scan, Gitleaks, production image
builds, and both Trivy critical/high fixable scans. The matching local OSV-Scanner
run found no vulnerabilities. Browser E2E remains blocked by the approved in-app
browser runtime and is not silently treated as passed.

---

## 40. Phase I5 — CD and Release Process

### Tasks

- [x] immutable version/tag strategy;
- [x] build from reviewed commit;
- [~] staging deployment;
- [~] smoke test;
- [ ] manual production approval;
- [ ] production deployment;
- [~] readiness verification;
- [x] rollback procedure;
- [x] changelog/release notes;
- [x] preserve backward compatibility during deployment.

### V1-specific caution

Because the default queue is process memory:

- [x] deployment drain must be explicit;
- [x] rolling deployment cannot be described as zero-loss;
- [x] stop accepting traffic before shutdown;
- [x] observe remaining queue depth.

### Exit criteria

- [~] A release can be deployed and rolled back using documented commands.

Evidence (2026-08-23): `ops/release/verify-release.ps1` validates a clean
`main` checkout, reviewed commit, SemVer-prefixed immutable image tags, and
optional registry digests without printing secrets. `ops/release/README.md`
defines build/image scan, staging smoke, owner approval, production drain,
readiness checks, and rollback using previous immutable images. `CHANGELOG.md`
records the unreleased hardening work. `compose.production.yaml` now passes
explicit shutdown deadlines and has stop grace periods longer than the bounded
application drain. Local readiness and graceful-shutdown tests passed, but
owner-provisioned staging/production deployment and approval remain external.

---

## 41. Phase I6 — Backup and Restore

### Policy decisions

- [x] decide whether raw logs are backed up;
- [x] align backup retention with log retention/privacy;
- [x] always back up configuration and alert state.

### Minimum backup scope

- [x] organizations;
- [x] users;
- [x] memberships;
- [x] projects;
- [x] API-key metadata;
- [x] alert rules;
- [x] alert occurrences;
- [x] audit events.

### Restore drill

- [x] run `mongodump`;
- [x] restore into isolated database;
- [x] verify indexes;
- [x] verify TTL;
- [~] verify login;
- [~] verify project access;
- [~] verify API keys;
- [~] verify ingestion;
- [~] verify search/analytics;
- [~] verify alerts.

### Exit criteria

- [~] A successful restore has been performed and documented.

Evidence (2026-08-23): `ops/backup/create-mongodb-backup.ps1` creates a
configuration-only archive by default and requires `-IncludeRawLogs` for raw
telemetry. `ops/backup/verify-mongodb-restore.ps1` restores through namespace
rewriting into a unique database, verifies all configuration collections and
the `auth_sessions` TTL; `-ExpectRawLogs` additionally verifies `log_events`
and its TTL. Both local drills passed: config-only restored 14 documents and
full restored 634 documents, with zero restore failures and cleanup of only
the isolated database. Application-level login/project/API-key/ingestion/
analytics/notification smoke against owner-provisioned staging remains
pending.

---

## 42. Phase I7 — Incident Runbooks and Operations Drill

### Required runbooks

- [x] API unavailable;
- [x] MongoDB unavailable;
- [x] queue saturation/backpressure;
- [x] memory pressure;
- [x] worker failure;
- [x] high persistence latency;
- [x] Live Tail drops;
- [x] alert storm;
- [x] notification provider failure;
- [x] leaked API key;
- [x] leaked JWT/provider secret;
- [x] disk/storage pressure;
- [x] bad deployment/rollback.

### Required drills

- [x] simulate MongoDB outage;
- [x] simulate queue saturation;
- [~] simulate notification failure;
- [x] simulate SIGTERM deployment;
- [~] rotate an API key;
- [x] restore a backup;
- [ ] verify external alerting.

### Exit criteria

- [~] Operators have proven procedures for the most likely incidents.

Evidence (2026-08-23): `docs/project/08_DEPLOYMENT_AND_OPERATIONS.md` now
contains actionable API, dependency, queue, worker, persistence-latency,
Live Tail, notification, credential, storage, deployment, and rollback
runbooks. The local load suite proved queue saturation behavior, backend tests
and the local `18080` startup proved graceful SIGTERM/readiness transitions,
and the backup/restore drill passed. Real provider failure, credential
rotation, and external alerting still require owner-controlled staging
integrations. The local Mongo outage drill on `2026-08-23` returned readiness
`200` before `docker pause log_monitor_mongodb`, no response (`000`) while
Mongo was paused, and readiness `200` again after `docker unpause`; the Mongo
container remained healthy after recovery.

---

# PART J — FINAL V1 ACCEPTANCE

## 43. Functional Acceptance

- [x] organization/user management works;
- [x] project lifecycle works;
- [x] API-key lifecycle works;
- [x] single ingestion works;
- [x] batch ingestion is all-or-reject;
- [x] backpressure is explicit;
- [x] bulk persistence works;
- [x] retention and TTL work;
- [x] search works;
- [x] trace/request correlation works;
- [x] analytics works;
- [x] authenticated Live Tail works;
- [x] alert rule lifecycle works;
- [x] threshold and cooldown work;
- [x] durable occurrence works;
- [~] real notification works;
- [x] notification retry is idempotent;
- [x] audit trail exists;
- [~] LINE Smart Queue integration works.

Evidence (2026-08-23): backend unit/integration/API/security suites and the
frontend Vitest suite cover the completed management, ingestion, query,
analytics, Live Tail, alert, audit, retention, and key-lifecycle paths. Local
load probes returned the documented ingestion/query measurements. Real
Telegram/Slack delivery and the LINE Smart Queue environment are still
owner-provisioned integration evidence, so they remain partial.

---

## 44. Security Acceptance

- [x] all management APIs authenticated;
- [x] project/organization authorization enforced;
- [x] foreign-project tests pass;
- [x] API keys hashed;
- [x] raw keys shown once;
- [x] revoked keys rejected;
- [x] WebSocket subscriptions authorized;
- [x] input limits enforced;
- [x] sensitive fields redacted;
- [~] HTTPS enabled;
- [x] MongoDB not public;
- [~] metrics protected;
- [x] secret scanning passes.

---

## 45. Reliability Acceptance

- [x] bounded server queue;
- [x] bounded SDK queue;
- [x] bounded worker retries;
- [x] bounded notification retries;
- [x] bounded WebSocket buffers;
- [x] bounded browser Live Tail history;
- [x] graceful shutdown tested;
- [x] MongoDB outage tested;
- [x] queue recovery tested;
- [x] readiness/liveness correct;
- [~] external platform health monitoring active.

---

## 46. Performance Acceptance

- [x] declared test environment;
- [x] repeatable load scripts;
- [x] ingestion p95 measured;
- [x] search p95 measured;
- [x] analytics p95 measured;
- [ ] Live Tail latency measured;
- [~] no unbounded memory under overload;
- [x] query plans reviewed;
- [~] capacity plan documented;
- [~] SLOs accepted or revised based on evidence.

---

## 47. Testing Acceptance

- [x] backend unit tests pass;
- [x] MongoDB Testcontainers tests pass;
- [x] concurrency tests pass;
- [x] API authorization tests pass;
- [x] WebSocket authorization tests pass;
- [x] frontend tests pass;
- [!] browser E2E passes;
- [x] load smoke passes;
- [x] CI clean run passes.

---

## 48. Operations Acceptance

- [~] production-like Docker deployment works;
- [ ] HTTPS works;
- [x] health/readiness work;
- [~] Prometheus metrics work;
- [~] platform health dashboard works;
- [~] secrets managed outside Git;
- [x] backup succeeds;
- [x] restore succeeds;
- [x] deployment drain succeeds;
- [~] rollback procedure tested;
- [x] incident runbooks reviewed.

---

## 49. Documentation Acceptance

- [x] README matches real commands;
- [x] AGENT instructions match real repository;
- [x] docs 00–09 match implementation;
- [x] API contracts match routes;
- [x] database docs match collections/indexes;
- [x] deployment docs match actual topology;
- [x] limitations are explicit;
- [x] no claim of exactly-once or zero-log-loss;
- [x] V1/V2 boundary is clear;
- [x] changelog/release notes prepared.

Evidence (2026-08-25): the release, backup/restore, graceful-shutdown, and
incident procedures are synchronized with the implementation and linked from
the deployment documentation. The docs 00–09 audit is complete locally;
`05_API.md` inventories every implemented controller route and its serialized
response shape, while the remaining external browser/provider/deployment
acceptance items are kept in their own sections and are not used to weaken
this documentation result.

---

## 50. V1 Release Gate

V1 can be declared complete only when all blocking items below are complete:

- [x] tenant/project authorization;
- [x] WebSocket subscription authorization;
- [x] API-key hashing, rotation, and revocation;
- [x] input limits and redaction;
- [x] critical MongoDB indexes and TTL verified;
- [x] failure injection and graceful shutdown;
- [x] repeatable load test with actual measurements;
- [!] HTTPS and production secret handling (owner-provisioned deployment required);
- [x] backup and restore drill;
- [x] CI quality gates (local and remote direct-push gates pass);
- [!] at least one real source integration (owner-provisioned platform evidence required);
- [x] canonical documentation synchronized.

Evidence (2026-08-25): local and remote release-gate items marked `[x]` are
backed by the Phase B, G, H, I, and documentation evidence above. The
remaining gate blockers are intentionally not inferred from source code:
HTTPS/protected production secrets and a real deployed consumer/provider
integration require owner-controlled external systems.

Recommended release label:

```text
v1.0.0 — Single-instance production-ready baseline
```

Release notes must include:

> Ingestion admission uses a bounded in-memory queue. Events accepted with HTTP 202 may be lost if the backend process fails before MongoDB persistence completes.

---

# PART K — OPTIONAL V2 ARCHITECTURE EVOLUTION

## 51. V2 Entry Criteria

Do not begin durable broker migration merely because Kafka is popular.

At least one measured requirement should exist:

- [V2] admitted-event loss is unacceptable;
- [V2] replay is required;
- [V2] one JVM cannot buffer peak traffic safely;
- [V2] ingress and persistence must scale independently;
- [V2] multiple consumers require the event stream;
- [V2] multi-instance deployment is required.

---

## 52. V2 Broker Evaluation

### Tasks

- [V2] write a superseding/experimental ADR;
- [V2] compare Kafka and RabbitMQ against actual requirements;
- [V2] define broker acknowledgement semantics;
- [V2] define topic/queue partitioning;
- [V2] define ordering guarantees;
- [V2] define retry and dead-letter behavior;
- [V2] define offset/ack after Mongo persistence;
- [V2] define duplicate behavior;
- [V2] define replay;
- [V2] define schema/version compatibility;
- [V2] define operational ownership and cost.

### Exit criteria

- [V2] Broker selection is evidence-based and documented.

---

## 53. V2 Kafka/RabbitMQ Proof of Concept

### Tasks

- [V2] optional development profile;
- [V2] broker not required for normal V1 startup;
- [V2] producer from ingestion API;
- [V2] consumer group;
- [V2] reuse MongoDB bulk persistence;
- [V2] commit/ack only after persistence;
- [V2] test crash after Mongo write but before offset commit;
- [V2] document at-least-once semantics;
- [V2] test backlog and recovery;
- [V2] measure latency and throughput;
- [V2] compare operational complexity with V1.

### Exit criteria

- [V2] PoC proves a real benefit before replacing V1 default flow.

---

## 54. V2 Multi-Instance Readiness

### Tasks

- [V2] coordinate alert evaluation ownership;
- [V2] design WebSocket session routing/fan-out;
- [V2] share/reload API-key state safely;
- [V2] define notification worker ownership;
- [V2] remove assumptions of process-local singleton state;
- [V2] deploy MongoDB replica set;
- [V2] evaluate sharding only with measured volume;
- [V2] run rolling deployment tests.

### Exit criteria

- [V2] Multiple instances do not duplicate alert/notification work or lose authorization consistency.

---

# PART L — RECOMMENDED EXECUTION ORDER

## 55. Immediate next work

Execute in this order:

1. **Owner-provisioned staging deployment, HTTPS, and protected secrets**
2. **Real browser G3 operator and cross-tenant E2E**
3. **Real notification-provider and LINE Smart Queue integration evidence**
4. **External Mongo outage, provider-failure, credential-rotation, and alerting drills**
5. **Production security review and release approval**
6. **Final V1 release gate and production handoff**
7. **Only then evaluate V2 broker architecture**

---

## 56. Suggested Milestones

### Milestone M1 — Security Baseline

- authorization;
- API keys;
- WebSocket security;
- input limits;
- audit.

### Milestone M2 — Product Administration

- organization users;
- projects;
- API-key UI;
- retention UI;
- alert operations.

### Milestone M3 — Reliability Evidence

- failure injection;
- graceful shutdown;
- self-observability;
- query plans;
- load tests.

### Milestone M4 — Real Integration

- Java SDK;
- LINE Smart Queue integration;
- end-to-end alert demo.

### Milestone M5 — Production Operations

- Docker hardening;
- HTTPS;
- secrets;
- CI/CD;
- backup/restore;
- runbooks.

### Milestone M6 — V1.0 Release

- all release gates;
- synchronized docs;
- tested deployment;
- explicit limitations.

### Milestone M7 — Optional V2

- broker ADR;
- PoC;
- at-least-once semantics;
- multi-instance evaluation.

---

## 57. Final Completion Statement Template

Use this only after all V1 release gates pass:

```text
Centralized Log Monitoring System V1 is complete as a secure,
single-instance production-ready baseline.

It supports authenticated structured-log ingestion, bounded backpressure,
MongoDB bulk persistence and retention, indexed search, trace correlation,
analytics, authenticated Live Tail, threshold alerts, notification delivery,
auditability, observability, tested deployment, backup/restore, and a real
source-application integration.

Known limitation: HTTP 202 confirms admission to the bounded in-memory queue,
not durable persistence. Unexpected backend failure before MongoDB flush can
lose admitted events. Durable broker admission remains a V2 evolution.
```
