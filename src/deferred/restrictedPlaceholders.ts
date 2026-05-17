export interface StealthProfile {
  readonly timingJitterMs: [number, number];
  readonly packetPaddingRange: [number, number];
  readonly mimicProtocol: "tls1.3" | "http2" | "none";
}

export interface HandshakeSignature {
  readonly sni?: string;
  readonly alpn: string[];
  readonly paddingBytes: number;
}

export interface ProviderFallbackConfig {
  readonly preferredTransportType: "tcp-probe" | "http-probe";
  readonly fallbackPort: number;
  readonly customHeaders?: Record<string, string>;
}

export interface BootstrapConcealmentOptions {
  readonly dummyResolutions: string[];
  readonly delayBetweenResolutionsMs: [number, number];
}

export async function adaptTransportProfileForObservedNetwork(networkId: string, isMetered: boolean): Promise<StealthProfile> {
  if (networkId.includes("corporate") || networkId.includes("enterprise")) {
    return {
      timingJitterMs: [50, 150],
      packetPaddingRange: [256, 1024],
      mimicProtocol: "tls1.3",
    };
  }

  if (isMetered) {
    return {
      timingJitterMs: [10, 50],
      packetPaddingRange: [0, 64],
      mimicProtocol: "none",
    };
  }

  return {
    timingJitterMs: [20, 100],
    packetPaddingRange: [128, 512],
    mimicProtocol: "http2",
  };
}

export async function modifyHandshakeSignatureForStealth(baseProtocol: string, domain: string): Promise<HandshakeSignature> {
  const paddingBytes = Math.floor(Math.random() * 256) + 64; // 64 to 320 bytes
  if (baseProtocol.startsWith("tls")) {
    return {
      sni: domain,
      alpn: ["h2", "http-1.1"],
      paddingBytes,
    };
  }
  return {
    alpn: ["http-1.1"],
    paddingBytes: 0,
  };
}

export async function tunePacketTimingMaskingProfile(networkId: string): Promise<[number, number]> {
  const profile = await adaptTransportProfileForObservedNetwork(networkId, false);
  return profile.timingJitterMs;
}

export async function tunePacketSizeMaskingProfile(networkId: string): Promise<[number, number]> {
  const profile = await adaptTransportProfileForObservedNetwork(networkId, false);
  return profile.packetPaddingRange;
}

export async function selectOperationalFallbackForSpecificProvider(ispAsn: string | null): Promise<ProviderFallbackConfig> {
  if (ispAsn === "AS15169" || ispAsn === "AS13335") { // Google / Cloudflare
    return {
      preferredTransportType: "http-probe",
      fallbackPort: 443,
      customHeaders: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
    };
  }

  return {
    preferredTransportType: "tcp-probe",
    fallbackPort: 443,
  };
}

export async function concealBootstrapControlPlaneBehavior(): Promise<BootstrapConcealmentOptions> {
  return {
    dummyResolutions: [
      "update.microsoft.com",
      "time.apple.com",
      "pki.goog",
      "digicert.com",
      "cloudflare.com"
    ],
    delayBetweenResolutionsMs: [150, 450],
  };
}

export interface KeepaliveProfile {
  readonly intervalMs: [number, number];
  readonly payloadSizeRange: [number, number];
}

export interface TransportMarkerRotation {
  readonly rotationIntervalMs: number;
  readonly markerPool: string[]; // e.g. SNI values, ALPN combinations
}

export interface BenignTrafficEnvelope {
  readonly burstSizeByteRange: [number, number];
  readonly idleTimeMsRange: [number, number];
  readonly mimicType: "web-browsing" | "video-streaming" | "voip";
}

export async function shapeKeepaliveCadence(networkId: string): Promise<KeepaliveProfile> {
  if (networkId.includes("mobile")) {
    return { intervalMs: [30000, 60000], payloadSizeRange: [16, 64] };
  }
  return { intervalMs: [15000, 45000], payloadSizeRange: [32, 128] };
}

export async function rotateObservableTransportMarkers(): Promise<TransportMarkerRotation> {
  return {
    rotationIntervalMs: 300000, // 5 minutes
    markerPool: ["h2", "http-1.1", "spdy"]
  };
}

export async function emulateBenignTrafficEnvelope(profile: "streaming" | "browsing"): Promise<BenignTrafficEnvelope> {
  if (profile === "streaming") {
    return {
      burstSizeByteRange: [1024 * 500, 1024 * 1500], // 500KB - 1.5MB chunks
      idleTimeMsRange: [2000, 5000], // 2-5s between chunks
      mimicType: "video-streaming"
    };
  }
  
  return {
    burstSizeByteRange: [1024 * 10, 1024 * 250], // 10KB - 250KB for typical page load
    idleTimeMsRange: [5000, 30000], // user reading time
    mimicType: "web-browsing"
  };
}
