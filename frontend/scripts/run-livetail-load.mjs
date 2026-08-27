#!/usr/bin/env node

import os from "node:os";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { Client } from "@stomp/stompjs";

const SCHEMA_VERSION = "1";
const DEFAULT_BASE_URL = "http://localhost:8080";
const DEFAULT_EVENTS = 30;
const DEFAULT_CLIENTS = 2;
const DEFAULT_INGESTION_CONCURRENCY = 8;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CONNECT_SETTLE_MS = 250;
const DEFAULT_SETTLE_MS = 5_000;
const MAX_EVENTS = 5_000;
const MAX_CLIENTS = 3;

function printHelp() {
  console.log(`Usage: npm run load:livetail -- [options]

Runs a bounded native-WebSocket/STOMP fan-out scenario against a running Log
Monitoring backend. Credentials are read from environment variables and are
never written to the report or console output.

Required environment variables:
  LM_LOAD_API_KEY             Project-scoped ingestion key
  LM_LOAD_BEARER_TOKEN        Management access JWT for the STOMP CONNECT
  LM_LOAD_PROJECT_ID          Project subscribed by every client

Options:
  --base-url URL              Backend origin (LM_LOAD_BASE_URL, default ${DEFAULT_BASE_URL})
  --ws-url URL                STOMP WebSocket URL (LM_LOAD_WS_URL, default derived from base URL)
  --project-id ID             Project subscription target (LM_LOAD_PROJECT_ID)
  --events N                  Accepted-event target (default: ${DEFAULT_EVENTS})
  --clients N                 Concurrent STOMP clients, maximum ${MAX_CLIENTS} (default: ${DEFAULT_CLIENTS})
  --ingestion-concurrency N   Concurrent HTTP producers (default: ${DEFAULT_INGESTION_CONCURRENCY})
  --timeout-ms N              Per-request timeout (default: ${DEFAULT_TIMEOUT_MS})
  --connect-settle-ms N       Wait after SUBSCRIBE before producing (default: ${DEFAULT_CONNECT_SETTLE_MS})
  --settle-ms N               Delivery drain deadline (default: ${DEFAULT_SETTLE_MS})
  --report PATH               Write a JSON report to PATH
  --help                      Show this help

Example:
  LM_LOAD_API_KEY=... LM_LOAD_BEARER_TOKEN=... LM_LOAD_PROJECT_ID=... \\
    npm run load:livetail -- --events 100 --clients 3 --report load-test-results/livetail.json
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
    wsUrl: process.env.LM_LOAD_WS_URL ?? "",
    projectId: process.env.LM_LOAD_PROJECT_ID ?? "",
    events: DEFAULT_EVENTS,
    clients: DEFAULT_CLIENTS,
    ingestionConcurrency: DEFAULT_INGESTION_CONCURRENCY,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    connectSettleMs: DEFAULT_CONNECT_SETTLE_MS,
    settleMs: DEFAULT_SETTLE_MS,
    report: "",
  };
  const aliases = new Map([
    ["--base-url", "baseUrl"],
    ["--ws-url", "wsUrl"],
    ["--project-id", "projectId"],
    ["--events", "events"],
    ["--total-events", "events"],
    ["--clients", "clients"],
    ["--ingestion-concurrency", "ingestionConcurrency"],
    ["--timeout-ms", "timeoutMs"],
    ["--connect-settle-ms", "connectSettleMs"],
    ["--settle-ms", "settleMs"],
    ["--report", "report"],
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") {
      printHelp();
      process.exit(0);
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

  const baseUrl = new URL(String(values.baseUrl));
  if (!["http:", "https:"].includes(baseUrl.protocol)) {
    throw new Error("--base-url must use http:// or https://");
  }
  values.baseUrl = baseUrl.origin;
  if (!values.wsUrl) {
    values.wsUrl = `${baseUrl.protocol === "https:" ? "wss:" : "ws:"}//${baseUrl.host}/ws-logs`;
  }
  const wsUrl = new URL(String(values.wsUrl));
  if (!["ws:", "wss:"].includes(wsUrl.protocol)) {
    throw new Error("--ws-url must use ws:// or wss://");
  }
  values.wsUrl = wsUrl.toString();
  values.events = parsePositiveInt("--events", values.events, {
    max: MAX_EVENTS,
  });
  values.clients = parsePositiveInt("--clients", values.clients, {
    max: MAX_CLIENTS,
  });
  values.ingestionConcurrency = parsePositiveInt(
    "--ingestion-concurrency",
    values.ingestionConcurrency,
    { max: 64 },
  );
  values.timeoutMs = parsePositiveInt("--timeout-ms", values.timeoutMs, {
    max: 300_000,
  });
  values.connectSettleMs = parsePositiveInt(
    "--connect-settle-ms",
    values.connectSettleMs,
    { max: 5_000 },
  );
  values.settleMs = parsePositiveInt("--settle-ms", values.settleMs, {
    max: 60_000,
  });
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(values.projectId)) {
    throw new Error(
      "--project-id or LM_LOAD_PROJECT_ID must be 1-128 safe project characters",
    );
  }
  return values;
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function timeoutSignal(timeoutMs) {
  if (typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs).unref();
  return controller.signal;
}

