import { sha256 } from "./lib.mjs";

export const GRAPH_SCHEMA_VERSION = "qwatch-knowledge-graph-v1";
export const GRAPH_ENRICHMENT_SCHEMA_VERSION = "qwatch-graph-enrichment-v1";

const NODE_KINDS = new Set([
  "protocol",
  "repository",
  "source_file",
  "package",
  "contract",
  "function",
  "role",
  "actor",
  "asset",
  "mechanism",
  "governance_process",
  "risk",
  "finding",
  "external_system",
]);

function boundedText(value, maxLength) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : undefined;
}

function evidence(kind, ref, basis, extra = {}) {
  return { kind, ref, basis, ...extra };
}

function edgeKey(fromKey, relation, toKey) {
  return `edge:${sha256(`${fromKey}\0${relation}\0${toKey}`).slice(0, 32)}`;
}

function addNode(nodes, node) {
  if (!nodes.has(node.key)) nodes.set(node.key, node);
}

function addEdge(edges, edge) {
  if (!edges.has(edge.key)) edges.set(edge.key, edge);
}

export function buildSeedGraph({ run, compile, facts, repositories = [], repositoryProfiles = [] }) {
  const nodes = new Map();
  const edges = new Map();
  const protocolKey = `protocol:${run.daoId ?? sha256(run.repoUrl).slice(0, 24)}`;
  const normalizedRepositories = repositories.length ? repositories : [{
    workspaceKey: "primary",
    repoUrl: run.repoUrl,
    commitSha: run.commitSha,
    role: "contract_source",
    isPrimary: true,
  }];
  addNode(nodes, {
    key: protocolKey,
    kind: "protocol",
    label: run.repoUrl.split("/").filter(Boolean).at(-1)?.replace(/\.git$/i, "") ?? "Protocol",
    summary: "Protocol investigation spanning pinned repository evidence.",
    confidence: 1,
    origin: "deterministic",
    evidence: normalizedRepositories.map((repository) => evidence("repository", `${repository.repoUrl}@${repository.commitSha ?? "unresolved"}`, `Pinned ${repository.role ?? "unknown"} repository`, { workspaceKey: repository.workspaceKey })),
    properties: { primaryRepoUrl: run.repoUrl, repositoryCount: normalizedRepositories.length },
  });

  const repositoryKeys = new Map();
  for (const repository of normalizedRepositories) {
    const key = `repository:${repository.workspaceKey}`;
    repositoryKeys.set(repository.workspaceKey, key);
    addNode(nodes, {
      key,
      kind: "repository",
      label: repository.repoUrl.split("/").filter(Boolean).slice(-2).join("/"),
      summary: `Pinned ${String(repository.role ?? "unknown").replaceAll("_", " ")} repository evidence.`,
      confidence: repository.commitSha ? 1 : 0.8,
      origin: "deterministic",
      evidence: [evidence("repository", `${repository.repoUrl}@${repository.commitSha ?? "unresolved"}`, "Run evidence source", { workspaceKey: repository.workspaceKey })],
      properties: { evidenceSourceId: repository.evidenceSourceId, workspaceKey: repository.workspaceKey, repoUrl: repository.repoUrl, commitSha: repository.commitSha, role: repository.role, isPrimary: repository.isPrimary },
    });
    addEdge(edges, {
      key: edgeKey(protocolKey, "uses_repository", key),
      fromKey: protocolKey,
      toKey: key,
      relation: "uses_repository",
      label: "uses repository evidence",
      confidence: 1,
      origin: "deterministic",
      evidence: [evidence("repository", `${repository.repoUrl}@${repository.commitSha ?? "unresolved"}`, "Investigation evidence set")],
    });
  }
  const primaryRepository = normalizedRepositories.find((repository) => repository.isPrimary) ?? normalizedRepositories[0];
  const primaryRepositoryKey = repositoryKeys.get(primaryRepository.workspaceKey);
  const sourceFileKeys = new Map();
  const addSourceFile = (workspaceKey, sourceName, basis = "Repository source inventory") => {
    const repositoryKey = repositoryKeys.get(workspaceKey) ?? primaryRepositoryKey;
    const qualifiedPath = `${workspaceKey}:${sourceName}`;
    const key = `source_file:${workspaceKey}:${sha256(sourceName).slice(0, 24)}`;
    sourceFileKeys.set(qualifiedPath, key);
    addNode(nodes, {
      key,
      kind: "source_file",
      label: sourceName,
      summary: `Source evidence in repository ${workspaceKey}.`,
      confidence: 1,
      origin: "deterministic",
      evidence: [evidence("source", qualifiedPath, basis)],
      properties: { workspaceKey, sourceName },
    });
    addEdge(edges, {
      key: edgeKey(repositoryKey, "contains_source", key),
      fromKey: repositoryKey,
      toKey: key,
      relation: "contains_source",
      confidence: 1,
      origin: "deterministic",
      evidence: [evidence("source", qualifiedPath, basis)],
    });
    return key;
  };

  let inventoriedFileCount = 0;
  const packageKeysByName = new Map();
  const packageDependencies = [];
  for (const repository of repositoryProfiles) {
    const workspaceKey = repository.workspaceKey;
    for (const sourceName of repository.interestingFiles ?? []) {
      if (inventoriedFileCount >= 2_000) break;
      addSourceFile(workspaceKey, sourceName);
      inventoriedFileCount += 1;
    }
    for (const manifest of (repository.packages ?? []).slice(0, 100)) {
      const label = manifest.name ?? `${workspaceKey}/${manifest.path}`;
      const key = `package:${workspaceKey}:${sha256(`${manifest.path}\0${label}`).slice(0, 24)}`;
      addNode(nodes, {
        key,
        kind: "package",
        label,
        summary: `Package manifest from ${workspaceKey}:${manifest.path}.`,
        confidence: 1,
        origin: "deterministic",
        evidence: [evidence("source", `${workspaceKey}:${manifest.path}`, "Package manifest")],
        properties: { workspaceKey, path: manifest.path, version: manifest.version, dependencies: manifest.dependencies, devDependencies: manifest.devDependencies, peerDependencies: manifest.peerDependencies },
      });
      const repositoryKey = repositoryKeys.get(workspaceKey) ?? primaryRepositoryKey;
      addEdge(edges, {
        key: edgeKey(repositoryKey, "contains_package", key),
        fromKey: repositoryKey,
        toKey: key,
        relation: "contains_package",
        confidence: 1,
        origin: "deterministic",
        evidence: [evidence("source", `${workspaceKey}:${manifest.path}`, "Package manifest")],
      });
      if (manifest.name) packageKeysByName.set(manifest.name, key);
      packageDependencies.push({ key, workspaceKey, path: manifest.path, names: [...(manifest.dependencies ?? []), ...(manifest.devDependencies ?? []), ...(manifest.peerDependencies ?? [])] });
    }
  }
  for (const item of packageDependencies) {
    for (const dependencyName of item.names) {
      const targetKey = packageKeysByName.get(dependencyName);
      if (!targetKey || targetKey === item.key) continue;
      addEdge(edges, {
        key: edgeKey(item.key, "depends_on", targetKey),
        fromKey: item.key,
        toKey: targetKey,
        relation: "depends_on",
        label: "depends on internal package",
        confidence: 1,
        origin: "deterministic",
        evidence: [evidence("source", `${item.workspaceKey}:${item.path}`, `Dependency on ${dependencyName}`)],
      });
    }
  }

  const contractKeyByArtifact = new Map();
  const contractKeysByName = new Map();
  for (const artifact of (compile.artifacts ?? []).slice(0, 1_000)) {
    const key = `contract:${artifact.id}`;
    contractKeyByArtifact.set(artifact.id, key);
    if (!contractKeysByName.has(artifact.contractName)) contractKeysByName.set(artifact.contractName, []);
    contractKeysByName.get(artifact.contractName).push(key);
    const artifactWorkspaceKey = artifact.workspaceKey ?? primaryRepository.workspaceKey;
    const repositoryKey = repositoryKeys.get(artifactWorkspaceKey) ?? primaryRepositoryKey;
    const sourceFileKey = sourceFileKeys.get(`${artifactWorkspaceKey}:${artifact.sourceName}`) ?? addSourceFile(artifactWorkspaceKey, artifact.sourceName, "Compiler artifact source");
    addNode(nodes, {
      key,
      kind: "contract",
      label: artifact.contractName,
      summary: `Contract compiled from ${artifact.sourceName}.`,
      confidence: 1,
      origin: "deterministic",
      evidence: [evidence("source", `${artifactWorkspaceKey}:${artifact.sourceName}`, "Compiler artifact source")],
      properties: { artifactId: artifact.id, sourceName: artifact.sourceName, artifactPath: artifact.artifactPath, workspaceKey: artifactWorkspaceKey },
    });
    addEdge(edges, {
      key: edgeKey(sourceFileKey, "defines", key),
      fromKey: sourceFileKey,
      toKey: key,
      relation: "defines",
      label: "defines contract",
      confidence: 1,
      origin: "deterministic",
      evidence: [evidence("compiler", artifact.id, "Compiled artifact inventory")],
    });
  }

  for (const fn of (facts.functions ?? []).slice(0, 2_000)) {
    const contractKey = contractKeyByArtifact.get(fn.artifactId);
    if (!contractKey) continue;
    const key = `function:${fn.id}`;
    addNode(nodes, {
      key,
      kind: "function",
      label: fn.signature ?? fn.selector ?? fn.id,
      summary: fn.privilegedCandidate ? "Potentially privileged function identified from ABI or source gating." : undefined,
      confidence: 1,
      origin: "deterministic",
      evidence: [evidence("abi", fn.artifactId, "Compiled ABI function")],
      properties: {
        artifactId: fn.artifactId,
        selector: fn.selector,
        stateMutability: fn.stateMutability,
        gating: fn.gating,
        privilegedCandidate: fn.privilegedCandidate,
      },
    });
    addEdge(edges, {
      key: edgeKey(contractKey, "declares", key),
      fromKey: contractKey,
      toKey: key,
      relation: "declares",
      label: "declares function",
      confidence: 1,
      origin: "deterministic",
      evidence: [evidence("abi", fn.artifactId, "Function belongs to compiled artifact")],
    });
  }

  const roleKeys = [];
  for (const role of (facts.roles ?? []).slice(0, 500)) {
    const key = `role:${role.id}:${role.definedIn ?? "unknown"}`;
    roleKeys.push({ key, role });
    addNode(nodes, {
      key,
      kind: "role",
      label: role.label ?? role.id,
      summary: `Authorization role defined in ${role.definedIn ?? "an unknown source"}.`,
      confidence: 0.98,
      origin: "deterministic",
      evidence: [evidence("source", role.definedIn ?? role.id, "Role declaration", { expression: role.expression })],
      properties: { roleId: role.id, value: role.value, expression: role.expression },
    });
    addEdge(edges, {
      key: edgeKey(protocolKey, "defines_role", key),
      fromKey: protocolKey,
      toKey: key,
      relation: "defines_role",
      confidence: 0.98,
      origin: "deterministic",
      evidence: [evidence("source", role.definedIn ?? role.id, "Role declaration")],
    });
  }

  for (const fn of (facts.functions ?? []).slice(0, 2_000)) {
    if (fn.gating?.kind !== "role") continue;
    const functionKey = `function:${fn.id}`;
    const roleName = String(fn.gating.role ?? "").replace(/\s/g, "");
    const matchedRole = roleKeys.find(({ role }) => [role.label, role.expression, role.id].some((value) => String(value ?? "").replace(/\s/g, "").includes(roleName)));
    if (!nodes.has(functionKey) || !matchedRole) continue;
    addEdge(edges, {
      key: edgeKey(matchedRole.key, "authorizes", functionKey),
      fromKey: matchedRole.key,
      toKey: functionKey,
      relation: "authorizes",
      label: "authorizes call",
      confidence: 0.9,
      origin: "deterministic",
      evidence: [evidence("source", matchedRole.role.definedIn ?? matchedRole.role.id, `Function gate ${fn.gating.role}`)],
    });
  }

  for (const item of (facts.inheritance ?? []).slice(0, 1_500)) {
    const childKeys = contractKeysByName.get(item.contractName) ?? [];
    for (const baseName of item.bases ?? []) {
      let baseKeys = contractKeysByName.get(baseName) ?? [];
      if (baseKeys.length === 0) {
        const baseKey = `contract-name:${baseName}`;
        addNode(nodes, {
          key: baseKey,
          kind: "contract",
          label: baseName,
          summary: "Inherited contract or interface without a standalone compiled artifact in the bounded inventory.",
          confidence: 0.9,
          origin: "deterministic",
          evidence: [evidence("source", item.source, `Inheritance declaration for ${item.contractName}`)],
          properties: { unresolvedArtifact: true },
        });
        baseKeys = [baseKey];
      }
      for (const childKey of childKeys) for (const baseKey of baseKeys) {
        addEdge(edges, {
          key: edgeKey(childKey, "inherits", baseKey),
          fromKey: childKey,
          toKey: baseKey,
          relation: "inherits",
          confidence: 0.98,
          origin: "deterministic",
          evidence: [evidence("source", item.source, `Inheritance declaration for ${item.contractName}`)],
        });
      }
    }
  }

  for (const finding of (facts.slitherFindings ?? []).slice(0, 500)) {
    const key = `finding:${finding.id}`;
    addNode(nodes, {
      key,
      kind: "finding",
      label: finding.check ?? "Slither finding",
      summary: boundedText(finding.description, 1_500),
      confidence: 0.8,
      origin: "deterministic",
      evidence: [evidence("tool", finding.id, "Slither detector output", { elements: finding.elements })],
      properties: { impact: finding.impact, detectorConfidence: finding.confidence },
    });
    addEdge(edges, {
      key: edgeKey(protocolKey, "has_finding", key),
      fromKey: protocolKey,
      toKey: key,
      relation: "has_finding",
      confidence: 0.8,
      origin: "deterministic",
      evidence: [evidence("tool", finding.id, "Slither detector output")],
    });
  }

  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    sourceRevisionHash: graphSourceRevisionHash(normalizedRepositories),
    summary: "Deterministic source graph awaiting semantic enrichment.",
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    uncertainties: [],
    warnings: [...new Set([...(compile.warnings ?? []), ...(facts.warnings ?? [])])],
  };
}

