import test from "node:test";
import assert from "node:assert/strict";

import { WindowsFullTunnelManager } from "./fullTunnelManager";
import { SessionSnapshot, NetworkProfile } from "../shared/types";

class FakeSessionController {
  public startCalls = 0;
  public stopCalls = 0;

  constructor(private readonly snapshot: SessionSnapshot) {}

  async start(_profile: NetworkProfile): Promise<SessionSnapshot> {
    this.startCalls += 1;
    return this.snapshot;
  }

  async stop(): Promise<SessionSnapshot> {
    this.stopCalls += 1;
    return {
      ...this.snapshot,
      state: "STOPPED"
    };
  }
}

class FakeProcess {
  public stopped = false;
  constructor(public readonly pid: number | undefined = 42) {}
  async stop(): Promise<void> {
    this.stopped = true;
  }
}

class FakeRunner {
  public scripts: string[] = [];
  public spawned: Array<{ command: string; args: readonly string[] }> = [];

  constructor(private readonly adapterExists = true) {}

  async run(script: string): Promise<string> {
    this.scripts.push(script);
    if (script.includes("Get-NetAdapter")) {
      return this.adapterExists ? "ProtokolVTunnel" : "";
    }
    if (script.includes("Get-NetIPAddress")) {
      return "10.88.0.2";
    }
    if (script.includes("Get-DnsClientServerAddress")) {
      return "1.1.1.1\n1.0.0.1";
    }
    if (script.includes("Get-NetRoute")) {
      return "0.0.0.0/1\n128.0.0.0/1";
    }
    return "";
  }

  spawn(command: string, args: readonly string[]) {
    this.spawned.push({ command, args });
    return new FakeProcess();
  }
}

const profile: NetworkProfile = {
  networkId: "windows",
  supportsIpv4: true,
  supportsIpv6: false,
  isMetered: false
};

test("WindowsFullTunnelManager starts full-tunnel lifecycle when binaries and adapter exist", async () => {
  const controller = new FakeSessionController({
    state: "ACTIVE",
    bootstrapStatus: { ready: true, configRef: "cfg" },
    dnsStatus: { state: "SAFE", resolverName: "1.1.1.1" },
    tunnelStatus: { connected: true, health: "UP" },
    leakStatus: "LEAK_NONE"
  });
  const runner = new FakeRunner(true);
  const manager = new WindowsFullTunnelManager(controller as never, {
    enabled: true,
    interfaceAlias: "ProtokolVTunnel",
    interfaceAddress: "10.88.0.2",
    interfacePrefixLength: 24,
    interfaceMtu: 1420,
    socksHost: "127.0.0.1",
    socksPort: 1080,
    routeAllTraffic: true,
    ipv4DefaultRoutes: ["0.0.0.0/1", "128.0.0.0/1"],
    dnsServers: ["1.1.1.1"],
    tun2socksPath: process.execPath,
    wintunDllPath: process.execPath,
    wintunHelperPath: process.execPath,
    createAdapterIfMissing: false,
    adapterMode: "existing"
  }, runner as never);

  const originalPlatform = process.platform;
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const status = await manager.connect(profile);
    assert.equal(status.connected, true);
    assert.equal(controller.startCalls, 1);
    assert.equal(runner.spawned.length, 1);
    assert.equal(status.diagnostics?.adapterPresent, true);
    assert.equal(status.diagnostics?.splitRoutesPresent, true);
  } finally {
    Object.defineProperty(process, "platform", { value: originalPlatform });
  }
});