function requestErrorCode(body) {
  if (!body || typeof body !== "object") return undefined;
  if (body.error && typeof body.error === "object") return body.error.code;
  return body.code;
}

async function requestJson({ baseUrl, path, headers, body, timeoutMs }) {
  const started = performance.now();
  let status = 0;
  let responseBody = null;
  let errorCode;
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
      signal: timeoutSignal(timeoutMs),
    });
    status = response.status;
    const responseText = await response.text();
    if (responseText) {
      try {
        responseBody = JSON.parse(responseText);
      } catch {
        responseBody = null;
      }
    }
    errorCode = requestErrorCode(responseBody);
    if (!response.ok && !errorCode) errorCode = `HTTP_${status}`;
  } catch (error) {
    errorCode = error instanceof Error ? error.name : "REQUEST_FAILED";
  }
  return {
    status,
    durationMs: performance.now() - started,
    responseBody,
    errorCode,
  };
}

function percentile(values, ratio) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(
    sorted.length - 1,
    Math.ceil(ratio * sorted.length) - 1,
  );
  return Number(sorted[index].toFixed(3));
}

function summarize(values) {
  const valid = values.filter((value) => Number.isFinite(value) && value >= 0);
  return {
    count: valid.length,
    min: valid.length > 0 ? Number(Math.min(...valid).toFixed(3)) : null,
    p50: percentile(valid, 0.5),
    p95: percentile(valid, 0.95),
    p99: percentile(valid, 0.99),
    max: valid.length > 0 ? Number(Math.max(...valid).toFixed(3)) : null,
    average:
      valid.length > 0
        ? Number(
            (
              valid.reduce((sum, value) => sum + value, 0) / valid.length
            ).toFixed(3),
          )
        : null,
  };
}

function buildEvent(runId, sequence) {
  const sentAtMs = Date.now();
  return {
    eventId: `livetail-${runId}-${sequence}`,
    timestamp: new Date(sentAtMs).toISOString(),
    level: "INFO",
    service: "livetail-load",
    environment: "performance",
    eventType: "LIVETAIL_LOAD_EVENT",
    message: `reproducible live-tail fan-out event ${sequence}`,
    traceId: `livetail-trace-${runId}-${sequence}`,
    requestId: `livetail-request-${runId}-${sequence}`,
    context: {
      loadTest: "livetail",
      runId,
      sequence,
      sentAtMs,
    },
    tags: {
      runner: "livetail",
      runId,
    },
  };
}

