# Deployment and Operations

## 1. Environment model

| Environment | Purpose |
| --- | --- |
| Local | Development, fault injection, disposable data |
| Test/CI | Automated tests with isolated MongoDB |
| Staging | Production-like performance and failure testing |
| Production | Real monitoring workloads |

Staging and production must not share JWT secrets, API keys, notification credentials, or MongoDB data.

---

## 2. V1 deployment model

Initial production-like topology:

```text
Internet
   |
HTTPS reverse proxy
   |
   +--> React static web
   |
   +--> Spring Boot API
            |
            v
         MongoDB
```

For learning/development, Docker Compose is sufficient.

For real external operation, managed TLS, secrets, backups, resource limits, and MongoDB durability must be configured deliberately.

### Production-like Compose baseline

`compose.production.yaml` provides a hardened single-instance baseline for
staging validation. It builds the multi-module backend from the repository root,
builds the frontend as static assets served by a non-root Nginx image, keeps
MongoDB on an internal network without a host port, and exposes only the
frontend binding (by default `127.0.0.1:8088`). The frontend proxies `/api/` and
the `/ws-logs` WebSocket upgrade to the backend. It exposes the public
`/health/readiness` proxy while keeping `/actuator/` unavailable through the
application edge.

Prepare a secret-store-derived environment file from
`.env.production.example`, replace every placeholder, and use immutable image
references:

```bash
docker compose --env-file .env.production \
  -f compose.production.yaml config
docker compose --env-file .env.production \
  -f compose.production.yaml up -d
```

The Compose baseline sets read-only root filesystems, bounded `/tmp` tmpfs
mounts, `no-new-privileges`, dropped Linux capabilities, health checks, JVM
container-aware memory percentages, CPU/memory limits, Mongo authentication,
and a persistent named MongoDB volume. Secrets are required through
environment interpolation and are not copied into either image. This is not a
complete production release: external HTTPS termination, image
signing/scanning, backup/restore, and owner-approved secret delivery are still
deployment evidence items.

The repeatable release preflight, staging smoke, drain, and rollback commands
are maintained in `ops/release/README.md`. Do not treat a successful local
Compose start as production approval.

### External HTTPS edge

`ops/nginx/production-edge.conf.example` is the public reverse-proxy template.
It redirects HTTP to HTTPS, limits API/WebSocket traffic, forwards the
WebSocket upgrade headers, applies baseline security headers, and returns 404
for public Actuator paths. Replace its domain and certificate paths, run
`nginx -t`, reload Nginx, and then verify `/health/readiness` and the WebSocket
upgrade from staging. The certificate and private key stay outside Git. The
private metrics allowlist in `ops/nginx/actuator-metrics.conf` is not a public
edge location.

---

## 3. Configuration

Backend secrets:

```text
JWT_SECRET
MONGODB credentials
Telegram/Slack tokens/webhook credentials
```

Non-secret tuning:

```text
INGESTION_QUEUE_CAPACITY
INGESTION_WORKER_COUNT
INGESTION_BATCH_MAX_SIZE
INGESTION_BATCH_MAX_WAIT_MS
INGESTION_ENQUEUE_TIMEOUT_MS
SHUTDOWN_TIMEOUT
SHUTDOWN_TIMEOUT_MS
NOTIFICATION_HTTP_TIMEOUT_MS
INGESTION_MAX_HTTP_BODY_BYTES
INGESTION_MAX_MESSAGE_LENGTH
INGESTION_MAX_STACK_TRACE_LENGTH
INGESTION_MAX_CONTEXT_BYTES
INGESTION_MAX_CONTEXT_KEYS
INGESTION_MAX_CONTEXT_DEPTH
LOG_REDACTION_ENABLED
LOG_REDACTION_REPLACEMENT
SEARCH_MAX_RANGE_DAYS
SEARCH_MAX_PAGE_SIZE
```

API keys issued to monitored applications are application credentials and must be managed like secrets.

### Environment validation and secret handling

`.env.example`, `.env.staging.example`, and `.env.production.example` describe
separate environments; they contain placeholders only. Production values must
come from a protected deployment environment or secret manager. Before Compose
startup, run:

```powershell
pwsh -File ops/security/validate-production-env.ps1 -Path .env.production
```

The validator checks required variables, immutable image tags/digests, a
non-local MongoDB target, secure refresh cookies, disabled local bootstrap,
explicit HTTPS CORS/WebSocket origins, notification credentials, and the
absence of secret-like `VITE_*` variables. `-AllowPlaceholders` is intended
only for checking the committed example file; it is not a production bypass.
It reports variable names and validation errors, never values.

