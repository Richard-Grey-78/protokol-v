import test from "node:test";
import assert from "node:assert/strict";

import { ProvisioningStore } from "./provisioningStore";

test("ProvisioningStore resolves active client secret by endpoint and version", () => {
  const store = new ProvisioningStore({
    schemaVersion: "1.0.0",
    activeKeyId: "prod-v2",
    secrets: [
      {
        keyId: "prod-v1",
        scope: "ws-stealth",
        secret: "old-secret",
        status: "retiring",
        endpoints: ["*.example.com"],
        version: 1
      },
      {
        keyId: "prod-v2",
        scope: "ws-stealth",
        secret: "new-secret",
        status: "active",
        endpoints: ["*.example.com"],
        version: 2
      }
    ]
  });

  const resolved = store.resolveClientSecret("edge.example.com", "ws-stealth");
  assert.equal(resolved.keyId, "prod-v2");
  assert.equal(resolved.secret, "new-secret");
});

test("ProvisioningStore resolves server secret by keyId", () => {
  const store = new ProvisioningStore({
    schemaVersion: "1.0.0",
    activeKeyId: "prod-v2",
    secrets: [
      {
        keyId: "prod-v2",
        scope: "ws-stealth",
        secret: "new-secret",
        status: "active",
        version: 2
      }
    ]
  });

  const resolved = store.resolveServerSecret("prod-v2", "ws-stealth");
  assert.equal(resolved.secret, "new-secret");
});
