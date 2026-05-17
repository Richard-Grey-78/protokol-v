import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes
} from "node:crypto";
import { ResolvedProvisionedSecret } from "../security/provisioningStore";

const PROTOCOL_VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const NONCE_LENGTH = 32;
const FRAME_KIND = {
  clientInit: 1,
  serverAck: 2,
  data: 3,
  error: 4
} as const;

type FrameKind = (typeof FRAME_KIND)[keyof typeof FRAME_KIND];

interface ClientInitPayload {
  readonly type: "connect";
  readonly host: string;
  readonly port: number;
  readonly issuedAt: string;
}

interface ServerAckPayload {
  readonly type: "ready";
  readonly sessionId: string;
  readonly issuedAt: string;
}

interface ServerErrorPayload {
  readonly type: "error";
  readonly reason: string;
  readonly issuedAt: string;
}

function normalizeSecret(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

function hkdfKey(secret: Uint8Array, salt: Uint8Array, info: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, salt, info, 32));
}

function encodeEncryptedFrame(kind: FrameKind, key: Uint8Array, payload: Buffer, prefix: Uint8Array = Buffer.alloc(0)): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([
    Buffer.from([PROTOCOL_VERSION, kind]),
    prefix,
    iv,
    tag,
    ciphertext
  ]);
}

