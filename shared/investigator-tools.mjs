
export const INVESTIGATOR_TOOL_DEFINITIONS = [
  {
    name: "run_get_context",
    description:
      "Get the pinned repository, current phase state, warnings, chain snapshots, execution plan, and available artifacts for a DAO analysis run.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string", description: "Qwatch DAO run identifier" } },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "contract_surface_discover",
    description:
      "Find the reviewable smart-contract surface for a DAO run by adjudicating noisy repository address sightings against chain resolution, runtime bytecode, source correspondence, and provenance. Returns confirmed, probable, contextual, unresolved, and rejected claims without treating deployment evidence as proof of DAO ownership.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "Qwatch DAO run identifier" },
        dispositions: {
          type: "array",
          items: { type: "string", enum: ["confirmed", "probable", "contextual", "unresolved", "rejected"] },
          maxItems: 5,
          description: "Optional dispositions to return; all are included by default",
        },
        chainIds: { type: "array", items: { type: "integer" }, maxItems: 20 },
        minimumConfidence: { type: "integer", minimum: 0, maximum: 100, default: 0, description: "Minimum confidence as an integer percentage" },
        maxResults: { type: "integer", minimum: 1, maximum: 200, default: 100 },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "rpc_provider_status",
    description:
      "List and optionally probe eligible read-only RPC providers for the run's chains. Returns sanitized provenance, selection, reported chain IDs, and current block numbers without exposing endpoint credentials.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        chainIds: { type: "array", items: { type: "integer" }, maxItems: 20 },
        probe: { type: "boolean", default: true },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "rpc_provider_register",
    description:
      "Validate and save a user-supplied read-only RPC provider. Prefer an opaque secretRef supplied in the current user turn; a direct endpoint is a fallback. The full endpoint is never returned.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        secretRef: { type: "string", description: "Opaque rpc-secret reference supplied by Qwatch chat ingress" },
        endpoint: { type: "string", description: "Direct HTTP(S) endpoint fallback; never repeat it in prose" },
        expectedChainId: { type: "integer" },
        scope: { type: "string", enum: ["global", "dao"], default: "global" },
        prefer: { type: "boolean", default: true },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "rpc_provider_register_public",
    description:
      "Validate and cache an HTTPS public RPC candidate found in official chain documentation. Requires the direct official documentation URL as provenance.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        endpoint: { type: "string" },
        expectedChainId: { type: "integer" },
        documentationUrl: { type: "string" },
      },
      required: ["runId", "endpoint", "expectedChainId", "documentationUrl"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "rpc_provider_forget",
    description:
      "Forget a user-provided RPC endpoint by provider ID. Deletes the usable endpoint while retaining credential-free historical provenance.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string" }, providerId: { type: "string" } },
      required: ["runId", "providerId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "governance_proposal_read",
    description:
      "Retrieve a Tally governance proposal's complete executable payload from bounded page data, then independently verify its state, ProposalCreated event, target bytecode, and EIP-1967 proxy slots through a supported read-only chain RPC.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "Qwatch DAO run identifier used to anchor the investigation" },
        proposalUrl: { type: "string", description: "Exact https://www.tally.xyz/gov/{slug}/proposal/{id} URL" },
      },
      required: ["runId", "proposalUrl"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "repository_search",
    description:
      "Search the complete pinned DAO repository with ripgrep. Returns exact paths, lines, columns, and matching text; use it before reading relevant files.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        query: { type: "string", minLength: 1, maxLength: 500 },
        path: { type: "string", description: "Optional repository-relative file or directory" },
        workspaceKey: { type: "string", description: "Optional repository workspace key. Omit to search every repository in the investigation." },
        glob: { type: "string", description: "Optional ripgrep glob such as **/*.sol" },
        maxResults: { type: "integer", minimum: 1, maximum: 200, default: 100 },
      },
      required: ["runId", "query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "repository_read",
    description:
      "Read an exact line range from a file in the complete pinned DAO repository. Symlinks and paths outside the run workspace are rejected.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        path: { type: "string", minLength: 1 },
        workspaceKey: { type: "string", description: "Repository workspace key. Defaults to the primary contract repository." },
        startLine: { type: "integer", minimum: 1, default: 1 },
        maxLines: { type: "integer", minimum: 1, maximum: 500, default: 200 },
      },
      required: ["runId", "path"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "artifact_read",
    description:
      "Read a content-hashed analysis artifact that belongs to the selected DAO run. Use run_get_context to discover artifact IDs.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        artifactId: { type: "string" },
      },
      required: ["runId", "artifactId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "evidence_repository_add",
    description:
      "Persist a related public GitHub repository as protocol evidence and create a queued successor investigation containing the complete repository set. Use when the user supplies or confirms a relevant contracts, deployment, subgraph, SDK, documentation, governance, or application repository.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        repoUrl: { type: "string", description: "Public GitHub repository URL" },
        role: { type: "string", enum: ["contract_source", "deployment_registry", "subgraph", "sdk", "documentation", "governance", "application", "unknown"] },
        discoveredFrom: { type: "string", description: "Short provenance statement, such as a user message or repository link" },
      },
      required: ["runId", "repoUrl", "role"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "investigation_reverify",
    description:
      "Create and queue an immutable successor investigation over the exact pinned repository set. Use when new provider availability, compiler support, or corrected analysis logic makes previously skipped deterministic verification runnable.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        reason: { type: "string", minLength: 1, maxLength: 500 },
      },
      required: ["runId", "reason"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "knowledge_graph_query",
    description:
      "Query the validated, evidence-backed protocol knowledge graph for contracts, functions, roles, mechanisms, assets, risks, findings, and their relationships.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        query: { type: "string", description: "Optional case-insensitive label, summary, or key search" },
        kind: { type: "string", description: "Optional exact node kind" },
        relation: { type: "string", description: "Optional exact edge relation" },
        nodeKey: { type: "string", description: "Optional node key whose incoming and outgoing relationships should be returned" },
        maxNodes: { type: "integer", minimum: 1, maximum: 200, default: 100 },
        maxEdges: { type: "integer", minimum: 1, maximum: 500, default: 200 },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "build_compile",
    description:
      "Compile the pinned DAO repository in the isolated repository runner. Returns a bounded summary and a content-hashed artifact reference.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        evmVersion: { type: "string", enum: ["homestead", "tangerineWhistle", "spuriousDragon", "byzantium", "constantinople", "petersburg", "istanbul", "berlin", "london", "paris", "shanghai", "cancun", "prague"] },
        optimizerRuns: { type: "integer", minimum: 0, maximum: 10000000 },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "analysis_slither",
    description:
      "Run Slither against the pinned DAO repository in the isolated repository runner and return evidence-linked detector results.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string" } },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

