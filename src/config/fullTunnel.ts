import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface WindowsFullTunnelConfig {
  readonly enabled: boolean;
  readonly interfaceAlias: string;
  readonly interfaceAddress: string;
  readonly interfacePrefixLength: number;
  readonly interfaceMtu: number;
  readonly socksHost: string;
  readonly socksPort: number;
  readonly routeAllTraffic: boolean;
  readonly ipv4DefaultRoutes: readonly string[];
  readonly dnsServers: readonly string[];
  readonly tun2socksPath: string;
  readonly wintunDllPath: string;
  readonly wintunHelperPath?: string;
  readonly createAdapterIfMissing: boolean;
  readonly adapterMode: "existing" | "helper";
  readonly adapterGuid?: string;
}

export const defaultWindowsFullTunnelConfig: WindowsFullTunnelConfig = {
  enabled: false,
  interfaceAlias: "ProtokolVTunnel",
  interfaceAddress: "10.88.0.2",
  interfacePrefixLength: 24,
  interfaceMtu: 1420,
  socksHost: "127.0.0.1",
  socksPort: 1080,
  routeAllTraffic: true,
  ipv4DefaultRoutes: ["0.0.0.0/1", "128.0.0.0/1"],
  dnsServers: ["1.1.1.1", "1.0.0.1"],
  tun2socksPath: resolve(process.cwd(), "runtime", "bin", "tun2socks.exe"),
  wintunDllPath: resolve(process.cwd(), "runtime", "bin", "wintun.dll"),
  wintunHelperPath: resolve(process.cwd(), "scripts", "wintun-helper.ps1"),
  createAdapterIfMissing: true,
  adapterMode: "helper",
  adapterGuid: undefined
};

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function loadWindowsFullTunnelConfig(
  filePath = resolve(process.cwd(), "full-tunnel.windows.json")
): WindowsFullTunnelConfig {
  if (!existsSync(filePath)) {
    return defaultWindowsFullTunnelConfig;
  }

  const raw = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as Record<string, unknown>;

  return {
    enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : defaultWindowsFullTunnelConfig.enabled,
    interfaceAlias:
      typeof parsed.interfaceAlias === "string" ? parsed.interfaceAlias : defaultWindowsFullTunnelConfig.interfaceAlias,
    interfaceAddress:
      typeof parsed.interfaceAddress === "string"
        ? parsed.interfaceAddress
        : defaultWindowsFullTunnelConfig.interfaceAddress,
    interfacePrefixLength:
      typeof parsed.interfacePrefixLength === "number"
        ? parsed.interfacePrefixLength
        : defaultWindowsFullTunnelConfig.interfacePrefixLength,
    interfaceMtu:
      typeof parsed.interfaceMtu === "number" ? parsed.interfaceMtu : defaultWindowsFullTunnelConfig.interfaceMtu,
    socksHost: typeof parsed.socksHost === "string" ? parsed.socksHost : defaultWindowsFullTunnelConfig.socksHost,
    socksPort: typeof parsed.socksPort === "number" ? parsed.socksPort : defaultWindowsFullTunnelConfig.socksPort,
    routeAllTraffic:
      typeof parsed.routeAllTraffic === "boolean"
        ? parsed.routeAllTraffic
        : defaultWindowsFullTunnelConfig.routeAllTraffic,
    ipv4DefaultRoutes: isStringArray(parsed.ipv4DefaultRoutes)
      ? parsed.ipv4DefaultRoutes
      : defaultWindowsFullTunnelConfig.ipv4DefaultRoutes,
    dnsServers: isStringArray(parsed.dnsServers) ? parsed.dnsServers : defaultWindowsFullTunnelConfig.dnsServers,
    tun2socksPath:
      typeof parsed.tun2socksPath === "string"
        ? parsed.tun2socksPath
        : defaultWindowsFullTunnelConfig.tun2socksPath,
    wintunDllPath:
      typeof parsed.wintunDllPath === "string"
        ? parsed.wintunDllPath
        : defaultWindowsFullTunnelConfig.wintunDllPath,
    wintunHelperPath:
      typeof parsed.wintunHelperPath === "string"
        ? parsed.wintunHelperPath
        : defaultWindowsFullTunnelConfig.wintunHelperPath,
    createAdapterIfMissing:
      typeof parsed.createAdapterIfMissing === "boolean"
        ? parsed.createAdapterIfMissing
        : defaultWindowsFullTunnelConfig.createAdapterIfMissing,
    adapterMode:
      parsed.adapterMode === "existing" || parsed.adapterMode === "helper"
        ? parsed.adapterMode
        : defaultWindowsFullTunnelConfig.adapterMode,
    adapterGuid: typeof parsed.adapterGuid === "string" ? parsed.adapterGuid : undefined
  };
}
