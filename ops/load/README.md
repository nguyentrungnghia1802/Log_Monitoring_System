# Reproducible load runner

`run-load-test.mjs` is a dependency-free Node.js 20+ runner for the HTTP
paths that can be measured without a browser. It records request latency
percentiles, accepted/rejected requests, accepted events, throughput, status
codes, and the runtime configuration needed to interpret a run. API keys and
JWTs are read from environment variables and are never written to the report.
The native-WebSocket/STOMP fan-out harness is maintained separately under
`frontend/scripts/` because it reuses the frontend's pinned `@stomp/stompjs`
dependency.

The backend must already be running and its readiness endpoint must return
HTTP 200. Use a project-scoped ingestion key for ingestion scenarios:

```powershell
$env:LM_LOAD_BASE_URL = 'http://localhost:18080'
$env:LM_LOAD_API_KEY = '<project-scoped-ingestion-key>'
node ops/load/run-load-test.mjs `
  --scenario single,batch,burst,saturation `
  --total-events 1000 `
  --batch-size 100 `
  --report load-test-results/h1-ingestion.json
```

Management probes require a bearer token and project ID:

```powershell
$env:LM_LOAD_BEARER_TOKEN = '<short-lived-management-jwt>'
$env:LM_LOAD_PROJECT_ID = '<project-id>'
node ops/load/run-load-test.mjs `
  --scenario search,analytics `
  --report load-test-results/h2-query.json
```

Supported scenarios are:

- `single`: concurrent single-event steady load;
- `batch`: concurrent batch requests;
- `burst`: short high-concurrency single-event burst;
- `saturation`: bounded high-concurrency run intended to expose `429`/`503`
  backpressure and queue limits;
- `search` and `analytics`: authenticated management endpoint probes;
- `search-under-ingestion` and `analytics-under-ingestion`: run the burst
  ingestion leg concurrently with the corresponding management probe;
- `livetail`: the HTTP runner returns a pointer to the dedicated STOMP harness;
  run `npm run load:livetail` from `frontend` when credentials are available.
- `alerts`: explicit `not-run` until a notification-sink harness and data-reset
  policy are available.

`--scenario all` includes every HTTP scenario and reports Live Tail as a
delegated harness and alerts as `not-run`. A missing required credential is a
blocked run and exits non-zero. Reports belong in the ignored
`load-test-results/` directory unless a reviewed summary is copied into the
completion checklist.

## Live Tail fan-out and delivery delay

The bounded STOMP harness connects up to three clients (matching the default
per-user server limit), subscribes each client to one authorized project, then
admits uniquely identified events through the project API key. It reports
connection failures, HTTP admission latency, server-received-to-client delay,
producer-to-client delay, duplicate/invalid messages, and missing deliveries.
The harness uses Node.js 22+ native `WebSocket`; it does not require a browser
or modify a source application.

```powershell
cd frontend
$env:LM_LOAD_BASE_URL='http://localhost:18080'
$env:LM_LOAD_API_KEY='<project-scoped-ingestion-key>'
$env:LM_LOAD_BEARER_TOKEN='<short-lived-management-jwt>'
$env:LM_LOAD_PROJECT_ID='<project-id>'
npm run load:livetail -- --events 100 --clients 3 --report ../load-test-results/livetail.json
```

The report is safe to review: credentials are represented only by boolean
presence flags. The run is intentionally bounded; it must be executed against
a local or explicitly provisioned test environment, and it is not a production
load claim.

## MongoDB slowdown / failure injection

`run-mongodb-slowdown.ps1` controls a local-only persistence delay immediately
before each Mongo bulk insert. The local Compose container is checked
by name but is not paused or reconfigured; this keeps API-key authentication
available while persistence capacity is reduced. The script runs the existing
bounded single-event runner, captures operator/queue snapshots, resets the
delay to zero in `finally`, waits for queue drain, and fails closed for
non-Log-Monitoring container names or non-local backend URLs. The control
endpoint exists only in the `local` Spring profile and requires an
organization-administrator JWT.

```powershell
$env:LM_LOAD_BASE_URL='http://localhost:18080'
$env:LM_LOAD_API_KEY='<project-scoped-ingestion-key>'
$env:LM_LOAD_BEARER_TOKEN='<short-lived-management-jwt>'
.\ops\load\run-mongodb-slowdown.ps1 `
  -DelayMs 250 `
  -TotalEvents 500 `
  -Concurrency 64 `
  -Report load-test-results/mongodb-slowdown.json
```

The command is for an isolated local test database only. If cleanup reports a
failure, stop further load tests, confirm the local delay control is reset to
zero, and inspect the backend before restarting; never use this drill against
staging or production without an explicit change approval.

For capacity planning, declare the workload assumptions explicitly instead of
using the application's defaults as production sizing:

```powershell
node ops/load/estimate-capacity.mjs `
  --events-per-day 1000000 `
  --average-event-bytes 1500 `
  --retention-days 30 `
  --replication-factor 1 `
  --measured-events-per-second 141.796 `
  --live-tail-clients 20 `
  --alert-events-per-minute 60 `
  --report load-test-results/h3-capacity.json
```

The estimator reports raw/index/retained storage, queue buffer seconds,
worker guidance, and alert volume. Index overhead, event size, and measured
throughput remain assumptions until they are replaced with sanitized
production-like measurements.
