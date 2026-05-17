import { JsonCommandAdapter, PowerShellJsonAdapter } from "./powerShellJsonAdapter";
import { PosixNetworkInspector } from "./posixNetworkInspector";
import { loadPlatformPolicySet, PlatformPolicySet } from "../config/platformPolicy";

export interface ResolverRecord {
  readonly interfaceAlias: string;
  readonly servers: readonly string[];
}

export interface RouteRecord {
  readonly interfaceAlias: string;
  readonly destinationPrefix: string;
  readonly nextHop: string;
  readonly routeMetric: number | null;
}

interface RawDnsRecord {
  readonly InterfaceAlias?: string;
  readonly ServerAddresses?: readonly string[];
}

interface RawRouteRecord {
  readonly InterfaceAlias?: string;
  readonly DestinationPrefix?: string;
  readonly NextHop?: string;
  readonly RouteMetric?: number;
}

function toStringArray(value: unknown): readonly string[] {
  if (value === undefined) {
    return [];
  }

  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }

  return typeof value === "string" ? [value] : [];
}

export class SystemNetworkInspector {
  private readonly posixInspector: PosixNetworkInspector;
  private readonly platformPolicy: PlatformPolicySet;

  constructor(
    private readonly adapter: JsonCommandAdapter = new PowerShellJsonAdapter(),
    platformPolicy: PlatformPolicySet = loadPlatformPolicySet()
  ) {
    this.platformPolicy = platformPolicy;
    this.posixInspector = new PosixNetworkInspector(undefined, platformPolicy.linux);
  }

  async readResolvers(): Promise<readonly ResolverRecord[]> {
    if (process.platform === "win32") {
      const records = await this.adapter.runJson<RawDnsRecord>(
        "Get-DnsClientServerAddress -AddressFamily IPv4,IPv6 | " +
          "Select-Object InterfaceAlias,ServerAddresses | ConvertTo-Json -Depth 3"
      );

      return records
        .map((record) => ({
          interfaceAlias: record.InterfaceAlias ?? "unknown",
          servers: toStringArray(record.ServerAddresses).filter(Boolean)
        }))
        .filter((record) => record.servers.length > 0);
    }

    return this.getPosixInspector().readResolvers();
  }

  async readDefaultRoutes(): Promise<readonly RouteRecord[]> {
    if (process.platform === "win32") {
      const ipv4Records = await this.adapter.runJson<RawRouteRecord>(
        "Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | " +
          "Select-Object InterfaceAlias,DestinationPrefix,NextHop,RouteMetric | ConvertTo-Json -Depth 3"
      );
      const ipv6Records = await this.adapter.runJson<RawRouteRecord>(
        "Get-NetRoute -DestinationPrefix '::/0' -ErrorAction SilentlyContinue | " +
          "Select-Object InterfaceAlias,DestinationPrefix,NextHop,RouteMetric | ConvertTo-Json -Depth 3"
      ).catch(() => []);
      const records = [...ipv4Records, ...ipv6Records];

      return records.map((record) => ({
        interfaceAlias: record.InterfaceAlias ?? "unknown",
        destinationPrefix: record.DestinationPrefix ?? "unknown",
        nextHop: record.NextHop ?? "unknown",
        routeMetric: record.RouteMetric ?? null
      }));
    }

    return this.getPosixInspector().readDefaultRoutes();
  }

  private getPosixInspector(): PosixNetworkInspector {
    return this.posixInspector;
  }

