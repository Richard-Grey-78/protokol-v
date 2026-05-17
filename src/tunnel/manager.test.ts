import test from "node:test";
import assert from "node:assert/strict";

import { TunnelManager } from "./manager";
import { TransportAdapter } from "../transport/adapter";
import { TunnelStatus } from "../shared/types";

class FakeTransportAdapter implements TransportAdapter {
  public initCalls = 0;
  public connectCalls = 0;

  constructor(private readonly connectPlan: TunnelStatus[]) {}

  async init(_configRef: string): Promise<void> {
    this.initCalls += 1;
  }

  async connect(): Promise<TunnelStatus> {
    const index = Math.min(this.connectCalls, this.connectPlan.length - 1);
    this.connectCalls += 1;
    return this.connectPlan[index] ?? { connected: false, health: "DOWN", reason: "empty plan" };
  }

  async probe(): Promise<TunnelStatus> {
    return { connected: false, health: "DOWN", reason: "probe not configured" };
  }

  async suspend(): Promise<void> {}

  async resume(): Promise<TunnelStatus> {
    return this.connect();
  }

  async shutdown(): Promise<void> {}
}

test("TunnelManager retries connect with backoff and succeeds on later attempt", async () => {
  const adapter = new FakeTransportAdapter([
    { connected: false, health: "DOWN", reason: "attempt1 failed" },
    { connected: true, health: "UP", reason: "attempt2 success" }
  ]);
  const manager = new TunnelManager(adapter, {
    maxConnectAttempts: 3,
    initialBackoffMs: 1,
    backoffMultiplier: 1,
    maxBackoffMs: 2,
    circuitBreakerFailureThreshold: 3,
    circuitBreakerCooldownMs: 30
  });

  const status = await manager.connect("config-ref");
  assert.equal(status.connected, true);
  assert.equal(adapter.initCalls, 1);
  assert.equal(adapter.connectCalls, 2);
});

test("TunnelManager opens circuit breaker after threshold and allows retry after cooldown", async () => {
  const adapter = new FakeTransportAdapter([
    { connected: false, health: "DOWN", reason: "always down" }
  ]);
  const manager = new TunnelManager(adapter, {
    maxConnectAttempts: 1,
    initialBackoffMs: 0,
    backoffMultiplier: 2,
    maxBackoffMs: 1,
    circuitBreakerFailureThreshold: 1,
    circuitBreakerCooldownMs: 40
  });

  const first = await manager.connect("config-ref");
  assert.equal(first.connected, false);
  assert.equal(first.health, "DOWN");

  const blocked = await manager.connect("config-ref");
  assert.equal(blocked.connected, false);
  assert.equal(blocked.health, "DEGRADED");
  assert.match(blocked.reason ?? "", /Circuit breaker is open/);
  assert.equal(adapter.initCalls, 1);

  await new Promise((resolve) => setTimeout(resolve, 60));
  await manager.connect("config-ref");
  assert.equal(adapter.initCalls, 2);
});

test("TunnelManager records transport diagnostics with taxonomy and attempts", async () => {
  const adapter = new FakeTransportAdapter([
    { connected: false, health: "DOWN", reason: "TCP probe timed out for 127.0.0.1:443" },
    { connected: false, health: "DOWN", reason: "TCP probe timed out for 127.0.0.1:443" }
  ]);
  const manager = new TunnelManager(adapter, {
    maxConnectAttempts: 2,
    initialBackoffMs: 1,
    backoffMultiplier: 1,
    maxBackoffMs: 2,
    circuitBreakerFailureThreshold: 3,
    circuitBreakerCooldownMs: 500
  });

  const status = await manager.connect("config-ref");
  assert.equal(status.connected, false);
  const diagnostics = manager.getDiagnostics();
  assert.equal(diagnostics.operation, "connect");
  assert.equal(diagnostics.attemptCount, 2);
  assert.equal(diagnostics.failureCount, 2);
  assert.equal(diagnostics.lastErrorKind, "timeout");
  assert.equal(diagnostics.attempts.length, 2);
  assert.equal(diagnostics.attempts[0]?.errorKind, "timeout");
});

test("TunnelManager records circuit-open diagnostics for blocked operations", async () => {
  const adapter = new FakeTransportAdapter([
    { connected: false, health: "DOWN", reason: "always down" }
  ]);
  const manager = new TunnelManager(adapter, {
    maxConnectAttempts: 1,
    initialBackoffMs: 0,
    backoffMultiplier: 2,
    maxBackoffMs: 1,
    circuitBreakerFailureThreshold: 1,
    circuitBreakerCooldownMs: 500
  });

  await manager.connect("config-ref");
  const blocked = await manager.connect("config-ref");
  assert.equal(blocked.health, "DEGRADED");

  const diagnostics = manager.getDiagnostics();
  assert.equal(diagnostics.operation, "blocked");
  assert.equal(diagnostics.lastErrorKind, "circuit_open");
  assert.equal(diagnostics.circuitOpen, true);
});
