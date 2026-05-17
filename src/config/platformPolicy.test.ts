import test from "node:test";
import assert from "node:assert/strict";

import { defaultPlatformPolicySet, mergePlatformPolicySet } from "./platformPolicy";

test("Platform policy merge preserves production defaults while applying overrides", () => {
  const merged = mergePlatformPolicySet(defaultPlatformPolicySet, {
    windows: {
      allowLocalSubnet: true,
      allowedTcpPorts: [443, 7443]
    },
    linux: {
      outputChainName: "PROTOKOL_V_TEST",
      allowedUdpPorts: [53, 123]
    }
  });

  assert.equal(merged.mode, "production");
  assert.equal(merged.windows.allowLocalSubnet, true);
  assert.deepEqual(merged.windows.allowedTcpPorts, [443, 7443]);
  assert.equal(merged.linux.outputChainName, "PROTOKOL_V_TEST");
  assert.deepEqual(merged.linux.allowedUdpPorts, [53, 123]);
});
