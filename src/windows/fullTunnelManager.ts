import { existsSync } from "node:fs";

import { loadWindowsFullTunnelConfig, WindowsFullTunnelConfig } from "../config/fullTunnel";
import { NotImplementedFeatureError, UnsafeStateError } from "../shared/errors";
import { NetworkProfile, SessionSnapshot } from "../shared/types";
import { SessionController } from "../session/controller";
import { CommandRunner, LongRunningProcess, PowerShellCommandRunner } from "./powerShellCommandRunner";

export interface WindowsFullTunnelStatus {
  readonly connected: boolean;
  readonly interfaceAlias: string | null;
  readonly tun2socksPid: number | null;
  readonly reason?: string;
  readonly session?: SessionSnapshot;
  readonly diagnostics?: WindowsFullTunnelDiagnostics;
}

export interface WindowsFullTunnelDiagnostics {
  readonly checkedAt: string;
  readonly adapterPresent: boolean;
  readonly adapterAddressPresent: boolean;
  readonly dnsConfigured: boolean;
  readonly splitRoutesPresent: boolean;
  readonly tun2socksRunning: boolean;
  readonly checks: readonly {
    readonly name: string;
    readonly ok: boolean;
    readonly details: string;
  }[];
}

export class WindowsFullTunnelManager {
  private tun2socksProcess: LongRunningProcess | null = null;
  private adapterHelperProcess: LongRunningProcess | null = null;
  private status: WindowsFullTunnelStatus = {
    connected: false,
    interfaceAlias: null,
    tun2socksPid: null
  };

  constructor(
    private readonly controller: SessionController,
    private readonly config: WindowsFullTunnelConfig = loadWindowsFullTunnelConfig(),
    private readonly runner: CommandRunner = new PowerShellCommandRunner()
  ) {}

  async connect(profile: NetworkProfile): Promise<WindowsFullTunnelStatus> {
    if (process.platform !== "win32") {
      throw new NotImplementedFeatureError("Windows full-tunnel mode is available only on Windows.");
    }

    if (!this.config.enabled) {
      throw new UnsafeStateError("Windows full-tunnel mode is disabled in full-tunnel.windows.json.");
    }

    this.ensureRuntimeArtifacts();
    await this.ensureNoCompetingVpnRoutes();

    let session: SessionSnapshot | null = null;

    try {
      session = await this.controller.start(profile);
      if (session.state !== "ACTIVE" && session.state !== "DEGRADED") {
        throw new UnsafeStateError(`Cannot start full tunnel from session state ${session.state}.`);
      }

      await this.ensureAdapter();
      await this.configureAdapter();
      await this.installRoutes();
      await this.startTun2Socks();
      const diagnostics = await this.runSelfCheck();
      this.ensureHealthyDiagnostics(diagnostics);

      this.status = {
        connected: true,
        interfaceAlias: this.config.interfaceAlias,
        tun2socksPid: this.tun2socksProcess?.pid ?? null,
        session,
        diagnostics
      };
      return this.status;
    } catch (error: unknown) {
      await this.rollback();
      throw error;
    }
  }

  async disconnect(): Promise<WindowsFullTunnelStatus> {
    await this.uninstallRoutes();
    await this.stopTun2Socks();
    await this.stopAdapterHelper();
    const session = await this.controller.stop();
    this.status = {
      connected: false,
      interfaceAlias: this.config.interfaceAlias,
      tun2socksPid: null,
      session
    };
    return this.status;
  }

  getStatus(): WindowsFullTunnelStatus {
    return this.status;
  }

  private ensureRuntimeArtifacts(): void {
    if (!existsSync(this.config.tun2socksPath)) {
      throw new UnsafeStateError(`tun2socks binary not found: ${this.config.tun2socksPath}`);
    }
    if (!existsSync(this.config.wintunDllPath)) {
      throw new UnsafeStateError(`Wintun DLL not found: ${this.config.wintunDllPath}`);
    }

    if (this.config.adapterMode === "helper" && this.config.createAdapterIfMissing && this.config.wintunHelperPath) {
      if (!existsSync(this.config.wintunHelperPath)) {
        throw new UnsafeStateError(`WinTUN helper binary not found: ${this.config.wintunHelperPath}`);
      }
    }
  }