The production profile uses same-origin browser calls by default. If the UI is
served from a separate HTTPS origin, set both `CORS_ALLOWED_ORIGINS` and
`LIVETAIL_ALLOWED_ORIGIN_PATTERNS` to the exact comma-separated origins. Do not
use `*` with credentials. The frontend production build uses relative `/api`
and same-origin `wss://` routing, so no secret belongs in `VITE_*` variables.

### Credential rotation

- API keys: create a replacement through the project API-key management UI or
  `POST /api/v1/projects/:projectId/api-keys/:keyId/rotate`, deploy the new key
  to the source application, verify ingestion, then revoke the old key and
  confirm it returns `401`.
- JWT: generate a new random secret in the protected secret store, deploy it
  during a planned session boundary, and expect existing access and refresh
  sessions to require re-authentication. Never commit or log either secret.
- Telegram: create a replacement bot token through the provider, update
  `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in the protected environment,
  restart, send a test alert, then revoke the old token with the provider.
  Provider rotation is an operational step and must be recorded without the
  token value.
- Slack (if a Slack adapter is enabled in the deployment): create a replacement
  signing secret/webhook in the provider, update the protected environment,
  send a test alert, then revoke the old webhook. Do not add Slack credentials
  to the frontend or to a committed environment file.

### Ingestion privacy operations

Keep request-body limits and redaction enabled in every environment. Review the
configured `security.redaction.fields` list when a source application introduces
a new credential or personal-data field. Do not disable redaction to debug a
production incident; reproduce with synthetic values or inspect a restricted
source-side sample instead. Monitor `ingestion.rejected.validation` and
`ingestion.rejected.payload_too_large` as count-only signals. Project retention
must be shorter than the approved diagnostic need, and raw log access remains
project-scoped.

### Organization administration operations

Organization settings and membership changes are management configuration writes,
not ingestion events. Keep the organization-management endpoints behind HTTPS
and the JWT boundary, monitor `401`/`403`/`409 FINAL_ORGANIZATION_ADMIN` responses,
and verify audit records during access reviews. Passwords are hashed at creation;
operators must not request or log temporary passwords. Removing a user also
clears project memberships and disables the user record, while retaining the
non-sensitive identity row for audit/history purposes.

### Project administration operations

Create projects through POST /api/v1/projects as an organization
administrator. Keep the lowercase project key stable because API clients and
future dashboard links use it as a machine-readable identifier. Before
deactivation, confirm the source application has a replacement project/key;
deactivation is soft and preserves configuration, logs, and audit history.
After deactivation, the API-key filter rejects ingestion with
PROJECT_INACTIVE. Existing events already admitted to the bounded V1 queue
are not retroactively removed, and retention changes affect future expireAt
calculation rather than rewriting existing events.

---

## 4. Health model

### Liveness

Process/JVM is running.

Must not become unhealthy merely because MongoDB is temporarily unavailable.

### Readiness

Instance is safe to receive traffic.

At minimum considers:

- MongoDB connectivity;
- application startup complete;
- shutdown not in progress.

The readiness group includes `readinessState,mongo`. It returns `503` when
MongoDB is unavailable or when the shutdown coordinator publishes
`REFUSING_TRAFFIC`. Liveness remains independent of MongoDB outage. During
shutdown, the coordinator rejects new ingestion with
`INGESTION_SHUTTING_DOWN`, closes queue admission, clears live-tail registry
state, and lets Spring close managed Mongo resources.

For V1, readiness may remain true during temporary ingestion queue pressure because backpressure is an explicit endpoint behavior. Severe internal worker failure may mark readiness false according to an operational threshold.

---

## 5. Resource limits

Always define:

- JVM heap/container memory;
- CPU limits where appropriate;
- queue capacity;
- worker counts;
- HTTP max body;
- Mongo connection pool;
- WebSocket connection/session limits.

For local tuning, change one control at a time and capture ingestion p95/p99,
accepted/rejected rates, queue depth, persistence duration, and CPU/heap/GC.
The 2026-08-25 H2 sweep used the repository runner with 16 concurrent
saturation producers and the default per-key token bucket. Worker counts
2/4/8 produced p95 `153.232/131.844/133.169 ms` and accepted throughput
`105.070/105.351/105.359 events/sec`; this small, rate-limited sample does
not justify increasing the default of four workers. Tune the API-key rate
limit and verify Mongo/queue telemetry before selecting a different worker or
batch size for a deployment.

A bounded queue is useful only if total memory per event is also controlled.

---

## 6. Operational dashboards

The platform needs a **platform health dashboard** separate from monitored-project dashboards.

Key panels:

```text
HTTP request rate/latency/error
Ingestion accepted/sec
Ingestion rejected/sec
Queue depth / capacity %
Worker throughput
Mongo write p95
Mongo errors
Batch size
Heap / GC
Thread pool utilization
WebSocket sessions
Live-tail drops
Alerts triggered
Notification failures
```

The backend exposes the panels through Actuator/Micrometer. Use the canonical
names in `docs/project/02_SYSTEM_ARCHITECTURE.md`, including
`ingestion.queue.depth`, `ingestion.worker.active`,
`ingestion.persistence.duration`, `mongodb.command.duration`,
`livetail.delivery.duration`, and `alert.delivery.failure`. The HTTP, JVM, and
process binders are supplied by
Spring Boot; application metrics are low-cardinality counters, gauges,
summaries, and timers.

The management console reads `GET /api/v1/system/health-dashboard`, which is
restricted to active organization administrators. It returns cumulative
signals and readiness/dependency state; the UI computes per-second rates from
successive snapshots and refreshes every five seconds.

---

## 7. Alerting on the monitoring platform

Examples:

- queue depth > 80% for 5 minutes;
- ingestion backpressure > 0 unexpectedly;
- Mongo write failures;
- readiness unavailable;
- heap > threshold;
- persistence throughput falls below ingestion rate;
- alert-delivery provider failures.

Avoid circular dependency where the only alert path for the monitoring platform is the same failing subsystem.

A secondary external health check is recommended.

### External monitoring configuration

The repository includes a deployable monitoring baseline:

- `.github/workflows/external-platform-readiness.yml` runs every five minutes
  on GitHub-hosted infrastructure and executes
  `ops/monitoring/external/check-readiness.ps1`;
- configure the repository variable `PLATFORM_READINESS_URL` with the public
  HTTPS readiness URL before enabling the scheduled check;
- `ops/monitoring/prometheus/scrape-config.example.yml` scrapes backend
  metrics and an independent Blackbox Exporter readiness probe;
- `ops/monitoring/prometheus/platform-alerts.yml` defines alerts for API and
  readiness outage, queue pressure, backpressure, persistence/Mongo failures,
  MongoDB volume free space (warning below 15%, critical below 5%), heap/GC
  pressure, and alert-delivery failures. The `node-exporter` scrape target in
  `ops/monitoring/prometheus/scrape-config.example.yml` must be pointed at the
  actual MongoDB data volume; the sample `/` and `/var/lib/mongodb` matchers
  are deployment examples, not a substitute for validating the mounted path.

The GitHub-hosted probe and the Prometheus/Blackbox path must run outside the
backend deployment boundary. A failed application alert path therefore cannot
hide a total platform failure. Keep the Prometheus scraper allowlisted at the
reverse proxy using `ops/nginx/actuator-metrics.conf`.

---

## 8. Backup

### Configuration data

Back up regularly:

- organizations;
- users/memberships;
- projects;
- API-key metadata;
- alert rules;
- alert occurrences;
- audit history.

### Raw log events

Production policy must decide whether raw log events are backed up. TTL already defines them as temporary telemetry; backing them up may conflict with retention expectations if backups outlive active storage.

Retention and backup policies must be aligned.

The repository provides a safe local/staging drill. By default it creates a
configuration/alert/audit archive and excludes raw `log_events`; use the
explicit full mode only when the environment's retention and privacy policy
allows raw telemetry in backups:

```powershell
pwsh -File ops/backup/create-mongodb-backup.ps1
pwsh -File ops/backup/create-mongodb-backup.ps1 -IncludeRawLogs
```

Archives are written to the ignored `backups/` directory for local validation.
Production operators must copy them to an approved encrypted backup store and
must not commit or retain them beyond the approved policy.

---

## 9. Restore

After restore verify:

1. users can authenticate;
2. project membership is intact;
3. API keys that should remain active still validate;
4. alert rules load;
5. Mongo indexes and TTL exist;
6. ingestion works;
7. worker drains;
8. analytics works;
9. notification configuration references remain valid.

A restore drill should be tested, not assumed.

The structural drill restores into a uniquely named database, verifies the
configuration collections and `auth_sessions.expiresAt` TTL, then drops only
that verification database:

```powershell
pwsh -File ops/backup/verify-mongodb-restore.ps1 `
  -BackupFile .\backups\log-monitoring-config-<timestamp>.archive.gz
pwsh -File ops/backup/verify-mongodb-restore.ps1 `
  -BackupFile .\backups\log-monitoring-full-<timestamp>.archive.gz `
  -ExpectRawLogs
```

