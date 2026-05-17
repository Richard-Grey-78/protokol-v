import inquirer from "inquirer";
import { createSkeletonSessionController } from "./index";
import { NetworkProfile } from "./shared/types";
import { SessionController } from "./session/controller";

interface AppState {
  controller: SessionController;
  activeProfile: NetworkProfile | null;
  isRunning: boolean;
}

const state: AppState = {
  controller: createSkeletonSessionController(),
  activeProfile: null,
  isRunning: false,
};

const PROFILES: Record<string, NetworkProfile> = {
  "Home Wi-Fi": { networkId: "home-wifi", supportsIpv4: true, supportsIpv6: true, isMetered: false },
  "Corporate Network": { networkId: "corporate", supportsIpv4: true, supportsIpv6: false, isMetered: false },
  "Public Hotspot": { networkId: "public-cafe", supportsIpv4: true, supportsIpv6: false, isMetered: false },
  "Mobile 5G": { networkId: "mobile-5g", supportsIpv4: true, supportsIpv6: true, isMetered: true },
};

async function showMainMenu() {
  console.clear();
  console.log("=========================================");
  console.log("🚀 PROTOKOL_V - Privacy Networking Core");
  console.log("=========================================\n");
  
  const status = state.isRunning ? "🟢 CONNECTED" : "🔴 DISCONNECTED";
  console.log(`Status: ${status}`);
  if (state.activeProfile) {
    console.log(`Active Profile: ${state.activeProfile.networkId}`);
  }
  console.log("\n-----------------------------------------");

  const { action } = await inquirer.prompt([
    {
      type: "list",
      name: "action",
      message: "Select action:",
      choices: [
        ...(state.isRunning ? ["Stop Tunnel", "Show Status"] : ["Select Profile & Connect"]),
        "Run System Diagnostics",
        "Exit"
      ]
    }
  ]);

  await handleAction(action);
}

async function handleAction(action: string) {
  switch (action) {
    case "Select Profile & Connect":
      await runConnectFlow();
      break;
    case "Stop Tunnel":
      await runDisconnectFlow();
      break;
    case "Show Status":
      await showStatusFlow();
      break;
    case "Run System Diagnostics":
      await runDiagnostics();
      break;
    case "Exit":
      if (state.isRunning) {
        await runDisconnectFlow();
      }
      console.log("Goodbye.");
      process.exit(0);
      break;
  }
}

async function runConnectFlow() {
  const { profileName } = await inquirer.prompt([
    {
      type: "list",
      name: "profileName",
      message: "Select Network Profile for Stealth Optimization:",
      choices: Object.keys(PROFILES)
    }
  ]);

  state.activeProfile = PROFILES[profileName];
  console.log(`\nStarting Protokol Session for [${state.activeProfile.networkId}]...`);
  
  try {
    const snapshot = await state.controller.start(state.activeProfile);
    state.isRunning = true;
    console.log(`\n✅ Session Started. State: ${snapshot.state}`);
  } catch (err: any) {
    console.log(`\n❌ Failed to start session: ${err?.message || err}`);
  }

  await pause();
  await showMainMenu();
}

async function runDisconnectFlow() {
  console.log("\nStopping Protokol Session...");
  try {
    const snapshot = await state.controller.stop();
    state.isRunning = false;
    state.activeProfile = null;
    console.log(`✅ Session Stopped. Final State: ${snapshot.state}`);
  } catch (err: any) {
    console.log(`\n❌ Failed to stop session cleanly: ${err?.message || err}`);
  }

  await pause();
  await showMainMenu();
}

async function showStatusFlow() {
  console.log("\n--- Real-Time Session Status ---");
  const snap = state.controller.snapshot();
  console.log(JSON.stringify(snap, null, 2));
  await pause();
  await showMainMenu();
}

async function runDiagnostics() {
  console.log("\n--- Running Deep System Diagnostics ---");
  const diag = state.controller.diagnostics();
  console.log(`Schema Version: ${diag.schemaVersion}`);
  console.log(`Collected At: ${diag.collectedAt}`);
  console.log(`Leak Guard Status: ${diag.snapshot.leakStatus}`);
  console.log(`DNS Protection: ${diag.snapshot.dnsStatus.state}`);
  console.log(`Tunnel Connectivity: ${diag.snapshot.tunnelStatus.connected}`);
  
  console.log("\nTelemetry Sample (Last 3 events):");
  const events = diag.telemetry.slice(-3);
  events.forEach(e => console.log(`[${e.level.toUpperCase()}] ${e.message}`));
  
  await pause();
  await showMainMenu();
}

async function pause() {
  await inquirer.prompt([
    {
      type: "input",
      name: "continue",
      message: "Press Enter to continue..."
    }
  ]);
}

process.on("SIGINT", async () => {
  if (state.isRunning) {
    console.log("\nCaught Interrupt. Stopping tunnel...");
    await state.controller.stop();
  }
  process.exit(0);
});

showMainMenu().catch(err => {
  console.error("Fatal UI Error:", err);
  process.exit(1);
});
