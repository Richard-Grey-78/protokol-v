import test from "node:test";
import assert from "node:assert/strict";

import {
  ARTIFACT_SCHEMA_VERSION,
  toSessionArtifactDocument,
  toTelemetryArtifactDocument,
  verifySessionArtifactIntegrity,
  verifyTelemetryArtifactIntegrity
} from "./artifactPipeline";
import { LAB_REPORT_SCHEMA_VERSION } from "../lab/report";
import { TELEMETRY_SCHEMA_VERSION, TelemetryEvent } from "../telemetry/manager";

function sampleTelemetry(): readonly TelemetryEvent[] {
  return [
    {
      eventId: "evt-1",
      level: "info",
      message: "sample telemetry",
      timestamp: new Date().toISOString(),
      category: "session"
    }
  ];
}

test("Session artifact document is versioned and integrity-valid", () => {
  const telemetry = sampleTelemetry();
  const document = toSessionArtifactDocument({
    exportedAt: new Date().toISOString(),
    kind: "session-artifact",
    policy: {
      trustedResolvers: ["1.1.1.1"],
      allowLoopbackResolvers: false,
      ignoredResolvers: [],
      ignoredResolverInterfaces: [],
      requireResolverRouteAffinity: true,
      requireIpv6ResolverParity: true,
      blockOnUntrustedResolvers: false,
      allowedLockdownPorts: [53, 443],
      allowedLockdownIps: []
    },
    labReport: {
      schemaVersion: LAB_REPORT_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      policy: {
        trustedResolvers: ["1.1.1.1"],
        allowLoopbackResolvers: false,
        ignoredResolvers: [],
        ignoredResolverInterfaces: [],
        requireResolverRouteAffinity: true,
        requireIpv6ResolverParity: true,
        blockOnUntrustedResolvers: false,
        allowedLockdownPorts: [53, 443],
        allowedLockdownIps: []
      },
      snapshot: {
        state: "STOPPED",
        bootstrapStatus: { ready: true, configRef: "cfg", bundleId: "bundle" },
        dnsStatus: { state: "SAFE", resolverName: "1.1.1.1" },
        tunnelStatus: { connected: true, health: "UP" },
        leakStatus: "LEAK_NONE"
      },
      diagnostics: {
        resolvers: ["1.1.1.1"],
        trustedResolvers: ["1.1.1.1"],
        untrustedResolvers: [],
        ignoredResolvers: [],
        loopbackResolvers: [],
        routes: [],
        hasIpv4DefaultRoute: true,
        hasIpv6DefaultRoute: false
      },
      telemetry
    },
    telemetry
  });

  assert.equal(document.schemaVersion, ARTIFACT_SCHEMA_VERSION);
  assert.equal(document.integrity.algorithm, "sha256");
  assert.ok(document.integrity.payloadSha256.length > 0);
  verifySessionArtifactIntegrity(document);
});

test("Telemetry artifact document is versioned and integrity-valid", () => {
  const telemetry = sampleTelemetry();
  const document = toTelemetryArtifactDocument(telemetry);
  assert.equal(document.schemaVersion, TELEMETRY_SCHEMA_VERSION);
  assert.equal(document.kind, "telemetry-artifact");
  verifyTelemetryArtifactIntegrity(document);
});

test("Telemetry artifact integrity check fails on tampered payload", () => {
  const telemetry = sampleTelemetry();
  const document = toTelemetryArtifactDocument(telemetry);
  const tampered = {
    ...document,
    telemetry: [
      {
        ...document.telemetry[0],
        message: "tampered"
      }
    ]
  };

  assert.throws(() => verifyTelemetryArtifactIntegrity(tampered), /integrity validation failed/i);
});
