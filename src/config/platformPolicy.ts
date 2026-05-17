import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface WindowsFirewallPolicy {
  readonly ruleGroup: string;
  readonly blockAllOutboundRuleName: string;
  readonly blockAllInboundRuleName: string;
  readonly allowRulePrefix: string;
  readonly dnsRulePrefix: string;
  readonly allowLoopback: boolean;
  readonly allowLocalSubnet: boolean;
  readonly enforceInboundBlock: boolean;
  readonly allowedTcpPorts: readonly number[];
  readonly allowedUdpPorts: readonly number[];
  readonly allowedIps: readonly string[];
}

export interface LinuxNetfilterPolicy {
  readonly outputChainName: string;
  readonly useIp6tables: boolean;
  readonly allowLoopback: boolean;
  readonly allowEstablishedConnections: boolean;
  readonly allowedTcpPorts: readonly number[];
  readonly allowedUdpPorts: readonly number[];
  readonly allowedIps: readonly string[];
}

export interface PlatformPolicySet {
  readonly mode: "baseline" | "production";
  readonly windows: WindowsFirewallPolicy;
  readonly linux: LinuxNetfilterPolicy;
}

export interface PlatformPolicyOverride {
  readonly mode?: "baseline" | "production";
  readonly windows?: Partial<WindowsFirewallPolicy>;
  readonly linux?: Partial<LinuxNetfilterPolicy>;
}

export const defaultPlatformPolicySet: PlatformPolicySet = {
  mode: "production",
  windows: {
    ruleGroup: "ProtokolV",
    blockAllOutboundRuleName: "ProtokolV Block All Outbound",
    blockAllInboundRuleName: "ProtokolV Block All Inbound",
    allowRulePrefix: "ProtokolV Allow",
    dnsRulePrefix: "ProtokolV DNS",
    allowLoopback: true,
    allowLocalSubnet: false,
    enforceInboundBlock: true,
    allowedTcpPorts: [443],
    allowedUdpPorts: [53],
    allowedIps: []
  },
  linux: {
    outputChainName: "PROTOKOL_V_OUTPUT",
    useIp6tables: true,
    allowLoopback: true,
    allowEstablishedConnections: true,
    allowedTcpPorts: [443],
    allowedUdpPorts: [53],
    allowedIps: []
  }
};

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isNumberArray(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.every((item) => typeof item === "number");
}

export function mergePlatformPolicySet(
  base: PlatformPolicySet,
  override: PlatformPolicyOverride = {}
): PlatformPolicySet {
  return {
    mode: override.mode ?? base.mode,
    windows: {
      ...base.windows,
      ...override.windows
    },
    linux: {
      ...base.linux,
      ...override.linux
    }
  };
}

export function loadPlatformPolicySet(
  filePath = resolve(process.cwd(), "platform-policy.json")
): PlatformPolicySet {
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const windows = (parsed.windows ?? {}) as Record<string, unknown>;
    const linux = (parsed.linux ?? {}) as Record<string, unknown>;

    return mergePlatformPolicySet(defaultPlatformPolicySet, {
      mode: parsed.mode === "baseline" ? "baseline" : parsed.mode === "production" ? "production" : undefined,
      windows: {
        ruleGroup: typeof windows.ruleGroup === "string" ? windows.ruleGroup : undefined,
        blockAllOutboundRuleName:
          typeof windows.blockAllOutboundRuleName === "string" ? windows.blockAllOutboundRuleName : undefined,
        blockAllInboundRuleName:
          typeof windows.blockAllInboundRuleName === "string" ? windows.blockAllInboundRuleName : undefined,
        allowRulePrefix: typeof windows.allowRulePrefix === "string" ? windows.allowRulePrefix : undefined,
        dnsRulePrefix: typeof windows.dnsRulePrefix === "string" ? windows.dnsRulePrefix : undefined,
        allowLoopback: typeof windows.allowLoopback === "boolean" ? windows.allowLoopback : undefined,
        allowLocalSubnet: typeof windows.allowLocalSubnet === "boolean" ? windows.allowLocalSubnet : undefined,
        enforceInboundBlock: typeof windows.enforceInboundBlock === "boolean" ? windows.enforceInboundBlock : undefined,
        allowedTcpPorts: isNumberArray(windows.allowedTcpPorts) ? windows.allowedTcpPorts : undefined,
        allowedUdpPorts: isNumberArray(windows.allowedUdpPorts) ? windows.allowedUdpPorts : undefined,
        allowedIps: isStringArray(windows.allowedIps) ? windows.allowedIps : undefined
      },
      linux: {
        outputChainName: typeof linux.outputChainName === "string" ? linux.outputChainName : undefined,
        useIp6tables: typeof linux.useIp6tables === "boolean" ? linux.useIp6tables : undefined,
        allowLoopback: typeof linux.allowLoopback === "boolean" ? linux.allowLoopback : undefined,
        allowEstablishedConnections:
          typeof linux.allowEstablishedConnections === "boolean" ? linux.allowEstablishedConnections : undefined,
        allowedTcpPorts: isNumberArray(linux.allowedTcpPorts) ? linux.allowedTcpPorts : undefined,
        allowedUdpPorts: isNumberArray(linux.allowedUdpPorts) ? linux.allowedUdpPorts : undefined,
        allowedIps: isStringArray(linux.allowedIps) ? linux.allowedIps : undefined
      }
    });
  } catch {
    return defaultPlatformPolicySet;
  }
}
