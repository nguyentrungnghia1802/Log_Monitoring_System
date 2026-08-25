# API

## 1. API principles

- Versioned base path: `/api/v1`
- JSON REST for management/search/analytics/ingestion.
- STOMP/WebSocket for live tail.
- JWT for management UI.
- `X-API-Key` for ingestion.
- Standard response/error envelopes.
- Stable machine-readable error codes.
- Tenant/project scope is derived from authenticated identity.

Current implementation note (2026-08-23): the route inventory below reflects
the implemented controllers and tests. Logs, analytics, alert rules, alert
occurrences, API-key lifecycle, the current-organization/user-management route
family, project management, and the platform health dashboard are available.
The API-key management UI is available at `/api-keys`; retention editing is
integrated into the project administration UI. Granular analytics paths called
out later in this document remain intentionally future-compatible placeholders.

---

## 2. Management response envelope

Success:

```json
{
  "success": true,
  "data": {}
}
```

Error:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {}
  }
}
```

The implemented management endpoints return their record or array directly on
success; the envelope is used for management errors and authorization failures.
Ingestion uses a leaner high-throughput response while keeping stable error
codes. `Instant` values below are serialized as ISO-8601 UTC strings. A `?`
marks a nullable field; nullable fields are normally serialized as `null`,
except where an endpoint explicitly omits them.

### 2.1 Implemented response shapes

The following shapes are the controller-level JSON contract for every route
listed in this document. Field names are the serialized Java record/property
names, not MongoDB field names.

```text
AuthResponse {
  accessToken: string,
  expiresInSeconds: number,
  refreshExpiresAt: Instant,
  user: UserView
}
UserView {
  id: string, username: string, email: string,
  organizationId: string, organizationRole: ORGANIZATION_ADMIN|PROJECT_OPERATOR|VIEWER,
  projects: ProjectAccessView[]
}
ProjectAccessView { projectId: string, role: ORGANIZATION_ADMIN|PROJECT_OPERATOR|VIEWER }

OrganizationView {
  id: string, slug: string, name: string, active: boolean,
  settings: object<string, string>, memberCount: number,
  createdAt: Instant, updatedAt: Instant
}
MemberView {
  id: string, username: string, email: string,
  role: ORGANIZATION_ADMIN|PROJECT_OPERATOR|VIEWER, active: boolean,
  createdAt: Instant, updatedAt: Instant
}

ProjectView {
  id: string, organizationId: string, key: string, name: string,
  active: boolean, environments: string[], retention: RetentionView,
  settings: object<string, string>, services: string[],
  recentIngestion: IngestionSummaryView, createdAt: Instant, updatedAt: Instant
}
RetentionView { defaultDays: number, levelOverrides: object<string, number> }
IngestionSummaryView {
  eventsLast24Hours: number, errorEventsLast24Hours: number,
  lastReceivedAt: Instant?
}

ApiKeyResponse {
  id: string, projectId: string, name: string, publicId: string,
  secretLast4: string, status: string, createdAt: Instant,
  lastUsedAt: Instant?, revokedAt: Instant?, rawApiKey: string?
}
```

`rawApiKey` is present only in the `201` create response and the `200` rotate
response. It is omitted, rather than serialized as `null`, by list responses.
Revoke and the other delete/deactivate endpoints return `204 No Content`.

```text
LogSearchResponse {
  events: LogEventSummary[], nextCursor: string?, hasMore: boolean
}
LogEventSummary {
  id: string, eventId: string?, timestamp: Instant?, level: string,
  service: string, environment: string, eventType: string, message: string,
  traceId: string?, requestId: string?, projectId: string,
  errorFingerprint: string?
}
LogEventResponse {
  id: string, eventId: string?, timestamp: Instant?, level: string,
  service: string, environment: string, eventType: string, message: string,
  traceId: string?, requestId: string?, exception: object?, context: object?,
  tags: object?, receivedAt: Instant?, expireAt: Instant?,
  organizationId: string, projectId: string, apiKeyId: string?,
  errorFingerprint: string?
}

