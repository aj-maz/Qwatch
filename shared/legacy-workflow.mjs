export const LEGACY_BOOTSTRAP_PHASES = ["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"];

export const LEGACY_BOOTSTRAP_WORKFLOW = Object.freeze({
  schemaVersion: "qwatch-workflow-definition-v1",
  id: "qwatch.workflow.legacy-bootstrap",
  version: "1",
  execution: { order: "sequential", mainPhaseFailure: "fail_run", completedAndSkippedAreTerminal: true },
  steps: [
    {
      key: "intake", ordinal: 1, capabilityVersion: "qwatch.phase.intake@1", dependsOn: [],
      inputs: ["run.evidenceSourceSnapshot", "repositories.urlRoleWorkspaceAndInheritedPins", "qwatch.repository.runner-stack@1", "qwatch.agent.legacy-structured-worker@1"],
      outputs: ["repo-profile-v2", "repository.fullCommitPins", "run.chainIds", "run.warnings"],
      limits: { repositories: 50, bytesPerRepository: 524288000, filesPerRepository: 25000 },
      skipGate: null, checkpoint: { terminalStates: ["completed"], requiredOutputs: ["repo-profile-v2"] },
    },
    {
      key: "graph", ordinal: 2, capabilityVersion: "qwatch.phase.graph@1", dependsOn: ["intake"],
      inputs: ["repositories.pinned", "repo-profile-v2", "qwatch.repository.compile@1", "qwatch.repository.fact-extract@1", "qwatch.schema.graph@1"],
      outputs: ["knowledge-graph-deterministic.json", "graph.jobs/*", "knowledge-graph.json", "graph.snapshot.deterministic", "graph.snapshot.enriched?"],
      limits: { semanticConcurrency: 2 }, skipGate: null,
      failurePolicy: { semanticJob: "open_uncertainty", enrichedPublication: "retain_deterministic_with_warning" },
      checkpoint: { terminalStates: ["completed"], requiredOutputs: ["knowledge-graph-deterministic.json", "knowledge-graph.json"] },
    },
    {
      key: "extraction", ordinal: 3, capabilityVersion: "qwatch.phase.extraction@1", dependsOn: ["graph"],
      inputs: ["repositories.pinned", "deterministic.addressClaims", "qwatch.agent.legacy-structured-worker@1"],
      outputs: ["address-candidates-v1", "executionPlan.validated"],
      limits: { publicRpcCandidatesPerChain: 3 }, skipGate: null,
      routeGate: { zeroCandidates: { resolution: "skip", matching: "skip", facts: "skip", interpretation: "skip" }, anyCandidate: { resolution: "run", matching: "run", facts: "run", interpretation: "plan" }, alwaysRun: ["graph", "assembly"] },
      checkpoint: { terminalStates: ["completed"], requiredOutputs: ["address-candidates-v1", "executionPlan.validated"] },
    },
    {
      key: "resolution", ordinal: 4, capabilityVersion: "qwatch.phase.resolution@1", dependsOn: ["extraction"],
      inputs: ["address-candidates-v1", "executionPlan.validated", "resources.daoScopedRpc"], outputs: ["onchain-resolution-v1", "chain.observedBlockBindings"],
      limits: { candidateConcurrency: 12, timelockChunkBlocks: 100000, timelockLogs: 25000 },
      skipGate: { expression: "executionPlan.decisions.resolution == 'skip'", publish: "empty onchain-resolution-v1 with reason" },
      checkpoint: { terminalStates: ["completed", "skipped"], requiredOutputs: ["onchain-resolution-v1"] },
    },
    {
      key: "matching", ordinal: 5, capabilityVersion: "qwatch.phase.matching@1", dependsOn: ["resolution"],
      inputs: ["onchain-resolution-v1", "executionPlan.validated", "repo-profile-v2", "qwatch.repository.compile@1"], outputs: ["bytecode-matches-v1", "compiledArtifact.objects"],
      limits: { contractConcurrency: 6, compilerVariants: 3 },
      skipGate: { expression: "executionPlan.decisions.matching == 'skip' || codeBearingContracts == 0", publish: "bytecode-only/no-source bytecode-matches-v1 with reason" },
      checkpoint: { terminalStates: ["completed", "skipped"], requiredOutputs: ["bytecode-matches-v1"] },
    },
    {
      key: "facts", ordinal: 6, capabilityVersion: "qwatch.phase.facts@1", dependsOn: ["matching"],
      inputs: ["bytecode-matches-v1", "onchain-resolution-v1", "matchedRepositoryArtifacts"], outputs: ["dao-facts-v1"],
      skipGate: { expression: "executionPlan.decisions.facts == 'skip' || matching.skipped", publish: "empty dao-facts-v1 with reason" },
      checkpoint: { terminalStates: ["completed", "skipped"], requiredOutputs: ["dao-facts-v1"] },
    },
    {
      key: "interpretation", ordinal: 7, capabilityVersion: "qwatch.phase.interpretation@1", dependsOn: ["facts"],
      inputs: ["dao-facts-v1", "semanticEvidence.bounded", "qwatch.agent.legacy-structured-worker@1"], outputs: ["annotations.json"],
      skipGate: { expression: "executionPlan.decisions.interpretation == 'skip' || facts.skipped", publish: "empty annotations with reason" },
      validation: ["existing IDs only", "confidence 0..1", "nonempty basis", "valid monitoring fact references"],
      checkpoint: { terminalStates: ["completed", "skipped"], requiredOutputs: ["annotations.json"] },
    },
    {
      key: "assembly", ordinal: 8, capabilityVersion: "qwatch.phase.assembly@1", dependsOn: ["interpretation"],
      inputs: ["allPhaseOutputs", "previousCompatibleManifest?", "activeGraphSnapshot"], outputs: ["manifest.json", "manifest-diff.json", "report.md", "manifest-1.3.0", "run.completedEvent"],
      skipGate: null, promotion: "revision monotonic and atomic", checkpoint: { terminalStates: ["completed"], requiredOutputs: ["manifest.json", "manifest-diff.json", "report.md"] },
    },
  ],
});

