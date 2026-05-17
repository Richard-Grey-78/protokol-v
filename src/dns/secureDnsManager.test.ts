import test from "node:test";
import assert from "node:assert/strict";

import { SecureDnsManager } from "./secureDnsManager";
import { ResolverRecord, RouteRecord } from "../platform/systemNetworkInspector";

class FakeInspector {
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
}

test("SecureDnsManager initializes SAFE for trusted resolvers with route parity", async () => {
  const manager = new SecureDnsManager(
    {
      policy: {
        trustedResolvers: ["1.1.1.1", "2606:4700:4700::1111"],
        ignoredResolvers: [],
        allowLoopbackResolvers: false
      }
    },
    new FakeInspector(
      [
        { interfaceAlias: "eth0", servers: ["1.1.1.1", "2606:4700:4700::1111"] }
      ],
      [
        { interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "10.0.0.1", routeMetric: 10 },
        { interfaceAlias: "eth0", destinationPrefix: "::/0", nextHop: "fe80::1", routeMetric: 10 }
      ]
    ) as never
  );

  const status = await manager.initialize({
    sessionId: "dns-safe",
    networkProfile: {
      networkId: "lab-safe",
      supportsIpv4: true,
      supportsIpv6: true,
      isMetered: false
    }
  });

  assert.equal(status.state, "SAFE");
  assert.equal(await manager.verifyIpv6ResolverParity(), true);
});

test("SecureDnsManager marks DEGRADED when IPv6 resolver parity fails", async () => {
  const manager = new SecureDnsManager(
    {
      policy: {
        trustedResolvers: ["2606:4700:4700::1111"],
        ignoredResolvers: [],
        allowLoopbackResolvers: false
      }
    },
    new FakeInspector(
      [{ interfaceAlias: "eth0", servers: ["2606:4700:4700::1111"] }],
      [{ interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "10.0.0.1", routeMetric: 10 }]
    ) as never
  );

  const status = await manager.initialize({
    sessionId: "dns-v6-parity-fail",
    networkProfile: {
      networkId: "lab-v6",
      supportsIpv4: true,
      supportsIpv6: true,
      isMetered: false
    }
  });

  assert.equal(status.state, "DEGRADED");
  assert.equal(await manager.verifyIpv6ResolverParity(), false);
});

test("SecureDnsManager installs guard status with untrusted resolver signal", async () => {
  const manager = new SecureDnsManager(
    {
      policy: {
        trustedResolvers: ["1.1.1.1"],
        ignoredResolvers: [],
        allowLoopbackResolvers: false
      }
    },
    new FakeInspector(
      [{ interfaceAlias: "eth0", servers: ["9.9.9.9"] }],
      [{ interfaceAlias: "eth0", destinationPrefix: "0.0.0.0/0", nextHop: "10.0.0.1", routeMetric: 10 }]
    ) as never
  );

  await manager.initialize({
    sessionId: "dns-guard-status",
    networkProfile: {
      networkId: "lab-guard",
      supportsIpv4: true,
      supportsIpv6: false,
      isMetered: false
    }
  });

  const guardStatus = manager.getLastDnsGuardStatus();
  assert.notEqual(guardStatus, null);
  assert.equal(guardStatus?.hasUntrustedResolvers, true);
  assert.equal(guardStatus?.trustedResolverCount, 1);
});
