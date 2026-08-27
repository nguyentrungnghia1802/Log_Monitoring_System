#!/usr/bin/env node

import os from "node:os";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";

const RUNNER_VERSION = "1";
const DEFAULT_BASE_URL = "http://localhost:8080";
const DEFAULT_TOTAL_EVENTS = 100;
const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_CONCURRENCY = 8;
const DEFAULT_TIMEOUT_MS = 10_000;
const INGESTION_SCENARIOS = new Set(["single", "batch", "burst", "saturation"]);
const MANAGEMENT_SCENARIOS = new Set(["search", "analytics"]);
const UNDER_INGESTION_SCENARIOS = new Set(["search-under-ingestion", "analytics-under-ingestion"]);
const ALL_SCENARIOS = [
  "single",
  "batch",
  "burst",
  "saturation",
  "search",
  "analytics",
  "search-under-ingestion",
  "analytics-under-ingestion",
  "livetail",
  "alerts",
];

function printHelp() {
  console.log(`Usage: node ops/load/run-load-test.mjs [options]

Runs repeatable HTTP load scenarios against a running Log Monitoring backend.
The API key and bearer token are read from environment variables by default;
they are never written to the report or console output.

Options:
  --base-url URL              Backend origin (LM_LOAD_BASE_URL, default ${DEFAULT_BASE_URL})
  --api-key KEY               Ingestion key (LM_LOAD_API_KEY)
  --bearer-token TOKEN        Management JWT (LM_LOAD_BEARER_TOKEN)
  --project-id ID             Project for search/analytics (LM_LOAD_PROJECT_ID)
  --scenario LIST             Comma-separated scenarios or 'all'
                              (default: single,batch,burst,saturation)
  --total-events N            Single-event total and batch comparison total
                              (default: ${DEFAULT_TOTAL_EVENTS})
  --batch-size N              Events per batch request (default: ${DEFAULT_BATCH_SIZE})
  --batch-count N             Override number of batch requests
  --search-count N            Search requests (default: 20)
  --analytics-count N         Analytics requests (default: 20)
  --concurrency N             Steady concurrency (default: ${DEFAULT_CONCURRENCY})
  --saturation-concurrency N  Saturation concurrency (default: 64)
  --timeout-ms N              Per-request timeout (default: ${DEFAULT_TIMEOUT_MS})
  --skip-readiness            Skip readiness only for an explicit failure-injection run
  --report PATH               Write a JSON report to PATH
  --help                      Show this help

Examples:
  LM_LOAD_API_KEY=... node ops/load/run-load-test.mjs --total-events 1000
  node ops/load/run-load-test.mjs --scenario search,analytics --project-id demo-project
`);
}

function parsePositiveInt(name, value, { max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > max) {
    throw new Error(`${name} must be a positive integer <= ${max}`);
  }
  return parsed;
}

