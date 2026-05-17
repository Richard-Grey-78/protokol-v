import { PolicyEngine } from "../policy/engine";
import { TELEMETRY_SCHEMA_VERSION, TelemetryManager } from "../telemetry/manager";
import { UnsafeStateError } from "../shared/errors";
import {
  BootstrapManagerLike,
  BootstrapContext,
  BootstrapStatus,
  DnsStatus,
  LeakGuardLike,
  LeakStatus,
  NetworkProfile,
  RuntimeReloadResult,
  SecureDnsManagerLike,
  SessionDiagnostics,
  SessionSnapshot,
  SessionState,
  TunnelManagerLike,
  TunnelStatus
} from "../shared/types";

export interface SessionHealthPolicy {
  readonly maxTunnelFailuresInWindow: number;
  readonly tunnelFailureWindowMs: number;
  readonly blockOnTunnelFlapping: boolean;
}

const defaultSessionHealthPolicy: SessionHealthPolicy = {
  maxTunnelFailuresInWindow: 3,
  tunnelFailureWindowMs: 60_000,
  blockOnTunnelFlapping: true
};

export class SessionController {
  private state: SessionState = "IDLE";
  private dnsStatus: DnsStatus = { state: "UNSAFE", resolverName: null };
  private tunnelStatus: TunnelStatus = { connected: false, health: "DOWN" };
  private leakStatus: LeakStatus = "LEAK_NONE";
  private bootstrapStatus: BootstrapStatus = { ready: false, reason: "Not started." };
  private tunnelFailureTimestampsMs: number[] = [];

  constructor(
    private readonly bootstrapManager: BootstrapManagerLike,
    private readonly dnsManager: SecureDnsManagerLike,
    private readonly leakGuard: LeakGuardLike,
    private readonly policyEngine: PolicyEngine,
    private readonly telemetry: TelemetryManager,
    private readonly tunnelManager: TunnelManagerLike,
    healthPolicy: Partial<SessionHealthPolicy> = {}
  ) {
    this.healthPolicy = { ...defaultSessionHealthPolicy, ...healthPolicy };
  }

  private readonly healthPolicy: SessionHealthPolicy;

  async start(profile: NetworkProfile): Promise<SessionSnapshot> {
    try {
      this.resetEphemeralState();
      this.transition("PRECHECK");
      this.leakStatus = await this.leakGuard.runPreflightChecks(profile);

      const context: BootstrapContext = {
        sessionId: `${profile.networkId}-${Date.now()}`,
        networkProfile: profile
      };

      this.transition("BOOTSTRAP");
      this.bootstrapStatus = await this.bootstrapManager.prepare(context);
      this.ensureBootstrapReady();

      this.dnsStatus = await this.dnsManager.initialize(context);
      await this.validateDnsFallback();
      this.transition("DNS_SAFE");
      this.enforcePolicy("start-preconnect");

      this.transition("TUNNEL_CONNECTING");
      this.tunnelStatus = await this.tunnelManager.connect(this.bootstrapStatus.configRef ?? "local-config-ref");
      this.recordTransportDiagnostics("start-connect");
      await this.refreshRuntimeLeakStatus();
      this.enforcePolicy("start-postconnect");

      this.transition(this.resolveConnectedState());
      this.evaluateTunnelFlapping("start-state-resolution");
      this.telemetry.record("info", `Session entered ${this.state}`);

      return this.snapshot();
    } catch (error: unknown) {
      await this.rollbackToSafeState("start failure");
      throw error;
    }
  }

  async onNetworkChange(profile: NetworkProfile): Promise<SessionSnapshot> {
    try {
      this.transition("RECONNECTING");
      this.dnsStatus = await this.dnsManager.onNetworkChange(profile);
      this.leakStatus = await this.leakGuard.runPreflightChecks(profile);
      await this.refreshRuntimeTunnelStatus();
      this.recordTransportDiagnostics("network-change-probe");
      await this.validateDnsFallback();
      await this.refreshRuntimeLeakStatus();
      this.enforcePolicy("network-change");

      if (this.state !== "BLOCKED_UNSAFE") {
        this.transition(this.resolveConnectedState());
        this.evaluateTunnelFlapping("network-change-state-resolution");
      }

      this.telemetry.record("warn", `Network changed to ${profile.networkId}`);
      return this.snapshot();
    } catch (error: unknown) {
      await this.rollbackToSafeState("network change failure");
      throw error;
    }
  }

