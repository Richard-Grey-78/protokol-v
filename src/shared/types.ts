export type SessionState =
  | "IDLE"
  | "PRECHECK"
  | "BOOTSTRAP"
  | "DNS_SAFE"
  | "TUNNEL_CONNECTING"
  | "ACTIVE"
  | "DEGRADED"
  | "RECONNECTING"
  | "BLOCKED_UNSAFE"
  | "STOPPED";

export type DnsSafetyState = "SAFE" | "DEGRADED" | "UNSAFE";

export type PolicyDecision =
  | "ALLOW"
  | "RETRY_SAFE"
  | "DEGRADE_LIMITED"
  | "BLOCK_UNTIL_SAFE"
  | "STOP_SESSION";

export type LeakStatus =
  | "LEAK_NONE"
  | "LEAK_SUSPECTED"
  | "LEAK_CONFIRMED"
  | "POLICY_VIOLATION";

export type TransportHealth = "UP" | "DOWN" | "DEGRADED";
export type TransportErrorKind =
  | "none"
  | "timeout"
  | "connection_refused"
  | "dns_resolution"
  | "http_status"
  | "circuit_open"
  | "init_error"
  | "network_unreachable"
  | "unknown";

export interface NetworkProfile {
  readonly networkId: string;
  readonly supportsIpv4: boolean;
  readonly supportsIpv6: boolean;
  readonly isMetered: boolean;
}

export interface BootstrapContext {
  readonly sessionId: string;
  readonly networkProfile: NetworkProfile;
}

export interface DnsStatus {
  readonly state: DnsSafetyState;
  readonly resolverName: string | null;
  readonly reason?: string;
}

export interface TunnelStatus {
  readonly health: TransportHealth;
  readonly connected: boolean;
  readonly reason?: string;
}

export interface TransportAttemptDiagnostic {
  readonly attempt: number;
  readonly durationMs: number;
  readonly connected: boolean;
  readonly health: TransportHealth;
  readonly errorKind: TransportErrorKind;
  readonly reason?: string;
}

export interface TransportDiagnosticsSnapshot {
  readonly updatedAt: string;
  readonly operation: "connect" | "resume" | "probe" | "blocked";
  readonly attemptCount: number;
  readonly successCount: number;
  readonly failureCount: number;
  readonly lastLatencyMs: number;
  readonly latencyJitterMs: number;
  readonly lastErrorKind: TransportErrorKind;
  readonly consecutiveFailures: number;
  readonly circuitOpen: boolean;
  readonly circuitOpenedAt: string | null;
  readonly attempts: readonly TransportAttemptDiagnostic[];
}

export interface BootstrapStatus {
  readonly ready: boolean;
  readonly reason?: string;
  readonly configRef?: string;
  readonly bundleId?: string;
}

export interface BootstrapManagerLike {
  prepare(context: BootstrapContext): Promise<BootstrapStatus>;
  reset(): Promise<void>;
}

export interface SecureDnsManagerLike {
  initialize(context: BootstrapContext): Promise<DnsStatus>;
  onNetworkChange(profile: NetworkProfile): Promise<DnsStatus>;
  getStatus(): DnsStatus;
  assertNoFallback(): Promise<void>;
  reloadPolicy?(): unknown;
}

export interface LeakGuardLike {
  runPreflightChecks(profile: NetworkProfile): Promise<LeakStatus>;
  verifyRuntimePaths(): Promise<LeakStatus>;
  handleViolation?(): Promise<LeakStatus>;
  releaseLockdown?(): Promise<void>;
}

export interface TunnelManagerLike {
  connect(configRef: string): Promise<TunnelStatus>;
  probeHealth?(): Promise<TunnelStatus>;
  getDiagnostics?(): TransportDiagnosticsSnapshot;
  shutdown(): Promise<void>;
}

export interface SessionDiagnostics {
  readonly schemaVersion: string;
  readonly collectedAt: string;
  readonly snapshot: SessionSnapshot;
  readonly telemetry: readonly TelemetryEvent[];
  readonly transportDiagnostics?: TransportDiagnosticsSnapshot;
}

export interface RuntimeReloadResult {
  readonly reloadedAt: string;
  readonly policyReloaded: boolean;
  readonly bootstrapReloaded: boolean;
}

export interface PolicyInput {
  readonly dnsStatus: DnsStatus;
  readonly tunnelStatus: TunnelStatus;
  readonly bootstrapStatus: BootstrapStatus;
  readonly leakStatus: LeakStatus;
}

export interface SessionSnapshot {
  readonly state: SessionState;
  readonly bootstrapStatus: BootstrapStatus;
  readonly dnsStatus: DnsStatus;
  readonly tunnelStatus: TunnelStatus;
  readonly leakStatus: LeakStatus;
}
import type { TelemetryEvent } from "../telemetry/manager";
