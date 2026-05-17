import * as net from "node:net";

export class LocalSocksServer {
  private server: net.Server | null = null;
  public port = 1080;

  constructor(
    private readonly onConnectionRequest: (
      host: string,
      port: number,
      clientSocket: net.Socket
    ) => Promise<{ readonly approved: boolean; readonly reason?: string }>
  ) {}

  async start(port = 1080): Promise<void> {
    this.port = port;
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        this.handleSocksConnection(socket);
      });

      this.server.on("error", (err) => {
        reject(err);
      });

      this.server.listen(port, "127.0.0.1", () => {
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => resolve());
      } else {
        resolve();
      }
    });
  }

  private handleSocksConnection(socket: net.Socket) {
    socket.once("data", (data) => {
      if (data[0] !== 0x05) {
        socket.destroy();
        return;
      }
      // Reply with No Authentication Required
      socket.write(Buffer.from([0x05, 0x00]));
      
      socket.once("data", async (reqData) => {
        // Parse connect request
        if (reqData.length < 10 || reqData[0] !== 0x05 || reqData[1] !== 0x01) {
          socket.destroy();
          return;
        }

        const atyp = reqData[3];
        let host = "";
        let portOffset = 0;

        if (atyp === 0x01) {
          // IPv4
          host = `${reqData[4]}.${reqData[5]}.${reqData[6]}.${reqData[7]}`;
          portOffset = 8;
        } else if (atyp === 0x03) {
          // Domain
          const len = reqData[4];
          host = reqData.subarray(5, 5 + len).toString("utf8");
          portOffset = 5 + len;
        } else if (atyp === 0x04) {
          // IPv6
          socket.write(Buffer.from([0x05, 0x08, 0x00, 0x01, 0,0,0,0, 0,0])); // Address type not supported
          socket.destroy();
          return;
        } else {
          socket.destroy();
          return;
        }

        const port = reqData.readUInt16BE(portOffset);

        try {
          const result = await this.onConnectionRequest(host, port, socket);
          if (!result.approved) {
            socket.write(Buffer.from([0x05, 0x01, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            socket.destroy();
            return;
          }

          // Tell client connection is successful only after the upstream tunnel is actually ready.
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        } catch {
          socket.write(Buffer.from([0x05, 0x01, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          socket.destroy();
        }
      });
    });

    socket.on("error", (err) => {
      // Ignore client drops
    });
  }
}