  async stop(): Promise<SessionSnapshot> {
    await this.tunnelManager.shutdown();
    await this.bootstrapManager.reset();
    if ('teardown' in this.dnsManager && typeof this.dnsManager.teardown === 'function') {
      await this.dnsManager.teardown();
    }
    if (typeof this.leakGuard.releaseLockdown === "function") {
      await this.leakGuard.releaseLockdown();
    }
    this.transition("STOPPED");
    return this.snapshot();
  }

  snapshot(): SessionSnapshot {
    return {
      state: this.state,
      bootstrapStatus: this.bootstrapStatus,
      dnsStatus: this.dnsStatus,
      tunnelStatus: this.tunnelStatus,
      leakStatus: this.leakStatus
    };
  }

  diagnostics(): SessionDiagnostics {
    return {
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      collectedAt: new Date().toISOString(),
      snapshot: this.snapshot(),
      telemetry: this.telemetry.readAll(),
      transportDiagnostics: this.tunnelManager.getDiagnostics?.()
    };
  }

  reloadRuntime(): RuntimeReloadResult {
    const reloadedAt = new Date().toISOString();
    const policyReloaded = typeof this.dnsManager.reloadPolicy === "function";
    const bootstrapReloaded =
      "reloadSources" in this.bootstrapManager &&
      typeof this.bootstrapManager.reloadSources === "function";

    if (policyReloaded) {
      this.dnsManager.reloadPolicy?.();
      this.telemetry.record("info", "Runtime DNS policy reloaded.");
    }

    if (bootstrapReloaded) {
      (
        this.bootstrapManager as BootstrapManagerLike & {
          reloadSources(): unknown;
        }
      ).reloadSources();
      this.telemetry.record("info", "Runtime bootstrap sources reloaded.");
    }

    return {
      reloadedAt,
      policyReloaded,
      bootstrapReloaded
    };
  }

  private transition(next: SessionState): void {
    const previous = this.state;
    this.state = next;
    this.telemetry.record("debug", `State transition ${previous} -> ${next}`, {
      category: "session",
      data: {
        previousState: previous,
        nextState: next
      }
    });
  }

  private enforcePolicy(context: string): void {
    const decision = this.policyEngine.decide({
      bootstrapStatus: this.bootstrapStatus,
      dnsStatus: this.dnsStatus,
      leakStatus: this.leakStatus,
      tunnelStatus: this.tunnelStatus
    });

    switch (decision) {
      case "ALLOW":
        return;
      case "DEGRADE_LIMITED":
      case "RETRY_SAFE":
        this.transition("DEGRADED");
        this.telemetry.record("warn", `Policy degraded session during ${context}`);
        return;
      case "BLOCK_UNTIL_SAFE":
      case "STOP_SESSION":
        this.transition("BLOCKED_UNSAFE");
        this.telemetry.record("error", `Policy blocked session during ${context}`);
        throw new UnsafeStateError(`Session blocked by policy engine during ${context}.`);
    }
  }

  private resolveConnectedState(): SessionState {
    if (this.dnsStatus.state === "UNSAFE" || this.leakStatus === "LEAK_CONFIRMED" || this.leakStatus === "POLICY_VIOLATION") {
      return "BLOCKED_UNSAFE";
    }

    if (this.tunnelStatus.connected && this.dnsStatus.state === "SAFE" && this.leakStatus === "LEAK_NONE") {
      return "ACTIVE";
    }

    return "DEGRADED";
  }

  private async rollbackToSafeState(reason: string): Promise<void> {
    this.telemetry.record("warn", `Rolling back session: ${reason}`);
    await this.tunnelManager.shutdown();
    await this.bootstrapManager.reset();
    if ('teardown' in this.dnsManager && typeof this.dnsManager.teardown === 'function') {
      await this.dnsManager.teardown();
    }
    if (typeof this.leakGuard.handleViolation === "function") {
      this.leakStatus = await this.leakGuard.handleViolation();
    } else {
      this.leakStatus = "POLICY_VIOLATION";
    }
    this.tunnelStatus = {
      connected: false,
      health: "DOWN",
      reason: `Rolled back after ${reason}`
    };
    this.transition("BLOCKED_UNSAFE");
  }

