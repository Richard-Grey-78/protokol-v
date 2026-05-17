import { readFileSync } from "node:fs";
import net from "node:net";
import { TunnelStatus } from "../shared/types";
import {
  tunePacketTimingMaskingProfile,
  tunePacketSizeMaskingProfile,
  modifyHandshakeSignatureForStealth,
} from "../deferred/restrictedPlaceholders";
import { SingBoxTransportAdapter } from "./singBoxAdapter";
import { WsStealthTransportAdapter } from "./wsStealthAdapter";

interface MaterializedTransportConfig {
  readonly sessionId: string;
  readonly networkId: string;
  readonly bundle: {
    readonly transport:
      | {
          readonly type: "tcp-probe";
          readonly host: string;
          readonly port: number;
          readonly connectTimeoutMs: number;
        }
      | {
          readonly type: "http-probe";
          readonly url: string;
          readonly method: "GET" | "HEAD";
          readonly timeoutMs: number;
        }
      | {
          readonly type: "ws-stealth";
          readonly url: string;
          readonly connectTimeoutMs: number;
        }
      | {
          readonly type: "sing-box";
          readonly binaryPath?: string;
          readonly localSocksHost?: string;
          readonly localSocksPort?: number;
          readonly startupTimeoutMs?: number;
          readonly healthcheckUrl?: string;
          readonly config: Record<string, unknown>;
        };
  };
}

export interface TransportAdapter {
  init(configRef: string): Promise<void>;
  connect(): Promise<TunnelStatus>;
  probe(): Promise<TunnelStatus>;
  suspend(): Promise<void>;
  resume(): Promise<TunnelStatus>;
  shutdown(): Promise<void>;
}

class HttpProbeTransportAdapter implements TransportAdapter {
  private networkId: string | null = null;
  private config:
    | {
        readonly url: string;
        readonly method: "GET" | "HEAD";
        readonly timeoutMs: number;
      }
    | null = null;

  async init(configRef: string): Promise<void> {
    const raw = readFileSync(configRef, "utf8");
    const parsed = JSON.parse(raw) as MaterializedTransportConfig;

    if (parsed.bundle.transport.type !== "http-probe") {
      throw new Error("HttpProbeTransportAdapter received a non-http config.");
    }

    this.networkId = parsed.networkId;
    this.config = parsed.bundle.transport;
  }

