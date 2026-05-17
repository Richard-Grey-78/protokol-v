import { defaultNetworkPolicyConfig, loadNetworkPolicyConfig, mergeNetworkPolicyConfig, NetworkPolicyConfig } from "../config/networkPolicy";
import { PlatformPolicySet, loadPlatformPolicySet } from "../config/platformPolicy";
import { buildNetworkDiagnosticsReport, NetworkDiagnosticsReport } from "../platform/networkDiagnostics";
import { SystemNetworkInspector } from "../platform/systemNetworkInspector";
import { normalizeAddress, uniqueNormalized } from "../platform/networkNormalization";
import { BootstrapContext, DnsStatus, NetworkProfile } from "../shared/types";

interface SecureDnsManagerOptions {
  readonly policy?: Partial<NetworkPolicyConfig>;
  readonly platformPolicy?: PlatformPolicySet;
}

function normalizeInterfaceName(value: string): string {
  return value.trim().toLowerCase();
}

export interface DnsGuardStatus {
  readonly platform: NodeJS.Platform;
  readonly checkedAt: string;
  readonly trustedResolverCount: number;
  readonly loopbackAllowed: boolean;
  readonly hasUntrustedResolvers: boolean;
}

export class SecureDnsManager {
  private policy: NetworkPolicyConfig;
  private readonly inspector: SystemNetworkInspector;
  private trustedResolverMaterial: readonly string[] = [];
  private lastDnsGuardStatus: DnsGuardStatus | null = null;
  private currentStatus: DnsStatus = {
    state: "UNSAFE",
    resolverName: null,
    reason: "DNS has not been initialized."
  };

  constructor(
    options: SecureDnsManagerOptions = {},
    inspector = new SystemNetworkInspector(undefined, options.platformPolicy ?? loadPlatformPolicySet())
  ) {
    this.policy = mergeNetworkPolicyConfig(defaultNetworkPolicyConfig, options.policy);
    this.inspector = inspector;
  }

  async initialize(context: BootstrapContext): Promise<DnsStatus> {
    const diagnostics = await this.readDiagnostics();
    this.trustedResolverMaterial = await this.bootstrapTrustedResolverMaterial();
    this.lastDnsGuardStatus = await this.installPerPlatformDnsGuards(diagnostics);
    const ipv6ParityOk = await this.verifyIpv6ResolverParity(diagnostics);
    const uniqueServers = diagnostics.resolvers;

    if (uniqueServers.length === 0) {
      this.currentStatus = {
        state: "UNSAFE",
        resolverName: null,
        reason: `No DNS resolvers detected for ${context.networkProfile.networkId}.`
      };
      return this.currentStatus;
    }

    const allTrusted = diagnostics.untrustedResolvers.length === 0;
    const allLoopback = uniqueServers.length > 0 && uniqueServers.every((server) => diagnostics.loopbackResolvers.includes(server));
    const acceptedByPolicy = allTrusted || (allLoopback && this.policy.allowLoopbackResolvers);
    const parityWarning = !ipv6ParityOk
      ? " IPv6 resolver parity check failed: resolver path is present without an IPv6 default route."
      : "";
    const guardWarning = this.lastDnsGuardStatus.hasUntrustedResolvers
      ? " DNS guard observed untrusted resolvers."
      : "";

    this.currentStatus = {
      state: acceptedByPolicy && ipv6ParityOk ? "SAFE" : "DEGRADED",
      resolverName: uniqueServers.join(", "),
      reason:
        acceptedByPolicy
          ? `Resolver policy accepted for ${context.networkProfile.networkId}.${parityWarning}${guardWarning}`
          : `Observed resolvers are not yet recognized as trusted for ${context.networkProfile.networkId}.${parityWarning}${guardWarning}`
    };
    return this.currentStatus;
  }

  async onNetworkChange(profile: NetworkProfile): Promise<DnsStatus> {
    const status = await this.initialize({
      sessionId: `network-change-${profile.networkId}`,
      networkProfile: profile
    });

    if (status.state === "SAFE") {
      return {
        ...status,
        reason: `Resolver policy re-validated after network change: ${profile.networkId}.`
      };
    }

    return status;
  }