function decodeEncryptedFrame(frame: Buffer, expectedKind: FrameKind, key: Uint8Array, prefixLength = 0): Buffer {
  const minLength = 2 + prefixLength + IV_LENGTH + TAG_LENGTH;
  if (frame.length < minLength) {
    throw new Error("Encrypted frame is truncated.");
  }

  const version = frame[0];
  const kind = frame[1];
  if (version !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported secure channel version: ${version}`);
  }
  if (kind !== expectedKind) {
    throw new Error(`Unexpected secure frame kind: ${kind}`);
  }

  const offset = 2 + prefixLength;
  const iv = frame.subarray(offset, offset + IV_LENGTH);
  const tag = frame.subarray(offset + IV_LENGTH, offset + IV_LENGTH + TAG_LENGTH);
  const ciphertext = frame.subarray(offset + IV_LENGTH + TAG_LENGTH);

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export interface ClientSessionReady {
  readonly sessionId: string;
}

export interface ServerInitResult {
  readonly keyId: string;
  readonly host: string;
  readonly port: number;
  readonly issuedAt: string;
}

export class SecureSessionCodec {
  constructor(
    private readonly outboundKey: Uint8Array,
    private readonly inboundKey: Uint8Array
  ) {}

  sealOutbound(payload: Buffer): Buffer {
    return encodeEncryptedFrame(FRAME_KIND.data, this.outboundKey, payload);
  }

  openInbound(frame: Buffer): Buffer {
    return decodeEncryptedFrame(frame, FRAME_KIND.data, this.inboundKey);
  }

  sealError(reason: string): Buffer {
    return encodeEncryptedFrame(
      FRAME_KIND.error,
      this.outboundKey,
      Buffer.from(
        JSON.stringify({
          type: "error",
          reason,
          issuedAt: new Date().toISOString()
        } satisfies ServerErrorPayload),
        "utf8"
      )
    );
  }

  openError(frame: Buffer): ServerErrorPayload {
    const raw = decodeEncryptedFrame(frame, FRAME_KIND.error, this.inboundKey);
    return JSON.parse(raw.toString("utf8")) as ServerErrorPayload;
  }
}

export class SecureChannelClient {
  private readonly normalizedSecret: Buffer;
  private readonly clientNonce: Buffer;
  private readonly initKey: Buffer;
  private readonly keyId: string;

  constructor(secret: ResolvedProvisionedSecret) {
    this.keyId = secret.keyId;
    this.normalizedSecret = normalizeSecret(secret.secret);
    this.clientNonce = randomBytes(NONCE_LENGTH);
    this.initKey = hkdfKey(this.normalizedSecret, this.clientNonce, "protokol-v:init");
  }

  createInitFrame(host: string, port: number): Buffer {
    const payload = Buffer.from(
      JSON.stringify({
        type: "connect",
        host,
        port,
        issuedAt: new Date().toISOString()
      } satisfies ClientInitPayload),
      "utf8"
    );

    const keyIdBuffer = Buffer.from(this.keyId, "utf8");
    if (keyIdBuffer.length === 0 || keyIdBuffer.length > 64) {
      throw new Error("Provisioned keyId must be between 1 and 64 bytes.");
    }

    return encodeEncryptedFrame(
      FRAME_KIND.clientInit,
      this.initKey,
      payload,
      Buffer.concat([Buffer.from([keyIdBuffer.length]), keyIdBuffer, this.clientNonce])
    );
  }

  acceptServerAck(frame: Buffer): { readonly ready: ClientSessionReady; readonly codec: SecureSessionCodec } {
    const serverNonce = frame.subarray(2, 2 + NONCE_LENGTH);
    const raw = decodeEncryptedFrame(frame, FRAME_KIND.serverAck, this.initKey, NONCE_LENGTH);
    const payload = JSON.parse(raw.toString("utf8")) as ServerAckPayload;

    const sessionSalt = Buffer.concat([this.clientNonce, serverNonce]);
    return {
      ready: { sessionId: payload.sessionId },
      codec: new SecureSessionCodec(
        hkdfKey(this.normalizedSecret, sessionSalt, "protokol-v:client->server"),
        hkdfKey(this.normalizedSecret, sessionSalt, "protokol-v:server->client")
      )
    };
  }
}

export class SecureChannelServer {
  private clientNonce: Buffer | null = null;
  private initKey: Buffer | null = null;
  private codec: SecureSessionCodec | null = null;
  private activeKeyId: string | null = null;

  constructor(private readonly resolveSecretByKeyId: (keyId: string) => ResolvedProvisionedSecret) {}

  acceptClientInit(frame: Buffer): ServerInitResult {
    const keyIdLength = frame[2];
    const keyIdStart = 3;
    const keyIdEnd = keyIdStart + keyIdLength;
    const keyId = frame.subarray(keyIdStart, keyIdEnd).toString("utf8");
    const resolvedSecret = this.resolveSecretByKeyId(keyId);
    const normalizedSecret = normalizeSecret(resolvedSecret.secret);

    this.activeKeyId = resolvedSecret.keyId;
    this.clientNonce = frame.subarray(keyIdEnd, keyIdEnd + NONCE_LENGTH);
    this.initKey = hkdfKey(normalizedSecret, this.clientNonce, "protokol-v:init");
    const raw = decodeEncryptedFrame(frame, FRAME_KIND.clientInit, this.initKey, 1 + keyIdLength + NONCE_LENGTH);
    const payload = JSON.parse(raw.toString("utf8")) as ClientInitPayload;

    return {
      keyId,
      host: payload.host,
      port: payload.port,
      issuedAt: payload.issuedAt
    };
  }

  createServerAck(sessionId: string): Buffer {
    if (!this.clientNonce || !this.initKey) {
      throw new Error("Client init must be accepted before ack.");
    }

    const serverNonce = randomBytes(NONCE_LENGTH);
    const sessionSalt = Buffer.concat([this.clientNonce, serverNonce]);
    const resolvedSecret = this.resolveSecretByKeyId(this.activeKeyId ?? "");
    const normalizedSecret = normalizeSecret(resolvedSecret.secret);
    this.codec = new SecureSessionCodec(
      hkdfKey(normalizedSecret, sessionSalt, "protokol-v:server->client"),
      hkdfKey(normalizedSecret, sessionSalt, "protokol-v:client->server")
    );

    return encodeEncryptedFrame(
      FRAME_KIND.serverAck,
      this.initKey,
      Buffer.from(
        JSON.stringify({
          type: "ready",
          sessionId,
          issuedAt: new Date().toISOString()
        } satisfies ServerAckPayload),
        "utf8"
      ),
      serverNonce
    );
  }

  getCodec(): SecureSessionCodec {
    if (!this.codec) {
      throw new Error("Secure session codec is not established.");
    }

    return this.codec;
  }
}
