import { resolve } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import { StealthServer } from "./stealthServer";
import { SessionController } from "../session/controller";
import { BootstrapManager } from "../bootstrap/manager";
import { LeakGuard } from "../leakguard/leakGuard";
import { SecureDnsManager } from "../dns/secureDnsManager";
import { PolicyEngine } from "../policy/engine";
import { TelemetryManager } from "../telemetry/manager";
import { TunnelManager } from "../tunnel/manager";
import { ConfigDrivenTransportAdapter } from "../transport/adapter";
import { NetworkProfile } from "../shared/types";
import { defaultNetworkPolicyConfig } from "../config/networkPolicy";
import { exec } from "node:child_process";

async function runE2E() {
  console.log("[E2E] Starting Local E2E Test Runner...");

  const LAB_PORT = 19999;
  
  // 1. Start the Stealth Server
  const server = new StealthServer({ port: LAB_PORT });
  await server.start();
  console.log(`[E2E] StealthServer started on ws://127.0.0.1:${LAB_PORT}`);

  // 2. Prepare mock config file pointing to the server
  const configDir = resolve(process.cwd(), "lab", "temp");
  mkdirSync(configDir, { recursive: true });
  const configPath = resolve(configDir, "ws-stealth-config.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      sessionId: "e2e-session-1",
      networkId: "corporate-wifi",
      bundle: {
        transport: {
          type: "ws-stealth",
          url: `ws://127.0.0.1:${LAB_PORT}`,
          connectTimeoutMs: 5000
        }
      }
    }),
    "utf8"
  );
  console.log(`[E2E] Created mock stealth config at ${configPath}`);

  // 3. Initialize Client Stack
  // We mock BootstrapManager to just return our crafted config
  const mockBootstrap = new BootstrapManager();
  mockBootstrap.prepare = async () => ({
    ready: true,
    configRef: configPath,
    bundleId: "mock-e2e-bundle"
  });

  const leakGuard = new LeakGuard(); // Uses default policy, allowLoopback is ok if configured
  // Modify default policy for the test so we don't break with local resolvers
  const testPolicy = { ...defaultNetworkPolicyConfig, allowLoopbackResolvers: true, requireIpv6ResolverParity: false };
  
  // Mock Inspector to avoid sudo prompts in automated lab tests
  const mockInspector: any = {
    readResolvers: async () => [{ interfaceAlias: "eth0", servers: ["1.1.1.1"] }],
    readDefaultRoutes: async () => [{ interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "direct", routeMetric: null }],
    enforceNetworkLockdown: async () => { console.log("[Mock] Network lockdown enforced."); },
    releaseNetworkLockdown: async () => { console.log("[Mock] Network lockdown released."); },
    enforceStrictDns: async () => { console.log("[Mock] Strict DNS enforced."); },
    restoreDefaultDns: async () => { console.log("[Mock] Default DNS restored."); }
  };
  
  const dnsManager = new SecureDnsManager({ policy: testPolicy }, mockInspector);
  (leakGuard as any).inspector = mockInspector;
  
  const policyEngine = new PolicyEngine();
  const telemetry = new TelemetryManager();
  const transportAdapter = new ConfigDrivenTransportAdapter();
  const tunnelManager = new TunnelManager(transportAdapter);

  const controller = new SessionController(
    mockBootstrap,
    dnsManager,
    leakGuard,
    policyEngine,
    telemetry,
    tunnelManager
  );

  const testProfile: NetworkProfile = {
    networkId: "corporate-wifi",
    supportsIpv4: true,
    supportsIpv6: false,
    isMetered: false
  };

  try {
    // 4. Start the Controller
    console.log("[E2E] Starting Session Controller...");
    const snapshot = await controller.start(testProfile);
    console.log(`[E2E] Session reached state: ${snapshot.state} (DNS: ${snapshot.dnsStatus.state}, Tunnel: ${snapshot.tunnelStatus.connected}, Leak: ${snapshot.leakStatus})`);
    if (!snapshot.tunnelStatus.connected) {
      console.log(`[E2E] Tunnel reason: ${snapshot.tunnelStatus.reason}`);
    }
    
    // 5. Test real traffic through the SOCKS tunnel
    console.log("[E2E] Fetching example.com via SOCKS5 proxy...");
    const curlResult = await new Promise<string>((resolve, reject) => {
      exec("curl -v -s --max-time 3 -x socks5h://127.0.0.1:1080 http://example.com", (error, stdout, stderr) => {
        if (error) reject(new Error(stderr || error.message));
        else resolve(stdout);
      });
    });

    if (curlResult.includes("Example Domain")) {
      console.log("[E2E] ✅ REAL TRAFFIC SUCCESS: Successfully downloaded example.com through stealth WS SOCKS5 tunnel.");
    } else {
      console.error("[E2E] ❌ REAL TRAFFIC FAILURE: Content mismatch.");
      process.exitCode = 1;
    }

    if (server.dpiLeaksDetected > 0) {
      console.error(`[E2E] ❌ DPI FAILURE: StealthServer intercepted ${server.dpiLeaksDetected} plain-text signatures on the wire! Payload obfuscation failed.`);
      process.exitCode = 1;
    } else {
      console.log("[E2E] ✅ DPI PASSED: 0 plain-text signatures detected by sniffer module. Traffic is fully obfuscated.");
    }

    console.log(`[E2E] Server metrics => TCP connections: ${server.connectionCount}`);

  } catch (err) {
    console.error("[E2E] ❌ Test Errored:", err);
  } finally {
    // 5. Cleanup
    console.log("[E2E] Shutting down Session Controller...");
    await controller.stop();
    console.log("[E2E] Stopping StealthServer...");
    await server.stop();
  }
}

runE2E().catch(console.error);