The script proves archive integrity and Mongo schema/index restoration, not
application authentication or notification delivery. Staging must additionally
run the release smoke sequence. The application bootstrap includes
`MongoLegacyIndexMigration`, which removes an old non-TTL `expiresAt` index
before Spring Data recreates the required TTL index; this is required for
upgrades of existing databases and is covered by the local startup drill.

---

## 10. Graceful deployment

For a single-instance V1:

1. mark old instance not ready;
2. stop new traffic;
3. graceful drain/flush bounded queue;
4. stop process;
5. deploy new version;
6. verify Mongo/index compatibility;
7. start;
8. wait for readiness;
9. smoke ingestion and search.

The backend marks readiness as refusing traffic before it stops the WebSocket
broker and persistence worker. The edge must stop sending new traffic first;
operators should observe readiness become unhealthy (normally HTTP `503` or a
closed connection), record `ingestion_queue_depth`, and allow the configured
`SHUTDOWN_TIMEOUT_MS` drain window before process termination. Compose uses a
backend stop grace period longer than that application drain window. A process
crash or forced timeout can still lose events accepted into the in-memory
queue, so this sequence is not a zero-loss rolling deployment.

A rolling multi-instance deployment is a later architecture step because process-memory queues complicate zero-loss rolling behavior.

---

