import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { writeSessionArtifact, writeTelemetryArtifact } from "../export/artifactPipeline";
import { createLabReport, writeLabReport } from "./report";
import { buildNetworkDiagnosticsReport } from "../platform/networkDiagnostics";
import { SystemNetworkInspector } from "../platform/systemNetworkInspector";
import { SessionController } from "../session/controller";
import { NetworkProfile } from "../shared/types";
import { loadNetworkPolicyConfig } from "../config/networkPolicy";
import { capturePcap, PcapCaptureResult } from "./pcap";

export interface LabFaultProfile {
  readonly name: string;
  readonly packetLossPercent: number;
  readonly latencyMs: number;
  readonly jitterMs: number;
  readonly notes?: string;
}

export interface LabHarnessRunResult {
  readonly profile: LabFaultProfile;
  readonly reportPath: string;
  readonly telemetryPath: string;
  readonly artifactPath: string;
  readonly pcapCapture: PcapCaptureResult;
}

export function loadFaultProfile(
  profilePath = resolve(process.cwd(), "lab", "profiles", "fault-default.json")
): LabFaultProfile {
  return JSON.parse(readFileSync(profilePath, "utf8")) as LabFaultProfile;
}

export async function runLabHarnessScenario(input: {
  readonly controller: SessionController;
  readonly profile: NetworkProfile;
  readonly faultProfilePath?: string;
}): Promise<LabHarnessRunResult> {
  const faultProfile = loadFaultProfile(input.faultProfilePath);
  const inspector = new SystemNetworkInspector();
  const policy = loadNetworkPolicyConfig();

  input.controller.reloadRuntime();

  try {
    await input.controller.start(input.profile);
  } catch {
    // Lab harness records the resulting state even on blocked startup.
  }

  const diagnostics = buildNetworkDiagnosticsReport(
    await inspector.readResolvers(),
    await inspector.readDefaultRoutes(),
    policy
  );
  const pcapCapture = await capturePcap({
    durationMs: 3000,
    captureFilter: "tcp port 443 or tcp port 7777"
  });
  const sessionDiagnostics = input.controller.diagnostics();
  const telemetry = sessionDiagnostics.telemetry;
  const report = createLabReport({
    policy,
    snapshot: input.controller.snapshot(),
    diagnostics,
    telemetry,
    transportDiagnostics: sessionDiagnostics.transportDiagnostics
  });

  mkdirSync(resolve(process.cwd(), "lab", "reports"), { recursive: true });
  mkdirSync(resolve(process.cwd(), "lab", "analysis"), { recursive: true });
  const suffix = `${faultProfile.name}-${Date.now()}`;
  const reportPath = writeLabReport(report, resolve(process.cwd(), "lab", "reports", `lab-report-${suffix}.json`));
  const telemetryPath = writeTelemetryArtifact(
    telemetry,
    resolve(process.cwd(), "exports", `telemetry-${suffix}.json`)
  );
  const artifactPath = writeSessionArtifact(
    {
      exportedAt: new Date().toISOString(),
      kind: "session-artifact",
      policy,
      labReport: report,
      telemetry,
      transportDiagnostics: sessionDiagnostics.transportDiagnostics
    },
    resolve(process.cwd(), "exports", `session-artifact-${suffix}.json`)
  );

  writeFileSync(
    resolve(process.cwd(), "lab", "analysis", `analysis-${suffix}.json`),
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        faultProfile,
        snapshot: input.controller.snapshot(),
        telemetryCount: telemetry.length,
        pcapCapture
      },
      null,
      2
    ),
    "utf8"
  );

  return {
    profile: faultProfile,
    reportPath,
    telemetryPath,
    artifactPath,
    pcapCapture
  };
}
