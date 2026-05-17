import { loadNetworkPolicyConfig, NetworkPolicyConfig } from "./networkPolicy";
import { loadPlatformPolicySet, PlatformPolicySet } from "./platformPolicy";
import { BootstrapSources, loadBootstrapSources } from "../bootstrap/bundle";
import { loadProvisioningBundle, ProvisioningBundle } from "../security/provisioningStore";

export interface RuntimeConfigSnapshot {
  readonly policy: NetworkPolicyConfig;
  readonly platformPolicy: PlatformPolicySet;
  readonly bootstrapSources: BootstrapSources;
  readonly provisioningBundle: ProvisioningBundle;
  readonly loadedAt: string;
}

export class RuntimeConfigManager {
  private snapshot: RuntimeConfigSnapshot = {
    policy: loadNetworkPolicyConfig(),
    platformPolicy: loadPlatformPolicySet(),
    bootstrapSources: loadBootstrapSources(),
    provisioningBundle: loadProvisioningBundle(),
    loadedAt: new Date().toISOString()
  };

  getSnapshot(): RuntimeConfigSnapshot {
    return this.snapshot;
  }

  reload(): RuntimeConfigSnapshot {
    this.snapshot = {
      policy: loadNetworkPolicyConfig(),
      platformPolicy: loadPlatformPolicySet(),
      bootstrapSources: loadBootstrapSources(),
      provisioningBundle: loadProvisioningBundle(),
      loadedAt: new Date().toISOString()
    };
    return this.snapshot;
  }
}