export function graphSourceRevisionHash(repositories = []) {
  const revisions = repositories
    .map((repository) => ({
      workspaceKey: repository.workspaceKey ?? "primary",
      repoUrl: repository.repoUrl,
      commitSha: repository.commitSha ?? "unresolved",
      role: repository.role ?? "unknown",
    }))
    .sort((left, right) => left.workspaceKey.localeCompare(right.workspaceKey));
  return sha256({ schemaVersion: GRAPH_ENRICHMENT_SCHEMA_VERSION, revisions });
}

function compactSeedNode(node) {
  const properties = node.properties ?? {};
  return {
    key: node.key,
    kind: node.kind,
    label: node.label,
    summary: boundedText(node.summary, 500),
    evidenceRef: boundedText(node.evidence?.[0]?.ref, 500),
    properties: {
      workspaceKey: properties.workspaceKey,
      sourceName: properties.sourceName,
      path: properties.path,
      artifactId: properties.artifactId,
      privilegedCandidate: properties.privilegedCandidate,
      unresolvedArtifact: properties.unresolvedArtifact,
    },
  };
}

function compactSeedEdge(edge) {
  return {
    fromKey: edge.fromKey,
    toKey: edge.toKey,
    relation: edge.relation,
    label: edge.label,
  };
}

function workspaceForNode(node, artifactWorkspaces, primaryWorkspaceKey) {
  if (node.kind === "repository") return node.key.replace(/^repository:/, "");
  if (node.properties?.workspaceKey) return node.properties.workspaceKey;
  if (node.properties?.artifactId && artifactWorkspaces.has(node.properties.artifactId)) {
    return artifactWorkspaces.get(node.properties.artifactId);
  }
  return primaryWorkspaceKey;
}

