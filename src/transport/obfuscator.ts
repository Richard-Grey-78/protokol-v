export class StreamObfuscator {
  private key: Buffer;
  private offset: number = 0;

  constructor(secretKey: string) {
    this.key = Buffer.from(secretKey, "utf8");
    if (this.key.length === 0) {
      throw new Error("Secret key cannot be empty");
    }
  }

  process(data: Buffer): Buffer {
    const obf = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) {
      obf[i] = data[i] ^ this.key[this.offset % this.key.length];
      this.offset = (this.offset + 1) % this.key.length;
    }
    return obf;
  }
}