function createClientState(index) {
  return {
    index,
    client: null,
    subscription: null,
    connectedAtMs: null,
    connectionLatencyMs: null,
    connectionError: null,
    messages: [],
    messageEventIds: new Set(),
    duplicateMessages: 0,
    invalidMessages: 0,
    disconnected: false,
  };
}

function createStompClient(state, options, runId) {
  return new Promise((resolveConnection, rejectConnection) => {
    let settled = false;
    const client = new Client({
      webSocketFactory: () => new WebSocket(options.wsUrl),
      connectHeaders: {
        Authorization: `Bearer ${process.env.LM_LOAD_BEARER_TOKEN}`,
      },
      reconnectDelay: 0,
      heartbeatIncoming: 0,
      heartbeatOutgoing: 0,
      debug: () => {},
    });
    state.client = client;

    const failBeforeConnect = (errorCode) => {
      state.connectionError = errorCode;
      if (!settled) {
        settled = true;
        rejectConnection(new Error(errorCode));
      }
    };

    client.onConnect = () => {
      try {
        const destination = `/user/queue/projects/${options.projectId}/livetail`;
        state.subscription = client.subscribe(destination, (message) => {
          const arrivalAtMs = Date.now();
          let event;
          try {
            event = JSON.parse(message.body);
          } catch {
            state.invalidMessages += 1;
            return;
          }
          if (
            !event ||
            typeof event !== "object" ||
            typeof event.eventId !== "string"
          ) {
            state.invalidMessages += 1;
            return;
          }
          if (state.messageEventIds.has(event.eventId)) {
            state.duplicateMessages += 1;
          }
          state.messageEventIds.add(event.eventId);
          const context =
            event.context && typeof event.context === "object"
              ? event.context
              : {};
          state.messages.push({
            eventId: event.eventId,
            receivedAtMs: Date.parse(event.receivedAt),
            sentAtMs: Number(context.sentAtMs),
            arrivalAtMs,
            runId,
          });
        });
        state.connectedAtMs = Date.now();
        state.connectionLatencyMs = state.connectedAtMs - connectionStartedAt;
        settled = true;
        resolveConnection(state);
      } catch {
        failBeforeConnect("SUBSCRIPTION_FAILED");
      }
    };
    client.onStompError = (frame) => {
      failBeforeConnect(frame.headers?.message ? "STOMP_ERROR" : "STOMP_ERROR");
    };
    client.onWebSocketError = () => failBeforeConnect("WEBSOCKET_ERROR");
    client.onWebSocketClose = () => {
      state.disconnected = true;
      if (!settled) failBeforeConnect("WEBSOCKET_CLOSED_BEFORE_CONNECT");
    };

    const connectionStartedAt = Date.now();
    try {
      client.activate();
    } catch {
      failBeforeConnect("WEBSOCKET_ACTIVATION_FAILED");
    }
  });
}

async function connectClients(options, runId) {
  if (typeof WebSocket !== "function") {
    return {
      states: [],
      failures: options.clients,
      reason: "Node WebSocket is unavailable; run the harness on Node 22+",
    };
  }
  const states = Array.from({ length: options.clients }, (_, index) =>
    createClientState(index + 1),
  );
  const results = await Promise.allSettled(
    states.map((state) => createStompClient(state, options, runId)),
  );
  const connectedStates = states.filter(
    (_, index) => results[index].status === "fulfilled",
  );
  const connected = connectedStates.length;
  return {
    states,
    connectedStates,
    failures: options.clients - connected,
    reason:
      connected === 0
        ? "No STOMP client completed CONNECT and SUBSCRIBE"
        : null,
  };
}