function prioritizedNodes(nodes) {
  const rank = new Map([
    ["protocol", 0],
    ["repository", 1],
    ["package", 2],
    ["contract", 3],
    ["role", 4],
    ["finding", 5],
    ["function", 6],
    ["source_file", 7],
  ]);
  return [...nodes].sort((left, right) => {
    const leftPrivileged = left.properties?.privilegedCandidate ? -1 : 0;
    const rightPrivileged = right.properties?.privilegedCandidate ? -1 : 0;
    return (rank.get(left.kind) ?? 20) - (rank.get(right.kind) ?? 20)
      || leftPrivileged - rightPrivileged
      || left.key.localeCompare(right.key);
  });
}

export function createGraphEnrichmentJobs(graph, repositories = [], options = {}) {
  const maxNodesPerJob = Math.max(40, Math.min(300, Number(options.maxNodesPerJob ?? 180)));
  const maxJobsPerRepository = Math.max(1, Math.min(5, Number(options.maxJobsPerRepository ?? 2)));
  const normalizedRepositories = repositories.length ? repositories : [{
    workspaceKey: "primary",
    repoUrl: "unknown",
    commitSha: "unresolved",
    role: "unknown",
    isPrimary: true,
  }];
  const sourceRevisionHash = graph.sourceRevisionHash ?? graphSourceRevisionHash(normalizedRepositories);
  const primaryWorkspaceKey = normalizedRepositories.find((repository) => repository.isPrimary)?.workspaceKey
    ?? normalizedRepositories[0].workspaceKey;
  const protocolNodes = graph.nodes.filter((node) => node.kind === "protocol");
  const artifactWorkspaces = new Map(
    graph.nodes
      .filter((node) => node.kind === "contract" && node.properties?.artifactId)
      .map((node) => [node.properties.artifactId, node.properties.workspaceKey ?? primaryWorkspaceKey]),
  );
  const nodesByWorkspace = new Map(normalizedRepositories.map((repository) => [repository.workspaceKey, []]));
  for (const node of graph.nodes) {
    if (node.kind === "protocol") continue;
    const workspaceKey = workspaceForNode(node, artifactWorkspaces, primaryWorkspaceKey);
    if (!nodesByWorkspace.has(workspaceKey)) nodesByWorkspace.set(workspaceKey, []);
    nodesByWorkspace.get(workspaceKey).push(node);
  }

  const jobs = [];
  for (const repository of normalizedRepositories) {
    const repositoryRevisionHash = sha256({
      schemaVersion: GRAPH_ENRICHMENT_SCHEMA_VERSION,
      workspaceKey: repository.workspaceKey,
      repoUrl: repository.repoUrl,
      commitSha: repository.commitSha ?? "unresolved",
      role: repository.role ?? "unknown",
    });
    const allNodes = prioritizedNodes(nodesByWorkspace.get(repository.workspaceKey) ?? []);
    const anchors = [...protocolNodes, ...allNodes.filter((node) => node.kind === "repository")];
    const candidates = allNodes.filter((node) => node.kind !== "repository");
    const chunks = [];
    for (let index = 0; index < candidates.length && chunks.length < maxJobsPerRepository; index += maxNodesPerJob) {
      chunks.push(candidates.slice(index, index + maxNodesPerJob));
    }
    if (chunks.length === 0) chunks.push([]);
    chunks.forEach((chunk, index) => {
      const selectedNodes = [...new Map([...anchors, ...chunk].map((node) => [node.key, node])).values()];
      const selectedKeys = new Set(selectedNodes.map((node) => node.key));
      const selectedEdges = graph.edges.filter((edge) => selectedKeys.has(edge.fromKey) && selectedKeys.has(edge.toKey));
      const payload = {
        schemaVersion: GRAPH_ENRICHMENT_SCHEMA_VERSION,
        sourceRevisionHash: repositoryRevisionHash,
        scope: {
          kind: "repository_revision",
          workspaceKey: repository.workspaceKey,
          repoUrl: repository.repoUrl,
          commitSha: repository.commitSha ?? "unresolved",
          role: repository.role ?? "unknown",
          partition: index,
          partitionCount: chunks.length,
        },
        seed: {
          nodes: selectedNodes.map(compactSeedNode),
          edges: selectedEdges.map(compactSeedEdge),
          partitionTotals: { nodes: selectedNodes.length, edges: selectedEdges.length },
        },
      };
      const inputHash = sha256(payload);
      jobs.push({
        key: `repository:${repository.workspaceKey}:${index}:${inputHash.slice(0, 16)}`,
        inputHash,
        payload,
      });
    });
  }

  const integrationNodes = prioritizedNodes(graph.nodes.filter((node) => ["protocol", "repository", "package", "contract", "role"].includes(node.kind))).slice(0, maxNodesPerJob);
  const integrationKeys = new Set(integrationNodes.map((node) => node.key));
  const integrationPayload = {
    schemaVersion: GRAPH_ENRICHMENT_SCHEMA_VERSION,
    sourceRevisionHash,
    scope: {
      kind: "protocol_integration",
      repositories: normalizedRepositories.map((repository) => ({
        workspaceKey: repository.workspaceKey,
        repoUrl: repository.repoUrl,
        commitSha: repository.commitSha ?? "unresolved",
        role: repository.role ?? "unknown",
      })),
    },
    seed: {
      nodes: integrationNodes.map(compactSeedNode),
      edges: graph.edges.filter((edge) => integrationKeys.has(edge.fromKey) && integrationKeys.has(edge.toKey)).map(compactSeedEdge),
      totals: { nodes: graph.nodes.length, edges: graph.edges.length },
    },
  };
  const integrationHash = sha256(integrationPayload);
  jobs.push({ key: `integration:${integrationHash.slice(0, 16)}`, inputHash: integrationHash, payload: integrationPayload });
  return jobs;
}

