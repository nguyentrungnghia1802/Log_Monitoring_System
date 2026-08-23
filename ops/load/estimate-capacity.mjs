#!/usr/bin/env node

import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import process from "node:process";

const SECONDS_PER_DAY = 86_400;
const BYTES_PER_GIB = 1024 ** 3;

function help() {
  console.log(`Usage: node ops/load/estimate-capacity.mjs [options]

Estimates MongoDB storage, TTL volume, queue headroom, and operational limits
from declared workload assumptions. It does not claim production capacity.

Required:
  --events-per-day N          Expected structured events per day
  --average-event-bytes N     Average stored event size in bytes

Optional:
  --retention-days N          Active retention (default: 30)
  --index-overhead-percent N  Index/storage overhead (default: 35)
  --replication-factor N      Storage copies (default: 1)
  --queue-capacity N          In-memory queue capacity (default: 50000)
  --worker-count N             Persistence workers (default: 4)
  --batch-size N               Worker batch maximum (default: 500)
  --batch-wait-ms N            Worker batch maximum wait (default: 500)
  --measured-events-per-second N  Measured accepted throughput, if known
  --live-tail-clients N       Expected concurrent clients (default: 0)
  --alert-events-per-minute N Expected alert-triggering volume (default: 0)
  --report PATH                Write JSON report to PATH
  --help                      Show this help
`);
}

