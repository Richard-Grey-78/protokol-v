import { readFileSync } from "node:fs";

import { TextCommandAdapter, ShellTextAdapter } from "./shellTextAdapter";
import { LinuxNetfilterPolicy, loadPlatformPolicySet } from "../config/platformPolicy";
import { ResolverRecord, RouteRecord } from "./systemNetworkInspector";

function parseResolversFromResolvConf(contents: string): readonly ResolverRecord[] {
  const servers = contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("nameserver "))
    .map((line) => line.replace("nameserver ", "").trim())
    .filter(Boolean);

  if (servers.length === 0) {
    return [];
  }

  return [
    {
      interfaceAlias: "system",
      servers
    }
  ];
}

function parseLinuxRoutes(stdout: string, destinationPrefix: "0.0.0.0/0" | "::/0"): readonly RouteRecord[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const viaMatch = line.match(/\bvia\s+([^\s]+)/);
      const devMatch = line.match(/\bdev\s+([^\s]+)/);
      const metricMatch = line.match(/\bmetric\s+(\d+)/);

      return {
        interfaceAlias: devMatch?.[1] ?? "unknown",
        destinationPrefix,
        nextHop: viaMatch?.[1] ?? "direct",
        routeMetric: metricMatch ? Number(metricMatch[1]) : null
      } satisfies RouteRecord;
    });
}

function parseMacosRoute(stdout: string, destinationPrefix: "0.0.0.0/0" | "::/0"): readonly RouteRecord[] {
  const interfaceMatch = stdout.match(/\binterface:\s+([^\r\n]+)/);
  const gatewayMatch = stdout.match(/\bgateway:\s+([^\r\n]+)/);

  if (!interfaceMatch && !gatewayMatch) {
    return [];
  }

  return [
    {
      interfaceAlias: interfaceMatch?.[1]?.trim() ?? "unknown",
      destinationPrefix,
      nextHop: gatewayMatch?.[1]?.trim() ?? "direct",
      routeMetric: null
    }
  ];
}

export class PosixNetworkInspector {
  private readonly policy: LinuxNetfilterPolicy;

  constructor(
    private readonly adapter: TextCommandAdapter = new ShellTextAdapter(),
    policy: LinuxNetfilterPolicy = loadPlatformPolicySet().linux
  ) {
    this.policy = policy;
  }

  async readResolvers(): Promise<readonly ResolverRecord[]> {
    try {
      const resolvConf = readFileSync("/etc/resolv.conf", "utf8");
      return parseResolversFromResolvConf(resolvConf);
    } catch {
      return [];
    }
  }

  async readDefaultRoutes(): Promise<readonly RouteRecord[]> {
    if (process.platform === "linux") {
      const ipv4 = await this.safeRun("ip route show default");
      const ipv6 = await this.safeRun("ip -6 route show default");
      return [
        ...parseLinuxRoutes(ipv4, "0.0.0.0/0"),
        ...parseLinuxRoutes(ipv6, "::/0")
      ];
    }

    if (process.platform === "darwin") {
      const ipv4 = await this.safeRun("route -n get default");
      const ipv6 = await this.safeRun("route -n get -inet6 default");
      return [
        ...parseMacosRoute(ipv4, "0.0.0.0/0"),
        ...parseMacosRoute(ipv6, "::/0")
      ];
    }

    return [];
  }

  private async safeRun(command: string): Promise<string> {
    try {
      return await this.adapter.runText(command);
    } catch {
      return "";
    }
  }

