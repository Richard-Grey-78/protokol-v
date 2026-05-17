import test from "node:test";
import assert from "node:assert/strict";

import { LeakGuard } from "./leakGuard";
import { ResolverRecord, RouteRecord } from "../platform/systemNetworkInspector";

class FakeInspector {
  public lockdownCalls = 0;
  public releaseCalls = 0;

  constructor(
    private readonly resolvers: readonly ResolverRecord[],
    private readonly routes: readonly RouteRecord[]
  ) {}

  async readResolvers(): Promise<readonly ResolverRecord[]> {
    return this.resolvers;
  }

  async readDefaultRoutes(): Promise<readonly RouteRecord[]> {
    return this.routes;
  }

  async enforceNetworkLockdown(): Promise<void> {
    this.lockdownCalls += 1;
  }

  async releaseNetworkLockdown(): Promise<void> {
    this.releaseCalls += 1;
  }
}

test("LeakGuard preflight blocks untrusted resolvers when strict mode is enabled", async () => {
  const guard = new LeakGuard(
    new FakeInspector(
      [{ interfaceAlias: "eth0", servers: ["203.0.113.53"] }],
      [{ interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "10.0.0.1", routeMetric: 10 }]
    ) as never,
    {
      trustedResolvers: ["1.1.1.1"],
      ignoredResolvers: [],
      allowLoopbackResolvers: false,
      blockOnUntrustedResolvers: true
    }
  );

  const result = await guard.runPreflightChecks({
    networkId: "strict-untrusted",
    supportsIpv4: true,
    supportsIpv6: false,
    isMetered: false
  });

  assert.equal(result, "POLICY_VIOLATION");
});

test("LeakGuard runtime enforces resolver-route affinity in strict mode", async () => {
  const guard = new LeakGuard(
    new FakeInspector(
      [{ interfaceAlias: "wifi0", servers: ["1.1.1.1"] }],
      [{ interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "10.0.0.1", routeMetric: 10 }]
    ) as never,
    {
      trustedResolvers: ["1.1.1.1"],
      ignoredResolvers: [],
      allowLoopbackResolvers: false,
      requireResolverRouteAffinity: true
    }
  );

  const result = await guard.verifyRuntimePaths();
  assert.equal(result, "POLICY_VIOLATION");
});

test("LeakGuard runtime blocks ipv6 resolver path without ipv6 default route", async () => {
  const guard = new LeakGuard(
    new FakeInspector(
      [{ interfaceAlias: "eth0", servers: ["2606:4700:4700::1111"] }],
      [{ interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "10.0.0.1", routeMetric: 10 }]
    ) as never,
    {
      trustedResolvers: ["2606:4700:4700::1111"],
      ignoredResolvers: [],
      allowLoopbackResolvers: false,
      requireIpv6ResolverParity: true
    }
  );

  const result = await guard.verifyRuntimePaths();
  assert.equal(result, "POLICY_VIOLATION");
});

test("LeakGuard can enforce and release lockdown", async () => {
  const inspector = new FakeInspector(
    [{ interfaceAlias: "eth0", servers: ["1.1.1.1"] }],
    [{ interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "10.0.0.1", routeMetric: 10 }]
  );
  const guard = new LeakGuard(inspector as never);

  const violation = await guard.handleViolation();
  assert.equal(violation, "POLICY_VIOLATION");
  assert.equal(inspector.lockdownCalls, 1);

  await guard.releaseLockdown();
  assert.equal(inspector.releaseCalls, 1);
});