function parseArgs(argv) {
  const values = {
    baseUrl: process.env.LM_LOAD_BASE_URL ?? DEFAULT_BASE_URL,
    apiKey: process.env.LM_LOAD_API_KEY ?? "",
    bearerToken: process.env.LM_LOAD_BEARER_TOKEN ?? "",
    projectId: process.env.LM_LOAD_PROJECT_ID ?? "",
    scenario: "single,batch,burst,saturation",
    totalEvents: DEFAULT_TOTAL_EVENTS,
    batchSize: DEFAULT_BATCH_SIZE,
    batchCount: null,
    searchCount: 20,
    analyticsCount: 20,
    concurrency: DEFAULT_CONCURRENCY,
    saturationConcurrency: 64,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    skipReadiness: false,
    report: "",
  };
  const aliases = new Map([
    ["--base-url", "baseUrl"],
    ["--api-key", "apiKey"],
    ["--bearer-token", "bearerToken"],
    ["--project-id", "projectId"],
    ["--scenario", "scenario"],
    ["--total-events", "totalEvents"],
    ["--batch-size", "batchSize"],
    ["--batch-count", "batchCount"],
    ["--search-count", "searchCount"],
    ["--analytics-count", "analyticsCount"],
    ["--concurrency", "concurrency"],
    ["--saturation-concurrency", "saturationConcurrency"],
    ["--timeout-ms", "timeoutMs"],
    ["--report", "report"],
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") {
      printHelp();
      process.exit(0);
    }
    if (argument === "--skip-readiness") {
      values.skipReadiness = true;
      continue;
    }
    const key = aliases.get(argument);
    if (!key) {
      throw new Error(`Unknown option: ${argument}`);
    }
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      throw new Error(`${argument} requires a value`);
    }
    values[key] = next;
    index += 1;
  }

  values.baseUrl = String(values.baseUrl).replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(values.baseUrl)) {
    throw new Error("--base-url must start with http:// or https://");
  }
  values.scenarios = expandScenarios(values.scenario);
  values.totalEvents = parsePositiveInt("--total-events", values.totalEvents, { max: 100_000 });
  values.batchSize = parsePositiveInt("--batch-size", values.batchSize, { max: 500 });
  values.batchCount = values.batchCount == null
    ? Math.ceil(values.totalEvents / values.batchSize)
    : parsePositiveInt("--batch-count", values.batchCount, { max: 100_000 });
  values.searchCount = parsePositiveInt("--search-count", values.searchCount, { max: 100_000 });
  values.analyticsCount = parsePositiveInt("--analytics-count", values.analyticsCount, { max: 100_000 });
  values.concurrency = parsePositiveInt("--concurrency", values.concurrency, { max: 256 });
  values.saturationConcurrency = parsePositiveInt(
    "--saturation-concurrency",
    values.saturationConcurrency,
    { max: 256 },
  );
  values.timeoutMs = parsePositiveInt("--timeout-ms", values.timeoutMs, { max: 300_000 });
  return values;
}

function expandScenarios(value) {
  const requested = String(value)
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (requested.length === 0) {
    throw new Error("--scenario must contain at least one scenario");
  }
  const expanded = requested.includes("all") ? ALL_SCENARIOS : requested;
  const unknown = expanded.filter((item) => !ALL_SCENARIOS.includes(item));
  if (unknown.length > 0) {
    throw new Error(`Unknown scenario(s): ${unknown.join(", ")}`);
  }
  return [...new Set(expanded)];
}

function buildEvent(runId, sequence) {
  return {
    eventId: `${runId}-${sequence}`,
    timestamp: new Date().toISOString(),
    level: sequence % 10 === 0 ? "WARN" : "INFO",
    service: "load-test",
    environment: "performance",
    eventType: "LOAD_TEST_EVENT",
    message: `reproducible load-test event ${sequence}`,
    traceId: `trace-${runId}-${sequence}`,
    requestId: `request-${runId}-${sequence}`,
    context: {
      loadTest: true,
      sequence,
    },
    tags: {
      runner: "h1",
      runId,
    },
  };
}

function percentile(values, ratio) {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(ratio * sorted.length) - 1);
  return Number(sorted[index].toFixed(3));
}