function positiveNumber(name, value, { integer = false, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number(value);
  const valid = Number.isFinite(parsed)
    && parsed > 0
    && parsed <= max
    && (!integer || Number.isInteger(parsed));
  if (!valid) {
    throw new Error(`${name} must be a positive ${integer ? "integer" : "number"} <= ${max}`);
  }
  return parsed;
}

function parseArgs(argv) {
  const values = {
    eventsPerDay: null,
    averageEventBytes: null,
    retentionDays: 30,
    indexOverheadPercent: 35,
    replicationFactor: 1,
    queueCapacity: 50_000,
    workerCount: 4,
    batchSize: 500,
    batchWaitMs: 500,
    measuredEventsPerSecond: null,
    liveTailClients: 0,
    alertEventsPerMinute: 0,
    report: "",
  };
  const names = new Map([
    ["--events-per-day", "eventsPerDay"],
    ["--average-event-bytes", "averageEventBytes"],
    ["--retention-days", "retentionDays"],
    ["--index-overhead-percent", "indexOverheadPercent"],
    ["--replication-factor", "replicationFactor"],
    ["--queue-capacity", "queueCapacity"],
    ["--worker-count", "workerCount"],
    ["--batch-size", "batchSize"],
    ["--batch-wait-ms", "batchWaitMs"],
    ["--measured-events-per-second", "measuredEventsPerSecond"],
    ["--live-tail-clients", "liveTailClients"],
    ["--alert-events-per-minute", "alertEventsPerMinute"],
    ["--report", "report"],
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") {
      help();
      process.exit(0);
    }
    const key = names.get(argument);
    if (!key) {
      throw new Error(`Unknown option: ${argument}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${argument} requires a value`);
    }
    values[key] = value;
    index += 1;
  }

  values.eventsPerDay = positiveNumber("--events-per-day", values.eventsPerDay, { max: 1e12 });
  values.averageEventBytes = positiveNumber("--average-event-bytes", values.averageEventBytes, { max: 1e9 });
  values.retentionDays = positiveNumber("--retention-days", values.retentionDays, { integer: true, max: 3650 });
  values.indexOverheadPercent = positiveNumber(
    "--index-overhead-percent",
    values.indexOverheadPercent,
    { max: 1000 },
  );
  values.replicationFactor = positiveNumber("--replication-factor", values.replicationFactor, { integer: true, max: 20 });
  values.queueCapacity = positiveNumber("--queue-capacity", values.queueCapacity, { integer: true, max: 1e9 });
  values.workerCount = positiveNumber("--worker-count", values.workerCount, { integer: true, max: 256 });
  values.batchSize = positiveNumber("--batch-size", values.batchSize, { integer: true, max: 5000 });
  values.batchWaitMs = positiveNumber("--batch-wait-ms", values.batchWaitMs, { integer: true, max: 300_000 });
  values.measuredEventsPerSecond = values.measuredEventsPerSecond == null
    ? null
    : positiveNumber("--measured-events-per-second", values.measuredEventsPerSecond, { max: 1e9 });
  values.liveTailClients = Number(values.liveTailClients);
  values.alertEventsPerMinute = Number(values.alertEventsPerMinute);
  if (!Number.isInteger(values.liveTailClients) || values.liveTailClients < 0) {
    throw new Error("--live-tail-clients must be a non-negative integer");
  }
  if (!Number.isFinite(values.alertEventsPerMinute) || values.alertEventsPerMinute < 0) {
    throw new Error("--alert-events-per-minute must be a non-negative number");
  }
  return values;
}

function round(value) {
  return Number(value.toFixed(3));
}

function bytes(value) {
  return {
    bytes: Math.round(value),
    gib: round(value / BYTES_PER_GIB),
  };
}

function estimate(values) {
  const rawPerDay = values.eventsPerDay * values.averageEventBytes;
  const indexPerDay = rawPerDay * (values.indexOverheadPercent / 100);
  const logicalPerDay = rawPerDay + indexPerDay;
  const retainedLogical = logicalPerDay * values.retentionDays;
  const physicalPerDay = logicalPerDay * values.replicationFactor;
  const retainedPhysical = retainedLogical * values.replicationFactor;
  const averageEventsPerSecond = values.eventsPerDay / SECONDS_PER_DAY;
  const queueSecondsAtAverageRate = values.queueCapacity / averageEventsPerSecond;
  const queueSecondsAtMeasuredRate = values.measuredEventsPerSecond == null
    ? null
    : values.queueCapacity / values.measuredEventsPerSecond;
  const measuredPerWorker = values.measuredEventsPerSecond == null
    ? null
    : values.measuredEventsPerSecond / values.workerCount;
  const recommendedWorkersAt70Percent = measuredPerWorker == null
    ? null
    : Math.ceil(averageEventsPerSecond / (measuredPerWorker * 0.7));

  return {
    schemaVersion: "1",
    generatedAt: new Date().toISOString(),
    assumptions: {
      eventsPerDay: values.eventsPerDay,
      averageEventBytes: values.averageEventBytes,
      retentionDays: values.retentionDays,
      indexOverheadPercent: values.indexOverheadPercent,
      replicationFactor: values.replicationFactor,
      averageEventsPerSecond: round(averageEventsPerSecond),
      liveTailClients: values.liveTailClients,
      alertEventsPerMinute: values.alertEventsPerMinute,
    },
    storage: {
      rawPerDay: bytes(rawPerDay),
      indexOverheadPerDay: bytes(indexPerDay),
      logicalPerDay: bytes(logicalPerDay),
      physicalPerDay: bytes(physicalPerDay),
      activeLogicalRetention: bytes(retainedLogical),
      activePhysicalRetention: bytes(retainedPhysical),
    },
    queue: {
      capacityEvents: values.queueCapacity,
      workerCount: values.workerCount,
      batchSize: values.batchSize,
      batchWaitMs: values.batchWaitMs,
      bufferSecondsAtAverageRate: round(queueSecondsAtAverageRate),
      bufferSecondsAtMeasuredRate: queueSecondsAtMeasuredRate == null
        ? null
        : round(queueSecondsAtMeasuredRate),
    },
    tuning: {
      measuredEventsPerSecond: values.measuredEventsPerSecond,
      measuredEventsPerSecondPerWorker: measuredPerWorker == null ? null : round(measuredPerWorker),
      recommendedWorkersAt70Percent: recommendedWorkersAt70Percent,
      note: values.measuredEventsPerSecond == null
        ? "Provide a measured accepted throughput before using worker guidance."
        : "Worker guidance is an estimate from the declared local measurement, not a production SLO.",
    },
    operations: {
      liveTailClients: values.liveTailClients,
      alertEventsPerMinute: values.alertEventsPerMinute,
      alertEventsPerDay: round(values.alertEventsPerMinute * 1440),
      warnings: [
        "Validate average event size from representative sanitized data.",
        "Validate index overhead with MongoDB stats after representative ingestion.",
        "Set disk alerts below the operational reserve, not at the calculated retention ceiling.",
      ],
    },
  };
}

async function main() {
  const values = parseArgs(process.argv.slice(2));
  const report = estimate(values);
  if (values.report) {
    const path = resolve(values.report);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    report.reportPath = path;
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(`Capacity estimate failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
