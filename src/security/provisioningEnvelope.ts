import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync
} from "node:crypto";

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export interface EncryptedProvisioningEnvelope {
  readonly schemaVersion: string;
  readonly format: "encrypted-provisioning-bundle";
  readonly cipher: "aes-256-gcm";
  readonly kdf: "scrypt";
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly ciphertext: string;
  readonly audit?: {
    readonly updatedAt: string;
    readonly updatedBy: string;
  };
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, KEY_LENGTH);
}

export function encryptProvisioningBundle(
  bundleJson: string,
  passphrase: string,
  updatedBy: string
): EncryptedProvisioningEnvelope {
  const salt = randomBytes(16);
  const iv = randomBytes(IV_LENGTH);
  const key = deriveKey(passphrase, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(bundleJson, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    schemaVersion: "1.0.0",
    format: "encrypted-provisioning-bundle",
    cipher: "aes-256-gcm",
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    audit: {
      updatedAt: new Date().toISOString(),
      updatedBy
    }
  };
}

export function decryptProvisioningBundle(
  envelope: EncryptedProvisioningEnvelope,
  passphrase: string
): string {
  const salt = Buffer.from(envelope.salt, "base64");
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  const key = deriveKey(passphrase, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag.subarray(0, TAG_LENGTH));

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function isEncryptedProvisioningEnvelope(value: unknown): value is EncryptedProvisioningEnvelope {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as { format?: unknown }).format === "encrypted-provisioning-bundle"
  );
}