AnalyticsSummaryResponse {
  totalLogs: number, errorRatePercentage: number,
  countByLevel: object<string, number>, topServices: ServiceVolume[],
  topErrors: ErrorFingerprintCount[]
}
ServiceVolume { service: string, count: number }
ErrorFingerprintCount { errorFingerprint: string, sampleMessage: string, count: number }
AnalyticsHistogramResponse { interval: string, buckets: HistogramBucket[] }
HistogramBucket {
  timestamp: Instant, total: number, errorCount: number, warnCount: number,
  infoCount: number, debugCount: number
}
```

Alert endpoints return the persisted domain object directly, without a
`success/data` wrapper:

```text
AlertRule {
  id: string?, name: string, projectId: string, enabled: boolean,
  environment: string?, service: string?, levels: string[]?,
  eventTypes: string[]?, windowSeconds: number, threshold: number,
  cooldownSeconds: number, cooldownUntil: Instant?,
  createdAt: Instant, updatedAt: Instant
}
AlertOccurrence {
  id: string?, ruleId: string, ruleName: string, projectId: string,
  triggeredAt: Instant, windowStart: Instant, windowEnd: Instant,
  observedValue: number, threshold: number, status: string,
  deliveryStatus: string, attemptCount: number, lastAttemptAt: Instant?,
  lastError: string?, acknowledgedAt: Instant?, acknowledgedBy: string?,
  deliveryAttempts: DeliveryAttempt[]
}
DeliveryAttempt {
  attemptNumber: number, provider: string, attemptedAt: Instant,
  status: string, errorSummary: string?
}
```

The route-to-shape mapping is:

| Route family | Successful response |
| --- | --- |
| `/auth/login`, `/auth/refresh` | `AuthResponse` (`200`; refresh token is only the `lm_refresh` HttpOnly cookie) |
| `/auth/me` | `UserView` (`200`) |
| `/organizations/current` | `OrganizationView` (`200`) |
| `/organizations/current/users` | `MemberView[]` for `GET`; `MemberView` for `POST`/`PATCH` (`200` or `201`) |
| `/projects` | `ProjectView[]` for `GET`; `ProjectView` for `POST` (`200` or `201`) |
| `/projects/{projectId}` and `/retention` | `ProjectView` (`200`) |
| `/projects/{projectId}/api-keys` | `ApiKeyResponse[]` for `GET`; `ApiKeyResponse` for `POST` (`201`) |
| `/api-keys/{keyId}/rotate` | `ApiKeyResponse` (`200`, with raw secret) |
| `/ingest/logs` and `/ingest/logs/batch` | accepted/rejected maps documented in section 3 (`202`, `401`, or `503`) |
| `/projects/{projectId}/logs` | `LogSearchResponse` (`200`) |
| `/projects/{projectId}/logs/{logId}` | `LogEventResponse` (`200`) |
| `/projects/{projectId}/analytics/summary` | `AnalyticsSummaryResponse` (`200`) |
| `/projects/{projectId}/analytics/histogram` | `AnalyticsHistogramResponse` (`200`) |
| `/projects/{projectId}/alert-rules` | `AlertRule[]` for `GET`; `AlertRule` for `POST`/`PATCH`/enable/disable (`200` or `201`) |
| `/projects/{projectId}/alerts` | `AlertOccurrence[]` for `GET`; `AlertOccurrence` for detail/acknowledge/retry (`200`) |
| `/system/ingestion-status` | object shown in section 14 (`200`) |
| `/system/health-dashboard` | `HealthDashboardResponse` shown in section 14 (`200`) |
| logout, project deactivation, key/rule deletion, member removal | no response body (`204`) |

All project-scoped nested lookups use the URL project scope. A resource in
another project is therefore a `404` within an otherwise authorized project
route; denial at the project boundary is `403`.

---

## 3. Ingestion response

Accepted:

```json
{
  "accepted": true,
  "acceptedCount": 1,
  "requestId": "req-...",
  "admission": "memory_queue"
}
```

Important semantic:

`202 Accepted` means admitted to the V1 bounded process-memory queue. It does not mean the event has already been persisted to MongoDB.

Backpressure:

```json
{
  "accepted": false,
  "error": {
    "code": "INGESTION_BACKPRESSURE",
    "message": "Ingestion capacity is temporarily unavailable"
  }
}
```

Status: `503` with `Retry-After: 1` (seconds). The header gives clients a
bounded retry hint; it does not mean that the rejected event was persisted or
accepted.

During application shutdown the same endpoint returns `503` with
`INGESTION_SHUTTING_DOWN`; clients should stop sending to that instance and
retry through the deployment's normal traffic-routing policy.

---

## 4. Authentication

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/api/v1/auth/login` | Public | Management user login |
| POST | `/api/v1/auth/refresh` | Refresh/session boundary | Renew access session |
| POST | `/api/v1/auth/logout` | Authenticated | End session |
| GET | `/api/v1/auth/me` | Authenticated | Current user and memberships |