export function validateLegacyBootstrapWorkflow(workflow = LEGACY_BOOTSTRAP_WORKFLOW) {
  if (workflow.id !== "qwatch.workflow.legacy-bootstrap" || workflow.version !== "1") throw new Error("Invalid legacy workflow identity");
  if (!Array.isArray(workflow.steps) || workflow.steps.length !== 8) throw new Error("Legacy workflow must contain exactly eight steps");
  const keys = workflow.steps.map((step) => step.key);
  if (JSON.stringify(keys) !== JSON.stringify(LEGACY_BOOTSTRAP_PHASES)) throw new Error("Legacy workflow phase order mismatch");
  for (const [index, step] of workflow.steps.entries()) {
    if (step.ordinal !== index + 1) throw new Error(`Invalid legacy workflow ordinal: ${step.key}`);
    const expectedDependencies = index === 0 ? [] : [workflow.steps[index - 1].key];
    if (JSON.stringify(step.dependsOn) !== JSON.stringify(expectedDependencies)) throw new Error(`Invalid legacy workflow dependency: ${step.key}`);
    if (!Array.isArray(step.inputs) || !step.inputs.length || !Array.isArray(step.outputs) || !step.outputs.length) throw new Error(`Legacy workflow step lacks typed inputs/outputs: ${step.key}`);
    if (!step.checkpoint?.terminalStates?.length || !step.checkpoint?.requiredOutputs?.length) throw new Error(`Legacy workflow step lacks immutable checkpoint rules: ${step.key}`);
  }
  for (const key of ["resolution", "matching", "facts", "interpretation"]) if (!workflow.steps.find((step) => step.key === key)?.skipGate) throw new Error(`Legacy workflow skip gate is missing: ${key}`);
  for (const key of ["intake", "graph", "extraction", "assembly"]) if (workflow.steps.find((step) => step.key === key)?.skipGate) throw new Error(`Always-run legacy step cannot have a skip gate: ${key}`);
  return workflow;
}
