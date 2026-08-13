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