Login accepts `email` and `password` (legacy `username` remains accepted during
migration). It returns a 15-minute access JWT and current user/project access.
The opaque refresh token is returned only as the `lm_refresh` HttpOnly,
SameSite cookie; it is never included in JSON or browser storage. Refresh
rotates both the cookie and server-side session, invalidating the previous
access/refresh pair. Logout revokes that session and clears the cookie.

Unknown email, wrong password, and disabled account all return the same
`401 INVALID_CREDENTIALS` response. Repeated attempts are token-bucket limited
by a hash of identity and client address and return `429 LOGIN_RATE_LIMITED`.
There is no public registration endpoint; organization administrators create
additional users through the organization API.

## 4.1 Project authorization

Every request under `/api/v1/projects/{projectId}/**` requires a valid JWT,
the current user's organization claim to match the stored user record, and a
current membership for the selected project unless the user is an active global
`ORGANIZATION_ADMIN`. `VIEWER` can read but cannot mutate project resources. A
project ID supplied in a URL or request body is never sufficient to grant access.

Nested resource lookups (for example `ruleId`, `alertId`, and log IDs) include
the URL project scope in the repository query. A resource that exists in a
different project is returned as `404` within the caller's authorized scope;
the project-level denial itself is `403`.

---

## 5. Organizations and users

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/organizations/current` | Current organization summary |
| PATCH | `/api/v1/organizations/current` | Update organization settings |
| GET | `/api/v1/organizations/current/users` | List memberships/users |
| POST | `/api/v1/organizations/current/users` | Invite/create management user |
| PATCH | `/api/v1/organizations/current/users/:userId` | Change role/status |
| DELETE | `/api/v1/organizations/current/users/:userId` | Remove organization membership |

`GET` organization routes require an active JWT user whose current organization
matches an existing active organization document and the stored user record.
Settings and membership mutations additionally require
`ORGANIZATION_ADMIN`.

User creation requires a unique username, valid email, 12–128 character
password, and one of `ORGANIZATION_ADMIN`, `PROJECT_OPERATOR`, or `VIEWER`.
Passwords are BCrypt-hashed and are never returned. `PATCH` changes role and/or
active state; `DELETE` disables the user, clears organization membership, and
removes project memberships. The final active organization administrator cannot
be demoted, disabled, or removed (`409 FINAL_ORGANIZATION_ADMIN`). Successful
settings and membership mutations create safe organization-scoped audit records.
List and detail responses expose metadata only, never `passwordHash`. The
authorization layer requires the organization document to exist and be active;
management calls never materialize an organization from an arbitrary JWT
claim. Local development creates the configured organization only through the
explicit local-admin bootstrap.

---

## 6. Projects

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/projects` | List authorized projects |
| POST | `/api/v1/projects` | Create project |
| GET | `/api/v1/projects/:projectId` | Project detail |
| PATCH | `/api/v1/projects/:projectId` | Update settings |
| DELETE | `/api/v1/projects/:projectId` | Soft deactivate |
| PUT | `/api/v1/projects/:projectId/retention` | Replace retention policy |

Project response includes:

- key/name;
- active state;
- environments;
- retention policy;
- recent ingestion summary.

The implemented project response also includes id, organizationId, bounded
string settings, discovered services, recentIngestion.eventsLast24Hours,
recentIngestion.errorEventsLast24Hours, and recentIngestion.lastReceivedAt.
The service list is discovered from persisted events for the project; the
counts are limited to the previous 24 hours.

POST accepts key, name, environments, optional retention, and optional bounded
settings. The key is normalized to a lowercase slug and is immutable after
creation. PATCH updates name, environments, and settings. PUT /retention
replaces the default days and supported level overrides. DELETE performs a
soft deactivation and is idempotent. All project mutation responses are
audited with static summaries that contain no credentials.
Invalid input returns 422, duplicate keys return 409 PROJECT_KEY_EXISTS, and
a project outside the current organization is rejected at the project boundary
with `403 FORBIDDEN` without revealing whether the selector exists.
Valid ingestion keys for a deactivated project return 409 PROJECT_INACTIVE.

