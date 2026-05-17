import { existsSync, mkdirSync, statSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";

type CaptureTool = "tshark" | "dumpcap" | "tcpdump";

export interface PcapCaptureRequest {
  readonly outputPath?: string;
  readonly durationMs?: number;
  readonly captureFilter?: string;
}

export interface PcapCaptureResult {
  readonly attempted: boolean;
  readonly captured: boolean;
  readonly outputPath: string | null;
  readonly tool: CaptureTool | null;
  readonly reason: string;
}

function findCaptureTool(): CaptureTool | null {
  const candidates: readonly CaptureTool[] = ["tshark", "dumpcap", "tcpdump"];
  for (const tool of candidates) {
    const result = spawnSync(tool, ["--version"], { stdio: "ignore" });
    if (result.status === 0) {
      return tool;
    }
  }

  return null;
}

function buildArgs(tool: CaptureTool, outputPath: string, durationSeconds: number, filter?: string): string[] {
  if (tool === "tshark") {
    const args = ["-a", `duration:${durationSeconds}`, "-w", outputPath];
    if (filter) {
      args.push("-f", filter);
    }
    return args;
  }

  if (tool === "dumpcap") {
    const args = ["-a", `duration:${durationSeconds}`, "-w", outputPath];
    if (filter) {
      args.push("-f", filter);
    }
    return args;
  }

  const args = ["-nn", "-U", "-w", outputPath, "-G", String(durationSeconds), "-W", "1"];
  if (filter) {
    args.push(filter);
  }
  return args;
}

function resolveDurationSeconds(durationMs: number): number {
  return Math.max(1, Math.ceil(durationMs / 1000));
}

export async function capturePcap(request: PcapCaptureRequest = {}): Promise<PcapCaptureResult> {
  const tool = findCaptureTool();
  const outputPath = request.outputPath ?? resolve(process.cwd(), "lab", "captures", `capture-${Date.now()}.pcap`);
  const durationMs = request.durationMs ?? 3000;

  if (!tool) {
    return {
      attempted: false,
      captured: false,
      outputPath: null,
      tool: null,
      reason: "No pcap tool found (expected tshark, dumpcap, or tcpdump)."
    };
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  const args = buildArgs(tool, outputPath, resolveDurationSeconds(durationMs), request.captureFilter);

  const status = await new Promise<{ exitCode: number | null; timedOut: boolean }>((resolvePromise) => {
    const child = spawn(tool, args, { stdio: "ignore" });
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      resolvePromise({ exitCode: null, timedOut: true });
    }, durationMs + 4000);

    child.once("error", () => {
      clearTimeout(timeout);
      resolvePromise({ exitCode: 1, timedOut: false });
    });

    child.once("exit", (exitCode) => {
      clearTimeout(timeout);
      resolvePromise({ exitCode, timedOut: false });
    });
  });

  if (status.timedOut) {
    return {
      attempted: true,
      captured: false,
      outputPath,
      tool,
      reason: "Packet capture timed out."
    };
  }

  const hasCaptureFile = existsSync(outputPath);
  const captureSize = hasCaptureFile ? statSync(outputPath).size : 0;
  const captured = status.exitCode === 0 && captureSize > 24;

  return {
    attempted: true,
    captured,
    outputPath: hasCaptureFile ? outputPath : null,
    tool,
    reason: captured
      ? "Packet capture completed."
      : `Packet capture finished without data (exit code: ${String(status.exitCode)}).`
  };
}
