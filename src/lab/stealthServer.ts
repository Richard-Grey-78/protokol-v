import { WebSocketServer, WebSocket } from "ws";
import * as http from "http";
import * as net from "node:net";
import { SecureChannelServer } from "../transport/secureChannel";
import { ProvisioningStore } from "../security/provisioningStore";

export interface StealthServerOptions {
  port: number;
}

export class StealthServer {
  private wss: WebSocketServer | null = null;
  private server: http.Server | null = null;
  private readonly provisioning = new ProvisioningStore();
  public connectionCount = 0;
  public pingCount = 0;
  public dpiLeaksDetected = 0;

  constructor(private readonly options: StealthServerOptions) {}

  async start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => {
        // Fallback for non-Websocket traffic (mimic normal webserver)
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body>Stealth Server Active</body></html>");
      });

      this.wss = new WebSocketServer({
        server: this.server,
        handleProtocols: (protocols) => {
          // Always accept the first protocol the client proposes as part of stealth mimicry
          return protocols.size > 0 ? Array.from(protocols)[0] : false;
        }
      });

      this.wss.on("connection", (ws: WebSocket, req: http.IncomingMessage) => {
        // Basic Stealth Validation
        const alpn = req.headers["sec-websocket-protocol"];
        const pad = req.headers["x-pad"];
        
        if (!alpn || !alpn.includes("h2")) {
          // If stealth headers are missing, we could drop the connection. 
          // For testing, we just log.
          console.warn("[StealthServer] Warning: Missing or invalid ALPN header:", alpn);
        }

        if (pad) {
          // Validate padding is base64 (loose validation for mockup)
          const decoded = Buffer.from(pad as string, "base64");
          if (decoded.length === 0) {
            console.warn("[StealthServer] Warning: Invalid X-Pad");
          }
        }

        this.connectionCount++;
        // console.log(`[StealthServer] Connection established. Total: ${this.connectionCount}`);
        const channel = new SecureChannelServer((keyId) => this.provisioning.resolveServerSecret(keyId, "ws-stealth"));

        ws.on("pong", (data: Buffer) => {
            // Wait, client sends ping, so we receive "ping" event, not pong
        });

        ws.on("ping", (data: Buffer) => {
          // The client sends masked keepalive pings with padding buffer
          this.pingCount++;
          // console.log(`[StealthServer] Received padded PING, size: ${data.length} bytes`);
        });

        let targetSocket: net.Socket | null = null;

        ws.on("message", (message: Buffer | string, isBinary: boolean) => {
          if (!isBinary || !Buffer.isBuffer(message)) {
            return ws.close(); // We only expect obfuscated binary frames now
          }

          // [DPI Sniffer Module] Scan the RAW WIRE DATA before decryption
          const rawString = message.toString("utf8");
          if (rawString.includes("HTTP/1.1") || rawString.includes("Host:") || rawString.includes("GET ")) {
            console.error("[StealthServer-DPI] 🔴 DPI SNIFFER TRIGGERED: Plaintext HTTP signatures found on the wire!");
            this.dpiLeaksDetected++;
          }

          if (!targetSocket) {
            try {
              const init = channel.acceptClientInit(message);
              targetSocket = net.connect(init.port, init.host);

              targetSocket.once("connect", () => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(channel.createServerAck(`${init.host}:${init.port}`));
                }
              });
              targetSocket.on("data", (tcpData) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(channel.getCodec().sealOutbound(tcpData));
                }
              });
              targetSocket.on("close", () => ws.close());
              targetSocket.on("error", () => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(channel.getCodec().sealError("Upstream TCP connection failed."));
                }
                ws.close();
              });
            } catch {
              ws.close();
            }
          } else {
            try {
              if (!targetSocket.destroyed) {
                targetSocket.write(channel.getCodec().openInbound(message));
              }
            } catch {
              ws.close();
            }
          }
        });

        ws.on("close", () => {
          this.connectionCount--;
          if (targetSocket && !targetSocket.destroyed) {
             targetSocket.destroy();
             targetSocket = null;
          }
        });
      });

      this.server.listen(this.options.port, "0.0.0.0", () => {
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.wss) {
        // Close all clients
        for (const client of this.wss.clients) {
          client.terminate();
        }
        this.wss.close();
      }
      if (this.server) {
        this.server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      } else {
        resolve();
      }
    });
  }
}
