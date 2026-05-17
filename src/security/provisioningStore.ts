import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  decryptProvisioningBundle,
  isEncryptedProvisioningEnvelope
} from "./provisioningEnvelope";

export interface ProvisionedSecretRecord {
  readonly keyId: string;
  readonly scope: "ws-stealth";
  readonly secret: string;
  readonly status: "active" | "next" | "retiring" | "revoked";
  readonly endpoints?: readonly string[];
  readonly notBefore?: string;
  readonly notAfter?: string;
  readonly version: number;
}

export interface ProvisioningBundle {
  readonly schemaVersion: string;
  readonly activeKeyId?: string;
  readonly secrets: readonly ProvisionedSecretRecord[];
}

export interface ResolvedProvisionedSecret {
  readonly keyId: string;
  readonly secret: string;
  readonly version: number;
}

const LAB_BUNDLE: ProvisioningBundle = {
  schemaVersion: "1.0.0",
  activeKeyId: "lab-local-v1",
  secrets: [
    {
      keyId: "lab-local-v1",
      scope: "ws-stealth",
      secret: "protokol-v-lab-shared-secret",
      status: "active",
      endpoints: ["127.0.0.1", "localhost"],
      version: 1
    }
  ]
};

function endpointMatches(pattern: string, endpoint: string): boolean {
  if (pattern === endpoint) {
    return true;
  }

  if (pattern.startsWith("*.")) {
    return endpoint.endsWith(pattern.slice(1));
  }

  return false;
}

function isSecretUsable(secret: ProvisionedSecretRecord, now = Date.now()): boolean {
  if (secret.status === "revoked") {
    return false;
  }
  if (secret.notBefore && Date.parse(secret.notBefore) > now) {
    return false;
  }
  if (secret.notAfter && Date.parse(secret.notAfter) <= now) {
    return false;
  }

  return true;
}

export function loadProvisioningBundle(
  filePath = resolve(process.cwd(), "provisioning-secrets.json"),
  keyFilePath = resolve(process.cwd(), "provisioning-master.key")
): ProvisioningBundle {
  if (!existsSync(filePath)) {
    return LAB_BUNDLE;
  }

  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (isEncryptedProvisioningEnvelope(parsed)) {
      if (!existsSync(keyFilePath)) {
        throw new Error(`Encrypted provisioning bundle requires key file: ${keyFilePath}`);
      }
      const passphrase = readFileSync(keyFilePath, "utf8").trim();
      return JSON.parse(decryptProvisioningBundle(parsed, passphrase)) as ProvisioningBundle;
    }

    const bundle = parsed as ProvisioningBundle;
    if (!Array.isArray(bundle.secrets)) {
      throw new Error("Invalid provisioning bundle.");
    }
    return bundle;
  } catch {
    throw new Error(`Failed to load provisioning bundle from ${filePath}.`);
  }
}

export class ProvisioningStore {
  private readonly bundle: ProvisioningBundle;

  constructor(bundle = loadProvisioningBundle()) {
    this.bundle = bundle;
  }

  getMetadata(): { readonly schemaVersion: string; readonly activeKeyId?: string; readonly secretCount: number } {
    return {
      schemaVersion: this.bundle.schemaVersion,
      activeKeyId: this.bundle.activeKeyId,
      secretCount: this.bundle.secrets.length
    };
  }

  resolveClientSecret(endpoint: string, scope: ProvisionedSecretRecord["scope"]): ResolvedProvisionedSecret {
    const now = Date.now();
    const candidates = this.bundle.secrets
      .filter((secret) => secret.scope === scope)
      .filter((secret) => isSecretUsable(secret, now))
      .filter((secret) => !secret.endpoints || secret.endpoints.some((pattern) => endpointMatches(pattern, endpoint)))
      .sort((left, right) => {
        const leftActive = left.keyId === this.bundle.activeKeyId ? 1 : 0;
        const rightActive = right.keyId === this.bundle.activeKeyId ? 1 : 0;
        if (leftActive !== rightActive) {
          return rightActive - leftActive;
        }

        return right.version - left.version;
      });

    const selected = candidates[0];
    if (!selected) {
      throw new Error(`No provisioned secret is available for endpoint ${endpoint} and scope ${scope}.`);
    }

    return {
      keyId: selected.keyId,
      secret: selected.secret,
      version: selected.version
    };
  }

  resolveServerSecret(keyId: string, scope: ProvisionedSecretRecord["scope"]): ResolvedProvisionedSecret {
    const secret = this.bundle.secrets.find((entry) => entry.keyId === keyId && entry.scope === scope);
    if (!secret || !isSecretUsable(secret)) {
      throw new Error(`Provisioned secret ${keyId} is unavailable for scope ${scope}.`);
    }

    return {
      keyId: secret.keyId,
      secret: secret.secret,
      version: secret.version
    };
  }
}
