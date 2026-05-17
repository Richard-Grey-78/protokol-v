import test from "node:test";
import assert from "node:assert/strict";

import { SecureChannelClient, SecureChannelServer } from "./secureChannel";

test("SecureChannel establishes a session and round-trips encrypted payloads", () => {
  const provisionedSecret = {
    keyId: "test-key-v1",
    secret: "test-shared-secret",
    version: 1
  };
  const client = new SecureChannelClient(provisionedSecret);
  const server = new SecureChannelServer((keyId) => {
    assert.equal(keyId, "test-key-v1");
    return provisionedSecret;
  });

  const initFrame = client.createInitFrame("example.com", 443);
  const init = server.acceptClientInit(initFrame);
  assert.equal(init.keyId, "test-key-v1");
  assert.equal(init.host, "example.com");
  assert.equal(init.port, 443);

  const ackFrame = server.createServerAck("session-1");
  const accepted = client.acceptServerAck(ackFrame);
  assert.equal(accepted.ready.sessionId, "session-1");

  const outbound = Buffer.from("hello secure world", "utf8");
  const serverPayload = server.getCodec().openInbound(accepted.codec.sealOutbound(outbound));
  assert.equal(serverPayload.toString("utf8"), "hello secure world");

  const reply = Buffer.from("response payload", "utf8");
  const clientPayload = accepted.codec.openInbound(server.getCodec().sealOutbound(reply));
  assert.equal(clientPayload.toString("utf8"), "response payload");
});
