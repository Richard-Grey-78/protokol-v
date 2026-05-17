import { execFile, spawn, ChildProcess } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";

import { TunnelStatus } from "../shared/types";
import type { TransportAdapter } from "./adapter";

const execFileAsync = promisify(execFile);

interface MaterializedSingBoxConfig {
  readonly sessionId: string;
  readonly networkId: string;
  readonly bundle: {
    readonly transport: {
      readonly type: "sing-box";
      readonly binaryPath?: string;
      readonly localSocksHost?: string;
      readonly localSocksPort?: number;
      readonly startupTimeoutMs?: number;
      readonly healthcheckUrl?: string;
      readonly config: Record<string, unknown>;
    };
  };
}

interface SingBoxLaunchState {
  readonly binaryPath: string;
  readonly generatedConfigPath: string;
  readonly logPath: string;
  readonly socksHost: string;
  readonly socksPort: number;
  readonly startupTimeoutMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => isRecord(item)) : [];
}

export function buildEffectiveSingBoxConfig(
  baseConfig: Record<string, unknown>,
  localSocksHost: string,
  localSocksPort: number,
  logPath: string
): Record<string, unknown> {
  const effective = JSON.parse(JSON.stringify(baseConfig)) as Record<string, unknown>;
  const inbounds = asRecordArray(effective.inbounds);
  const hasManagedSocksInbound = inbounds.some((inbound) => {
    if (inbound.type !== "socks") {
      return false;
    }

    return inbound.listen === localSocksHost && inbound.listen_port === localSocksPort;
  });

  if (!hasManagedSocksInbound) {
    const managedInbound: Record<string, unknown> = {
      type: "socks",
      tag: "protokol-v-local-socks",
      listen: localSocksHost,
      listen_port: localSocksPort
    };
    inbounds.push(managedInbound);
  }

  effective.inbounds = inbounds;

  if (!isRecord(effective.log)) {
    effective.log = {};
  }

  const log = effective.log as Record<string, unknown>;
  if (typeof log.output !== "string") {
    log.output = logPath;
  }
  if (typeof log.level !== "string") {
    log.level = "info";
  }

  return effective;
}

export class SingBoxTransportAdapter implements TransportAdapter {
  private config: MaterializedSingBoxConfig | null = null;
  private launchState: SingBoxLaunchState | null = null;
  private process: ChildProcess | null = null;
  private logFd: number | null = null;
  private lastExitReason: string | null = null;

  async init(configRef: string): Promise<void> {
    const raw = await readFile(configRef, "utf8");
    const parsed = JSON.parse(raw) as MaterializedSingBoxConfig;

    if (parsed.bundle.transport.type !== "sing-box") {
      throw new Error("SingBoxTransportAdapter received a non-sing-box config.");
    }

    this.config = parsed;
  }