  async enforceNetworkLockdown(config: { readonly allowedPorts: readonly number[]; readonly allowedIps: readonly string[] }): Promise<void> {
    if (process.platform === "linux") {
      const chain = this.policy.outputChainName;
      const allowedIps = [...new Set([...this.policy.allowedIps, ...config.allowedIps])];
      const tcpPorts = [...new Set([...this.policy.allowedTcpPorts, ...config.allowedPorts])];
      const udpPorts = [...new Set([...this.policy.allowedUdpPorts, ...config.allowedPorts])];

      await this.safeRun(`sudo iptables -N ${chain} || true`);
      await this.safeRun(`sudo iptables -F ${chain}`);
      await this.safeRun(`sudo iptables -D OUTPUT -j ${chain} || true`);
      await this.safeRun(`sudo iptables -I OUTPUT 1 -j ${chain}`);

      if (this.policy.allowEstablishedConnections) {
        await this.safeRun(`sudo iptables -A ${chain} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT`);
      }
      if (this.policy.allowLoopback) {
        await this.safeRun(`sudo iptables -A ${chain} -o lo -j ACCEPT`);
      }
      for (const ip of allowedIps) {
        await this.safeRun(`sudo iptables -A ${chain} -d ${ip} -j ACCEPT`);
      }
      for (const port of tcpPorts) {
        await this.safeRun(`sudo iptables -A ${chain} -p tcp --dport ${port} -j ACCEPT`);
      }
      for (const port of udpPorts) {
        await this.safeRun(`sudo iptables -A ${chain} -p udp --dport ${port} -j ACCEPT`);
      }
      await this.safeRun(`sudo iptables -A ${chain} -j DROP`);

      if (this.policy.useIp6tables) {
        await this.safeRun(`sudo ip6tables -N ${chain} || true`);
        await this.safeRun(`sudo ip6tables -F ${chain}`);
        await this.safeRun(`sudo ip6tables -D OUTPUT -j ${chain} || true`);
        await this.safeRun(`sudo ip6tables -I OUTPUT 1 -j ${chain}`);
        if (this.policy.allowEstablishedConnections) {
          await this.safeRun(`sudo ip6tables -A ${chain} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT`);
        }
        if (this.policy.allowLoopback) {
          await this.safeRun(`sudo ip6tables -A ${chain} -o lo -j ACCEPT`);
        }
        await this.safeRun(`sudo ip6tables -A ${chain} -j DROP`);
      }
    } else if (process.platform === "darwin") {
       console.warn("PF lockdown not fully implemented yet");
    }
  }

  async releaseNetworkLockdown(): Promise<void> {
    if (process.platform === "linux") {
      const chain = this.policy.outputChainName;
      await this.safeRun(`sudo iptables -D OUTPUT -j ${chain} || true`);
      await this.safeRun(`sudo iptables -F ${chain} || true`);
      await this.safeRun(`sudo iptables -X ${chain} || true`);
      if (this.policy.useIp6tables) {
        await this.safeRun(`sudo ip6tables -D OUTPUT -j ${chain} || true`);
        await this.safeRun(`sudo ip6tables -F ${chain} || true`);
        await this.safeRun(`sudo ip6tables -X ${chain} || true`);
      }
    } else if (process.platform === "darwin") {
       console.warn("PF unlock not fully implemented yet");
    }
  }

  async enforceStrictDns(trustedResolvers: readonly string[]): Promise<void> {
    if (process.platform === "linux") {
      const resolvConfContent = trustedResolvers.map(ip => `nameserver ${ip}`).join('\\n') + '\\n';
      // Use tee and chattr +i to lock resolv.conf from NetworkManager
      await this.safeRun(`printf "%b" "${resolvConfContent}" | sudo tee /etc/resolv.conf > /dev/null`);
      await this.safeRun("sudo chattr +i /etc/resolv.conf || true");
    } else if (process.platform === "darwin") {
      const activeInterfaceInfo = await this.safeRun("route get default | grep interface");
      const activeInterface = activeInterfaceInfo.split(":")[1]?.trim();
      if (activeInterface) {
        await this.safeRun(`networksetup -setdnsservers ${activeInterface} ${trustedResolvers.join(" ")}`);
      }
    }
  }

  async restoreDefaultDns(): Promise<void> {
    if (process.platform === "linux") {
      await this.safeRun("sudo chattr -i /etc/resolv.conf || true");
      // Trigger a reload to restore original DNS (depends on the environment)
      await this.safeRun("sudo rm -f /etc/resolv.conf && sudo ln -s /run/systemd/resolve/stub-resolv.conf /etc/resolv.conf || true");
      await this.safeRun("sudo systemctl restart systemd-resolved || sudo service network-manager restart || true");
    } else if (process.platform === "darwin") {
      const activeInterfaceInfo = await this.safeRun("route get default | grep interface");
      const activeInterface = activeInterfaceInfo.split(":")[1]?.trim();
      if (activeInterface) {
        await this.safeRun(`networksetup -setdnsservers ${activeInterface} empty`);
      }
    }
  }
}
