import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { BootstrapContext } from "../shared/types";

export interface TcpProbeTransportConfig {
  readonly type: "tcp-probe";
  readonly host: string;
  readonly port: number;
  readonly connectTimeoutMs: number;
}

export interface HttpProbeTransportConfig {
  readonly type: "http-probe";
  readonly url: string;
  readonly method: "GET" | "HEAD";
  readonly timeoutMs: number;
}

export interface WsStealthTransportConfig {
  readonly type: "ws-stealth";
  readonly url: string;
  readonly connectTimeoutMs: number;
}

export interface SingBoxTransportConfig {
  readonly type: "sing-box";
  readonly binaryPath?: string;
  readonly localSocksHost?: string;
  readonly localSocksPort?: number;
  readonly startupTimeoutMs?: number;
  readonly healthcheckUrl?: string;
  readonly config: Record<string, unknown>;
}

export type BootstrapTransportConfig =
  | TcpProbeTransportConfig
  | HttpProbeTransportConfig
  | WsStealthTransportConfig
  | SingBoxTransportConfig;

export interface BootstrapBundle {
  readonly bundleId: string;
  readonly transport: BootstrapTransportConfig;
  readonly generatedAt: string;
}

export interface BootstrapSources {
  readonly localPath?: string;
  readonly remoteUrl?: string;
  readonly expectedSha256?: string;
}

function isValidPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function loadBootstrapBundle(
  bundlePath = resolve(process.cwd(), "bootstrap-bundle.json")
): BootstrapBundle {
  const raw = readFileSync(bundlePath, "utf8");
  const parsed = JSON.parse(raw) as Partial<BootstrapBundle>;
  return parseBootstrapBundle(parsed);
}

export function loadBootstrapSources(
  sourcesPath = resolve(process.cwd(), "bootstrap-sources.json")
): BootstrapSources {
  const raw = readFileSync(sourcesPath, "utf8");
  const parsed = JSON.parse(raw) as Partial<BootstrapSources>;

  return {
    localPath: typeof parsed.localPath === "string" ? parsed.localPath : undefined,
    remoteUrl: typeof parsed.remoteUrl === "string" ? parsed.remoteUrl : undefined,
    expectedSha256: typeof parsed.expectedSha256 === "string" ? parsed.expectedSha256 : undefined
  };
}

export async function loadBootstrapBundleFromSources(
  sourcesPath = resolve(process.cwd(), "bootstrap-sources.json")
): Promise<BootstrapBundle> {
  const sources = loadBootstrapSources(sourcesPath);

  if (sources.remoteUrl) {
    try {
      return await fetchRemoteBootstrapBundle(sources.remoteUrl, sources.expectedSha256);
    } catch {
      if (!sources.localPath) {
        throw new Error("Remote bootstrap failed and no local fallback is configured.");
      }
    }
  }

  if (!sources.localPath) {
    throw new Error("Bootstrap sources file does not define a localPath or remoteUrl.");
  }

  return loadBootstrapBundle(resolve(process.cwd(), sources.localPath));
}

export async function fetchRemoteBootstrapBundle(
  remoteUrl: string,
  expectedSha256?: string
): Promise<BootstrapBundle> {
  const response = await fetch(remoteUrl);
  if (!response.ok) {
    throw new Error(`Bootstrap fetch failed with status ${response.status}.`);
  }

  const raw = await response.text();
  validateBootstrapAuthenticity(raw, expectedSha256);
  const parsed = JSON.parse(raw) as Partial<BootstrapBundle>;
  return parseBootstrapBundle(parsed);
}

export function validateBootstrapAuthenticity(raw: string, expectedSha256?: string): void {
  if (!expectedSha256) {
    return;
  }

  const actual = createHash("sha256").update(raw).digest("hex");
  if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error("Bootstrap bundle hash validation failed.");
  }
}

