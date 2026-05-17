import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface NetworkPolicyConfig {
  readonly trustedResolvers: readonly string[];
  readonly allowLoopbackResolvers: boolean;
  readonly ignoredResolvers: readonly string[];
  readonly ignoredResolverInterfaces: readonly string[];
  readonly requireResolverRouteAffinity: boolean;
  readonly requireIpv6ResolverParity: boolean;
  readonly blockOnUntrustedResolvers: boolean;
  readonly allowedLockdownPorts: readonly number[];
  readonly allowedLockdownIps: readonly string[];
}

export const defaultNetworkPolicyConfig: NetworkPolicyConfig = {
  trustedResolvers: [
    "1.1.1.1",
    "1.0.0.1",
    "8.8.8.8",
    "8.8.4.4",
    "9.9.9.9",
    "149.112.112.112",
    "127.0.0.53",
    "127.0.0.1",
    "2606:4700:4700::1111",
    "2606:4700:4700::1001",
    "2001:4860:4860::8888",
    "2001:4860:4860::8844",
    "2620:fe::fe",
    "2620:fe::9"
  ],
  allowLoopbackResolvers: true,
  ignoredResolvers: [
    "fec0:0:0:ffff::1",
    "fec0:0:0:ffff::2",
    "fec0:0:0:ffff::3"
  ],
  ignoredResolverInterfaces: [],
  requireResolverRouteAffinity: false,
  requireIpv6ResolverParity: false,
  blockOnUntrustedResolvers: false,
  allowedLockdownPorts: [53, 443], // Base safe defaults: DNS & HTTPS (usually transport target)
  allowedLockdownIps: []
};

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function mergeNetworkPolicyConfig(
  base: NetworkPolicyConfig,
  override: Partial<NetworkPolicyConfig> = {}
): NetworkPolicyConfig {
  return {
    trustedResolvers: override.trustedResolvers ?? base.trustedResolvers,
    allowLoopbackResolvers: override.allowLoopbackResolvers ?? base.allowLoopbackResolvers,
    ignoredResolvers: override.ignoredResolvers ?? base.ignoredResolvers,
    ignoredResolverInterfaces: override.ignoredResolverInterfaces ?? base.ignoredResolverInterfaces,
    requireResolverRouteAffinity: override.requireResolverRouteAffinity ?? base.requireResolverRouteAffinity,
    requireIpv6ResolverParity: override.requireIpv6ResolverParity ?? base.requireIpv6ResolverParity,
    blockOnUntrustedResolvers: override.blockOnUntrustedResolvers ?? base.blockOnUntrustedResolvers,
    allowedLockdownPorts: override.allowedLockdownPorts ?? base.allowedLockdownPorts,
    allowedLockdownIps: override.allowedLockdownIps ?? base.allowedLockdownIps
  };
}

export function loadNetworkPolicyConfig(
  filePath = resolve(process.cwd(), "network-policy.json")
): NetworkPolicyConfig {
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const trustedResolvers = isStringArray(parsed.trustedResolvers)
      ? parsed.trustedResolvers
      : undefined;
    const allowLoopbackResolvers =
      typeof parsed.allowLoopbackResolvers === "boolean"
        ? parsed.allowLoopbackResolvers
        : undefined;
    const ignoredResolvers = isStringArray(parsed.ignoredResolvers)
      ? parsed.ignoredResolvers
      : undefined;
    const ignoredResolverInterfaces = isStringArray(parsed.ignoredResolverInterfaces)
      ? parsed.ignoredResolverInterfaces
      : undefined;
    const requireResolverRouteAffinity =
      typeof parsed.requireResolverRouteAffinity === "boolean"
        ? parsed.requireResolverRouteAffinity
        : undefined;
    const requireIpv6ResolverParity =
      typeof parsed.requireIpv6ResolverParity === "boolean"
        ? parsed.requireIpv6ResolverParity
        : undefined;
    const blockOnUntrustedResolvers =
      typeof parsed.blockOnUntrustedResolvers === "boolean"
        ? parsed.blockOnUntrustedResolvers
        : undefined;
    const allowedLockdownPorts = Array.isArray(parsed.allowedLockdownPorts)
      ? parsed.allowedLockdownPorts.filter((p) => typeof p === "number") as number[]
      : undefined;
    const allowedLockdownIps = isStringArray(parsed.allowedLockdownIps)
      ? parsed.allowedLockdownIps
      : undefined;

    return mergeNetworkPolicyConfig(defaultNetworkPolicyConfig, {
      trustedResolvers,
      allowLoopbackResolvers,
      ignoredResolvers,
      ignoredResolverInterfaces,
      requireResolverRouteAffinity,
      requireIpv6ResolverParity,
      blockOnUntrustedResolvers,
      allowedLockdownPorts,
      allowedLockdownIps
    });
  } catch {
    return defaultNetworkPolicyConfig;
  }
}
