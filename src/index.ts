import { BootstrapManager } from "./bootstrap/manager";
import { loadNetworkPolicyConfig } from "./config/networkPolicy";
import { loadPlatformPolicySet } from "./config/platformPolicy";
import { SecureDnsManager } from "./dns/secureDnsManager";
import { LeakGuard } from "./leakguard/leakGuard";
import { SystemNetworkInspector } from "./platform/systemNetworkInspector";
import { PolicyEngine } from "./policy/engine";
import { SessionController } from "./session/controller";
import { TelemetryManager } from "./telemetry/manager";
import { ConfigDrivenTransportAdapter } from "./transport/adapter";
import { TunnelManager } from "./tunnel/manager";
import { NetworkProfile } from "./shared/types";

export function createSkeletonSessionController(): SessionController {
  const transport = new ConfigDrivenTransportAdapter();
  const tunnelManager = new TunnelManager(transport);
  const policy = loadNetworkPolicyConfig();
  const platformPolicy = loadPlatformPolicySet();
  const inspector = new SystemNetworkInspector(undefined, platformPolicy);

  return new SessionController(
    new BootstrapManager(),
    new SecureDnsManager({ policy, platformPolicy }, inspector),
    new LeakGuard(inspector, policy),
    new PolicyEngine(),
    new TelemetryManager(),
    tunnelManager
  );
}

export async function runDemo(profile: NetworkProfile): Promise<void> {
  const controller = createSkeletonSessionController();
  await controller.start(profile);
}