function parseBootstrapBundle(parsed: Partial<BootstrapBundle>): BootstrapBundle {
  if (!parsed.bundleId || !parsed.transport || !parsed.generatedAt) {
    throw new Error("Bootstrap bundle is missing required fields.");
  }

  if (parsed.transport.type === "tcp-probe") {
    if (!parsed.transport.host || !isValidPort(parsed.transport.port)) {
      throw new Error("Bootstrap bundle has invalid TCP transport host/port.");
    }

    return {
      bundleId: parsed.bundleId,
      generatedAt: parsed.generatedAt,
      transport: {
        type: "tcp-probe",
        host: parsed.transport.host,
        port: parsed.transport.port,
        connectTimeoutMs:
          typeof parsed.transport.connectTimeoutMs === "number" && parsed.transport.connectTimeoutMs > 0
            ? parsed.transport.connectTimeoutMs
            : 1500
      }
    };
  }

  if (parsed.transport.type === "http-probe") {
    if (!parsed.transport.url) {
      throw new Error("Bootstrap bundle has invalid HTTP transport url.");
    }

    return {
      bundleId: parsed.bundleId,
      generatedAt: parsed.generatedAt,
      transport: {
        type: "http-probe",
        url: parsed.transport.url,
        method: parsed.transport.method === "HEAD" ? "HEAD" : "GET",
        timeoutMs:
          typeof parsed.transport.timeoutMs === "number" && parsed.transport.timeoutMs > 0
            ? parsed.transport.timeoutMs
            : 1500
      }
    };
  }

  if (parsed.transport.type === "ws-stealth") {
    if (!parsed.transport.url) {
      throw new Error("Bootstrap bundle has invalid WS Stealth url.");
    }

    return {
      bundleId: parsed.bundleId,
      generatedAt: parsed.generatedAt,
      transport: {
        type: "ws-stealth",
        url: parsed.transport.url,
        connectTimeoutMs:
          typeof parsed.transport.connectTimeoutMs === "number" && parsed.transport.connectTimeoutMs > 0
            ? parsed.transport.connectTimeoutMs
            : 5000
      }
    };
  }

  if (parsed.transport.type === "sing-box") {
    if (!isRecord(parsed.transport.config)) {
      throw new Error("Bootstrap bundle has invalid sing-box config object.");
    }

    if (parsed.transport.localSocksPort !== undefined && !isValidPort(parsed.transport.localSocksPort)) {
      throw new Error("Bootstrap bundle has invalid sing-box local SOCKS port.");
    }

    return {
      bundleId: parsed.bundleId,
      generatedAt: parsed.generatedAt,
      transport: {
        type: "sing-box",
        binaryPath: typeof parsed.transport.binaryPath === "string" ? parsed.transport.binaryPath : undefined,
        localSocksHost:
          typeof parsed.transport.localSocksHost === "string" ? parsed.transport.localSocksHost : undefined,
        localSocksPort:
          typeof parsed.transport.localSocksPort === "number" ? parsed.transport.localSocksPort : undefined,
        startupTimeoutMs:
          typeof parsed.transport.startupTimeoutMs === "number" && parsed.transport.startupTimeoutMs > 0
            ? parsed.transport.startupTimeoutMs
            : 12_000,
        healthcheckUrl:
          typeof parsed.transport.healthcheckUrl === "string" ? parsed.transport.healthcheckUrl : undefined,
        config: parsed.transport.config
      }
    };
  }

  throw new Error("Unsupported transport type in bootstrap bundle.");
}

export function materializeBootstrapConfig(
  bundle: BootstrapBundle,
  context: BootstrapContext,
  outputPath = resolve(process.cwd(), "runtime", "bootstrap", `${context.sessionId}.json`)
): string {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(
    outputPath,
    JSON.stringify(
      {
        sessionId: context.sessionId,
        networkId: context.networkProfile.networkId,
        bundle
      },
      null,
      2
    ),
    "utf8"
  );
  return outputPath;
}

export function removeMaterializedBootstrapConfig(configRef: string): void {
  rmSync(configRef, { force: true });
}