  getStatus(): DnsStatus {
    return this.currentStatus;
  }

  async assertNoFallback(): Promise<void> {
    const diagnostics = await this.readDiagnostics();
    const servers = diagnostics.resolvers;

    if (servers.length === 0) {
      throw new Error("No DNS resolvers available for fallback inspection.");
    }

    if (this.trustedResolverMaterial.length === 0) {
      throw new Error("Trusted resolver material is empty.");
    }

    if (diagnostics.untrustedResolvers.length > 0) {
      throw new Error(`Detected potential DNS fallback path via: ${servers.join(", ")}`);
    }

    if (this.policy.requireIpv6ResolverParity) {
      const ipv6ParityOk = await this.verifyIpv6ResolverParity(diagnostics);
      if (!ipv6ParityOk) {
        throw new Error("IPv6 resolver parity check failed.");
      }
    }
  }

  async getDiagnostics(): Promise<NetworkDiagnosticsReport> {
    return this.readDiagnostics();
  }

  reloadPolicy(): NetworkPolicyConfig {
    this.policy = mergeNetworkPolicyConfig(defaultNetworkPolicyConfig, loadNetworkPolicyConfig());
    return this.policy;
  }

  async bootstrapTrustedResolverMaterial(): Promise<readonly string[]> {
    this.trustedResolverMaterial = uniqueNormalized(this.policy.trustedResolvers).map(normalizeAddress);
    return this.trustedResolverMaterial;
  }

  async installPerPlatformDnsGuards(report?: NetworkDiagnosticsReport): Promise<DnsGuardStatus> {
    const diagnostics = report ?? (await this.readDiagnostics());
    
    if (this.trustedResolverMaterial.length > 0) {
      try {
        await this.inspector.enforceStrictDns(this.trustedResolverMaterial);
      } catch {
        // Ignore OS-level permission errors, fallback validation will catch leaks
      }
    }

    const status: DnsGuardStatus = {
      platform: process.platform,
      checkedAt: new Date().toISOString(),
      trustedResolverCount: this.trustedResolverMaterial.length,
      loopbackAllowed: this.policy.allowLoopbackResolvers,
      hasUntrustedResolvers: diagnostics.untrustedResolvers.length > 0
    };

    this.lastDnsGuardStatus = status;
    return status;
  }

  async verifyIpv6ResolverParity(report?: NetworkDiagnosticsReport): Promise<boolean> {
    const diagnostics = report ?? (await this.readDiagnostics());
    const hasIpv6Resolvers = diagnostics.resolvers.some((resolver) => resolver.includes(":"));

    if (!hasIpv6Resolvers) {
      return true;
    }

    return diagnostics.hasIpv6DefaultRoute;
  }

  getLastDnsGuardStatus(): DnsGuardStatus | null {
    return this.lastDnsGuardStatus;
  }

  async teardown(): Promise<void> {
    try {
      await this.inspector.restoreDefaultDns();
    } catch {
      // Ignore teardown errors
    }
  }

  private async readRelevantResolvers(): Promise<readonly string[]> {
    const diagnostics = await this.readDiagnostics();
    return diagnostics.resolvers;
  }

  private async readDiagnostics(): Promise<NetworkDiagnosticsReport> {
    const ignoredInterfaces = new Set(
      uniqueNormalized(this.policy.ignoredResolverInterfaces).map((name) => normalizeInterfaceName(name))
    );
    const resolvers = (await this.inspector.readResolvers()).filter(
      (record) => !ignoredInterfaces.has(normalizeInterfaceName(record.interfaceAlias))
    );
    const routes = await this.inspector.readDefaultRoutes();

    return buildNetworkDiagnosticsReport(resolvers, routes, {
      ...this.policy,
      trustedResolvers: uniqueNormalized(this.policy.trustedResolvers),
      ignoredResolvers: uniqueNormalized(this.policy.ignoredResolvers).map(normalizeAddress)
    });
  }
}
