import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const TELEMETRY_SCHEMA_VERSION = "2.0.0";

export type TelemetryCategory =
  | "session"
  | "policy"
  | "dns"
  | "leakguard"
  | "transport"
  | "transport-diagnostics"
  | "runtime"
  | "lab"
  | "system"
  | "unknown";

export interface TelemetryEvent {
  readonly eventId: string;
  readonly level: "debug" | "info" | "warn" | "error";
  readonly message: string;
  readonly timestamp: string;
  readonly category: TelemetryCategory;
  readonly data?: Record<string, unknown>;
}

export class TelemetryManager {
  private readonly events: TelemetryEvent[] = [];
  private sequence = 0;
  private readonly logPath: string | null;

  constructor(logPath = process.env.PROTOKOL_TELEMETRY_LOG_PATH ?? null) {
    this.logPath = logPath;
  }

  record(
    level: TelemetryEvent["level"],
    message: string,
    options: {
      readonly category?: TelemetryCategory;
      readonly data?: Record<string, unknown>;
    } = {}
  ): void {
    this.sequence += 1;
    this.events.push({
      eventId: `evt-${Date.now()}-${this.sequence}`,
      level,
      message,
      timestamp: new Date().toISOString(),
      category: options.category ?? "system",
      data: options.data
    });

    if (this.logPath) {
      const event = this.events[this.events.length - 1];
      try {
        mkdirSync(dirname(this.logPath), { recursive: true });
        appendFileSync(this.logPath, `${JSON.stringify(event)}\n`, "utf8");
      } catch {
        // Telemetry sink failures must not break control flow.
      }
    }
  }

  readAll(): readonly TelemetryEvent[] {
    return this.events;
  }

  clear(): void {
    this.events.length = 0;
    this.sequence = 0;
  }

  exportToFile(outputPath: string): string {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, JSON.stringify(this.events, null, 2), "utf8");
    return outputPath;
  }
}
