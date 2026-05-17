import { StealthServer } from "./lab/stealthServer";

const PORT = parseInt(process.env.PORT || "19999", 10);

async function main() {
  console.log("=========================================");
  console.log("🚀 PROTOKOL_V - Stealth Backend Server");
  console.log("=========================================\n");
  
  const server = new StealthServer({ port: PORT });
  
  await server.start();
  console.log(`[+] Stealth Server is listening on ws://0.0.0.0:${PORT}`);
  console.log("[+] DPI Evasion active. Waiting for Obfuscated WS connections...");
  
  // Keep alive
  process.on("SIGINT", async () => {
    console.log("\n[-] Shutting down Stealth Server...");
    await server.stop();
    process.exit(0);
  });
}

main().catch(err => {
  console.error("Fatal Server Error:", err);
  process.exit(1);
});
