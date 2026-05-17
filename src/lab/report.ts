import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { NetworkPolicyConfig } from "../config/networkPolicy";
import { NetworkDiagnosticsReport } from "../platform/networkDiagnostics";
import { SessionSnapshot, TransportDiagnosticsSnapshot } from "../shared/types";
import { TelemetryEvent } from "../telemetry/manager";

export const LAB_REPORT_SCHEMA_VERSION = "2.0.0";

export interface LabReport {
  readonly schemaVersion: string;
  readonly createdAt: string;
  readonly policy: NetworkPolicyConfig;
  readonly snapshot: SessionSnapshot;
  readonly diagnostics: NetworkDiagnosticsReport;
  readonly telemetry: readonly TelemetryEvent[];
  readonly transportDiagnostics?: TransportDiagnosticsSnapshot;
}

export function createLabReport(input: {
  readonly policy: NetworkPolicyConfig;
  readonly snapshot: SessionSnapshot;
  readonly diagnostics: NetworkDiagnosticsReport;
  readonly telemetry: readonly TelemetryEvent[];
  readonly transportDiagnostics?: TransportDiagnosticsSnapshot;
}): LabReport {
  return {
    schemaVersion: LAB_REPORT_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    policy: input.policy,
    snapshot: input.snapshot,
    diagnostics: input.diagnostics,
    telemetry: input.telemetry,
    transportDiagnostics: input.transportDiagnostics
  };
}

export function writeLabReport(
  report: LabReport,
  outputPath = resolve(process.cwd(), "lab", "reports", `lab-report-${Date.now()}.json`)
): string {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(report, null, 2), "utf8");
  return outputPath;
}
