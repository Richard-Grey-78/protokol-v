import test from "node:test";
import assert from "node:assert/strict";

import { PolicyEngine } from "../policy/engine";
import { SessionController } from "./controller";
import { TelemetryManager } from "../telemetry/manager";
import type {
  BootstrapContext,
  BootstrapStatus,
  DnsStatus,
  LeakStatus,
  NetworkProfile,
  TransportDiagnosticsSnapshot,
  TunnelStatus
} from "../shared/types";

class FakeBootstrapManager {
  constructor(private readonly status: BootstrapStatus = { ready: true, configRef: "test-config-ref", bundleId: "test-bundle" }) {}

  async prepare(_context: BootstrapContext): Promise<BootstrapStatus> {
    return this.status;
  }

  async reset(): Promise<void> {}
}

class FakeDnsManager {
  private currentStatus: DnsStatus;

  constructor(
    private readonly startStatus: DnsStatus,
    private readonly networkChangeStatus: DnsStatus = startStatus
  ) {
    this.currentStatus = startStatus;
  }

  async initialize(_context: BootstrapContext): Promise<DnsStatus> {
    this.currentStatus = this.startStatus;
    return this.currentStatus;
  }

  async onNetworkChange(_profile: NetworkProfile): Promise<DnsStatus> {
    this.currentStatus = this.networkChangeStatus;
    return this.currentStatus;
  }

  getStatus(): DnsStatus {
    return this.currentStatus;
  }

  async assertNoFallback(): Promise<void> {
    return;
  }
}

class FakeLeakGuard {
  private calls = 0;
  public violationCalls = 0;
  public releaseCalls = 0;

  constructor(
    private readonly preflightStatuses: readonly LeakStatus[]
  ) {}

  async runPreflightChecks(): Promise<LeakStatus> {
    const next = this.preflightStatuses[Math.min(this.calls, this.preflightStatuses.length - 1)] ?? "LEAK_NONE";
    this.calls += 1;
    return next;
  }

  async verifyRuntimePaths(): Promise<LeakStatus> {
    return "LEAK_NONE";
  }

  async handleViolation(): Promise<LeakStatus> {
    this.violationCalls += 1;
    return "POLICY_VIOLATION";
  }

  async releaseLockdown(): Promise<void> {
    this.releaseCalls += 1;
  }
}

class FakeTunnelManager {
  public shutdownCalls = 0;
  public connectRefs: string[] = [];
  private readonly connectStatuses: readonly TunnelStatus[];
  private connectCalls = 0;
  private probeCalls = 0;

  constructor(
    connectStatus: TunnelStatus | readonly TunnelStatus[],
    private readonly probeStatuses: readonly TunnelStatus[] = []
  ) {
    this.connectStatuses = Array.isArray(connectStatus) ? connectStatus : [connectStatus];
  }

  async connect(configRef: string): Promise<TunnelStatus> {
    this.connectRefs.push(configRef);
    const index = Math.min(this.connectCalls, this.connectStatuses.length - 1);
    this.connectCalls += 1;
    return this.connectStatuses[index] ?? { connected: false, health: "DOWN", reason: "missing connect status" };
  }

  async probeHealth(): Promise<TunnelStatus> {
    if (this.probeStatuses.length === 0) {
      return { connected: true, health: "UP", reason: "default probe healthy" };
    }

    const index = Math.min(this.probeCalls, this.probeStatuses.length - 1);
    this.probeCalls += 1;
    return this.probeStatuses[index] ?? { connected: false, health: "DOWN", reason: "missing probe status" };
  }

  async shutdown(): Promise<void> {
    this.shutdownCalls += 1;
  }

  getDiagnostics(): TransportDiagnosticsSnapshot {
    return {
      updatedAt: new Date().toISOString(),
      operation: "connect",
      attemptCount: this.connectCalls,
      successCount: 0,
      failureCount: 0,
      lastLatencyMs: 0,
      latencyJitterMs: 0,
      lastErrorKind: "none",
      consecutiveFailures: 0,
      circuitOpen: false,
      circuitOpenedAt: null,
      attempts: []
    };
  }
}

const defaultProfile: NetworkProfile = {
  networkId: "test-network",
  supportsIpv4: true,
  supportsIpv6: true,
  isMetered: false
};

test("SessionController enters ACTIVE when DNS is safe and tunnel connects", async () => {
  const tunnelManager = new FakeTunnelManager({ connected: true, health: "UP" });
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    new FakeLeakGuard(["LEAK_NONE"]),
    new PolicyEngine(),
    new TelemetryManager(),
    tunnelManager as never
  );

  const snapshot = await controller.start(defaultProfile);
  assert.equal(snapshot.state, "ACTIVE");
  assert.equal(snapshot.bootstrapStatus.ready, true);
  assert.deepEqual(tunnelManager.connectRefs, ["test-config-ref"]);
});

test("SessionController enters DEGRADED when tunnel does not connect", async () => {
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    new FakeLeakGuard(["LEAK_NONE"]),
    new PolicyEngine(),
    new TelemetryManager(),
    new FakeTunnelManager({ connected: false, health: "DOWN", reason: "offline" }) as never
  );

  const snapshot = await controller.start(defaultProfile);
  assert.equal(snapshot.state, "DEGRADED");
  assert.equal(snapshot.leakStatus, "LEAK_NONE");
});

