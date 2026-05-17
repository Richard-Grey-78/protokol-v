import { NetworkPolicyConfig } from "../config/networkPolicy";
import { isLoopbackResolver, normalizeAddress, uniqueNormalized } from "./networkNormalization";
import { ResolverRecord, RouteRecord } from "./systemNetworkInspector";

export interface NetworkDiagnosticsReport {
  readonly resolvers: readonly string[];
  readonly trustedResolvers: readonly string[];
  readonly untrustedResolvers: readonly string[];
  readonly ignoredResolvers: readonly string[];
  readonly loopbackResolvers: readonly string[];
  readonly routes: readonly RouteRecord[];
  readonly hasIpv4DefaultRoute: boolean;
  readonly hasIpv6DefaultRoute: boolean;
}

export function buildNetworkDiagnosticsReport(
  resolverRecords: readonly ResolverRecord[],
  routeRecords: readonly RouteRecord[],
  policy: NetworkPolicyConfig
): NetworkDiagnosticsReport {
  const normalizedResolvers = uniqueNormalized(
    resolverRecords.flatMap((record) => record.servers)
  );
  const ignoredSet = new Set(uniqueNormalized(policy.ignoredResolvers));
  const trustedSet = new Set(uniqueNormalized(policy.trustedResolvers));

  const ignoredResolvers = normalizedResolvers.filter((resolver) => ignoredSet.has(normalizeAddress(resolver)));
  const resolvers = normalizedResolvers.filter((resolver) => !ignoredSet.has(normalizeAddress(resolver)));
  const loopbackResolvers = resolvers.filter((resolver) => isLoopbackResolver(resolver));
  const trustedResolvers = resolvers.filter((resolver) => trustedSet.has(resolver));
  const untrustedResolvers = resolvers.filter((resolver) => {
    if (trustedSet.has(resolver)) {
      return false;
    }

    return !(policy.allowLoopbackResolvers && isLoopbackResolver(resolver));
  });

  return {
    resolvers,
    trustedResolvers,
    untrustedResolvers,
    ignoredResolvers,
    loopbackResolvers,
    routes: routeRecords,
    hasIpv4DefaultRoute: routeRecords.some((route) => route.destinationPrefix === "0.0.0.0/0"),
    hasIpv6DefaultRoute: routeRecords.some((route) => route.destinationPrefix === "::/0")
  };
}