  async connect(): Promise<TunnelStatus> {
    if (!this.config) {
      return {
        connected: false,
        health: "DOWN",
        reason: "sing-box adapter has not been initialized."
      };
    }

    if (await this.isReady()) {
      return {
        connected: true,
        health: "UP",
        reason: this.describeReadyState()
      };
    }

    await this.shutdown();

    try {
      this.launchState = await this.prepareRuntimeFiles();
      await this.validateConfig(this.launchState);
      await this.startProcess(this.launchState);
      await this.waitForReady(this.launchState);

      return {
        connected: true,
        health: "UP",
        reason: this.describeReadyState()
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      await this.shutdown();
      return {
        connected: false,
        health: "DOWN",
        reason: `sing-box startup failed: ${message}`
      };
    }
  }

  async probe(): Promise<TunnelStatus> {
    if (await this.isReady()) {
      return {
        connected: true,
        health: "UP",
        reason: this.describeReadyState()
      };
    }

    return {
      connected: false,
      health: "DOWN",
      reason: this.lastExitReason ?? "sing-box is not running."
    };
  }

  async suspend(): Promise<void> {
    await this.shutdown();
  }

  async resume(): Promise<TunnelStatus> {
    return this.connect();
  }

  async shutdown(): Promise<void> {
    if (this.process) {
      await stopChild(this.process);
      this.process = null;
    }

    if (this.logFd !== null) {
      closeSync(this.logFd);
      this.logFd = null;
    }

    if (this.launchState) {
      await rm(this.launchState.generatedConfigPath, { force: true });
    }

    this.launchState = null;
  }

  private readonly handleProcessExit = (_code: number | null, signal: NodeJS.Signals | null): void => {
    this.lastExitReason = signal
      ? `sing-box exited after signal ${signal}.`
      : "sing-box process exited unexpectedly.";
    this.process = null;
  };

  private async prepareRuntimeFiles(): Promise<SingBoxLaunchState> {
    if (!this.config) {
      throw new Error("Missing sing-box materialized config.");
    }

    const transport = this.config.bundle.transport;
    const binaryPath = await resolveSingBoxBinary(transport.binaryPath);
    const runtimeDir = resolve(process.cwd(), "runtime", "sing-box");
    const generatedConfigPath = resolve(runtimeDir, `${this.config.sessionId}.generated.json`);
    const logPath = resolve(runtimeDir, `${this.config.sessionId}.log`);
    const socksHost = transport.localSocksHost ?? "127.0.0.1";
    const socksPort = transport.localSocksPort ?? 1080;
    const startupTimeoutMs = transport.startupTimeoutMs ?? 12_000;

    await mkdir(dirname(generatedConfigPath), { recursive: true });

    const effectiveConfig = buildEffectiveSingBoxConfig(transport.config, socksHost, socksPort, logPath);
    await writeFile(generatedConfigPath, JSON.stringify(effectiveConfig, null, 2), "utf8");

    return {
      binaryPath,
      generatedConfigPath,
      logPath,
      socksHost,
      socksPort,
      startupTimeoutMs
    };
  }

  private async validateConfig(state: SingBoxLaunchState): Promise<void> {
    try {
      await execFileAsync(state.binaryPath, ["check", "-c", state.generatedConfigPath], {
        windowsHide: true,
        timeout: state.startupTimeoutMs
      });
    } catch (error: unknown) {
      const stderr = extractExecErrorMessage(error);
      throw new Error(stderr ? `config check failed: ${stderr}` : "config check failed.");
    }
  }

  private async startProcess(state: SingBoxLaunchState): Promise<void> {
    this.logFd = openSync(state.logPath, "a");
    const child = spawn(state.binaryPath, ["run", "-c", state.generatedConfigPath], {
      windowsHide: true,
      stdio: ["ignore", this.logFd, this.logFd]
    });

    child.once("exit", this.handleProcessExit);
    this.process = child;
    this.lastExitReason = null;
  }

  private async waitForReady(state: SingBoxLaunchState): Promise<void> {
    const startedAt = Date.now();

    while (Date.now() - startedAt < state.startupTimeoutMs) {
      if (this.process && this.process.exitCode !== null) {
        const logTail = await tryReadLogTail(state.logPath);
        throw new Error(logTail ? `process exited early. ${logTail}` : "process exited early.");
      }

      if (await canConnect(state.socksHost, state.socksPort, 750)) {
        return;
      }

      await delay(200);
    }

    const logTail = await tryReadLogTail(state.logPath);
    throw new Error(logTail ? `SOCKS endpoint did not become ready. ${logTail}` : "SOCKS endpoint did not become ready.");
  }

  private async isReady(): Promise<boolean> {
    if (!this.process || !this.launchState) {
      return false;
    }

    if (this.process.exitCode !== null || this.process.killed) {
      return false;
    }

    return canConnect(this.launchState.socksHost, this.launchState.socksPort, 500);
  }

  private describeReadyState(): string {
    if (!this.launchState) {
      return "sing-box process is active.";
    }

    return `sing-box SOCKS endpoint ready on ${this.launchState.socksHost}:${this.launchState.socksPort}`;
  }
}

async function resolveSingBoxBinary(explicitPath?: string): Promise<string> {
  const candidates = [
    explicitPath,
    process.env.SING_BOX_BIN,
    resolve(process.cwd(), "runtime", "bin", process.platform === "win32" ? "sing-box.exe" : "sing-box"),
    "sing-box"
  ].filter((value): value is string => typeof value === "string" && value.length > 0);

  for (const candidate of candidates) {
    if (candidate === "sing-box") {
      return candidate;
    }

    try {
      await access(candidate);
      return candidate;
    } catch {
      // Keep checking the remaining candidates.
    }
  }

  throw new Error(
    "sing-box binary was not found. Set transport.binaryPath, place it in runtime/bin, or export SING_BOX_BIN."
  );
}

async function canConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (ok: boolean): void => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function tryReadLogTail(logPath: string): Promise<string> {
  try {
    const contents = await readFile(logPath, "utf8");
    const lines = contents.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.slice(-3).join(" | ");
  } catch {
    return "";
  }
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.killed) {
    return;
  }

  child.kill();
  await new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    setTimeout(() => resolve(), 1_500);
  });
}

function extractExecErrorMessage(error: unknown): string {
  if (!isRecord(error)) {
    return "";
  }

  const stderr = typeof error.stderr === "string" ? error.stderr.trim() : "";
  const stdout = typeof error.stdout === "string" ? error.stdout.trim() : "";
  const message = typeof error.message === "string" ? error.message.trim() : "";
  return stderr || stdout || message;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