---

## 7. API keys

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/projects/:projectId/api-keys` | List key metadata |
| POST | `/api/v1/projects/:projectId/api-keys` | Create key and return raw secret once |
| POST | `/api/v1/projects/:projectId/api-keys/:keyId/rotate` | Revoke old and create new secret |
| DELETE | `/api/v1/projects/:projectId/api-keys/:keyId` | Revoke key |

Raw key value appears only in create/rotate success responses.

API-key management requires an authenticated `ORGANIZATION_ADMIN` membership for
the selected project. List responses expose metadata only: `id`, `projectId`,
`name`, stable `publicId`, `secretLast4`, lifecycle status, and timestamps. They
never expose the raw key or its password hash.

The project interceptor resolves the selected project by both its document id
and the principal's current organization before allowing any nested route.
A global organization admin therefore cannot use a valid token to manage a
project document from another organization; the API returns `403 FORBIDDEN`
for that out-of-scope selector without revealing whether the project exists.
The UI keeps the raw value
only in transient component state for the one-time screen and copy action; it
does not write the value to browser storage or the metadata query cache.

The raw format is `lm_live_<publicId>_<secret>`. The public id is a lookup
selector, while the secret is generated from 32 random bytes and stored only as
a BCrypt hash. Rotation revokes the old key before issuing a replacement; the
old value immediately returns `401`. Create, rotate, and revoke write safe audit
events without including the raw header value.

Ingestion derives `organizationId`, `projectId`, and `apiKeyId` from the
authenticated `X-API-Key`. Any project-like value supplied as extra request data
is not an authority. Valid ingestion requests are token-bucket limited per key;
defaults are `100` requests/second with a `200` request burst and can be changed
with `API_KEY_REQUESTS_PER_SECOND` and `API_KEY_BURST_CAPACITY`. `lastUsedAt` is
persisted at most once per configured interval (`API_KEY_LAST_USED_UPDATE_INTERVAL_SECONDS`,
default `60`) to avoid a database write on every event.

---

## 8. Ingestion endpoints

### Single event

```http
POST /api/v1/ingest/logs
X-API-Key: lm_live_ak_..._...
Content-Type: application/json
```

Body:

```json
{
  "eventId": "optional",
  "timestamp": "2026-07-30T10:15:12.123Z",
  "level": "ERROR",
  "service": "queue-service",
  "environment": "production",
  "eventType": "QUEUE_CREATE_FAILED",
  "message": "Failed to create queue",
  "traceId": "T1",
  "requestId": "R1",
  "exception": {
    "type": "MongoTimeoutException",
    "message": "Timed out",
    "stackTrace": "..."
  },
  "context": {
    "branchId": "BR001"
  },
  "tags": {
    "version": "1.0.0"
  }
}
```

`eventId` is an optional producer identifier, not the server's Mongo `_id`.
If a producer retries a request, it should reuse the same `eventId` when it
wants the attempts to be correlated. V1 does not deduplicate that value: two
accepted submissions with the same `eventId` become two immutable log
documents and are counted twice by search and analytics. This behavior is the
same for single and batch ingestion, and the API never promises exactly-once
ingestion. `202 Accepted` still means only admission to the bounded
process-memory queue; a retry after an uncertain response can therefore
produce a duplicate event.

### Batch

```http
POST /api/v1/ingest/logs/batch
```

Body:

```json
{
  "events": [
    {},
    {}
  ]
}
```

V1 batch semantics: all validated/normalized events are admitted together or the request is rejected.

---

## 9. Log search

### List/search

```http
GET /api/v1/projects/:projectId/logs
```

Query parameters:

```text
from=<ISO instant>
to=<ISO instant>
startTime=<ISO instant>       # legacy alias for from
endTime=<ISO instant>         # legacy alias for to
environment=production
service=queue-service
level=ERROR
eventType=QUEUE_CREATE_FAILED
traceId=T1
requestId=R1
search=timeout
cursor=<opaque>
limit=100
```

Rules:

- `from/to` are the canonical bounded-range parameters; when omitted, the
  server defaults to the most recent one hour;
- `startTime/endTime` remain accepted as backward-compatible aliases;
- the default maximum range is 168 hours (7 days), configurable through
  `SEARCH_MAX_RANGE_HOURS` with a server hard cap of 31 days;
- `limit` defaults to 50 and must be between 1 and 200 (or the lower configured
  `SEARCH_MAX_PAGE_SIZE`); an over-limit value is rejected rather than silently
  truncated;
- `cursor` is opaque and encodes the `(timestamp, _id)` seek position; malformed
  cursors return `400 INVALID_CURSOR`;
- newest-first default.

List items are summary projections containing the event ID, client event ID,
timestamp, level, service, environment, event type, message, trace ID, request
ID, project ID, and error fingerprint. Exception, context, tags, retention
timestamps, organization ID, and API-key ID are returned only by the detail
endpoint below. Clicking an event in the management UI therefore performs a
second project-scoped detail request.

The `search` parameter is a case-insensitive literal substring match against
`message`, not a user-supplied regular expression or a full-text search. It is
bounded to 128 characters by default; regex metacharacters are escaped. Exact
trace/request filters remain project-scoped and still use the same bounded
default time window.

Response:

```json
{
  "events": [],
  "nextCursor": "...",
  "hasMore": false
}
```

The detail response is a single `LogEventResponse` object with the fields in
section 2.1. A missing log ID returns `404` and an error response is not
wrapped in a successful `data` object.

### Detail

```http
GET /api/v1/projects/:projectId/logs/:logId
```

---

## 10. Analytics

The backend exposes bounded project-scoped summary and histogram queries:

```http
GET /api/v1/projects/:projectId/analytics/summary
GET /api/v1/projects/:projectId/analytics/histogram
```

Common query parameters:

```text
from
to
environment
service
```

`startTime` and `endTime` remain accepted as compatibility aliases for
`from` and `to`; when both names are supplied, the `startTime`/`endTime`
values win. If omitted, the server uses the latest 24 hours by default. A
request may cover at most 168 hours by default; deployments can lower this
limit through `ANALYTICS_MAX_RANGE_HOURS`, but the server hard cap is 31 days.

Histogram-only query parameter:

```text
interval=1m|5m|15m|1h|1d
```

The server auto-selects `5m` for ranges up to two hours, `1h` for ranges up
to 24 hours, and `1d` for longer ranges. The default maximum is 1,000
returned buckets. A finer interval that exceeds this cap is rejected instead
of silently truncating the result. Summary top services and top error
fingerprints are capped at five and ten entries by default, with a hard cap
of twenty each. Histogram timestamps are bucketed in UTC and the grouping is
performed by MongoDB; Java receives grouped buckets rather than raw events.

Invalid analytics requests use the following stable error codes:

| Code | Meaning |
| --- | --- |
| `INVALID_ANALYTICS_RANGE` | Start is after end |
| `ANALYTICS_RANGE_TOO_LARGE` | Requested range exceeds the configured maximum |
| `INVALID_ANALYTICS_INTERVAL` | Interval is not one of the supported values |
| `ANALYTICS_BUCKET_TOO_FINE` | Interval would exceed the bucket cap |
| `ANALYTICS_FILTER_TOO_LONG` | Environment, service, or project filter is too long |
| `INVALID_ANALYTICS_PARAMETER` | A date/time query parameter cannot be parsed |

Range and interval validation failures return `422`; malformed query
parameters return `400`.

The following granular paths remain a future compatible split and are not yet
implemented:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/projects/:projectId/analytics/timeseries` | Counts by time bucket |
| GET | `/api/v1/projects/:projectId/analytics/severity` | Distribution by level |
| GET | `/api/v1/projects/:projectId/analytics/services` | Top services |
| GET | `/api/v1/projects/:projectId/analytics/errors` | Top error fingerprints |