function validConfidence(value) {
  return Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 1;
}

function validEvidence(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => item && typeof item === "object" && boundedText(item.kind, 50) && boundedText(item.ref, 1_000) && boundedText(item.basis, 2_000));
}

function normalizeEvidence(value) {
  return value.slice(0, 20).map((item) => ({
    kind: boundedText(item.kind, 50),
    ref: boundedText(item.ref, 1_000),
    basis: boundedText(item.basis, 2_000),
    path: boundedText(item.path, 1_000),
    lines: boundedText(item.lines, 200),
    toolRunId: boundedText(item.toolRunId, 200),
    contentHash: boundedText(item.contentHash, 200),
  }));
}

export function mergeAgentGraph(seed, agentValue) {
  const nodes = new Map(seed.nodes.map((node) => [node.key, node]));
  const agentNodes = Array.isArray(agentValue?.nodes) ? agentValue.nodes.slice(0, 500) : [];
  for (const item of agentNodes) {
    const key = boundedText(item?.key, 300);
    const kind = boundedText(item?.kind, 80);
    const label = boundedText(item?.label, 300);
    if (!key || nodes.has(key) || !/^[a-z][a-z0-9:._/-]+$/i.test(key) || !NODE_KINDS.has(kind) || !label || !validConfidence(item.confidence) || !validEvidence(item.evidence)) continue;
    nodes.set(key, {
      key,
      kind,
      label,
      summary: boundedText(item.summary, 2_000),
      confidence: Number(item.confidence),
      origin: "agent",
      evidence: normalizeEvidence(item.evidence),
      properties: item.properties && typeof item.properties === "object" ? item.properties : undefined,
    });
  }

  const edges = new Map(seed.edges.map((edge) => [edge.key, edge]));
  const agentEdges = Array.isArray(agentValue?.edges) ? agentValue.edges.slice(0, 1_500) : [];
  for (const item of agentEdges) {
    const fromKey = boundedText(item?.fromKey, 300);
    const toKey = boundedText(item?.toKey, 300);
    const relation = boundedText(item?.relation, 100);
    if (!fromKey || !toKey || !relation || !nodes.has(fromKey) || !nodes.has(toKey) || !/^[a-z][a-z0-9_:-]+$/i.test(relation) || !validConfidence(item.confidence) || !validEvidence(item.evidence)) continue;
    const key = edgeKey(fromKey, relation, toKey);
    if (edges.has(key)) continue;
    edges.set(key, {
      key,
      fromKey,
      toKey,
      relation,
      label: boundedText(item.label, 300),
      confidence: Number(item.confidence),
      origin: "agent",
      evidence: normalizeEvidence(item.evidence),
      properties: item.properties && typeof item.properties === "object" ? item.properties : undefined,
    });
  }

  const summary = boundedText(agentValue?.summary, 4_000) ?? seed.summary;
  const warnings = [
    ...seed.warnings,
    ...(Array.isArray(agentValue?.warnings) ? agentValue.warnings.filter((item) => typeof item === "string").slice(0, 100) : []),
  ];
  const result = {
    ...seed,
    schemaVersion: GRAPH_SCHEMA_VERSION,
    summary,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    warnings: [...new Set(warnings)],
  };
  validateKnowledgeGraph(result);
  return result;
}

