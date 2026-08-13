import { createHash } from "node:crypto";

export const REPAIRABLE_PHASES = Object.freeze(["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"]);

export function repairCheckpointPolicy(fromPhase) {
  const index = REPAIRABLE_PHASES.indexOf(fromPhase);
  if (index < 0) throw new Error(`Unknown repair phase: ${fromPhase}`);
  return {
    fromPhase,
    retainedPhases: REPAIRABLE_PHASES.slice(0, index),
    invalidatedPhases: REPAIRABLE_PHASES.slice(index),
    progress: Math.round((index / REPAIRABLE_PHASES.length) * 100),
  };
}

export function repairFailureSignature({ phase, message, component = "unknown" }) {
  const normalized = String(message ?? "")
    .replace(/[0-9a-f]{40,64}/gi, "<hash>")
    .replace(/[A-Za-z0-9_-]{20,}/g, "<id>")
    .replace(/\d+/g, "<n>")
    .slice(0, 2_000);
  return createHash("sha256").update(`${component}\0${phase}\0${normalized}`).digest("hex");
}