---

## 11. Alert rules

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/projects/:projectId/alert-rules` | List |
| POST | `/api/v1/projects/:projectId/alert-rules` | Create |
| GET | `/api/v1/projects/:projectId/alert-rules/:ruleId` | Detail |
| PATCH | `/api/v1/projects/:projectId/alert-rules/:ruleId` | Update |
| POST | `/api/v1/projects/:projectId/alert-rules/:ruleId/enable` | Enable |
| POST | `/api/v1/projects/:projectId/alert-rules/:ruleId/disable` | Disable |
| DELETE | `/api/v1/projects/:projectId/alert-rules/:ruleId` | Delete |

Create example:

```json
{
  "name": "Queue error spike",
  "environment": "production",
  "service": "queue-service",
  "levels": ["ERROR"],
  "eventTypes": ["QUEUE_CREATE_FAILED"],
  "windowSeconds": 60,
  "threshold": 50,
  "cooldownSeconds": 600
}
```

Names are unique within a project, case-insensitively. Window is `10..86400`
seconds, threshold is `1..1000000`, cooldown is `1..604800` seconds, and level
filters accept `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR`, or `FATAL`. Invalid
rules return `422` with a stable alert validation code; a duplicate name returns
`409 ALERT_RULE_NAME_CONFLICT`.

---

## 12. Alert occurrences

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/projects/:projectId/alerts` | Trigger history |
| GET | `/api/v1/projects/:projectId/alerts/:alertId` | Detail |
| POST | `/api/v1/projects/:projectId/alerts/:alertId/acknowledge` | Acknowledge |
| POST | `/api/v1/projects/:projectId/alerts/:alertId/retry-notification` | Explicit audited retry where allowed |

