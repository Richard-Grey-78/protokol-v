import { PolicyDecision, PolicyInput } from "../shared/types";

export class PolicyEngine {
  decide(input: PolicyInput): PolicyDecision {
    if (input.leakStatus === "LEAK_CONFIRMED" || input.leakStatus === "POLICY_VIOLATION") {
      return "BLOCK_UNTIL_SAFE";
    }

    if (input.dnsStatus.state === "UNSAFE") {
      return "BLOCK_UNTIL_SAFE";
    }

    if (!input.bootstrapStatus.ready) {
      return "RETRY_SAFE";
    }

    if (!input.tunnelStatus.connected && input.dnsStatus.state === "SAFE") {
      return "ALLOW";
    }

    if (input.dnsStatus.state === "DEGRADED" || input.tunnelStatus.health === "DEGRADED") {
      return "DEGRADE_LIMITED";
    }

    return "ALLOW";
  }
}
