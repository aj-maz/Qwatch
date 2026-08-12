export const HTTP_COMPATIBILITY_ROUTES = Object.freeze([
  ["GET", "/health"], ["GET", "/auth/status"], ["POST", "/auth/start"], ["POST", "/auth/logout"],
  ["POST", "/conversations"], ["POST", "/chat"],
  ["POST", "/daos/from-github-organization"], ["POST", "/daos"], ["POST", "/daos/{daoId}/repositories"], ["POST", "/daos/{daoId}/runs"], ["POST", "/daos/{daoId}/analyze"],
  ["POST", "/bootstrap/runs"], ["POST", "/bootstrap/runs/{runId}/retry"], ["POST", "/bootstrap/runs/{runId}/repositories"], ["POST", "/bootstrap/runs/{runId}/reverify"], ["POST", "/bootstrap/runs/{runId}/cancel"], ["POST", "/bootstrap/runs/{runId}/graph/rebuild"],
  ["POST", "/graph/ask"],
  ["GET", "/dashboards/catalog"], ["POST", "/dashboards/generate"], ["POST", "/feedback/interpret"], ["POST", "/feedback"], ["POST", "/learning-proposals/{id}/review"], ["POST", "/admin-input-requests/{id}/dismiss"],
  ["POST", "/internal/agent/tasks"],
].map(([method, path]) => Object.freeze({ method, path, pattern: new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/]+")}$`) })));

export const REACTIVE_READ_CONTRACTS = Object.freeze({
  "daoRuns.listDaos": { result: "array", required: ["sourceCount", "latestRun", "activeGraphSnapshot"] },
  "daoRuns.getDao": { result: "nullable-object", required: ["dao", "sources", "runs", "activeGraphSnapshot"] },
  "daoRuns.get": { result: "nullable-object", required: ["run", "dao", "phases", "events", "artifacts", "manifest", "sources"] },
  "conversations.list": { result: "array", maxItems: 50 },
  "messages.list": { result: "array" },
  "knowledgeGraph.getSummaryForDao": { result: "nullable-object", required: ["snapshot", "kindCounts", "relationCounts", "openUncertainties", "highConfidenceAgentConcepts"] },
  "knowledgeGraph.exploreDao": { result: "nullable-object", required: ["nodes", "edges", "uncertainties", "totals", "truncated"] },
  "knowledgeGraph.listJobs": { result: "array" },
  "dashboards.getForRun": { result: "nullable-object", required: ["dashboard", "blocks", "feedback", "openRequests", "proposals", "activeLearnings", "observedBlocks"] },
});

export function isCompatibilityRoute(method, pathname) {
  return HTTP_COMPATIBILITY_ROUTES.some((route) => route.method === method && route.pattern.test(pathname));
}

export function validateReactiveResult(contractName, value) {
  const contract = REACTIVE_READ_CONTRACTS[contractName];
  if (!contract) throw new Error(`Unknown reactive compatibility contract: ${contractName}`);
  if (contract.result === "array") {
    if (!Array.isArray(value)) throw new Error(`${contractName} must return an array`);
    if (contract.maxItems !== undefined && value.length > contract.maxItems) throw new Error(`${contractName} exceeds ${contract.maxItems} items`);
    if (contract.required) for (const [index, entry] of value.entries()) validateRequired(contractName, entry, contract.required, `[${index}]`);
  } else if (value !== null) {
    validateRequired(contractName, value, contract.required);
  }
  return value;
}

function validateRequired(contractName, value, fields, suffix = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${contractName}${suffix} must be an object`);
  for (const field of fields ?? []) if (!(field in value)) throw new Error(`${contractName}${suffix} is missing ${field}`);
}
