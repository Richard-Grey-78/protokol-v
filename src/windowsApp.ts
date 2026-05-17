import inquirer from "inquirer";

import { createSkeletonSessionController } from "./index";
import { loadWindowsFullTunnelConfig } from "./config/fullTunnel";
import { WindowsFullTunnelManager } from "./windows/fullTunnelManager";
import { NetworkProfile } from "./shared/types";

const PROFILES: Record<string, NetworkProfile> = {
  "Home Wi-Fi": { networkId: "home-wifi", supportsIpv4: true, supportsIpv6: true, isMetered: false },
  "Corporate Network": { networkId: "corporate", supportsIpv4: true, supportsIpv6: false, isMetered: false },
  "Public Hotspot": { networkId: "public-cafe", supportsIpv4: true, supportsIpv6: false, isMetered: false },
  "Mobile 5G": { networkId: "mobile-5g", supportsIpv4: true, supportsIpv6: true, isMetered: true }
};

async function main(): Promise<void> {
  const controller = createSkeletonSessionController();
  const fullTunnel = new WindowsFullTunnelManager(controller, loadWindowsFullTunnelConfig());
  let connected = false;

  while (true) {
    const { action } = await inquirer.prompt([
      {
        type: "list",
        name: "action",
        message: "Windows Full Tunnel",
        choices: connected
          ? ["Show Status", "Disconnect", "Exit"]
          : ["Connect Full Tunnel", "Show Status", "Exit"]
      }
    ]);

    if (action === "Connect Full Tunnel") {
      const { profileName } = await inquirer.prompt([
        {
          type: "list",
          name: "profileName",
          message: "Select network profile",
          choices: Object.keys(PROFILES)
        }
      ]);

      try {
        const status = await fullTunnel.connect(PROFILES[profileName]);
        connected = status.connected;
        console.log(JSON.stringify(status, null, 2));
        if (status.diagnostics) {
          console.log("\nFull-tunnel checks:");
          for (const check of status.diagnostics.checks) {
            console.log(`- [${check.ok ? "OK" : "FAIL"}] ${check.name}: ${check.details}`);
          }
        }
      } catch (error: unknown) {
        console.error(String(error));
      }
    } else if (action === "Disconnect") {
      const status = await fullTunnel.disconnect();
      connected = false;
      console.log(JSON.stringify(status, null, 2));
    } else if (action === "Show Status") {
      console.log(JSON.stringify(fullTunnel.getStatus(), null, 2));
    } else if (action === "Exit") {
      if (connected) {
        await fullTunnel.disconnect();
      }
      return;
    }
  }
}

void main().catch((error: unknown) => {
  console.error("Windows app failed:", error);
  process.exit(1);
});