  private async validateDnsFallback(): Promise<void> {
    try {
      await this.dnsManager.assertNoFallback();
    } catch (error: unknown) {
      this.leakStatus = "POLICY_VIOLATION";
      this.telemetry.record("error", `DNS fallback validation failed: ${String(error)}`);
    }
  }

  private async refreshRuntimeLeakStatus(): Promise<void> {
    const runtimeLeakStatus = await this.leakGuard.verifyRuntimePaths();

    if (runtimeLeakStatus === "POLICY_VIOLATION" || runtimeLeakStatus === "LEAK_CONFIRMED") {
      this.leakStatus = runtimeLeakStatus;
      return;
    }

    if (runtimeLeakStatus === "LEAK_SUSPECTED" && this.leakStatus === "LEAK_NONE") {
      this.leakStatus = runtimeLeakStatus;
    }
  }

  private resetEphemeralState(): void {
    this.dnsStatus = { state: "UNSAFE", resolverName: null, reason: "Reset before session start." };
    this.tunnelStatus = { connected: false, health: "DOWN", reason: "Not connected." };
    this.leakStatus = "LEAK_NONE";
    this.bootstrapStatus = { ready: false, reason: "Not started." };
  }

  private ensureBootstrapReady(): void {
    if (!this.bootstrapStatus.ready) {
      this.transition("BLOCKED_UNSAFE");
      this.telemetry.record("error", `Bootstrap preparation failed: ${this.bootstrapStatus.reason ?? "unknown reason"}`);
      throw new UnsafeStateError(`Bootstrap preparation failed: ${this.bootstrapStatus.reason ?? "unknown reason"}`);
    }
  }

  private async refreshRuntimeTunnelStatus(): Promise<void> {
    if (typeof this.tunnelManager.probeHealth !== "function") {
      return;
    }

    this.tunnelStatus = await this.tunnelManager.probeHealth();
  }

  private recordTransportDiagnostics(context: string): void {
    const diagnostics = this.tunnelManager.getDiagnostics?.();
    if (!diagnostics) {
      return;
    }

    this.telemetry.record(
      "debug",
      `Transport diagnostics snapshot recorded during ${context}.`,
      {
        category: "transport-diagnostics",
        data: {
          context,
          operation: diagnostics.operation,
          attemptCount: diagnostics.attemptCount,
          lastLatencyMs: diagnostics.lastLatencyMs,
          latencyJitterMs: diagnostics.latencyJitterMs,
          lastErrorKind: diagnostics.lastErrorKind,
          circuitOpen: diagnostics.circuitOpen,
          consecutiveFailures: diagnostics.consecutiveFailures
        }
      }
    );
  }

  private evaluateTunnelFlapping(context: string): void {
    const unstableTunnel = !this.tunnelStatus.connected || this.tunnelStatus.health !== "UP";
    if (!unstableTunnel) {
      return;
    }

    this.pruneTunnelFailureWindow();
    this.tunnelFailureTimestampsMs.push(Date.now());
    this.telemetry.record(
      "warn",
      `Runtime health observed tunnel instability during ${context} (${this.tunnelFailureTimestampsMs.length}/${this.healthPolicy.maxTunnelFailuresInWindow}).`
    );

    if (
      this.healthPolicy.blockOnTunnelFlapping &&
      this.tunnelFailureTimestampsMs.length >= this.healthPolicy.maxTunnelFailuresInWindow
    ) {
      this.leakStatus = "POLICY_VIOLATION";
      this.transition("BLOCKED_UNSAFE");
      this.telemetry.record("error", "Runtime health policy blocked session due to tunnel flapping.");
      throw new UnsafeStateError("Session blocked by runtime health policy due to tunnel flapping.");
    }
  }

  private pruneTunnelFailureWindow(): void {
    const cutoff = Date.now() - this.healthPolicy.tunnelFailureWindowMs;
    this.tunnelFailureTimestampsMs = this.tunnelFailureTimestampsMs.filter((ts) => ts >= cutoff);
  }
}