function summarizeMeasurements(name, measurements, wallDurationMs) {
  const latency = measurements
    .map((measurement) => measurement.durationMs)
    .filter((value) => Number.isFinite(value));
  const statuses = Object.fromEntries(
    [...new Set(measurements.map((measurement) => String(measurement.status)))]
      .sort()
      .map((status) => [
        status,
        measurements.filter((measurement) => String(measurement.status) === status).length,
      ]),
  );
  const acceptedRequests = measurements.filter((measurement) => measurement.accepted).length;
  const acceptedEvents = measurements.reduce(
    (total, measurement) => total + (measurement.acceptedCount ?? 0),
    0,
  );
  const rejectedRequests = measurements.filter((measurement) => measurement.rejected).length;
  const failedRequests = measurements.filter((measurement) => measurement.failed).length;
  const durationSeconds = Math.max(wallDurationMs / 1000, 0.001);

  return {
    name,
    status: failedRequests > 0 ? "failed" : "passed",
    requests: measurements.length,
    acceptedRequests,
    acceptedEvents,
    rejectedRequests,
    failedRequests,
    statuses,
    latencyMs: {
      min: latency.length > 0 ? Number(Math.min(...latency).toFixed(3)) : null,
      p50: percentile(latency, 0.5),
      p95: percentile(latency, 0.95),
      p99: percentile(latency, 0.99),
      max: latency.length > 0 ? Number(Math.max(...latency).toFixed(3)) : null,
      average: latency.length > 0
        ? Number((latency.reduce((sum, value) => sum + value, 0) / latency.length).toFixed(3))
        : null,
    },
    wallDurationMs: Number(wallDurationMs.toFixed(3)),
    requestsPerSecond: Number((measurements.length / durationSeconds).toFixed(3)),
    acceptedEventsPerSecond: Number((acceptedEvents / durationSeconds).toFixed(3)),
    errorSamples: measurements
      .filter((measurement) => measurement.errorCode || measurement.errorMessage)
      .slice(0, 3)
      .map(({ status, errorCode, errorMessage }) => ({ status, errorCode, errorMessage })),
  };
}

function requestErrorCode(body) {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  if (body.error && typeof body.error === "object") {
    return body.error.code;
  }
  return body.code;
}

function timeoutSignal(timeoutMs) {
  if (typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs).unref();
  return controller.signal;
}

async function requestJson({ baseUrl, path, method = "GET", headers = {}, body, timeoutMs }) {
  const started = performance.now();
  let status = 0;
  let responseBody = null;
  let errorMessage;
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeoutSignal(timeoutMs),
    });
    status = response.status;
    const text = await response.text();
    if (text) {
      try {
        responseBody = JSON.parse(text);
      } catch {
        responseBody = null;
      }
    }
    if (!response.ok) {
      errorMessage = requestErrorCode(responseBody) ?? `HTTP_${status}`;
    }
  } catch (error) {
    errorMessage = error instanceof Error ? error.name : "REQUEST_FAILED";
  }
  return {
    status,
    durationMs: performance.now() - started,
    responseBody,
    errorCode: requestErrorCode(responseBody),
    errorMessage,
  };
}

async function runConcurrent({ name, total, concurrency, makeRequest }) {
  const measurements = [];
  let nextIndex = 0;
  const started = performance.now();
  const worker = async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= total) {
        return;
      }
      const response = await makeRequest(index);
      const accepted = response.status >= 200 && response.status < 300;
      const acceptedCount = Number(response.responseBody?.acceptedCount ?? (accepted ? 1 : 0));
      const rejected = response.responseBody?.accepted === false
        || response.status === 429
        || response.status === 503;
      measurements.push({
        status: response.status,
        durationMs: response.durationMs,
        accepted,
        acceptedCount: Number.isFinite(acceptedCount) ? acceptedCount : 0,
        rejected,
        failed: response.status === 0 || response.status >= 500,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(total, concurrency) }, () => worker()),
  );
  return summarizeMeasurements(name, measurements, performance.now() - started);
}

function ingestionHeaders(apiKey) {
  return { "X-API-Key": apiKey };
}

function managementHeaders(bearerToken) {
  return { Authorization: `Bearer ${bearerToken}` };
}