  async enforceNetworkLockdown(allowedPorts: readonly number[] = [], allowedIps: readonly string[] = []): Promise<void> {
    if (process.platform === "win32") {
      const policy = this.platformPolicy.windows;
      const group = policy.ruleGroup.replace(/'/g, "''");
      const mergedAllowedIps = [...new Set([...policy.allowedIps, ...allowedIps])];
      const mergedTcpPorts = [...new Set([...policy.allowedTcpPorts, ...allowedPorts])];
      const mergedUdpPorts = [...new Set([...policy.allowedUdpPorts, ...allowedPorts])];

      await this.releaseNetworkLockdown();
      await this.adapter.runJson(
        `New-NetFirewallRule -Group '${group}' -DisplayName '${policy.blockAllOutboundRuleName}' -Direction Outbound -Action Block -Enabled True`
      ).catch(() => {});

      if (policy.enforceInboundBlock) {
        await this.adapter.runJson(
          `New-NetFirewallRule -Group '${group}' -DisplayName '${policy.blockAllInboundRuleName}' -Direction Inbound -Action Block -Enabled True`
        ).catch(() => {});
      }

      if (policy.allowLoopback) {
        await this.adapter.runJson(
          `New-NetFirewallRule -Group '${group}' -DisplayName '${policy.allowRulePrefix} Loopback' -Direction Outbound -Action Allow -RemoteAddress 127.0.0.1,::1`
        ).catch(() => {});
      }

      if (policy.allowLocalSubnet) {
        await this.adapter.runJson(
          `New-NetFirewallRule -Group '${group}' -DisplayName '${policy.allowRulePrefix} LocalSubnet' -Direction Outbound -Action Allow -RemoteAddress LocalSubnet`
        ).catch(() => {});
      }

      for (const port of mergedTcpPorts) {
        await this.adapter.runJson(
          `New-NetFirewallRule -Group '${group}' -DisplayName '${policy.allowRulePrefix} TCP ${port}' -Direction Outbound -Action Allow -RemotePort ${port} -Protocol TCP`
        ).catch(() => {});
      }
      for (const port of mergedUdpPorts) {
        await this.adapter.runJson(
          `New-NetFirewallRule -Group '${group}' -DisplayName '${policy.allowRulePrefix} UDP ${port}' -Direction Outbound -Action Allow -RemotePort ${port} -Protocol UDP`
        ).catch(() => {});
      }
      for (const ip of mergedAllowedIps) {
        await this.adapter.runJson(
          `New-NetFirewallRule -Group '${group}' -DisplayName '${policy.allowRulePrefix} ${ip.replace(/\\./g, "_")}' -Direction Outbound -Action Allow -RemoteAddress ${ip}`
        ).catch(() => {});
      }
      return;
    }

    return this.getPosixInspector().enforceNetworkLockdown({ allowedPorts, allowedIps });
  }

  async releaseNetworkLockdown(): Promise<void> {
    if (process.platform === "win32") {
      const group = this.platformPolicy.windows.ruleGroup.replace(/'/g, "''");
      await this.adapter.runJson(`Get-NetFirewallRule -Group '${group}' | Remove-NetFirewallRule`).catch(() => {});
      return;
    }

    return this.getPosixInspector().releaseNetworkLockdown();
  }

  async enforceStrictDns(trustedResolvers: readonly string[]): Promise<void> {
    if (process.platform === "win32") {
      if (trustedResolvers.length === 0) return;
      const servers = trustedResolvers.map(ip => `'${ip}'`).join(",");
      const group = this.platformPolicy.windows.ruleGroup.replace(/'/g, "''");
      const routeInterfaces = new Set(
        (await this.readDefaultRoutes())
          .map((route) => route.interfaceAlias)
          .filter((alias) => alias !== "unknown")
      );
      const targetInterfaces = routeInterfaces.size > 0 ? [...routeInterfaces] : ["*"];

      for (const interfaceAlias of targetInterfaces) {
        const command =
          interfaceAlias === "*"
            ? `Set-DnsClientServerAddress -InterfaceAlias * -ServerAddresses ${servers}`
            : `Set-DnsClientServerAddress -InterfaceAlias '${interfaceAlias.replace(/'/g, "''")}' -ServerAddresses ${servers}`;

        await this.adapter.runJson(command).catch(() => {});
      }

      await this.adapter.runJson(
        `New-NetFirewallRule -Group '${group}' -DisplayName '${this.platformPolicy.windows.dnsRulePrefix} Protect DNS' -Direction Outbound -Action Allow -RemotePort 53 -Protocol UDP`
      ).catch(() => {});
      return;
    }

    return this.getPosixInspector().enforceStrictDns(trustedResolvers);
  }

  async restoreDefaultDns(): Promise<void> {
    if (process.platform === "win32") {
      await this.adapter.runJson(
        "Set-DnsClientServerAddress -InterfaceAlias * -ResetServerAddresses"
      ).catch(() => {});
      return;
    }

    return this.getPosixInspector().restoreDefaultDns();
  }
}
