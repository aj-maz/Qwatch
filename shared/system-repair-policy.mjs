import { createHash } from "node:crypto";

export { REPAIRABLE_PHASES, repairCheckpointPolicy } from "./checkpoint-repair-policy.mjs";

export function repairFailureSignature({ phase, message, component = "unknown", strategyVersion = "1" }) {
  const normalized = String(message ?? "")
    .replace(/[0-9a-f]{40,64}/gi, "<hash>")
    .replace(/[A-Za-z0-9_-]{20,}/g, "<id>")
    .replace(/\d+/g, "<n>")
    .slice(0, 2_000);
  return createHash("sha256").update(`${strategyVersion}\0${component}\0${phase}\0${normalized}`).digest("hex");
}
