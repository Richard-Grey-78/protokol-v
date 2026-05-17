import { readFileSync } from "node:fs";
import WebSocket from "ws";
import { TunnelStatus } from "../shared/types";
import {
  tunePacketTimingMaskingProfile,
  modifyHandshakeSignatureForStealth,
  shapeKeepaliveCadence,
} from "../deferred/restrictedPlaceholders";
import { TransportAdapter } from "./adapter";
import { LocalSocksServer } from "./localSocksServer";
import {
  SecureChannelClient,
  SecureSessionCodec
} from "./secureChannel";
import { ProvisioningStore } from "../security/provisioningStore";

interface MaterializedWsConfig {
  readonly sessionId: string;
  readonly networkId: string;
  readonly bundle: {
    readonly transport: {
      readonly type: "ws-stealth";
      readonly url: string;
      readonly connectTimeoutMs: number;
    };
  };
}

export class WsStealthTransportAdapter implements TransportAdapter {
  private networkId: string | null = null;
  private config: MaterializedWsConfig["bundle"]["transport"] | null = null;
  private socksServer: LocalSocksServer | null = null;
  private activeTunnels = new Set<WebSocket>();
  private keepaliveTimer: NodeJS.Timeout | null = null;
  private readonly provisioning = new ProvisioningStore();

  async init(configRef: string): Promise<void> {
    const raw = readFileSync(configRef, "utf8");
    const parsed = JSON.parse(raw) as MaterializedWsConfig;

    if (parsed.bundle.transport.type !== "ws-stealth") {
      throw new Error("WsStealthTransportAdapter received a non-ws config.");
    }

    this.networkId = parsed.networkId;
    this.config = parsed.bundle.transport;
  }