export const SELF_EXTENSION_TOOL_DEFINITIONS = [
  {
    name: "capability_create",
    description: "Close a missing safe read-only capability gap for this run: validate bounded source and schemas, build and test it in isolated Fabric, smoke-invoke it on the original input, publish immutable records, activate a run-local successor World, and return the smoke result. Use this when existing tools and web research cannot deterministically perform required work; do not merely recommend manual implementation.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", minLength: 6, maxLength: 128 },
        extensionId: { type: "string", minLength: 20, maxLength: 100, description: "Unique qwatch.extension.<name> identifier" },
        gap: {
          type: "object",
          properties: {
            objective: { type: "string", minLength: 20, maxLength: 1_000 },
            basis: { type: "string", minLength: 20, maxLength: 2_000 },
            assumptions: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
            limitations: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
          },
          required: ["objective", "basis", "assumptions", "limitations"],
          additionalProperties: false,
        },
        tool: {
          type: "object",
          properties: {
            name: { type: "string", minLength: 6, maxLength: 64, description: "Unique ext_<name> alias" },
            description: { type: "string", minLength: 20, maxLength: 1_000 },
            inputSchema: { type: "object" },
            outputSchema: { type: "object" },
          },
          required: ["name", "description", "inputSchema", "outputSchema"],
          additionalProperties: false,
        },
        source: {
          type: "object",
          properties: {
            dockerfile: { type: "string", minLength: 20, maxLength: 65_536 },
            files: { type: "array", minItems: 1, maxItems: 40, items: { type: "object", properties: { path: { type: "string", minLength: 1, maxLength: 240 }, content: { type: "string", maxLength: 131_072 } }, required: ["path", "content"], additionalProperties: false } },
            testCommand: { type: "array", minItems: 1, maxItems: 32, items: { type: "string", minLength: 1, maxLength: 500 } },
          },
          required: ["dockerfile", "files", "testCommand"],
          additionalProperties: false,
        },
        initialArguments: { type: "object" },
        smokeAssertions: { type: "array", minItems: 1, maxItems: 20, items: { type: "object", properties: { path: { type: "string", minLength: 1, maxLength: 200 }, operator: { type: "string", enum: ["exists", "equals", "includes"] }, value: {} }, required: ["path", "operator"], additionalProperties: false } },
        networkPolicy: { type: "string", enum: ["none", "egress"] },
      },
      required: ["runId", "extensionId", "gap", "tool", "source", "initialArguments", "smokeAssertions", "networkPolicy"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "capability_invoke",
    description: "Invoke a capability alias from the active run-local World through its published schema and immutable Fabric image digest. Use this from an already-pinned AgentRun after capability_create, or start a new AgentRun and call the alias directly.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", minLength: 6, maxLength: 128 },
        toolName: { type: "string", minLength: 6, maxLength: 64 },
        arguments: { type: "object" },
      },
      required: ["runId", "toolName", "arguments"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];


