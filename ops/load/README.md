# Reproducible load runner

`run-load-test.mjs` is a dependency-free Node.js 20+ runner for the HTTP
paths that can be measured without a browser. It records request latency
percentiles, accepted/rejected requests, accepted events, throughput, status
codes, and the runtime configuration needed to interpret a run. API keys and
JWTs are read from environment variables and are never written to the report.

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
- `livetail` and `alerts`: explicit `not-run` results until a STOMP/fan-out and
  notification-sink harness are available.

`--scenario all` includes every scenario and therefore reports the two
protocol-dependent scenarios as `not-run`. A missing required credential is a
blocked run and exits non-zero. Reports belong in the ignored
`load-test-results/` directory unless a reviewed summary is copied into the
completion checklist.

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