  async connect(): Promise<TunnelStatus> {
    if (!this.config || !this.networkId) {
      return { connected: false, health: "DOWN", reason: "WS Stealth adapter not initialized" };
    }

    const { url, connectTimeoutMs } = this.config;
    const networkId = this.networkId;
    const endpoint = new URL(url);
    const sharedSecret = this.provisioning.resolveClientSecret(endpoint.hostname, "ws-stealth");

    return new Promise<TunnelStatus>(async (resolve) => {
      let settled = false;

      const finish = async (status: TunnelStatus) => {
        if (settled) return;
        settled = true;
        if (!status.connected && this.socksServer) {
          await this.socksServer.stop();
          this.socksServer = null;
        }
        resolve(status);
      };

      try {
        // Pre-flight jitter simulating human timing
        const [minDt, maxDt] = await tunePacketTimingMaskingProfile(networkId);
        const preConnectDelay = Math.floor(Math.random() * (maxDt - minDt)) + minDt;
        await new Promise(r => setTimeout(r, preConnectDelay));

        // Obfuscate standard WebSocket headers with mimic ALPN
        const handshake = await modifyHandshakeSignatureForStealth("tls1.3", new URL(url).hostname);
        
        const options: WebSocket.ClientOptions = {
          handshakeTimeout: connectTimeoutMs,
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
            "X-Pad": Buffer.alloc(handshake.paddingBytes, 0).toString("base64")
          }
        };

        this.socksServer = new LocalSocksServer(async (host, port, socket) => {
          // Open tunnel to StealthServer per socket
          // Pause socket immediately to buffer incoming TCP payloads
          socket.pause();

          const ws = new WebSocket(url, handshake.alpn, options);
          this.activeTunnels.add(ws);
          const channel = new SecureChannelClient(sharedSecret);

          return new Promise<{ readonly approved: boolean; readonly reason?: string }>((resolveRequest) => {
            let resolved = false;
            let sessionCodec: SecureSessionCodec | null = null;
            let sessionReady = false;

            const settle = (approved: boolean, reason?: string): void => {
              if (resolved) {
                return;
              }

              resolved = true;
              if (!approved) {
                socket.destroy();
              }
              resolveRequest({ approved, reason });
            };

            socket.on("data", (data) => {
              if (sessionReady && sessionCodec && ws.readyState === WebSocket.OPEN) {
                ws.send(sessionCodec.sealOutbound(data));
              }
            });

            ws.on("open", () => {
              ws.send(channel.createInitFrame(host, port));
            });

            ws.on("message", (data: Buffer, isBinary: boolean) => {
              if (!isBinary || !Buffer.isBuffer(data)) {
                settle(false, "Non-binary response received from secure tunnel.");
                ws.close();
                return;
              }

              try {
                if (!sessionReady) {
                  const accepted = channel.acceptServerAck(data);
                  sessionCodec = accepted.codec;
                  sessionReady = true;
                  socket.resume();
                  settle(true, accepted.ready.sessionId);
                  return;
                }

                if (!sessionCodec) {
                  throw new Error("Secure session codec is unavailable.");
                }

                socket.write(sessionCodec.openInbound(data));
              } catch (error: unknown) {
                settle(false, String(error));
                ws.close();
              }
            });

            ws.on("close", () => {
              socket.destroy();
              this.activeTunnels.delete(ws);
              if (!sessionReady) {
                settle(false, "Secure tunnel closed before session establishment.");
              }
            });

            ws.on("error", (error) => {
              if (!sessionReady) {
                settle(false, error.message);
              }
              socket.destroy();
            });

            socket.on("close", () => ws.close());
            socket.on("error", () => ws.close());
          });
        });

        await this.socksServer.start(1080);
        
        // Setup shared Keepalive ping timer across all active tunnels
        this.startMaskedKeepalive(networkId);
        
        finish({ connected: true, health: "UP", reason: `WS Stealth via SOCKS5 running on 127.0.0.1:1080 -> ${url}` });
      } catch (err) {
        finish({ connected: false, health: "DOWN", reason: `WS Stealth initialization failed: ${String(err)}` });
      }
    });
  }

  private async startMaskedKeepalive(networkId: string) {
    this.stopKeepalive();
    
    const profile = await shapeKeepaliveCadence(networkId);
    
    const scheduleNext = () => {
      if (!this.socksServer) return;

      const [minInterval, maxInterval] = profile.intervalMs;
      const nextDelay = Math.floor(Math.random() * (maxInterval - minInterval)) + minInterval;

      this.keepaliveTimer = setTimeout(async () => {
        const [minPad, maxPad] = profile.payloadSizeRange;
        const padSize = Math.floor(Math.random() * (maxPad - minPad)) + minPad;
        
        // Send a benign ping with masked random payload across all tunnels
        for (const ws of this.activeTunnels) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.ping(Buffer.alloc(padSize, 0x00));
          }
        }
        scheduleNext();
      }, nextDelay);
    };

    scheduleNext();
  }

  private stopKeepalive() {
    if (this.keepaliveTimer) {
      clearTimeout(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  async probe(): Promise<TunnelStatus> {
    if (this.socksServer && this.activeTunnels.size > 0) {
      return { connected: true, health: "UP", reason: `WS Stealth active with ${this.activeTunnels.size} open tunnels.` };
    } else if (this.socksServer) {
        return { connected: true, health: "UP", reason: "Idle (SOCKS5 listening)." };
    }
    return { connected: false, health: "DOWN", reason: "WS Stealth SOCKS5 closed." };
  }

  async suspend(): Promise<void> {
    this.stopKeepalive();
    for (const ws of this.activeTunnels) {
        if (ws.readyState === WebSocket.OPEN) ws.close();
    }
    this.activeTunnels.clear();
    
    if (this.socksServer) {
        await this.socksServer.stop();
        this.socksServer = null;
    }
  }

  async resume(): Promise<TunnelStatus> {
    return this.connect();
  }

  async shutdown(): Promise<void> {
    await this.suspend();
    this.config = null;
  }
}