async function runIngestionScenario(name, options, runId) {
  if (!options.apiKey) {
    return {
      name,
      status: "blocked",
      reason: "LM_LOAD_API_KEY or --api-key is required for ingestion scenarios",
    };
  }

  const event = (index) => buildEvent(runId, `${name}-${index}`);
  if (name === "single") {
    return runConcurrent({
      name,
      total: options.totalEvents,
      concurrency: options.concurrency,
      makeRequest: (index) => requestJson({
        baseUrl: options.baseUrl,
        path: "/api/v1/ingest/logs",
        method: "POST",
        headers: ingestionHeaders(options.apiKey),
        body: event(index),
        timeoutMs: options.timeoutMs,
      }),
    });
  }

  if (name === "batch") {
    return runConcurrent({
      name,
      total: options.batchCount,
      concurrency: options.concurrency,
      makeRequest: (index) => requestJson({
        baseUrl: options.baseUrl,
        path: "/api/v1/ingest/logs/batch",
        method: "POST",
        headers: ingestionHeaders(options.apiKey),
        body: {
          events: Array.from({ length: options.batchSize }, (_, eventIndex) =>
            event(index * options.batchSize + eventIndex)),
        },
        timeoutMs: options.timeoutMs,
      }),
    });
  }

  const total = name === "saturation"
    ? Math.max(options.totalEvents * 5, 500)
    : options.totalEvents;
  const concurrency = name === "saturation"
    ? options.saturationConcurrency
    : Math.min(options.totalEvents, Math.max(options.concurrency * 4, 16));
  return runConcurrent({
    name,
    total,
    concurrency,
    makeRequest: (index) => requestJson({
      baseUrl: options.baseUrl,
      path: "/api/v1/ingest/logs",
      method: "POST",
      headers: ingestionHeaders(options.apiKey),
      body: event(index),
      timeoutMs: options.timeoutMs,
    }),
  });
}

function managementPrerequisite(options) {
  if (!options.projectId || !options.bearerToken) {
    return "LM_LOAD_PROJECT_ID and LM_LOAD_BEARER_TOKEN (or matching CLI options) are required";
  }
  return null;
}

async function runManagementScenario(name, options) {
  const missing = managementPrerequisite(options);
  if (missing) {
    return { name, status: "blocked", reason: missing };
  }

  const now = new Date();
  const from = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const to = now.toISOString();
  const query = new URLSearchParams({ from, to, limit: "50" });
  const path = name === "search"
    ? `/api/v1/projects/${encodeURIComponent(options.projectId)}/logs?${query}`
    : `/api/v1/projects/${encodeURIComponent(options.projectId)}/analytics/summary?${query}`;
  const total = name === "search" ? options.searchCount : options.analyticsCount;
  return runConcurrent({
    name,
    total,
    concurrency: options.concurrency,
    makeRequest: () => requestJson({
      baseUrl: options.baseUrl,
      path,
      headers: managementHeaders(options.bearerToken),
      timeoutMs: options.timeoutMs,
    }),
  });
}

async function runUnderIngestionScenario(name, options, runId) {
  if (!options.apiKey) {
    return {
      name,
      status: "blocked",
      reason: "LM_LOAD_API_KEY or --api-key is required for the concurrent ingestion leg",
    };
  }
  const missing = managementPrerequisite(options);
  if (missing) {
    return { name, status: "blocked", reason: missing };
  }

  const queryName = name.startsWith("search") ? "search" : "analytics";
  const [ingestion, query] = await Promise.all([
    runIngestionScenario("burst", options, runId),
    runManagementScenario(queryName, options),
  ]);
  const status = [ingestion.status, query.status].includes("failed")
    ? "failed"
    : [ingestion.status, query.status].includes("blocked")
      ? "blocked"
      : "passed";
  return {
    name,
    status,
    ingestion,
    query,
  };
}

async function runScenario(name, options, runId) {
  if (INGESTION_SCENARIOS.has(name)) {
    return runIngestionScenario(name, options, runId);
  }
  if (MANAGEMENT_SCENARIOS.has(name)) {
    return runManagementScenario(name, options);
  }
  if (UNDER_INGESTION_SCENARIOS.has(name)) {
    return runUnderIngestionScenario(name, options, runId);
  }
  if (name === "livetail") {
    return {
      name,
      status: "not-run",
      reason: "Use frontend/scripts/run-livetail-load.mjs (npm run load:livetail) for the STOMP/WebSocket fan-out run",
    };
  }
  return {
    name,
    status: "not-run",
    reason: "Alert evaluation spike requires a configured notification sink and data reset policy",
  };
}