test("SessionController blocks unsafe startup and rolls back", async () => {
  const tunnelManager = new FakeTunnelManager({ connected: true, health: "UP" });
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    new FakeLeakGuard(["LEAK_CONFIRMED"]),
    new PolicyEngine(),
    new TelemetryManager(),
    tunnelManager as never
  );

  await assert.rejects(() => controller.start(defaultProfile));

  const snapshot = controller.snapshot();
  assert.equal(snapshot.state, "BLOCKED_UNSAFE");
  assert.equal(snapshot.leakStatus, "POLICY_VIOLATION");
  assert.equal(tunnelManager.shutdownCalls, 1);
});

test("SessionController moves to BLOCKED_UNSAFE on unsafe network change", async () => {
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager(
      { state: "SAFE", resolverName: "resolver-a" },
      { state: "UNSAFE", resolverName: null, reason: "resolver unavailable" }
    ),
    new FakeLeakGuard(["LEAK_NONE", "LEAK_NONE"]),
    new PolicyEngine(),
    new TelemetryManager(),
    new FakeTunnelManager({ connected: true, health: "UP" }) as never
  );

  await controller.start(defaultProfile);

  await assert.rejects(() =>
    controller.onNetworkChange({
      ...defaultProfile,
      networkId: "unsafe-network"
    })
  );

  assert.equal(controller.snapshot().state, "BLOCKED_UNSAFE");
});

test("SessionController keeps suspected leaks in DEGRADED instead of BLOCKED_UNSAFE", async () => {
  const leakGuard = new FakeLeakGuard(["LEAK_SUSPECTED"]);
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    leakGuard,
    new PolicyEngine(),
    new TelemetryManager(),
    new FakeTunnelManager({ connected: true, health: "UP" }) as never
  );

  const snapshot = await controller.start(defaultProfile);
  assert.equal(snapshot.state, "DEGRADED");
  assert.equal(snapshot.leakStatus, "LEAK_SUSPECTED");
});

test("SessionController stop transitions to STOPPED", async () => {
  const leakGuard = new FakeLeakGuard(["LEAK_NONE"]);
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    leakGuard,
    new PolicyEngine(),
    new TelemetryManager(),
    new FakeTunnelManager({ connected: true, health: "UP" }) as never
  );

  await controller.start(defaultProfile);
  const snapshot = await controller.stop();
  assert.equal(snapshot.state, "STOPPED");
  assert.equal(leakGuard.releaseCalls, 1);
});

test("SessionController blocks startup when tunnel flapping threshold is exceeded", async () => {
  const tunnelManager = new FakeTunnelManager({ connected: false, health: "DOWN", reason: "offline" });
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    new FakeLeakGuard(["LEAK_NONE"]),
    new PolicyEngine(),
    new TelemetryManager(),
    tunnelManager as never,
    {
      maxTunnelFailuresInWindow: 2,
      tunnelFailureWindowMs: 60_000,
      blockOnTunnelFlapping: true
    }
  );

  const first = await controller.start(defaultProfile);
  assert.equal(first.state, "DEGRADED");

  await assert.rejects(() => controller.start(defaultProfile));
  assert.equal(controller.snapshot().state, "BLOCKED_UNSAFE");
});

test("SessionController blocks on network change when runtime probe shows repeated tunnel flapping", async () => {
  const tunnelManager = new FakeTunnelManager(
    { connected: true, health: "UP", reason: "up" },
    [
      { connected: false, health: "DOWN", reason: "probe-down-1" },
      { connected: false, health: "DOWN", reason: "probe-down-2" }
    ]
  );
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    new FakeLeakGuard(["LEAK_NONE", "LEAK_NONE", "LEAK_NONE"]),
    new PolicyEngine(),
    new TelemetryManager(),
    tunnelManager as never,
    {
      maxTunnelFailuresInWindow: 2,
      tunnelFailureWindowMs: 60_000,
      blockOnTunnelFlapping: true
    }
  );

  await controller.start(defaultProfile);

  const firstChange = await controller.onNetworkChange({ ...defaultProfile, networkId: "change-1" });
  assert.equal(firstChange.state, "DEGRADED");

  await assert.rejects(() =>
    controller.onNetworkChange({ ...defaultProfile, networkId: "change-2" })
  );
  assert.equal(controller.snapshot().state, "BLOCKED_UNSAFE");
});

test("SessionController diagnostics include transport diagnostics snapshot", async () => {
  const controller = new SessionController(
    new FakeBootstrapManager(),
    new FakeDnsManager({ state: "SAFE", resolverName: "resolver-a" }),
    new FakeLeakGuard(["LEAK_NONE"]),
    new PolicyEngine(),
    new TelemetryManager(),
    new FakeTunnelManager({ connected: true, health: "UP" }) as never
  );

  await controller.start(defaultProfile);
  const diagnostics = controller.diagnostics();
  assert.notEqual(diagnostics.transportDiagnostics, undefined);
  assert.equal(diagnostics.transportDiagnostics?.operation, "connect");
});