## 11. Incident runbook — ingestion backpressure

Symptoms:

- `503 INGESTION_BACKPRESSURE`;
- queue depth near capacity;
- producer retries.

Check:

1. MongoDB availability/latency;
2. worker pool health;
3. persistence failure metrics;
4. batch throughput;
5. CPU/heap/GC;
6. recent deployment/config changes.

Do not simply increase queue capacity until the root bottleneck is measured.

Possible controls:

- restore MongoDB;
- fix worker failure;
- temporarily increase worker/batch capacity after validation;
- reduce producer verbosity/sampling;
- activate client local buffer;
- move toward durable broker when this becomes structural.

---

## 12. Incident runbook — MongoDB unavailable

1. confirm readiness failure;
2. inspect network/credentials/server/storage;
3. protect from restart loops;
4. observe queue depth;
5. notify application owners if ingestion rejection begins;
6. restore dependency;
7. watch drain rate;
8. inspect terminal failed batches.

Because V1 is non-durable before MongoDB, communicate potential loss window honestly.

---

## 13. Incident runbook — memory pressure

Check:

- average event size;
- queue depth;
- WebSocket client buffers;
- batch objects;
- stack trace/context limits;
- heap histogram/GC.

Controls:

- enforce payload limits;
- reduce queue capacity if events are larger than expected;
- cap live-tail buffers;
- drop/suppress excessive DEBUG traffic at producers;
- fix object retention leaks.

---

## 14. Incident runbook — alert storm

1. inspect triggered rule;
2. confirm threshold/window/cooldown;
3. temporarily disable rule if operationally necessary;
4. inspect duplicate occurrence logic;
5. confirm notification retries are not creating new occurrences;
6. adjust rule based on evidence.

All changes are audited.

### Additional runbook — API unavailable

1. Confirm the independent readiness probe and the edge/frontend health.
2. Compare API, readiness, Mongo, JVM, and container-restart alerts to locate
   whether the failure is edge, process, or dependency scoped.
3. Stop sending new traffic if the backend is flapping; do not repeatedly
   restart a process while the queue or MongoDB is unhealthy.
4. Inspect the last deployment, container logs, readiness state, and resource
   limits. Roll back using `ops/release/README.md` when the release is the
   likely cause.
5. Verify readiness, ingestion admission, search, and metrics before reopening
   traffic.

### Additional runbook — worker failure

1. Check `ingestion_persistence_failures_total`, queue depth, worker logs, and
   Mongo command failures.
2. Confirm whether the worker is retrying a bounded batch or has stopped.
3. Preserve the failed-batch/error evidence, restore Mongo connectivity if it
   is the cause, and restart only after the dependency is healthy.
4. Watch queue drain and failed-batch counters. Communicate the V1 pre-MongoDB
   loss window if admission was accepted before persistence.

### Additional runbook — high persistence latency

1. Compare ingestion p95/p99, batch size, Mongo command duration, queue depth,
   CPU, disk latency, and index/storage growth.
