import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomBytes } from "node:crypto";

import {
  decryptProvisioningBundle,
  encryptProvisioningBundle,
  isEncryptedProvisioningEnvelope
} from "../security/provisioningEnvelope";
import {
  loadProvisioningBundle,
  ProvisioningBundle,
  ProvisionedSecretRecord
} from "../security/provisioningStore";

interface AuditEvent {
  readonly at: string;
  readonly by: string;
  readonly action: string;
  readonly details?: Record<string, string | number | boolean>;
}

interface AuditedProvisioningBundle extends ProvisioningBundle {
  readonly audit?: {
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly updatedBy: string;
    readonly history: readonly AuditEvent[];
  };
}

type Command = "init" | "rotate" | "encrypt" | "decrypt";

function parseArgs(argv: readonly string[]): Map<string, string> {
  const parsed = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      continue;
    }

    const [key, inlineValue] = token.split("=", 2);
    if (inlineValue !== undefined) {
      parsed.set(key, inlineValue);
      continue;
    }

    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      parsed.set(key, "true");
      continue;
    }

    parsed.set(key, next);
    i += 1;
  }

  return parsed;
}

function requireArg(args: Map<string, string>, key: string, fallback?: string): string {
  const value = args.get(key) ?? fallback;
  if (!value) {
    throw new Error(`Missing required argument: ${key}`);
  }
  return value;
}

function readOptionalPassphrase(filePath: string | undefined): string | null {
  if (!filePath) {
    return null;
  }

  return readFileSync(resolve(filePath), "utf8").trim();
}

function randomSecret(): string {
  return randomBytes(32).toString("base64url");
}

function nowIso(): string {
  return new Date().toISOString();
}

function appendAudit(
  bundle: AuditedProvisioningBundle,
  updatedBy: string,
  action: string,
  details?: Record<string, string | number | boolean>
): AuditedProvisioningBundle {
  const timestamp = nowIso();
  const history = bundle.audit?.history ?? [];

  return {
    ...bundle,
    audit: {
      createdAt: bundle.audit?.createdAt ?? timestamp,
      updatedAt: timestamp,
      updatedBy,
      history: [
        ...history,
        {
          at: timestamp,
          by: updatedBy,
          action,
          details
        }
      ]
    }
  };
}

function readBundle(bundlePath: string, passphraseFile?: string): AuditedProvisioningBundle {
  const raw = readFileSync(bundlePath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (isEncryptedProvisioningEnvelope(parsed)) {
    const passphrase = readOptionalPassphrase(passphraseFile);
    if (!passphrase) {
      throw new Error("Encrypted provisioning bundle requires --passphrase-file.");
    }
    return JSON.parse(decryptProvisioningBundle(parsed, passphrase)) as AuditedProvisioningBundle;
  }

  return loadProvisioningBundle(bundlePath) as AuditedProvisioningBundle;
}

function writeBundle(bundlePath: string, bundle: AuditedProvisioningBundle, passphraseFile?: string): void {
  mkdirSync(dirname(bundlePath), { recursive: true });
  const passphrase = readOptionalPassphrase(passphraseFile);
  if (passphrase) {
    const envelope = encryptProvisioningBundle(JSON.stringify(bundle, null, 2), passphrase, bundle.audit?.updatedBy ?? "unknown");
    writeFileSync(bundlePath, `${JSON.stringify(envelope, null, 2)}\n`, "utf8");
    return;
  }

  writeFileSync(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
}

function initBundle(args: Map<string, string>): void {
  const bundlePath = requireArg(args, "--bundle", resolve(process.cwd(), "provisioning-secrets.json"));
  const endpoint = requireArg(args, "--endpoint", "localhost");
  const keyId = requireArg(args, "--key-id", "ws-v1");
  const updatedBy = requireArg(args, "--updated-by", "provisioning-cli");
  const secret = args.get("--secret") ?? randomSecret();

  const bundle = appendAudit(
    {
      schemaVersion: "1.0.0",
      activeKeyId: keyId,
      secrets: [
        {
          keyId,
          scope: "ws-stealth",
          secret,
          status: "active",
          endpoints: [endpoint],
          version: 1
        }
      ]
    },
    updatedBy,
    "init",
    { endpoint, keyId }
  );

  writeBundle(bundlePath, bundle, args.get("--passphrase-file"));
}

function rotateBundle(args: Map<string, string>): void {
  const bundlePath = requireArg(args, "--bundle", resolve(process.cwd(), "provisioning-secrets.json"));
  const updatedBy = requireArg(args, "--updated-by", "provisioning-cli");
  const newKeyId = requireArg(args, "--new-key-id");
  const endpoint = requireArg(args, "--endpoint");
  const secret = args.get("--secret") ?? randomSecret();
  const retiringKeyId = args.get("--retire-key-id") ?? null;
  const bundle = readBundle(bundlePath, args.get("--passphrase-file"));

  const maxVersion = bundle.secrets.reduce((max, item) => Math.max(max, item.version), 0);
  const nextSecrets: ProvisionedSecretRecord[] = bundle.secrets.map((item) => {
    if (retiringKeyId && item.keyId === retiringKeyId && item.status !== "revoked") {
      return {
        ...item,
        status: "retiring"
      };
    }
    if (item.keyId === bundle.activeKeyId && !retiringKeyId) {
      return {
        ...item,
        status: "retiring"
      };
    }
    return item;
  });

  nextSecrets.push({
    keyId: newKeyId,
    scope: "ws-stealth",
    secret,
    status: "active",
    endpoints: [endpoint],
    version: maxVersion + 1
  });

  const rotated = appendAudit(
    {
      ...bundle,
      activeKeyId: newKeyId,
      secrets: nextSecrets
    },
    updatedBy,
    "rotate",
    {
      endpoint,
      newKeyId,
      previousActiveKeyId: bundle.activeKeyId ?? "none"
    }
  );

  writeBundle(bundlePath, rotated, args.get("--passphrase-file"));
}

function encryptBundleCommand(args: Map<string, string>): void {
  const bundlePath = requireArg(args, "--bundle", resolve(process.cwd(), "provisioning-secrets.json"));
  const passphraseFile = requireArg(args, "--passphrase-file");
  const bundle = readBundle(bundlePath);
  writeBundle(bundlePath, appendAudit(bundle, requireArg(args, "--updated-by", "provisioning-cli"), "encrypt"), passphraseFile);
}

function decryptBundleCommand(args: Map<string, string>): void {
  const bundlePath = requireArg(args, "--bundle", resolve(process.cwd(), "provisioning-secrets.json"));
  const passphraseFile = requireArg(args, "--passphrase-file");
  const bundle = readBundle(bundlePath, passphraseFile);
  writeBundle(bundlePath, appendAudit(bundle, requireArg(args, "--updated-by", "provisioning-cli"), "decrypt"));
}

function main(): void {
  const [, , commandToken, ...rest] = process.argv;
  const command = commandToken as Command | undefined;
  const args = parseArgs(rest);

  switch (command) {
    case "init":
      initBundle(args);
      break;
    case "rotate":
      rotateBundle(args);
      break;
    case "encrypt":
      encryptBundleCommand(args);
      break;
    case "decrypt":
      decryptBundleCommand(args);
      break;
    default:
      throw new Error("Usage: provisioningCli <init|rotate|encrypt|decrypt> [--flags]");
  }
}

main();