  private async ensureAdapter(): Promise<void> {
    const exists = await this.adapterExists();
    if (exists) {
      return;
    }

    if (this.config.adapterMode !== "helper" || !this.config.createAdapterIfMissing || !this.config.wintunHelperPath) {
      throw new UnsafeStateError(`Full-tunnel adapter ${this.config.interfaceAlias} does not exist.`);
    }

    this.adapterHelperProcess = this.runner.spawnScript(this.config.wintunHelperPath, [
      "--create",
      "--name",
      this.config.interfaceAlias,
      ...(this.config.adapterGuid ? ["--guid", this.config.adapterGuid] : [])
    ]);

    const startedAt = Date.now();
    while (Date.now() - startedAt < 10_000) {
      if (await this.adapterExists()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new UnsafeStateError(
      `Full-tunnel adapter ${this.config.interfaceAlias} was not created by helper within timeout.`
    );
  }

  private async adapterExists(): Promise<boolean> {
    const output = await this.runner.run(
      `(Get-NetAdapter -Name '${this.config.interfaceAlias}' -ErrorAction SilentlyContinue | Select-Object -First 1).Name`
    );
    return output.trim().length > 0;
  }

  private async configureAdapter(): Promise<void> {
    await this.runner.run(
      `Set-NetIPInterface -InterfaceAlias '${this.config.interfaceAlias}' -NlMtuBytes ${this.config.interfaceMtu}`
    );
    await this.runner.run(
      `Get-NetIPAddress -InterfaceAlias '${this.config.interfaceAlias}' -ErrorAction SilentlyContinue | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue`
    );
    await this.runner.run(
      `New-NetIPAddress -InterfaceAlias '${this.config.interfaceAlias}' -IPAddress '${this.config.interfaceAddress}' -PrefixLength ${this.config.interfacePrefixLength}`
    );
    if (this.config.dnsServers.length > 0) {
      const dns = this.config.dnsServers.map((item) => `'${item}'`).join(",");
      await this.runner.run(
        `Set-DnsClientServerAddress -InterfaceAlias '${this.config.interfaceAlias}' -ServerAddresses ${dns}`
      );
    }
  }

  private async installRoutes(): Promise<void> {
    if (!this.config.routeAllTraffic) {
      return;
    }

    for (const destination of this.config.ipv4DefaultRoutes) {
      await this.runner.run(
        `New-NetRoute -InterfaceAlias '${this.config.interfaceAlias}' -DestinationPrefix '${destination}' -NextHop '0.0.0.0' -RouteMetric 5 -PolicyStore ActiveStore -ErrorAction SilentlyContinue`
      );
    }
  }

  private async uninstallRoutes(): Promise<void> {
    if (!this.config.routeAllTraffic) {
      return;
    }

    for (const destination of this.config.ipv4DefaultRoutes) {
      try {
        await this.runner.run(
          `Get-NetRoute -InterfaceAlias '${this.config.interfaceAlias}' -DestinationPrefix '${destination}' -ErrorAction SilentlyContinue | Remove-NetRoute -Confirm:$false -ErrorAction SilentlyContinue`
        );
      } catch {
        // Ignore missing-route and missing-adapter cleanup errors during rollback.
      }
    }
  }

  private async startTun2Socks(): Promise<void> {
    const args = [
      "-device",
      this.config.interfaceAlias,
      "-proxy",
      `socks5://${this.config.socksHost}:${this.config.socksPort}`
    ];
    this.tun2socksProcess = this.runner.spawn(this.config.tun2socksPath, args);
  }

  private async runSelfCheck(): Promise<WindowsFullTunnelDiagnostics> {
    const checks: Array<{ readonly name: string; readonly ok: boolean; readonly details: string }> = [];
    const adapterOutput = await this.runner.run(
      `(Get-NetAdapter -Name '${this.config.interfaceAlias}' -ErrorAction SilentlyContinue | Select-Object -First 1).Name`
    );
    const adapterPresent = adapterOutput.trim().length > 0;
    checks.push({
      name: "adapter",
      ok: adapterPresent,
      details: adapterPresent ? this.config.interfaceAlias : "Adapter not found"
    });

    const addressOutput = await this.runner.run(
      `Get-NetIPAddress -InterfaceAlias '${this.config.interfaceAlias}' -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { $_.IPAddress }`
    );
    const adapterAddressPresent = addressOutput.split(/\r?\n/).map((item) => item.trim()).includes(this.config.interfaceAddress);
    checks.push({
      name: "adapter-address",
      ok: adapterAddressPresent,
      details: adapterAddressPresent ? this.config.interfaceAddress : "Expected IPv4 address is missing"
    });

    const dnsOutput = await this.runner.run(
      `Get-DnsClientServerAddress -InterfaceAlias '${this.config.interfaceAlias}' -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { $_.ServerAddresses }`
    );
    const dnsValues = dnsOutput.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    const dnsConfigured = this.config.dnsServers.every((server) => dnsValues.includes(server));
    checks.push({
      name: "dns",
      ok: dnsConfigured,
      details: dnsConfigured ? dnsValues.join(", ") : `Observed DNS: ${dnsValues.join(", ")}`
    });

    const routeOutput = await this.runner.run(
      `Get-NetRoute -InterfaceAlias '${this.config.interfaceAlias}' -DestinationPrefix ${this.config.ipv4DefaultRoutes.map((item) => `'${item}'`).join(",")} -ErrorAction SilentlyContinue | ForEach-Object { $_.DestinationPrefix }`
    );
    const routeValues = routeOutput.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    const splitRoutesPresent = this.config.ipv4DefaultRoutes.every((route) => routeValues.includes(route));
    checks.push({
      name: "split-routes",
      ok: splitRoutesPresent,
      details: splitRoutesPresent ? routeValues.join(", ") : `Observed routes: ${routeValues.join(", ")}`
    });

    const tun2socksRunning = Boolean(this.tun2socksProcess?.pid);
    checks.push({
      name: "tun2socks",
      ok: tun2socksRunning,
      details: tun2socksRunning ? `pid=${this.tun2socksProcess?.pid}` : "tun2socks process is not running"
    });

    return {
      checkedAt: new Date().toISOString(),
      adapterPresent,
      adapterAddressPresent,
      dnsConfigured,
      splitRoutesPresent,
      tun2socksRunning,
      checks
    };
  }

  private ensureHealthyDiagnostics(diagnostics: WindowsFullTunnelDiagnostics): void {
    if (!diagnostics.adapterPresent) {
      throw new UnsafeStateError("Full-tunnel self-check failed: adapter is missing.");
    }
    if (!diagnostics.adapterAddressPresent) {
      throw new UnsafeStateError("Full-tunnel self-check failed: adapter IP address is missing.");
    }
    if (!diagnostics.dnsConfigured) {
      throw new UnsafeStateError("Full-tunnel self-check failed: adapter DNS is not configured as expected.");
    }
    if (this.config.routeAllTraffic && !diagnostics.splitRoutesPresent) {
      throw new UnsafeStateError("Full-tunnel self-check failed: split default routes are missing.");
    }
    if (!diagnostics.tun2socksRunning) {
      throw new UnsafeStateError("Full-tunnel self-check failed: tun2socks is not running.");
    }
  }

  private async stopTun2Socks(): Promise<void> {
    if (this.tun2socksProcess) {
      await this.tun2socksProcess.stop();
      this.tun2socksProcess = null;
    }
  }

  private async stopAdapterHelper(): Promise<void> {
    if (this.adapterHelperProcess) {
      await this.adapterHelperProcess.stop();
      this.adapterHelperProcess = null;
    }
  }

  private async rollback(): Promise<void> {
    try {
      await this.uninstallRoutes();
    } catch {
      // best effort cleanup
    }
    try {
      await this.stopTun2Socks();
    } catch {
      // best effort cleanup
    }
    try {
      await this.stopAdapterHelper();
    } catch {
      // best effort cleanup
    }
    try {
      await this.controller.stop();
    } catch {
      // best effort cleanup
    }
    this.status = {
      connected: false,
      interfaceAlias: this.config.interfaceAlias,
      tun2socksPid: null,
      reason: "Rolled back after full-tunnel startup failure.",
      diagnostics: undefined
    };
  }

  private async ensureNoCompetingVpnRoutes(): Promise<void> {
    const output = await this.runner.run(
      "(Get-NetIPInterface -ConnectionState Connected -AddressFamily IPv4,IPv6 -ErrorAction SilentlyContinue | " +
        "Select-Object -ExpandProperty InterfaceAlias) -join [Environment]::NewLine"
    );
    const aliases = output
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean);

    const conflictingAlias = aliases.find((alias) => {
      if (alias === this.config.interfaceAlias) {
        return false;
      }

      return /vpn|wireguard|amnezia|tunnelbear|warp/i.test(alias);
    });

    if (conflictingAlias) {
      throw new UnsafeStateError(
        `Detected competing VPN default route on '${conflictingAlias}'. Disconnect the other VPN before starting ProtokolV full tunnel.`
      );
    }
  }
}