Occurrence detail includes `observedValue`, `threshold`, `windowStart`,
`windowEnd`, `acknowledgedAt`, `acknowledgedBy`, current delivery fields, and
`deliveryAttempts[]`. Each attempt contains an attempt number, provider,
timestamp, `DELIVERED|FAILED` status, and optional sanitized `errorSummary`.
Acknowledgement is idempotent. Retry appends an attempt to the same occurrence
and never creates a second occurrence.

---

## 13. WebSocket / STOMP

Endpoint:

```text
/ws-logs
```

Spring exposes SockJS and native WebSocket variants at `/ws-logs`. The
connection must send a signed JWT in the STOMP `CONNECT` command:

```text
Authorization: Bearer <management-access-token>
```

The only live-tail subscription destination is a user destination:

```text
/user/queue/projects/{projectId}/livetail
```

The backend resolves the session user, re-checks current organization and
project membership, and then records the subscription. A project ID in the
destination is a selector only; it never grants access. The following optional
STOMP native headers are validated and applied server-side:

```text
level: ERROR
service: queue-service
environment: production
```

`level` accepts `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR`, or `FATAL`.
Service/environment filters are bounded exact-match values. Each session and
user/IP has a configured connection/subscription limit. The outbound executor
and WebSocket send buffer are bounded; saturated sends are counted as dropped
live-tail events and a client that exceeds transport send limits is disconnected.

The React page keeps a bounded 200-event browser history. It reads the short
access JWT from the in-memory auth session; no token is placed in browser
storage or the WebSocket URL.

Do not expose a destination where the browser can subscribe to an arbitrary project ID without server validation.

---

