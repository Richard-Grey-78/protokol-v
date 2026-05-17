import { TransportAdapter } from "../transport/adapter";
import {
  TransportAttemptDiagnostic,
  TransportDiagnosticsSnapshot,
  TransportErrorKind,
  TunnelStatus
} from "../shared/types";

export interface TunnelManagerOptions {
  readonly maxConnectAttempts: number;
  readonly initialBackoffMs: number;
  readonly backoffMultiplier: number;
  readonly maxBackoffMs: number;
  readonly circuitBreakerFailureThreshold: number;
  readonly circuitBreakerCooldownMs: number;
}

const defaultTunnelManagerOptions: TunnelManagerOptions = {
  maxConnectAttempts: 3,
  initialBackoffMs: 150,
  backoffMultiplier: 2,
  maxBackoffMs: 1500,
  circuitBreakerFailureThreshold: 3,
  circuitBreakerCooldownMs: 5000
};

export class TunnelManager {
  private consecutiveFailures = 0;
  private breakerOpenedAtMs: number | null = null;
  private diagnostics: TransportDiagnosticsSnapshot = {
    updatedAt: new Date(0).toISOString(),
    operation: "blocked",
    attemptCount: 0,
    successCount: 0,
    failureCount: 0,
    lastLatencyMs: 0,
    latencyJitterMs: 0,
    lastErrorKind: "unknown",
    consecutiveFailures: 0,
    circuitOpen: false,
    circuitOpenedAt: null,
    attempts: []
  };

  constructor(
    private readonly adapter: TransportAdapter,
    options: Partial<TunnelManagerOptions> = {}
  ) {
    this.options = { ...defaultTunnelManagerOptions, ...options };
  }

  private readonly options: TunnelManagerOptions;

  async connect(configRef: string): Promise<TunnelStatus> {
    if (this.isCircuitOpen()) {
      const blocked = this.circuitOpenStatus();
      this.updateDiagnostics("blocked", [
        {
          attempt: 1,
          durationMs: 0,
          connected: false,
          health: blocked.health,
          errorKind: "circuit_open",
          reason: blocked.reason
        }
      ]);
      return blocked;
    }

    try {
      await this.adapter.init(configRef);
    } catch (error: unknown) {
      this.registerFailure();
      const status: TunnelStatus = {
        connected: false,
        health: "DOWN",
        reason: `Transport init failed: ${String(error)}`
      };
      this.updateDiagnostics("connect", [
        {
          attempt: 1,
          durationMs: 0,
          connected: false,
          health: "DOWN",
          errorKind: "init_error",
          reason: status.reason
        }
      ]);
      return status;
    }

    return this.connectWithRetry(() => this.adapter.connect(), "connect");
  }

  async probeHealth(): Promise<TunnelStatus> {
    if (this.isCircuitOpen()) {
      const blocked = this.circuitOpenStatus();
      this.updateDiagnostics("blocked", [
        {
          attempt: 1,
          durationMs: 0,
          connected: false,
          health: blocked.health,
          errorKind: "circuit_open",
          reason: blocked.reason
        }
      ]);
      return blocked;
    }

    const startedAt = Date.now();
    const status = await this.adapter.probe();
    const durationMs = Math.max(0, Date.now() - startedAt);
    this.updateDiagnostics("probe", [
      {
        attempt: 1,
        durationMs,
        connected: status.connected,
        health: status.health,
        errorKind: this.classifyErrorKind(status),
        reason: status.reason
      }
    ]);
    return status;
  }

  async suspend(): Promise<void> {
    await this.adapter.suspend();
  }

  async resume(): Promise<TunnelStatus> {
    if (this.isCircuitOpen()) {
      const blocked = this.circuitOpenStatus();
      this.updateDiagnostics("blocked", [
        {
          attempt: 1,
          durationMs: 0,
          connected: false,
          health: blocked.health,
          errorKind: "circuit_open",
          reason: blocked.reason
        }
      ]);
      return blocked;
    }

    return this.connectWithRetry(() => this.adapter.resume(), "resume");
  }

  async shutdown(): Promise<void> {
    await this.adapter.shutdown();
    this.consecutiveFailures = 0;
    this.breakerOpenedAtMs = null;
  }

  getDiagnostics(): TransportDiagnosticsSnapshot {
    return this.diagnostics;
  }

