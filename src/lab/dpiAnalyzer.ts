import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export interface DpiAnalysisResult {
  readonly passed: boolean;
  readonly leakedSignatures: string[];
  readonly totalPacketsScanned: number;
}

const FORBIDDEN_SIGNATURES = [
  "HTTP/1.1 200 OK",
  "Host: example.com",
  "Server: ECS",
  "Content-Type: text/html",
];

export function analyzePcapAgainstDpi(pcapPath: string): DpiAnalysisResult {
  if (!existsSync(pcapPath)) {
    throw new Error(`PCAP file not found: ${pcapPath}`);
  }

  // Use tcpdump to read the pcap file and output ASCII text of packet payloads.
  // -q: quiet, -n: no DNS, -A: print ASCII, -r: read file
  const result = spawnSync("tcpdump", ["-q", "-n", "-A", "-r", pcapPath], {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024 // 10MB
  });

  if (result.error) {
    if ((result.error as any).code === "ENOENT") {
      throw new Error("tcpdump is not installed or not in PATH.");
    }
    throw result.error;
  }

  const output = result.stdout;
  const leakedSignatures: string[] = [];

  for (const sig of FORBIDDEN_SIGNATURES) {
    // Check if the original string was found in the raw ASCII stream
    if (output.includes(sig)) {
      leakedSignatures.push(sig);
    }
  }

  // Calculate rough packet count from tcpdump header lines
  const totalPacketsScanned = (output.match(/^[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]+/gm) || []).length;

  return {
    passed: leakedSignatures.length === 0,
    leakedSignatures,
    totalPacketsScanned,
  };
}
