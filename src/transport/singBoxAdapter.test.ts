import test from "node:test";
import assert from "node:assert/strict";

import { buildEffectiveSingBoxConfig } from "./singBoxAdapter";

test("buildEffectiveSingBoxConfig adds managed local SOCKS inbound and log output", () => {
  const config = buildEffectiveSingBoxConfig(
    {
      outbounds: [
        {
          type: "direct",
          tag: "direct"
        }
      ]
    },
    "127.0.0.1",
    1080,
    "runtime/sing-box/session.log"
  );

  assert.ok(Array.isArray(config.inbounds));
  assert.deepEqual(config.inbounds, [
    {
      type: "socks",
      tag: "protokol-v-local-socks",
      listen: "127.0.0.1",
      listen_port: 1080
    }
  ]);
  assert.deepEqual(config.log, {
    output: "runtime/sing-box/session.log",
    level: "info"
  });
});

test("buildEffectiveSingBoxConfig preserves existing SOCKS inbound on the same endpoint", () => {
  const config = buildEffectiveSingBoxConfig(
    {
      inbounds: [
        {
          type: "socks",
          tag: "existing",
          listen: "127.0.0.1",
          listen_port: 1080
        }
      ]
    },
    "127.0.0.1",
    1080,
    "runtime/sing-box/session.log"
  );

  const inbounds = config.inbounds as unknown[];
  assert.equal(Array.isArray(inbounds), true);
  assert.equal(inbounds.length, 1);
});