async function ingestEvents(options, runId) {
  const measurements = [];
  const acceptedEventIds = new Set();
  let nextIndex = 0;
  const startedAt = performance.now();
  const worker = async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= options.events) return;
      const event = buildEvent(runId, index);
      const response = await requestJson({
        baseUrl: options.baseUrl,
        path: "/api/v1/ingest/logs",
        headers: { "X-API-Key": process.env.LM_LOAD_API_KEY },
        body: event,
        timeoutMs: options.timeoutMs,
      });
      const accepted =
        response.status === 202 && response.responseBody?.accepted === true;
      if (accepted) acceptedEventIds.add(event.eventId);
      measurements.push({
        eventId: event.eventId,
        status: response.status,
        durationMs: response.durationMs,
        accepted,
        errorCode: response.errorCode,
      });
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(options.events, options.ingestionConcurrency) },
      () => worker(),
    ),
  );
  const durations = measurements.map((measurement) => measurement.durationMs);
  const rejected = measurements.filter((measurement) => !measurement.accepted);
  return {
    requests: measurements.length,
    acceptedEvents: acceptedEventIds.size,
    rejectedRequests: rejected.length,
    failedRequests: measurements.filter(
      (measurement) => measurement.status === 0 || measurement.status >= 500,
    ).length,
    statuses: Object.fromEntries(
      [
        ...new Set(
          measurements.map((measurement) => String(measurement.status)),
        ),
      ]
        .sort()
        .map((status) => [
          status,
          measurements.filter(
            (measurement) => String(measurement.status) === status,
          ).length,
        ]),
    ),
    latencyMs: summarize(durations),
    wallDurationMs: Number((performance.now() - startedAt).toFixed(3)),
    acceptedEventIds,
    errorCodes: [
      ...new Set(
        rejected.map((measurement) => measurement.errorCode).filter(Boolean),
      ),
    ].slice(0, 3),
  };
}

function deliveryMeasurements(states, acceptedEventIds) {
  const receivedEventIds = new Set();
  const serverToClient = [];
  const producerToClient = [];
  let duplicateMessages = 0;
  let invalidMessages = 0;
  for (const state of states) {
    duplicateMessages += state.duplicateMessages;
    invalidMessages += state.invalidMessages;
    for (const message of state.messages) {
      receivedEventIds.add(`${state.index}:${message.eventId}`);
      if (acceptedEventIds.has(message.eventId)) {
        if (Number.isFinite(message.receivedAtMs)) {
          serverToClient.push(message.arrivalAtMs - message.receivedAtMs);
        }
        if (Number.isFinite(message.sentAtMs)) {
          producerToClient.push(message.arrivalAtMs - message.sentAtMs);
        }
      }
    }
  }
  const expectedDeliveries = acceptedEventIds.size * states.length;
  const uniqueAcceptedDeliveries = [...receivedEventIds].filter((key) => {
    const eventId = key.slice(key.indexOf(":") + 1);
    return acceptedEventIds.has(eventId);
  }).length;
  return {
    expectedDeliveries,
    uniqueAcceptedDeliveries,
    missingDeliveries: Math.max(
      0,
      expectedDeliveries - uniqueAcceptedDeliveries,
    ),
    duplicateMessages,
    invalidMessages,
    serverToClientLatencyMs: summarize(serverToClient),
    producerToClientLatencyMs: summarize(producerToClient),
    messagesByClient: states.map((state) => ({
      client: state.index,
      connected: state.connectedAtMs !== null,
      receivedMessages: state.messages.length,
      duplicateMessages: state.duplicateMessages,
      invalidMessages: state.invalidMessages,
      connectionLatencyMs: state.connectionLatencyMs,
      connectionError: state.connectionError,
      disconnected: state.disconnected,
    })),
  };
}

async function waitForDeliveries(states, acceptedEventIds, settleMs) {
  const expected = acceptedEventIds.size * states.length;
  const deadline = Date.now() + settleMs;
  while (Date.now() < deadline) {
    const received = states.reduce(
      (total, state) =>
        total +
        state.messages.filter((message) =>
          acceptedEventIds.has(message.eventId),
        ).length,
      0,
    );
    if (expected > 0 && received >= expected) return;
    await delay(Math.min(100, Math.max(10, deadline - Date.now())));
  }
}