function normalizeUncertainty(value, knownNodeKeys) {
  const key = boundedText(value?.key, 300);
  const kind = boundedText(value?.kind, 80);
  const summary = boundedText(value?.summary, 2_000);
  if (!key || !kind || !summary || !validConfidence(value.confidence) || !validEvidence(value.evidence)) return null;
  return {
    key,
    kind,
    summary,
    confidence: Number(value.confidence),
    evidence: normalizeEvidence(value.evidence),
    relatedNodeKeys: Array.isArray(value.relatedNodeKeys)
      ? value.relatedNodeKeys.filter((nodeKey) => knownNodeKeys.has(nodeKey)).slice(0, 50)
      : [],
    recommendedAction: boundedText(value.recommendedAction, 1_000),
    status: "open",
  };
}

export function mergeGraphEnrichmentPatches(seed, patches = [], operationalUncertainties = []) {
  let graph = seed;
  for (const patch of patches) graph = mergeAgentGraph(graph, patch);
  const knownNodeKeys = new Set(graph.nodes.map((node) => node.key));
  const uncertainties = [
    ...(seed.uncertainties ?? []),
    ...patches.flatMap((patch) => Array.isArray(patch?.uncertainties) ? patch.uncertainties : []),
    ...operationalUncertainties,
  ]
    .map((item) => normalizeUncertainty(item, knownNodeKeys))
    .filter(Boolean);
  return {
    ...graph,
    uncertainties: [...new Map(uncertainties.map((item) => [item.key, item])).values()],
    enrichment: {
      schemaVersion: GRAPH_ENRICHMENT_SCHEMA_VERSION,
      attemptedJobs: patches.length + operationalUncertainties.length,
      completedJobs: patches.length,
      uncertaintyCount: uncertainties.length,
    },
  };
}

