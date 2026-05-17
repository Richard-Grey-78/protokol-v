import { defaultNetworkPolicyConfig, mergeNetworkPolicyConfig, NetworkPolicyConfig } from "../config/networkPolicy";
import { buildNetworkDiagnosticsReport, NetworkDiagnosticsReport } from "../platform/networkDiagnostics";
import { SystemNetworkInspector } from "../platform/systemNetworkInspector";
import { normalizeAddress, uniqueNormalized } from "../platform/networkNormalization";
import { LeakStatus, NetworkProfile } from "../shared/types";
import { loadPlatformPolicySet } from "../config/platformPolicy";

function hasIpv6Address(values: readonly string[]): boolean {
  return values.some((value) => value.includes(":"));
}

function hasIpv4Address(values: readonly string[]): boolean {
  return values.some((value) => value.includes("."));
}

function normalizeInterfaceName(value: string): string {
  return value.trim().toLowerCase();
}

export class LeakGuard {
  private readonly inspector: SystemNetworkInspector;
  private readonly policy: NetworkPolicyConfig;

  constructor(
    inspector = new SystemNetworkInspector(undefined, loadPlatformPolicySet()),
    policy: Partial<NetworkPolicyConfig> = {}
  ) {
    this.inspector = inspector;
    this.policy = mergeNetworkPolicyConfig(defaultNetworkPolicyConfig, policy);
  }

  async runPreflightChecks(profile: NetworkProfile): Promise<LeakStatus> {
    const diagnostics = await this.getDiagnostics();

    if (diagnostics.resolvers.length === 0 || diagnostics.routes.length === 0) {
      return "POLICY_VIOLATION";
    }

    if (profile.supportsIpv4 && !diagnostics.hasIpv4DefaultRoute) {
      return "POLICY_VIOLATION";
    }

    if (diagnostics.untrustedResolvers.length > 0) {
      return this.policy.blockOnUntrustedResolvers ? "POLICY_VIOLATION" : "LEAK_SUSPECTED";
    }

    if (
      this.policy.requireIpv6ResolverParity &&
      profile.supportsIpv6 &&
      !diagnostics.hasIpv6DefaultRoute &&
      hasIpv6Address(diagnostics.resolvers)
    ) {
      return "LEAK_SUSPECTED";
    }

    return "LEAK_NONE";
  }

  async verifyRuntimePaths(): Promise<LeakStatus> {
    const diagnostics = await this.getDiagnostics();
    const resolvers = await this.inspectSystemResolvers();
    const routes = await this.inspectSystemRoutes();

    if (resolvers.length === 0 || routes.length === 0) {
      return "POLICY_VIOLATION";
    }

    if (diagnostics.untrustedResolvers.length > 0) {
      return this.policy.blockOnUntrustedResolvers ? "POLICY_VIOLATION" : "LEAK_SUSPECTED";
    }

    const allServers = resolvers.flatMap((record) => record.servers);
    const hasIpv4Resolver = hasIpv4Address(allServers);
    const hasIpv6Resolver = hasIpv6Address(allServers);

    if (hasIpv4Resolver && !diagnostics.hasIpv4DefaultRoute) {
      return "POLICY_VIOLATION";
    }

    if (this.policy.requireIpv6ResolverParity && hasIpv6Resolver && !diagnostics.hasIpv6DefaultRoute) {
      return "POLICY_VIOLATION";
    }

    const resolverInterfaces = new Set(resolvers.map((record) => record.interfaceAlias));
    const routeInterfaces = new Set(routes.map((record) => record.interfaceAlias));
    const resolverWithoutRoute = [...resolverInterfaces].some((name) => !routeInterfaces.has(name));

    if (resolverWithoutRoute && this.policy.requireResolverRouteAffinity) {
      return "POLICY_VIOLATION";
    }

    return resolverWithoutRoute ? "LEAK_SUSPECTED" : "LEAK_NONE";
  }

  async handleViolation(): Promise<LeakStatus> {
    try {
      await this.inspector.enforceNetworkLockdown(
        this.policy.allowedLockdownPorts,
        this.policy.allowedLockdownIps
      );
      // In a broader context, telemetry would fire here
    } catch {
      // Ignore if OS permissions prevent strict-lockdown at the agent level
    }
    return "POLICY_VIOLATION";
  }

  async releaseLockdown(): Promise<void> {
    try {
      await this.inspector.releaseNetworkLockdown();
    } catch {
      // Ignore release failures so cleanup remains best-effort.
    }
  }

  async inspectSystemRoutes() {
    return this.inspector.readDefaultRoutes();
  }

  async inspectSystemResolvers() {
    const resolvers = await this.inspector.readResolvers();
    const ignoredInterfaces = new Set(
      uniqueNormalized(this.policy.ignoredResolverInterfaces).map((name) => normalizeInterfaceName(name))
    );

    return resolvers
      .filter((record) => !ignoredInterfaces.has(normalizeInterfaceName(record.interfaceAlias)))
      .map((record) => ({
        ...record,
        servers: uniqueNormalized(record.servers).filter(
          (server) => !uniqueNormalized(this.policy.ignoredResolvers).map(normalizeAddress).includes(normalizeAddress(server))
        )
      }))
      .filter((record) => record.servers.length > 0);
  }

  async inspectIpv6LeakPaths(): Promise<LeakStatus> {
    const resolvers = await this.inspectSystemResolvers();
    const routes = await this.inspectSystemRoutes();
    const allServers = resolvers.flatMap((record) => record.servers);
    const hasIpv6Resolver = hasIpv6Address(allServers);
    const hasIpv6Route = routes.some((route) => route.destinationPrefix === "::/0");

    if (hasIpv6Resolver && !hasIpv6Route) {
      return "LEAK_SUSPECTED";
    }

    return "LEAK_NONE";
  }

  async getDiagnostics(): Promise<NetworkDiagnosticsReport> {
    const resolvers = await this.inspector.readResolvers();
    const routes = await this.inspector.readDefaultRoutes();

    return buildNetworkDiagnosticsReport(resolvers, routes, {
      ...this.policy,
      trustedResolvers: uniqueNormalized(this.policy.trustedResolvers),
      ignoredResolvers: uniqueNormalized(this.policy.ignoredResolvers).map(normalizeAddress)
    });
  }
}
