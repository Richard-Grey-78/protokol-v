import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { NetworkPolicyConfig } from "../config/networkPolicy";
import { LabReport } from "../lab/report";
import { TransportDiagnosticsSnapshot } from "../shared/types";
import { TelemetryEvent, TELEMETRY_SCHEMA_VERSION } from "../telemetry/manager";

export const ARTIFACT_SCHEMA_VERSION = "2.0.0";

export interface ArtifactIntegrity {
  readonly algorithm: "sha256";
  readonly payloadSha256: string;
  readonly payloadBytes: number;
}

export interface SessionArtifactPayload {
  readonly exportedAt: string;
  readonly kind: "session-artifact";
  readonly policy: NetworkPolicyConfig;
  readonly labReport: LabReport;
  readonly telemetry: readonly TelemetryEvent[];
  readonly transportDiagnostics?: TransportDiagnosticsSnapshot;
}

export interface SessionArtifactDocument extends SessionArtifactPayload {
  readonly schemaVersion: string;
  readonly integrity: ArtifactIntegrity;
}

export interface TelemetryArtifactDocument {
  readonly schemaVersion: string;
  readonly kind: "telemetry-artifact";
  readonly createdAt: string;
  readonly telemetry: readonly TelemetryEvent[];
  readonly integrity: ArtifactIntegrity;
}

export interface ExportManifestEntry {
  readonly kind: "session-artifact" | "telemetry-artifact";
  readonly path: string;
  readonly createdAt: string;
  readonly schemaVersion: string;
  readonly payloadSha256: string;
}

export interface ExportManifest {
  readonly updatedAt: string;
  readonly entries: readonly ExportManifestEntry[];
}

function exportsDir(): string {
  return resolve(process.cwd(), "exports");
}

function manifestPath(): string {
  return resolve(exportsDir(), "manifest.json");
}

function readManifest(): ExportManifest {
  if (!existsSync(manifestPath())) {
    return {
      updatedAt: new Date(0).toISOString(),
      entries: []
    };
  }

  return JSON.parse(readFileSync(manifestPath(), "utf8")) as ExportManifest;
}

function writeManifest(manifest: ExportManifest): void {
  mkdirSync(exportsDir(), { recursive: true });
  writeFileSync(manifestPath(), JSON.stringify(manifest, null, 2), "utf8");
}

function appendManifestEntry(entry: ExportManifestEntry): void {
  const manifest = readManifest();
  writeManifest({
    updatedAt: new Date().toISOString(),
    entries: [...manifest.entries, entry]
  });
}

function normalizeForHash(payload: unknown): string {
  return JSON.stringify(payload);
}

function buildIntegrity(payload: unknown): ArtifactIntegrity {
  const normalized = normalizeForHash(payload);
  return {
    algorithm: "sha256",
    payloadSha256: createHash("sha256").update(normalized).digest("hex"),
    payloadBytes: Buffer.byteLength(normalized, "utf8")
  };
}

function assertIntegrity(payload: unknown, integrity: ArtifactIntegrity): void {
  const expected = buildIntegrity(payload);
  if (expected.payloadSha256 !== integrity.payloadSha256 || expected.payloadBytes !== integrity.payloadBytes) {
    throw new Error("Artifact integrity validation failed.");
  }
}

export function rotateExportArtifacts(maxArtifacts = 20): void {
  mkdirSync(exportsDir(), { recursive: true });
  const files = readdirSync(exportsDir())
    .filter((name) => name.endsWith(".json") && name !== "manifest.json")
    .map((name) => ({
      name,
      path: resolve(exportsDir(), name)
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const toDelete = files.slice(0, Math.max(0, files.length - maxArtifacts));
  for (const file of toDelete) {
    rmSync(file.path, { force: true });
  }
}

export function toSessionArtifactDocument(payload: SessionArtifactPayload): SessionArtifactDocument {
  const integrity = buildIntegrity(payload);
  assertIntegrity(payload, integrity);
  return {
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    ...payload,
    integrity
  };
}

export function toTelemetryArtifactDocument(telemetry: readonly TelemetryEvent[]): TelemetryArtifactDocument {
  const payload = {
    kind: "telemetry-artifact" as const,
    createdAt: new Date().toISOString(),
    telemetry
  };
  const integrity = buildIntegrity(payload);
  assertIntegrity(payload, integrity);
  return {
    schemaVersion: TELEMETRY_SCHEMA_VERSION,
    ...payload,
    integrity
  };
}

export function verifySessionArtifactIntegrity(document: SessionArtifactDocument): void {
  const payload: SessionArtifactPayload = {
    exportedAt: document.exportedAt,
    kind: document.kind,
    policy: document.policy,
    labReport: document.labReport,
    telemetry: document.telemetry,
    transportDiagnostics: document.transportDiagnostics
  };
  assertIntegrity(payload, document.integrity);
}

export function verifyTelemetryArtifactIntegrity(document: TelemetryArtifactDocument): void {
  const payload = {
    kind: document.kind,
    createdAt: document.createdAt,
    telemetry: document.telemetry
  };
  assertIntegrity(payload, document.integrity);
}

export function writeSessionArtifact(
  payload: SessionArtifactPayload,
  outputPath = resolve(process.cwd(), "exports", `session-artifact-${Date.now()}.json`)
): string {
  const artifact = toSessionArtifactDocument(payload);
  verifySessionArtifactIntegrity(artifact);
  mkdirSync(exportsDir(), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(artifact, null, 2), "utf8");
  appendManifestEntry({
    kind: "session-artifact",
    path: outputPath,
    createdAt: new Date().toISOString(),
    schemaVersion: artifact.schemaVersion,
    payloadSha256: artifact.integrity.payloadSha256
  });
  rotateExportArtifacts();
  return outputPath;
}

export function writeTelemetryArtifact(
  telemetry: readonly TelemetryEvent[],
  outputPath = resolve(process.cwd(), "exports", `telemetry-${Date.now()}.json`)
): string {
  const artifact = toTelemetryArtifactDocument(telemetry);
  verifyTelemetryArtifactIntegrity(artifact);
  mkdirSync(exportsDir(), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(artifact, null, 2), "utf8");
  appendManifestEntry({
    kind: "telemetry-artifact",
    path: outputPath,
    createdAt: new Date().toISOString(),
    schemaVersion: artifact.schemaVersion,
    payloadSha256: artifact.integrity.payloadSha256
  });
  rotateExportArtifacts();
  return outputPath;
}
