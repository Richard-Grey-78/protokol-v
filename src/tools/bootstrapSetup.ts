import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomBytes } from "node:crypto";

import { encryptProvisioningBundle } from "../security/provisioningEnvelope";
import { PlatformPolicySet, defaultPlatformPolicySet } from "../config/platformPolicy";
import { ProvisioningBundle, ProvisionedSecretRecord } from "../security/provisioningStore";

type BootstrapTarget = "server" | "client" | "both";

function parseArgs(argv: readonly string[]): Map<string, string> {
  const parsed = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      positional.push(token);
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

  if (!parsed.has("--endpoint") && positional[0]) {
    parsed.set("--endpoint", positional[0]);
  }
  if (!parsed.has("--key-id") && positional[1]) {
    parsed.set("--key-id", positional[1]);
  }
  if (!parsed.has("--target") && positional[2]) {
    parsed.set("--target", positional[2]);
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

function ensureDir(fileOrDirPath: string): void {
  mkdirSync(dirname(fileOrDirPath), { recursive: true });
}

function writeJson(filePath: string, value: unknown): void {
  ensureDir(filePath);
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function createProvisioningBundle(endpoint: string, keyId: string, updatedBy: string, secret: string): ProvisioningBundle & {
  readonly audit: {
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly updatedBy: string;
    readonly history: readonly {
      readonly at: string;
      readonly by: string;
      readonly action: string;
      readonly details: Record<string, string>;
    }[];
  };
} {
  const now = new Date().toISOString();
  const record: ProvisionedSecretRecord = {
    keyId,
    scope: "ws-stealth",
    secret,
    status: "active",
    endpoints: [endpoint],
    version: 1
  };

  return {
    schemaVersion: "1.0.0",
    activeKeyId: keyId,
    secrets: [record],
    audit: {
      createdAt: now,
      updatedAt: now,
      updatedBy,
      history: [
        {
          at: now,
          by: updatedBy,
          action: "bootstrap-init",
          details: {
            endpoint,
            keyId
          }
        }
      ]
    }
  };
}

function createPlatformPolicy(mode: "production" | "baseline", tcpPort: number): PlatformPolicySet {
  return {
    ...defaultPlatformPolicySet,
    mode,
    windows: {
      ...defaultPlatformPolicySet.windows,
      allowedTcpPorts: [...new Set([...defaultPlatformPolicySet.windows.allowedTcpPorts, tcpPort])]
    },
    linux: {
      ...defaultPlatformPolicySet.linux,
      allowedTcpPorts: [...new Set([...defaultPlatformPolicySet.linux.allowedTcpPorts, tcpPort])]
    }
  };
}

function writeTargetBundle(
  baseOutputDir: string,
  target: Exclude<BootstrapTarget, "both">,
  files: {
    readonly encryptedProvisioningPath: string;
    readonly masterKeyPath: string;
    readonly platformPolicyPath: string;
  }
): void {
  const targetDir = resolve(baseOutputDir, target);
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });
  copyFileSync(files.encryptedProvisioningPath, resolve(targetDir, "provisioning-secrets.json"));
  copyFileSync(files.masterKeyPath, resolve(targetDir, "provisioning-master.key"));
  copyFileSync(files.platformPolicyPath, resolve(targetDir, "platform-policy.json"));
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const rootDir = resolve(requireArg(args, "--project-root", process.cwd()));
  const outputDir = resolve(requireArg(args, "--output-dir", resolve(rootDir, "runtime", "bootstrap-packages")));
  const endpoint = requireArg(args, "--endpoint", "127.0.0.1");
  const keyId = requireArg(args, "--key-id", "ws-v1");
  const updatedBy = requireArg(args, "--updated-by", "bootstrap-setup");
  const target = (args.get("--target") ?? "both") as BootstrapTarget;
  const tcpPort = Number(requireArg(args, "--tcp-port", "7443"));
  const policyMode = (args.get("--mode") ?? "production") as "production" | "baseline";

  if (!Number.isInteger(tcpPort) || tcpPort <= 0 || tcpPort > 65535) {
    throw new Error("--tcp-port must be a valid TCP port.");
  }

  const generatedDir = resolve(outputDir, "_generated");
  rmSync(generatedDir, { recursive: true, force: true });
  mkdirSync(generatedDir, { recursive: true });

  const masterKey = randomBytes(32).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  const provisioningBundle = createProvisioningBundle(endpoint, keyId, updatedBy, secret);
  const encryptedEnvelope = encryptProvisioningBundle(JSON.stringify(provisioningBundle, null, 2), masterKey, updatedBy);
  const platformPolicy = createPlatformPolicy(policyMode, tcpPort);

  const masterKeyPath = resolve(generatedDir, "provisioning-master.key");
  const encryptedProvisioningPath = resolve(generatedDir, "provisioning-secrets.json");
  const platformPolicyPath = resolve(generatedDir, "platform-policy.json");
  const auditPath = resolve(generatedDir, "bootstrap-audit.json");

  writeFileSync(masterKeyPath, `${masterKey}\n`, "utf8");
  writeJson(encryptedProvisioningPath, encryptedEnvelope);
  writeJson(platformPolicyPath, platformPolicy);
  writeJson(auditPath, {
    generatedAt: new Date().toISOString(),
    generatedBy: updatedBy,
    endpoint,
    keyId,
    target,
    tcpPort,
    mode: policyMode
  });

  if (target === "server" || target === "both") {
    writeTargetBundle(outputDir, "server", {
      encryptedProvisioningPath,
      masterKeyPath,
      platformPolicyPath
    });
  }

  if (target === "client" || target === "both") {
    writeTargetBundle(outputDir, "client", {
      encryptedProvisioningPath,
      masterKeyPath,
      platformPolicyPath
    });
  }

  const summaryPath = resolve(outputDir, "README.txt");
  const lines = [
    `Bootstrap packages generated at ${new Date().toISOString()}`,
    `Endpoint: ${endpoint}`,
    `KeyId: ${keyId}`,
    `Mode: ${policyMode}`,
    `TCP Port: ${tcpPort}`,
    `Target: ${target}`,
    "",
    "Generated files:",
    `- ${masterKeyPath}`,
    `- ${encryptedProvisioningPath}`,
    `- ${platformPolicyPath}`,
    `- ${auditPath}`,
    "",
    "Deploy the target directories to server/client roots and keep provisioning-master.key protected."
  ];
  writeFileSync(summaryPath, `${lines.join("\n")}\n`, "utf8");

  const consoleSummary = readFileSync(summaryPath, "utf8");
  process.stdout.write(consoleSummary);
}

main();
