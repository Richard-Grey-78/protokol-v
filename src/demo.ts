import net from "node:net";
import path from "node:path";

import { loadNetworkPolicyConfig } from "./config/networkPolicy";
import { writeSessionArtifact, writeTelemetryArtifact } from "./export/artifactPipeline";
import { runLabHarnessScenario } from "./lab/harness";
import { createLabReport, writeLabReport } from "./lab/report";
import { buildNetworkDiagnosticsReport } from "./platform/networkDiagnostics";
import { SystemNetworkInspector } from "./platform/systemNetworkInspector";
import { createSkeletonSessionController } from "./index";
import { NetworkProfile } from "./shared/types";

async function withLocalGateway<T>(fn: () => Promise<T>): Promise<T> {
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(7777, "127.0.0.1", () => resolve());
  });

  try {
    return await fn();
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

async function main(): Promise<void> {
  const profile: NetworkProfile = {
    networkId: "demo-network",
    supportsIpv4: true,
    supportsIpv6: true,
    isMetered: false
  };

  await withLocalGateway(async () => {
    const controller = createSkeletonSessionController();
    const policy = loadNetworkPolicyConfig();
    const inspector = new SystemNetworkInspector();
    console.log("Trusted resolvers:", policy.trustedResolvers.join(", "));
    try {
      const started = await controller.start(profile);
      console.log("Session started:", JSON.stringify(started, null, 2));
    } catch (error: unknown) {
      console.log("Session start blocked:", String(error));
      console.log("Current snapshot:", JSON.stringify(controller.snapshot(), null, 2));
    }

    try {
      const changed = await controller.onNetworkChange({
        ...profile,
        networkId: "demo-network-handoff"
      });
      console.log("After network change:", JSON.stringify(changed, null, 2));
    } catch (error: unknown) {
      console.log("Network change blocked:", String(error));
      console.log("Current snapshot:", JSON.stringify(controller.snapshot(), null, 2));
    }

    const stopped = await controller.stop();
    console.log("Session stopped:", JSON.stringify(stopped, null, 2));

    const diagnostics = buildNetworkDiagnosticsReport(
      await inspector.readResolvers(),
      await inspector.readDefaultRoutes(),
      policy
    );
    const sessionDiagnostics = controller.diagnostics();
    const labReport = createLabReport({
      policy,
      snapshot: controller.snapshot(),
      diagnostics,
      telemetry: sessionDiagnostics.telemetry,
      transportDiagnostics: sessionDiagnostics.transportDiagnostics
    });
    const reportPath = writeLabReport(labReport);
    const telemetryPath = writeTelemetryArtifact(sessionDiagnostics.telemetry);
    const artifactPath = writeSessionArtifact({
      exportedAt: new Date().toISOString(),
      kind: "session-artifact",
      policy,
      labReport,
      telemetry: sessionDiagnostics.telemetry,
      transportDiagnostics: sessionDiagnostics.transportDiagnostics
    });
    console.log("Lab report saved to:", reportPath);
    console.log("Telemetry artifact saved to:", telemetryPath);
    const harnessRun = await runLabHarnessScenario({
      controller,
      profile,
      faultProfilePath: path.join(process.cwd(), "lab/profiles/fault-default.json")
    });
    console.log("Harness run profile:", harnessRun.profile.name);
    console.log("Harness report:", harnessRun.reportPath);
    console.log("Harness pcap:", JSON.stringify(harnessRun.pcapCapture, null, 2));
  });
}

void main().catch((error: unknown) => {
  console.error("Demo failed:", error);
});
