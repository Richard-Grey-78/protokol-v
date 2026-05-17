import {
  BootstrapBundle,
  BootstrapSources,
  loadBootstrapSources,
  loadBootstrapBundleFromSources,
  materializeBootstrapConfig,
  removeMaterializedBootstrapConfig
} from "./bundle";
import { BootstrapContext, BootstrapStatus } from "../shared/types";

import { concealBootstrapControlPlaneBehavior, selectOperationalFallbackForSpecificProvider } from "../deferred/restrictedPlaceholders";
import dns from "node:dns/promises";

async function resolveWithTimeout(hostname: string, timeoutMs: number): Promise<void> {
  await Promise.race([
    dns.resolve(hostname).then(() => undefined).catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}

export class BootstrapManager {
  private activeConfigRef: string | null = null;
  private activeBundle: BootstrapBundle | null = null;
  private activeSources: BootstrapSources | null = null;

  async prepare(context: BootstrapContext): Promise<BootstrapStatus> {
    if (!context.networkProfile.networkId) {
      return { ready: false, reason: "Missing network profile." };
    }

    try {
      // Hardening: Conceal bootstrap behavior before connecting
      const concealment = await concealBootstrapControlPlaneBehavior();
      for (const dummy of concealment.dummyResolutions) {
        await resolveWithTimeout(dummy, 1200);
        const [minDelay, maxDelay] = concealment.delayBetweenResolutionsMs;
        const delay = Math.floor(Math.random() * (maxDelay - minDelay + 1)) + minDelay;
        await new Promise(resolve => setTimeout(resolve, delay));
      }

      this.activeSources = loadBootstrapSources();
      const bundle = await loadBootstrapBundleFromSources();
      const configRef = materializeBootstrapConfig(bundle, context);
      
      // Select provider specific operational fallback just in case
      // In a real application, we would retrieve ISP ASN dynamically. 
      // Using null defaults to generic fallback parameters.
      const fallbackRules = await selectOperationalFallbackForSpecificProvider(null);
      // Currently, fallbackRules is just pre-calculated for telemetry/logging
      // or to inject into the configRef file in future implementations.
      
      this.activeBundle = bundle;
      this.activeConfigRef = configRef;

      return {
        ready: true,
        configRef,
        bundleId: bundle.bundleId
      };
    } catch (error: unknown) {
      return {
        ready: false,
        reason: `Bootstrap preparation failed: ${String(error)}`
      };
    }
  }

  async reset(): Promise<void> {
    if (this.activeConfigRef) {
      removeMaterializedBootstrapConfig(this.activeConfigRef);
    }

    this.activeConfigRef = null;
    this.activeBundle = null;
    this.activeSources = null;
  }

  getActiveBundle(): BootstrapBundle | null {
    return this.activeBundle;
  }

  reloadSources(): BootstrapSources {
    this.activeSources = loadBootstrapSources();
    return this.activeSources;
  }

  canReloadSources(): boolean {
    return true;
  }
}
