import { createHash } from "node:crypto";

export const CONTRACT_SURFACE_SCHEMA_VERSION = "contract-surface-v1";
export const CONTRACT_SURFACE_MAX_INPUT_CANDIDATES = 10_000;
export const CONTRACT_SURFACE_MAX_CLAIMS = 2_000;

const DISPOSITION_RANK = Object.freeze({ confirmed: 0, probable: 1, contextual: 2, unresolved: 3, rejected: 4 });
const SOURCE_RANK = Object.freeze({ canonical_registry: 0, onchain_discovery: 1, configuration: 2, repository_evidence: 3, documentation: 4 });
const VERIFIED_MATCHES = new Set(["full_match", "partial_match"]);
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

function boundedString(value, maxLength = 500) {
  if (typeof value !== "string") return null;
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function runtimeBytecode(contract) {
  const value = contract?.deployedBytecode;
  return typeof value === "string" && value !== "0x" ? value : null;
}

function addressOnly(value) {
  return ADDRESS_PATTERN.test(value ?? "") ? value : null;
}

export function classifyContractSource(sourceHint, repositoryRole, extraction) {
  if (extraction === "chain_crawl") return "onchain_discovery";
  const hint = String(sourceHint ?? "").toLowerCase();
  const role = String(repositoryRole ?? "").toLowerCase();
  if (
    role === "deployment_registry"
    || /(^|[:/])(deployments?|broadcast|address-book|deployment-registry)([:/]|$)/.test(hint)
    || /(^|[:/])(?:addresses?|contract-addresses)\.(?:json|[cm]?[jt]s|ya?ml)(?::|$)/.test(hint)
    || /(^|[:/])src\/contracts\/addresses\.(?:[cm]?[jt]s)(?::|$)/.test(hint)
  ) return "canonical_registry";
  if (role === "subgraph" || /(^|[:/])(readme(?:\.[a-z]+)?|docs?|subgraph|schema)([:/]|$)/.test(hint)) return "documentation";
  if (/(^|[:/])(config|configuration|networks?|ops-status|environment)([:/.]|$)/.test(hint)) return "configuration";
  return "repository_evidence";
}

function sourceEvidence(contract, sourceClass) {
  return {
    sourceClass,
    sourceHint: boundedString(contract.sourceHint),
    evidenceSourceId: boundedString(contract.evidenceSourceId, 160),
    workspaceKey: boundedString(contract.workspaceKey, 160),
    repoUrl: boundedString(contract.repoUrl),
    repositoryRole: boundedString(contract.repositoryRole, 80),
    extraction: boundedString(contract.extraction, 80),
    extractionConfidence: Number.isFinite(Number(contract.confidence))
      ? Math.max(0, Math.min(1, Number(contract.confidence)))
      : null,
    basis: boundedString(contract.basis),
  };
}

function confidenceFor(contract, sourceClass, disposition) {
  const extractionConfidence = Number.isFinite(Number(contract.confidence))
    ? Math.max(0, Math.min(1, Number(contract.confidence)))
    : 0.5;
  const sourceWeight = {
    canonical_registry: 0.25,
    onchain_discovery: 0.25,
    configuration: 0.15,
    repository_evidence: 0.1,
    documentation: 0.05,
  }[sourceClass] ?? 0;
  const statusWeight = contract.status === "resolved" && runtimeBytecode(contract) ? 0.3 : 0;
  const matchWeight = { full_match: 0.25, partial_match: 0.18, mismatch: 0.05, no_source: 0 }[contract.verification?.match] ?? 0;
  let confidence = (0.25 * extractionConfidence) + sourceWeight + statusWeight + matchWeight;
  const ceiling = { confirmed: 1, probable: 0.89, contextual: 0.69, unresolved: 0.49, rejected: 0.3 }[disposition];
  confidence = Math.min(ceiling, confidence);
  return Number(Math.max(0, confidence).toFixed(2));
}

function adjudicate(contract) {
  const chainQualified = Number.isInteger(contract.chainId);
  if (!chainQualified) return { excludedReason: "chain_unknown" };
  const sourceClass = classifyContractSource(contract.sourceHint, contract.repositoryRole, contract.extraction);
  const bytecode = runtimeBytecode(contract);
  const match = contract.verification?.match ?? "no_source";
  const verified = VERIFIED_MATCHES.has(match);
  let disposition;
  let reasonCodes;
  if (contract.status === "no_code" || (contract.status === "resolved" && !bytecode)) {
    disposition = "rejected";
    reasonCodes = ["no_runtime_code"];
  } else if (contract.status !== "resolved" || !bytecode) {
    disposition = "unresolved";
    reasonCodes = [contract.status === "rpc_unconfigured" ? "rpc_unconfigured" : "resolution_incomplete"];
  } else if (sourceClass === "canonical_registry" && verified) {
    disposition = "confirmed";
    reasonCodes = ["runtime_code_present", "canonical_deployment_source", "source_correspondence"];
  } else if (
    sourceClass === "canonical_registry"
    || sourceClass === "onchain_discovery"
    || (verified && ["configuration", "repository_evidence"].includes(sourceClass))
  ) {
    disposition = "probable";
    reasonCodes = ["runtime_code_present", sourceClass === "onchain_discovery" ? "governance_reachable" : sourceClass, verified ? "source_correspondence" : "source_unverified"];
  } else {
    disposition = "contextual";
    reasonCodes = ["runtime_code_present", sourceClass, verified ? "source_correspondence" : "source_unverified"];
  }
  const code = bytecode ? {
    present: true,
    sha256: sha256(bytecode),
    byteSize: Buffer.byteLength(bytecode),
  } : { present: false };
  return {
    claim: {
      id: `${contract.chainId}:${contract.address.toLowerCase()}`,
      chainId: contract.chainId,
      address: contract.address,
      contractName: boundedString(contract.contractName, 200),
      disposition,
      confidence: confidenceFor(contract, sourceClass, disposition),
      reasonCodes,
      ownership: {
        status: "unclassified",
        requiresAgentReview: true,
        basis: "Deployment evidence does not by itself prove DAO ownership or control.",
      },
      sources: [sourceEvidence(contract, sourceClass)],
      onchain: {
        status: boundedString(contract.status, 80),
        runtimeCode: code,
        proxy: contract.proxy ? {
          implementation: addressOnly(contract.proxy.implementation),
          admin: addressOnly(contract.proxy.admin),
          beacon: addressOnly(contract.proxy.beacon),
        } : null,
      },
      verification: {
        rung: boundedString(contract.verification?.rung, 80),
        match: boundedString(match, 80),
        provider: boundedString(contract.verification?.provider, 80),
        artifactId: boundedString(contract.artifactId, 300),
      },
    },
  };
}

function compareClaims(left, right) {
  return (DISPOSITION_RANK[left.disposition] - DISPOSITION_RANK[right.disposition])
    || (right.confidence - left.confidence)
    || (left.chainId - right.chainId)
    || left.address.toLowerCase().localeCompare(right.address.toLowerCase());
}

function sourceKey(source) {
  return [source.evidenceSourceId, source.workspaceKey, source.sourceHint, source.extraction].join("\0");
}

function mergeClaims(existing, candidate) {
  const strongest = compareClaims(existing, candidate) <= 0 ? existing : candidate;
  const weaker = strongest === existing ? candidate : existing;
  const sourcesByKey = new Map([...strongest.sources, ...weaker.sources].map((source) => [sourceKey(source), source]));
  const sources = [...sourcesByKey.values()]
    .sort((left, right) => (SOURCE_RANK[left.sourceClass] - SOURCE_RANK[right.sourceClass]) || sourceKey(left).localeCompare(sourceKey(right)))
    .slice(0, 8);
  return {
    ...strongest,
    contractName: strongest.contractName ?? weaker.contractName,
    reasonCodes: [...new Set([...strongest.reasonCodes, ...weaker.reasonCodes])].sort(),
    sources,
  };
}

export function buildContractSurface({ contracts, artifactRefs = {} }) {
  if (!Array.isArray(contracts)) throw new Error("Contract surface requires a contracts array");
  if (contracts.length > CONTRACT_SURFACE_MAX_INPUT_CANDIDATES) {
    throw new Error(`Contract surface input exceeds ${CONTRACT_SURFACE_MAX_INPUT_CANDIDATES} candidates`);
  }
  const byId = new Map();
  const excludedByReason = {};
  let chainQualifiedCandidateCount = 0;
  for (const contract of contracts) {
    if (!ADDRESS_PATTERN.test(contract?.address ?? "")) {
      excludedByReason.invalid_address = (excludedByReason.invalid_address ?? 0) + 1;
      continue;
    }
    const result = adjudicate(contract);
    if (result.excludedReason) {
      excludedByReason[result.excludedReason] = (excludedByReason[result.excludedReason] ?? 0) + 1;
      continue;
    }
    chainQualifiedCandidateCount += 1;
    const existing = byId.get(result.claim.id);
    byId.set(result.claim.id, existing ? mergeClaims(existing, result.claim) : result.claim);
  }
  const allClaims = [...byId.values()].sort(compareClaims);
  const claims = allClaims.slice(0, CONTRACT_SURFACE_MAX_CLAIMS);
  const dispositionCounts = Object.fromEntries(Object.keys(DISPOSITION_RANK).map((key) => [key, allClaims.filter((claim) => claim.disposition === key).length]));
  const excludedCandidateCount = Object.values(excludedByReason).reduce((total, value) => total + value, 0);
  return {
    schemaVersion: CONTRACT_SURFACE_SCHEMA_VERSION,
    summary: {
      rawCandidateCount: contracts.length,
      chainQualifiedCandidateCount,
      uniqueClaimCount: allClaims.length,
      returnedClaimCount: claims.length,
      omittedClaimCount: Math.max(0, allClaims.length - claims.length),
      collapsedDuplicateCount: chainQualifiedCandidateCount - allClaims.length,
      runtimeCodeClaimCount: allClaims.filter((claim) => claim.onchain.runtimeCode.present).length,
      dispositionCounts,
      excludedCandidateCount,
      excludedByReason,
    },
    ownershipPolicy: "Ownership remains unclassified until separate governance or control evidence proves it.",
    artifactRefs: {
      facts: boundedString(artifactRefs.facts ?? "artifacts/facts/fact-tables.json"),
      extraction: boundedString(artifactRefs.extraction ?? "artifacts/extraction/address-candidates.json"),
      resolution: boundedString(artifactRefs.resolution ?? "artifacts/resolution/onchain-resolution.json"),
      matching: boundedString(artifactRefs.matching ?? "artifacts/matching/bytecode-matches.json"),
    },
    claims,
  };
}