## 14. Health and metrics

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/actuator/health/liveness` | Process liveness |
| GET | `/actuator/health/readiness` | Dependency/readiness |
| GET | `/actuator/prometheus` | Prometheus metrics; protected at infrastructure edge |
| GET | `/api/v1/system/health-dashboard` | Organization-admin platform health snapshot |

Optional custom operational endpoint:

```http
GET /api/v1/system/ingestion-status
```

Authenticated management user only in the current implementation; the
health-dashboard endpoint additionally requires an active organization admin.
The exact ingestion-status response is:

```json
{
  "queueDepth": 1200,
  "queueCapacity": 50000,
  "workerCount": 4,
  "batchMaxSize": 500,
  "acceptedCount": 12000,
  "rejectedCount": 3,
  "status": "ready"
}
```

The health dashboard returns the following direct object (numeric values are
Micrometer counters/gauges):

```text
HealthDashboardResponse {
  generatedAt: Instant,
  readiness: { status: string, dependencies: object<string, string> },
  ingestion: {
    receivedTotal: number, acceptedTotal: number,
    validationRejectedTotal: number, backpressureRejectedTotal: number,
    shutdownRejectedTotal: number, queueDepth: number, queueCapacity: number,
    queueUtilizationPercent: number, activeWorkers: number,
    workerCapacity: number, averageBatchSize: number, maxBatchSize: number
  },
  persistence: {
    eventsSavedTotal: number, eventsFailedTotal: number, retriesTotal: number,
    failuresTotal: number, averageDurationMs: number, maxDurationMs: number
  },
  liveTail: {
    activeSessions: number, activeSubscriptions: number,
    eventsSentTotal: number, eventsDroppedTotal: number,
    authorizationFailuresTotal: number
  },
  alerts: {
    evaluationsTotal: number, triggeredTotal: number,
    deliverySuccessTotal: number, deliveryFailureTotal: number,
    deliveryRetryTotal: number
  },
  runtime: {
    heapUsedBytes: number, heapMaxBytes: number, gcPauseCount: number,
    liveThreads: number, processCpuUsage: number, systemCpuUsage: number
  }
}
```

Actuator liveness/readiness retain Spring Boot's standard health JSON
(`status` plus component details where enabled). `/actuator/prometheus` is
Prometheus text exposition, not JSON.

---

## 15. Validation limits

The ingestion API applies a streaming HTTP body guard before JSON parsing. The
current defaults are configurable through environment variables, but each value
has a server-side hard cap:

- HTTP body: `1 MiB` (`INGESTION_MAX_HTTP_BODY_BYTES`);
- batch: `500` events (`INGESTION_BATCH_MAX_SIZE`);
- message: `4,000` characters (`INGESTION_MAX_MESSAGE_LENGTH`);
- exception message: `4,000` characters;
- source stack trace: `16,000` characters (`INGESTION_MAX_STACK_TRACE_LENGTH`);
- scalar event IDs/service/environment/event type: `256` characters;
- context serialized size: `32 KiB` and tags serialized size: `16 KiB`;
- context/tag root keys: `50` each;
- nested map/collection entries: `100` per node;
- context nesting depth: `5`;
- context key length: `100` characters;
- context string value length: `4,000` characters;
- max search range;
- max page size;
- max WebSocket subscriptions per user/session.

An oversized HTTP body returns `413 PAYLOAD_TOO_LARGE`. A well-formed request
that violates an ingestion limit or reserved-field rule returns `422
VALIDATION_ERROR`; malformed JSON returns `400 MALFORMED_REQUEST`. Batch
validation and redaction complete before any event is offered to the queue, so a
rejected batch cannot be partially admitted.

### 15.1 Redaction and privacy

Context and tags are copied into a bounded normalized structure before queue
admission. Keys configured under `security.redaction.fields` are replaced with
`[REDACTED]` by default, including password, token, API-key, authorization,
cookie, private-key, and webhook/bot-token names. Credential-like `key=value`
patterns and bearer tokens in message/exception text are also redacted. The
redaction replacement and field set are configurable, while core credential
patterns remain protected when redaction is enabled.

Reserved event fields such as `projectId`, `organizationId`, `apiKeyId`,
`receivedAt`, and `expireAt` cannot be supplied through context or tags. A
source application's extra top-level project selector is not an authority; the
authenticated API key still determines the stored project.

Source applications should avoid sending passwords, access tokens, payment
data, full request/response bodies, or unnecessary personal data. Use opaque
trace/request IDs where possible, keep customer/order identifiers to the
minimum needed for diagnosis, and configure project retention to the shortest
useful period. Source exception fields are stored as log event data; platform
operational errors are logged separately without request payloads or credential
values.

---

## 16. Error codes

Recommended stable codes:

```text
VALIDATION_ERROR
PAYLOAD_TOO_LARGE
UNAUTHENTICATED
FORBIDDEN
PROJECT_NOT_FOUND
API_KEY_INVALID
API_KEY_REVOKED
RATE_LIMITED
MALFORMED_REQUEST
INGESTION_BACKPRESSURE
INGESTION_SHUTTING_DOWN
DEPENDENCY_UNAVAILABLE
SEARCH_RANGE_TOO_LARGE
INVALID_CURSOR
INVALID_TIME_RANGE
INVALID_QUERY_PARAMETER
SEARCH_PAGE_SIZE_TOO_LARGE
SEARCH_FILTER_TOO_LONG
SEARCH_QUERY_TOO_LONG
ALERT_RULE_CONFLICT
INTERNAL_ERROR
```

Clients branch on `code`, not diagnostic message text.

---

## 17. API versioning

Backward-compatible additions remain under `/api/v1`.

Breaking changes to:

- ingestion event semantics;
- authentication;
- event field meaning;
- pagination cursor;
- alert evaluation contract;

require an explicit migration/versioning plan.