  async connect(): Promise<TunnelStatus> {
    if (!this.config || !this.networkId) {
      return {
        connected: false,
        health: "DOWN",
        reason: "HTTP probe adapter has not been initialized."
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const [minJitter, maxJitter] = await tunePacketTimingMaskingProfile(this.networkId);
      const jitterMs = Math.floor(Math.random() * (maxJitter - minJitter + 1)) + minJitter;
      await new Promise(resolve => setTimeout(resolve, jitterMs));

      const handshake = await modifyHandshakeSignatureForStealth("http", new URL(this.config.url).hostname);
      const headers: Record<string, string> = {
        "X-Stealth-Alpn": handshake.alpn.join(","),
        "X-Padding": Buffer.alloc(handshake.paddingBytes, "0").toString("base64")
      };

      const response = await fetch(this.config.url, {
        method: this.config.method,
        headers,
        signal: controller.signal
      });

      return {
        connected: response.ok,
        health: response.ok ? "UP" : "DOWN",
        reason: `HTTP probe returned status ${response.status} for ${this.config.url}`
      };
    } catch (error: unknown) {
      return {
        connected: false,
        health: "DOWN",
        reason: `HTTP probe failed for ${this.config.url}: ${String(error)}`
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async probe(): Promise<TunnelStatus> {
    return this.connect();
  }

  async suspend(): Promise<void> {}

  async resume(): Promise<TunnelStatus> {
    return this.connect();
  }

  async shutdown(): Promise<void> {
    this.config = null;
    this.networkId = null;
  }
}

export class TcpProbeTransportAdapter implements TransportAdapter {
  private networkId: string | null = null;
  private config:
    | {
        readonly host: string;
        readonly port: number;
        readonly connectTimeoutMs: number;
      }
    | null = null;
  private socket: net.Socket | null = null;

  async init(configRef: string): Promise<void> {
    const raw = readFileSync(configRef, "utf8");
    const parsed = JSON.parse(raw) as MaterializedTransportConfig;

    if (parsed.bundle.transport.type !== "tcp-probe") {
      throw new Error("TcpProbeTransportAdapter received a non-tcp config.");
    }

    this.networkId = parsed.networkId;
    this.config = parsed.bundle.transport;
  }

  async connect(): Promise<TunnelStatus> {
    if (!this.config || !this.networkId) {
      return {
        connected: false,
        health: "DOWN",
        reason: "Transport adapter has not been initialized."
      };
    }

    const { host, port, connectTimeoutMs } = this.config;

    const status = await new Promise<TunnelStatus>((resolve) => {
      const socket = new net.Socket();
      let settled = false;

      const finish = (status: TunnelStatus): void => {
        if (settled) {
          return;
        }

        settled = true;
        if (!status.connected) {
          socket.destroy();
          this.socket = null;
        } else {
          this.socket = socket;
        }
        resolve(status);
      };

      socket.setTimeout(connectTimeoutMs);
      socket.once("connect", () => {
        finish({
          connected: true,
          health: "UP",
          reason: `TCP probe connected to ${host}:${port}`
        });
      });
      socket.once("timeout", () => {
        finish({
          connected: false,
          health: "DOWN",
          reason: `TCP probe timed out for ${host}:${port}`
        });
      });
      socket.once("error", (error: Error) => {
        finish({
          connected: false,
          health: "DOWN",
          reason: `TCP probe failed for ${host}:${port}: ${error.message}`
        });
      });

      socket.connect(port, host);
    });
    
    // Apply jitter masks post-connection
    if (status.connected && this.socket && this.networkId) {
      const [minJitter, maxJitter] = await tunePacketTimingMaskingProfile(this.networkId);
      const jitterMs = Math.floor(Math.random() * (maxJitter - minJitter + 1)) + minJitter;
      await new Promise(resolve => setTimeout(resolve, jitterMs));
      
      const [minPad, maxPad] = await tunePacketSizeMaskingProfile(this.networkId);
      const padding = Math.floor(Math.random() * (maxPad - minPad + 1)) + minPad;
      if (padding > 0) {
        // Dummy write for stealth padding
        this.socket.write(Buffer.alloc(padding, 0x00));
      }
    }
    
    return status;
  }

  async probe(): Promise<TunnelStatus> {
    if (this.socket && !this.socket.destroyed) {
      return {
        connected: true,
        health: "UP",
        reason: "TCP probe socket is active."
      };
    }

    return {
      connected: false,
      health: "DOWN",
      reason: "TCP probe socket is not active."
    };
  }

  async suspend(): Promise<void> {
    if (this.socket && !this.socket.destroyed) {
      this.socket.end();
    }
  }

  async resume(): Promise<TunnelStatus> {
    return this.connect();
  }

  async shutdown(): Promise<void> {
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }

    this.socket = null;
    this.config = null;
  }
}

export class NullTransportAdapter implements TransportAdapter {
  async init(_configRef: string): Promise<void> {
    // No-op adapter for skeleton wiring.
  }

  async connect(): Promise<TunnelStatus> {
    return {
      connected: false,
      health: "DOWN",
      reason: "Null adapter cannot establish a real tunnel."
    };
  }

  async probe(): Promise<TunnelStatus> {
    return {
      connected: false,
      health: "DOWN",
      reason: "Null adapter cannot probe a tunnel."
    };
  }

  async suspend(): Promise<void> {
    // No-op adapter for skeleton wiring.
  }

  async resume(): Promise<TunnelStatus> {
    return {
      connected: false,
      health: "DOWN",
      reason: "Null adapter cannot resume a tunnel."
    };
  }

  async shutdown(): Promise<void> {
    // No-op adapter for skeleton wiring.
  }
}

export class ConfigDrivenTransportAdapter implements TransportAdapter {
  private activeAdapter: TransportAdapter | null = null;

  async init(configRef: string): Promise<void> {
    const raw = readFileSync(configRef, "utf8");
    const parsed = JSON.parse(raw) as MaterializedTransportConfig;
    const transport = parsed.bundle.transport;

    if (transport.type === "tcp-probe") {
      this.activeAdapter = new TcpProbeTransportAdapter();
    } else if (transport.type === "http-probe") {
      this.activeAdapter = new HttpProbeTransportAdapter();
    } else if (transport.type === "ws-stealth") {
      this.activeAdapter = new WsStealthTransportAdapter();
    } else if (transport.type === "sing-box") {
      this.activeAdapter = new SingBoxTransportAdapter();
    } else {
      throw new Error(`Unsupported transport type: ${String((transport as { type?: unknown }).type)}`);
    }

    await this.activeAdapter.init(configRef);
  }

  async connect(): Promise<TunnelStatus> {
    return this.requireAdapter().connect();
  }

  async probe(): Promise<TunnelStatus> {
    return this.requireAdapter().probe();
  }

  async suspend(): Promise<void> {
    await this.requireAdapter().suspend();
  }

  async resume(): Promise<TunnelStatus> {
    return this.requireAdapter().resume();
  }

  async shutdown(): Promise<void> {
    if (this.activeAdapter) {
      await this.activeAdapter.shutdown();
    }

    this.activeAdapter = null;
  }

  private requireAdapter(): TransportAdapter {
    if (!this.activeAdapter) {
      throw new Error("Config-driven transport adapter has not been initialized.");
    }

    return this.activeAdapter;
  }
}