export function validateKnowledgeGraph(graph) {
  if (graph?.schemaVersion !== GRAPH_SCHEMA_VERSION) throw new Error("Knowledge graph has an unsupported schema version");
  if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new Error("Knowledge graph nodes and edges must be arrays");
  const keys = new Set();
  for (const node of graph.nodes) {
    if (!node?.key || keys.has(node.key)) throw new Error(`Invalid or duplicate graph node key: ${node?.key}`);
    if (!NODE_KINDS.has(node.kind) || !validConfidence(node.confidence) || !validEvidence(node.evidence)) throw new Error(`Invalid graph node: ${node.key}`);
    keys.add(node.key);
  }
  const edgeKeys = new Set();
  for (const edge of graph.edges) {
    if (!edge?.key || edgeKeys.has(edge.key) || !keys.has(edge.fromKey) || !keys.has(edge.toKey)) throw new Error(`Invalid graph edge: ${edge?.key}`);
    if (!validConfidence(edge.confidence) || !validEvidence(edge.evidence)) throw new Error(`Invalid graph edge evidence: ${edge.key}`);
    edgeKeys.add(edge.key);
  }
  return graph;
}

export function graphForAgent(graph, maxNodes = 600, maxEdges = 1_000) {
  return {
    schemaVersion: graph.schemaVersion,
    summary: graph.summary,
    nodes: graph.nodes.slice(0, maxNodes).map(({ key, kind, label, summary, confidence, evidence: refs, properties }) => ({ key, kind, label, summary, confidence, evidence: refs.slice(0, 3), properties })),
    edges: graph.edges.slice(0, maxEdges).map(({ fromKey, toKey, relation, label, confidence, evidence: refs }) => ({ fromKey, toKey, relation, label, confidence, evidence: refs.slice(0, 2) })),
    totals: { nodes: graph.nodes.length, edges: graph.edges.length },
    truncated: graph.nodes.length > maxNodes || graph.edges.length > maxEdges,
  };
}