async function disconnectClients(states) {
  await Promise.all(
    states.map(async (state) => {
      if (!state.client) return;
      try {
        await state.client.deactivate();
      } catch {
        state.connectionError ??= "DISCONNECT_FAILED";
      }
    }),
  );
}

async function readiness(options) {
  const startedAt = performance.now();
  try {
    const response = await fetch(
      `${options.baseUrl}/actuator/health/readiness`,
      {
        headers: { Accept: "application/json" },
        signal: timeoutSignal(options.timeoutMs),
      },
    );
    return {
      status: response.status,
      latencyMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  } catch {
    return {
      status: 0,
      latencyMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }
}

function safeConfig(options) {
  return {
    baseUrl: new URL(options.baseUrl).origin,
    wsUrl: `${new URL(options.wsUrl).protocol}//${new URL(options.wsUrl).host}${new URL(options.wsUrl).pathname}`,
    projectIdProvided: Boolean(options.projectId),
    apiKeyProvided: Boolean(process.env.LM_LOAD_API_KEY),
    bearerTokenProvided: Boolean(process.env.LM_LOAD_BEARER_TOKEN),
    events: options.events,
    clients: options.clients,
    ingestionConcurrency: options.ingestionConcurrency,
    timeoutMs: options.timeoutMs,
    connectSettleMs: options.connectSettleMs,
    settleMs: options.settleMs,
  };
}

function safeCommand(options) {
  return [
    "npm",
    "run",
    "load:livetail",
    "--",
    "--base-url",
    new URL(options.baseUrl).origin,
    "--events",
    options.events,
    "--clients",
    options.clients,
    "--ingestion-concurrency",
    options.ingestionConcurrency,
  ].join(" ");
}

async function backendLiveTailMetrics(options) {
  try {
    const response = await fetch(
      `${options.baseUrl}/api/v1/system/health-dashboard`,
      {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${process.env.LM_LOAD_BEARER_TOKEN}`,
        },
        signal: timeoutSignal(options.timeoutMs),
      },
    );
    if (!response.ok) return null;
    const snapshot = await response.json();
    return {
      activeSessions: snapshot.liveTail?.activeSessions ?? null,
      activeSubscriptions: snapshot.liveTail?.activeSubscriptions ?? null,
      eventsSentTotal: snapshot.liveTail?.eventsSentTotal ?? null,
      eventsDroppedTotal: snapshot.liveTail?.eventsDroppedTotal ?? null,
      authorizationFailuresTotal:
        snapshot.liveTail?.authorizationFailuresTotal ?? null,
      deliveryCount: snapshot.liveTail?.deliveryCount ?? null,
      averageDeliveryDurationMs:
        snapshot.liveTail?.averageDeliveryDurationMs ?? null,
      maxDeliveryDurationMs: snapshot.liveTail?.maxDeliveryDurationMs ?? null,
    };
  } catch {
    return null;
  }
}

function backendLiveTailMetricDelta(before, after) {
  if (!before || !after) return null;
  const delta = {};
  for (const name of [
    "eventsSentTotal",
    "eventsDroppedTotal",
    "authorizationFailuresTotal",
    "deliveryCount",
  ]) {
    if (Number.isFinite(before[name]) && Number.isFinite(after[name])) {
      delta[name] = after[name] - before[name];
    }
  }
  return delta;
}

async function writeReportIfRequested(report, reportPath) {
  if (!reportPath) return;
  const resolvedPath = resolve(reportPath);
  await mkdir(dirname(resolvedPath), { recursive: true });
  await writeFile(resolvedPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  report.reportPath = resolvedPath;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const runId = `${new Date().toISOString().replace(/[-:.TZ]/g, "")}-${process.pid}`;
  const startedAt = new Date().toISOString();
  const report = {
    schemaVersion: SCHEMA_VERSION,
    runId,
    startedAt,
    finishedAt: null,
    command: safeCommand(options),
    runner: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      cpuCount: os.cpus().length,
      hostname: os.hostname(),
    },
    config: safeConfig(options),
    readiness: null,
    connection: null,
    ingestion: null,
    delivery: null,
    backendMetrics: {
      before: null,
      after: null,
      delta: null,
    },
    status: "blocked",
  };

  const missing = [
    ["LM_LOAD_API_KEY", process.env.LM_LOAD_API_KEY],
    ["LM_LOAD_BEARER_TOKEN", process.env.LM_LOAD_BEARER_TOKEN],
    ["LM_LOAD_PROJECT_ID", options.projectId],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    report.reason = `${missing.join(", ")} is required`;
    report.finishedAt = new Date().toISOString();
    await writeReportIfRequested(report, options.report);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 2;
    return;
  }

  report.readiness = await readiness(options);
  if (report.readiness.status !== 200) {
    report.reason = `Backend readiness check failed with HTTP ${report.readiness.status || "no response"}`;
    report.finishedAt = new Date().toISOString();
    await writeReportIfRequested(report, options.report);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 2;
    return;
  }

  report.backendMetrics.before = await backendLiveTailMetrics(options);
  const connected = await connectClients(options, runId);
  report.connection = {
    requestedClients: options.clients,
    connectedClients: connected.connectedStates.length,
    failedClients: connected.failures,
    reason: connected.reason,
  };
  if (connected.connectedStates.length === 0) {
    report.reason = connected.reason ?? "No STOMP client connected";
    await disconnectClients(connected.states);
    report.finishedAt = new Date().toISOString();
    await writeReportIfRequested(report, options.report);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 2;
    return;
  }

  await delay(options.connectSettleMs);
  const ingestion = await ingestEvents(options, runId);
  report.ingestion = {
    requests: ingestion.requests,
    acceptedEvents: ingestion.acceptedEvents,
    rejectedRequests: ingestion.rejectedRequests,
    failedRequests: ingestion.failedRequests,
    statuses: ingestion.statuses,
    latencyMs: ingestion.latencyMs,
    wallDurationMs: ingestion.wallDurationMs,
    errorCodes: ingestion.errorCodes,
  };
  await waitForDeliveries(
    connected.connectedStates,
    ingestion.acceptedEventIds,
    options.settleMs,
  );
  report.delivery = deliveryMeasurements(
    connected.connectedStates,
    ingestion.acceptedEventIds,
  );
  await disconnectClients(connected.states);
  report.delivery = deliveryMeasurements(
    connected.connectedStates,
    ingestion.acceptedEventIds,
  );
  report.backendMetrics.after = await backendLiveTailMetrics(options);
  report.backendMetrics.delta = backendLiveTailMetricDelta(
    report.backendMetrics.before,
    report.backendMetrics.after,
  );

  const postConnectFailures = connected.connectedStates.filter(
    (state) => state.connectionError !== null,
  ).length;

  report.status =
    connected.failures === 0 &&
    postConnectFailures === 0 &&
    ingestion.acceptedEvents === options.events &&
    ingestion.rejectedRequests === 0 &&
    ingestion.failedRequests === 0 &&
    report.delivery.missingDeliveries === 0 &&
    report.delivery.duplicateMessages === 0 &&
    report.delivery.invalidMessages === 0
      ? "passed"
      : "failed";
  if (report.status === "failed") {
    report.reason =
      "The bounded fan-out run observed rejected ingestion, connection errors, or incomplete delivery";
  }
  report.finishedAt = new Date().toISOString();
  await writeReportIfRequested(report, options.report);
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== "passed") process.exitCode = 2;
}

main().catch(async (error) => {
  console.error(
    `Live-tail load failed: ${error instanceof Error ? error.message : error}`,
  );
  process.exitCode = 1;
});