  private async connectWithRetry(
    operation: () => Promise<TunnelStatus>,
    operationName: "connect" | "resume"
  ): Promise<TunnelStatus> {
    let lastStatus: TunnelStatus = {
      connected: false,
      health: "DOWN",
      reason: `Transport ${operationName} did not run.`
    };
    let backoffMs = Math.max(0, this.options.initialBackoffMs);
    const attempts: TransportAttemptDiagnostic[] = [];

    for (let attempt = 1; attempt <= this.options.maxConnectAttempts; attempt += 1) {
      const startedAt = Date.now();
      lastStatus = await operation();
      const durationMs = Math.max(0, Date.now() - startedAt);
      attempts.push({
        attempt,
        durationMs,
        connected: lastStatus.connected,
        health: lastStatus.health,
        errorKind: this.classifyErrorKind(lastStatus),
        reason: lastStatus.reason
      });

      if (lastStatus.connected) {
        this.resetFailures();
        this.updateDiagnostics(operationName, attempts);
        if (attempt === 1) {
          return lastStatus;
        }

        return {
          ...lastStatus,
          reason: `${lastStatus.reason ?? "Transport recovered."} (attempt ${attempt}/${this.options.maxConnectAttempts})`
        };
      }

      if (attempt < this.options.maxConnectAttempts && backoffMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        backoffMs = Math.min(
          this.options.maxBackoffMs,
          Math.max(1, Math.floor(backoffMs * this.options.backoffMultiplier))
        );
      }
    }

    this.registerFailure();
    this.updateDiagnostics(operationName, attempts);
    return {
      ...lastStatus,
      reason: `${lastStatus.reason ?? "Transport unavailable."} (${operationName} failed after ${this.options.maxConnectAttempts} attempts)`
    };
  }

  private registerFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.options.circuitBreakerFailureThreshold) {
      this.breakerOpenedAtMs = Date.now();
    }
  }

  private resetFailures(): void {
    this.consecutiveFailures = 0;
    this.breakerOpenedAtMs = null;
  }

  private isCircuitOpen(): boolean {
    if (this.breakerOpenedAtMs === null) {
      return false;
    }

    const elapsed = Date.now() - this.breakerOpenedAtMs;
    if (elapsed >= this.options.circuitBreakerCooldownMs) {
      this.breakerOpenedAtMs = null;
      this.consecutiveFailures = 0;
      return false;
    }

    return true;
  }

  private circuitOpenStatus(): TunnelStatus {
    return {
      connected: false,
      health: "DEGRADED",
      reason: "Circuit breaker is open for transport operations."
    };
  }

  private classifyErrorKind(status: TunnelStatus): TransportErrorKind {
    if (status.connected && status.health === "UP") {
      return "none";
    }

    const reason = (status.reason ?? "").toLowerCase();
    if (reason.includes("circuit breaker")) {
      return "circuit_open";
    }
    if (reason.includes("init failed")) {
      return "init_error";
    }
    if (reason.includes("timed out") || reason.includes("timeout")) {
      return "timeout";
    }
    if (reason.includes("econnrefused") || reason.includes("connection refused")) {
      return "connection_refused";
    }
    if (reason.includes("enotfound") || reason.includes("dns")) {
      return "dns_resolution";
    }
    if (reason.includes("network is unreachable") || reason.includes("enetunreach")) {
      return "network_unreachable";
    }
    if (reason.includes("status")) {
      return "http_status";
    }
    return "unknown";
  }

  private updateDiagnostics(
    operation: TransportDiagnosticsSnapshot["operation"],
    attempts: readonly TransportAttemptDiagnostic[]
  ): void {
    const durations = attempts.map((item) => item.durationMs);
    const mean = durations.length === 0
      ? 0
      : durations.reduce((acc, value) => acc + value, 0) / durations.length;
    const variance = durations.length <= 1
      ? 0
      : durations.reduce((acc, value) => acc + (value - mean) ** 2, 0) / durations.length;
    const lastAttempt = attempts[attempts.length - 1];

    this.diagnostics = {
      updatedAt: new Date().toISOString(),
      operation,
      attemptCount: attempts.length,
      successCount: attempts.filter((item) => item.connected).length,
      failureCount: attempts.filter((item) => !item.connected).length,
      lastLatencyMs: lastAttempt?.durationMs ?? 0,
      latencyJitterMs: Math.round(Math.sqrt(variance)),
      lastErrorKind: lastAttempt?.errorKind ?? "unknown",
      consecutiveFailures: this.consecutiveFailures,
      circuitOpen: this.isCircuitOpen(),
      circuitOpenedAt: this.breakerOpenedAtMs === null ? null : new Date(this.breakerOpenedAtMs).toISOString(),
      attempts
    };
  }
}