2. Check for an unplanned query/index change and review the query-plan evidence.
3. Reduce producer verbosity or batch pressure temporarily; do not raise queue
   capacity as the first response.
4. Restore normal settings only after latency and queue depth return to the
   accepted baseline.

### Additional runbook — Live Tail drops

1. Check WebSocket connection counts, authorization failures, dropped-event
   metrics, outbound queue saturation, and proxy upgrade errors.
2. Confirm the client is subscribed only to an authorized project and that the
   edge forwards `Upgrade`/`Connection` headers.
3. Reconnect one client at a time after correcting origin, proxy, or filter
   configuration. Do not disable server-side authorization to recover a view.
4. Record the dropped-event window; Live Tail is an observation channel and
   does not replace persisted search.

### Additional runbook — notification provider failure

1. Check notification failure/retry counters and provider response classes
   without logging tokens or webhook URLs.
2. Confirm alert occurrences are durable and that cooldown/idempotency prevents
   duplicate sends.
3. Pause or route the affected notification mode, rotate credentials if the
   provider reports compromise, and replay only through the bounded retry
   policy.
4. Verify one controlled delivery before re-enabling the alert rules.

### Additional runbook — leaked credentials

For a leaked API key, revoke it immediately, issue a replacement, verify the
old key receives `401/403`, and audit the affected project. For a leaked JWT
secret or notification credential, stop affected traffic, rotate the secret in
the protected store, restart all instances that cache it, invalidate impacted
sessions/tokens as required, and verify authentication and notification
delivery. Never put the value in a ticket, chat, command output, or Git commit.

### Additional runbook — disk/storage pressure

1. Check Mongo volume usage, index size, backup retention, and container disk
   usage from an independent host monitor.
2. Confirm TTL cleanup is progressing and that backups have not exceeded the
   approved retention window.
3. Preserve required backups, remove only approved expired artifacts, and
   reduce raw telemetry volume or retention after owner approval.
4. Do not delete Mongo data files or indexes as an emergency shortcut; restore
   capacity and validate query/index health first.

### Additional runbook — bad deployment and rollback

1. Drain the edge and capture the release version, reviewed commit, image
   digests, queue depth, readiness, and backup ID.
2. Switch the protected environment to the last known-good immutable images,
   validate Compose, and start without rebuilding.
3. Verify index compatibility, readiness, ingestion, search/analytics, alerts,
   metrics, and WebSocket authorization.
4. Keep the failed images and backup for incident analysis. Do not perform an
   unreviewed data rollback; Mongo data migrations require an approved repair
   plan.

---

## 15. Security operations

- rotate exposed API keys immediately;
- rotate JWT/provider credentials if leaked;
- never paste secrets into incident tickets;
- restrict actuator/prometheus at infrastructure boundary. The repository
  provides `ops/nginx/actuator-metrics.conf` as an allowlist starting point;
  replace its example private ranges with the actual Prometheus scraper
  addresses before deployment;
- keep MongoDB inaccessible from public internet;
- enable TLS for external traffic;
- retain audit records longer than raw debug logs.

---

## 16. Capacity planning

Track over time:

```text
events/sec
average event bytes
peak queue depth
Mongo writes/sec
storage bytes/day
retention days
index size
dashboard query load
concurrent live-tail clients
alerts/day
```

Approximate active raw volume:

```text
events/day × average stored bytes × effective retention
```

Then include index overhead and replica/backup policy separately.

---

## 17. Scaling path

Do not jump directly to Kubernetes.

Suggested order:

1. optimize event size;
2. batch writes;
3. tune indexes;
4. measure worker/queue;
5. scale Mongo appropriately;
6. introduce durable broker if needed;
7. separate ingestion/consumer roles if needed;
8. horizontally scale;
9. only then choose orchestration based on operational need.

---

## 18. Production readiness checklist

- HTTPS.
- Secrets outside Git.
- Strong admin password/session policy.
- API-key hashing/rotation.
- Mongo authentication and network restriction.
- Required indexes created.
- TTL verified.
- Health/readiness verified.
- Queue/backpressure metrics visible.
- Load tests passed against declared SLO/hardware.
- Backup/restore tested.
- Alert channel tested.
- Graceful shutdown tested.
- `SHUTDOWN_TIMEOUT_MS` and Spring `SHUTDOWN_TIMEOUT` set for the deployment.
- process smoke test confirms readiness withdrawal and worker drain markers.
- Incident runbooks exercised.
- Retention/privacy policy approved.
- No claim of durable ingestion while V1 still uses process memory.