export const INTERNAL_TOOL_DEFINITIONS = [
  {
    name: "workspace_intake",
    description: "Run the bounded pinned-repository intake and profiling task for a selected analysis run.",
    inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "deployment_extract",
    description: "Extract deterministic deployment-address evidence from the pinned repository set.",
    inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "repository_facts",
    description: "Extract deterministic repository facts from pinned compiled artifacts.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string" }, artifactIds: { type: "array", items: { type: "string" }, maxItems: 2000 } },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

export const FABRIC_TOOL_DEFINITIONS = [
  {
    name: "fabric_status",
    description: "Inspect the isolated rootless Fabric daemon and its enforced resource/security boundary.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "fabric_image_build",
    description: "Build a userspace OCI image inside the isolated Fabric daemon from a bounded Dockerfile context.",
    inputSchema: {
      type: "object",
      properties: {
        image: { type: "string", minLength: 1, maxLength: 160 },
        dockerfile: { type: "string", minLength: 1, maxLength: 131072 },
        files: {
          type: "array",
          maxItems: 100,
          items: {
            type: "object",
            properties: {
              path: { type: "string", minLength: 1, maxLength: 240 },
              content: { type: "string", maxLength: 262144 },
            },
            required: ["path", "content"],
            additionalProperties: false,
          },
        },
      },
      required: ["image", "dockerfile"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "fabric_stack_reconcile",
    description: "Create or reconcile an isolated userspace stack with mandatory memory, CPU, PID, privilege, mount, and network bounds.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", minLength: 1, maxLength: 63 },
        services: {
          type: "array",
          maxItems: 16,
          items: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1, maxLength: 63 },
              image: { type: "string", minLength: 1, maxLength: 160 },
              command: { type: "array", maxItems: 64, items: { type: "string", maxLength: 4096 } },
              environment: { type: "array", maxItems: 100, items: { type: "string", maxLength: 4096 } },
              memoryMiB: { type: "integer", minimum: 64, maximum: 2048 },
              cpuMillis: { type: "integer", minimum: 50, maximum: 2000 },
              pids: { type: "integer", minimum: 16, maximum: 512 },
              readOnlyRoot: { type: "boolean" },
              volumes: {
                type: "array",
                maxItems: 16,
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string", minLength: 1, maxLength: 63 },
                    target: { type: "string", minLength: 1, maxLength: 240 },
                    readOnly: { type: "boolean" },
                  },
                  required: ["name", "target"],
                  additionalProperties: false,
                },
              },
            },
            required: ["name", "image"],
            additionalProperties: false,
          },
        },
      },
      required: ["project", "services"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "fabric_stack_inspect",
    description: "Inspect deployment state for one isolated Fabric stack without reading container secrets or raw daemon state.",
    inputSchema: {
      type: "object",
      properties: { project: { type: "string", minLength: 1, maxLength: 63 } },
      required: ["project"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "fabric_stack_remove",
    description: "Remove one labeled Fabric stack's containers and network while retaining registered durable volumes for explicit recovery policy.",
    inputSchema: {
      type: "object",
      properties: { project: { type: "string", minLength: 1, maxLength: 63 } },
      required: ["project"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  },
];

export const TOOL_BINDINGS = {
  run_get_context: { capabilityId: "qwatch.run.context-read", version: "1", operation: "read" },
  contract_surface_discover: { capabilityId: "qwatch.contract.surface-discover", version: "1", operation: "discover" },
  capability_create: { capabilityId: "qwatch.meta.capability-studio", version: "1", operation: "create" },
  capability_invoke: { capabilityId: "qwatch.meta.capability-studio", version: "1", operation: "invoke" },
  rpc_provider_status: { capabilityId: "qwatch.rpc.provider-registry", version: "1", operation: "status" },
  rpc_provider_register: { capabilityId: "qwatch.rpc.private-register", version: "1", operation: "register" },
  rpc_provider_register_public: { capabilityId: "qwatch.rpc.public-register", version: "1", operation: "register" },
  rpc_provider_forget: { capabilityId: "qwatch.rpc.provider-forget", version: "1", operation: "forget" },
  governance_proposal_read: { capabilityId: "qwatch.governance.tally-proposal-read", version: "1", operation: "read" },
  repository_search: { capabilityId: "qwatch.repository.search", version: "1", operation: "search" },
  repository_read: { capabilityId: "qwatch.repository.read", version: "1", operation: "read" },
  artifact_read: { capabilityId: "qwatch.artifact.read", version: "1", operation: "read" },
  evidence_repository_add: { capabilityId: "qwatch.run.repository-successor", version: "1", operation: "create" },
  investigation_reverify: { capabilityId: "qwatch.run.reverification-successor", version: "1", operation: "create" },
  knowledge_graph_query: { capabilityId: "qwatch.graph.query", version: "1", operation: "query" },
  build_compile: { capabilityId: "qwatch.repository.compile", version: "1", operation: "compile" },
  analysis_slither: { capabilityId: "qwatch.repository.slither", version: "1", operation: "analyze" },
  workspace_intake: { capabilityId: "qwatch.repository.profile", version: "1", operation: "workspace_intake", internal: true },
  deployment_extract: { capabilityId: "qwatch.repository.deployment-extract", version: "1", operation: "extract", internal: true },
  repository_facts: { capabilityId: "qwatch.repository.fact-extract", version: "1", operation: "extract", internal: true },
  fabric_status: { capabilityId: "qwatch.fabric.foundry", version: "1", operation: "status" },
  fabric_image_build: { capabilityId: "qwatch.fabric.foundry", version: "1", operation: "image_build" },
  fabric_stack_reconcile: { capabilityId: "qwatch.fabric.foundry", version: "1", operation: "stack_reconcile" },
  fabric_stack_inspect: { capabilityId: "qwatch.fabric.foundry", version: "1", operation: "stack_inspect" },
  fabric_stack_remove: { capabilityId: "qwatch.fabric.foundry", version: "1", operation: "stack_remove" },
};

export const COMPATIBILITY_TOOL_DEFINITIONS = [...INVESTIGATOR_TOOL_DEFINITIONS, ...INTERNAL_TOOL_DEFINITIONS];
export const ALL_TOOL_DEFINITIONS = [...COMPATIBILITY_TOOL_DEFINITIONS, ...SELF_EXTENSION_TOOL_DEFINITIONS, ...FABRIC_TOOL_DEFINITIONS];
export const TOOL_DEFINITION_BY_NAME = new Map(ALL_TOOL_DEFINITIONS.map((definition) => [definition.name, definition]));