function safeConfig(options) {
  const sampleEventBytes = Buffer.byteLength(JSON.stringify(buildEvent("sample", 0)), "utf8");
  const safeIntegerEnv = (name, fallback) => {
    const value = Number(process.env[name]);
    return Number.isInteger(value) && value > 0 ? value : fallback;
  };
  const baseUrl = new URL(options.baseUrl);
  return {
    baseUrl: `${baseUrl.protocol}//${baseUrl.host}`,
    scenarios: options.scenarios,
    totalEvents: options.totalEvents,
    batchSize: options.batchSize,
    batchCount: options.batchCount,
    searchCount: options.searchCount,
    analyticsCount: options.analyticsCount,
    concurrency: options.concurrency,
    saturationConcurrency: options.saturationConcurrency,
    timeoutMs: options.timeoutMs,
    skipReadiness: options.skipReadiness,
    sampleEventBytes,
    estimatedBatchPayloadBytes: sampleEventBytes * options.batchSize,
    runtimeConfig: {
      queueCapacity: safeIntegerEnv("INGESTION_QUEUE_CAPACITY", 50_000),
      workerCount: safeIntegerEnv("INGESTION_WORKER_COUNT", 4),
      batchMaxSize: safeIntegerEnv("INGESTION_BATCH_MAX_SIZE", 500),
      batchMaxWaitMs: safeIntegerEnv("INGESTION_BATCH_MAX_WAIT_MS", 500),
      apiKeyRequestsPerSecond: safeIntegerEnv("API_KEY_REQUESTS_PER_SECOND", 100),
      apiKeyBurstCapacity: safeIntegerEnv("API_KEY_BURST_CAPACITY", 200),
      mongodbUriProvided: Boolean(process.env.MONGODB_URI),
      jvmOptionsProvided: Boolean(
        process.env.JAVA_TOOL_OPTIONS
        || process.env.JDK_JAVA_OPTIONS
        || process.env._JAVA_OPTIONS,
      ),
    },
    projectIdProvided: Boolean(options.projectId),
    apiKeyProvided: Boolean(options.apiKey),
    bearerTokenProvided: Boolean(options.bearerToken),
  };
}

function safeCommand(options) {
  return [
    "node",
    "ops/load/run-load-test.mjs",
    "--base-url",
    new URL(options.baseUrl).origin,
    "--scenario",
    options.scenarios.join(","),
    "--total-events",
    options.totalEvents,
    "--batch-size",
    options.batchSize,
    "--concurrency",
    options.concurrency,
    ...(options.skipReadiness ? ["--skip-readiness"] : []),
  ].join(" ");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const runId = `${new Date().toISOString().replace(/[-:.TZ]/g, "")}-${process.pid}`;
  const startedAt = new Date().toISOString();
  const readiness = options.skipReadiness
    ? {
        status: "skipped",
        durationMs: 0,
      }
    : await requestJson({
        baseUrl: options.baseUrl,
        path: "/actuator/health/readiness",
        timeoutMs: options.timeoutMs,
      });
  if (!options.skipReadiness && readiness.status !== 200) {
    throw new Error(
      `Backend readiness check failed with HTTP ${readiness.status || "no response"}`,
    );
  }

  const results = [];
  for (const scenario of options.scenarios) {
    results.push(await runScenario(scenario, options, runId));
  }

  const report = {
    schemaVersion: RUNNER_VERSION,
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    command: safeCommand(options),
    runner: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      cpuCount: os.cpus().length,
      hostname: os.hostname(),
    },
    config: safeConfig(options),
    readiness: {
      status: readiness.status,
      latencyMs: Number(readiness.durationMs.toFixed(3)),
    },
    results,
  };

  if (options.report) {
    const reportPath = resolve(options.report);
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    report.reportPath = reportPath;
  }
  console.log(JSON.stringify(report, null, 2));

  if (results.some((result) => result.status === "blocked" || result.status === "failed")) {
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(`Load test failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
