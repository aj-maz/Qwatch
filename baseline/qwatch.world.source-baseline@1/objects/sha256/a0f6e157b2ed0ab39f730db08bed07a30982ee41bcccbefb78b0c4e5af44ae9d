import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import path from "node:path";

export const PHASES = [
  "intake",
  "graph",
  "extraction",
  "resolution",
  "matching",
  "facts",
  "interpretation",
  "assembly",
];

export function sha256(value) {
  const content = typeof value === "string" ? value : JSON.stringify(value);
  return createHash("sha256").update(content).digest("hex");
}

export async function writeArtifact(runId, phase, filename, value, mimeType = "application/json") {
  const relativePath = `runs/${runId}/artifacts/${phase}/${filename}`;
  const absolutePath = path.join("/analysis", relativePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  const content = mimeType === "application/json" ? `${JSON.stringify(value, null, 2)}\n` : String(value);
  const temporaryPath = `${absolutePath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, content, { mode: 0o600 });
  await rename(temporaryPath, absolutePath);
  return {
    relativePath,
    contentHash: sha256(content),
    size: Buffer.byteLength(content),
    mimeType,
  };
}

export async function readArtifact(runId, phase, filename) {
  const value = await readFile(path.join("/analysis", "runs", runId, "artifacts", phase, filename), "utf8");
  return JSON.parse(value);
}

export async function readGraphJobCache(inputHash) {
  if (!/^[a-f0-9]{64}$/.test(inputHash)) return null;
  try {
    const content = await readFile(path.join("/analysis", "graph-job-cache", inputHash.slice(0, 2), `${inputHash}.json`), "utf8");
    const value = JSON.parse(content);
    return value?.inputHash === inputHash ? value.output : null;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function writeGraphJobCache(inputHash, output) {
  if (!/^[a-f0-9]{64}$/.test(inputHash)) throw new Error("Invalid graph job cache key");
  const directory = path.join("/analysis", "graph-job-cache", inputHash.slice(0, 2));
  const absolutePath = path.join(directory, `${inputHash}.json`);
  await mkdir(directory, { recursive: true });
  const content = `${JSON.stringify({ inputHash, output }, null, 2)}\n`;
  const temporaryPath = `${absolutePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporaryPath, content, { mode: 0o600 });
  await rename(temporaryPath, absolutePath);
  return { absolutePath, contentHash: sha256(content), size: Buffer.byteLength(content) };
}

export async function postJson(url, body, headers = {}, timeoutMs = 5 * 60_000) {
  const target = new URL(url);
  const payload = JSON.stringify(body);
  const request = target.protocol === "https:" ? httpsRequest : httpRequest;
  return await new Promise((resolve, reject) => {
    const outgoing = request(target, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
        ...headers,
      },
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > 16 * 1024 * 1024) {
          outgoing.destroy(new Error("JSON response exceeded 16 MiB"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        let data = {};
        try {
          data = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        } catch {
          data = {};
        }
        if ((response.statusCode ?? 500) < 200 || (response.statusCode ?? 500) >= 300) {
          reject(new Error(data.error ?? `${url} returned ${response.statusCode}`));
          return;
        }
        resolve(data);
      });
    });
    outgoing.setTimeout(timeoutMs, () => outgoing.destroy(new Error(`${url} timed out after ${timeoutMs}ms`)));
    outgoing.on("error", reject);
    outgoing.end(payload);
  });
}

export function asAddress(storageValue) {
  if (typeof storageValue !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(storageValue)) return null;
  const address = `0x${storageValue.slice(-40)}`;
  return /^0x0{40}$/.test(address) ? null : address;
}

export function stripCborMetadata(bytecode) {
  const clean = typeof bytecode === "string" ? bytecode.replace(/^0x/, "").toLowerCase() : "";
  if (clean.length < 4 || clean.length % 2 !== 0) return clean;
  const length = Number.parseInt(clean.slice(-4), 16);
  const metadataChars = (length + 2) * 2;
  if (!Number.isFinite(length) || metadataChars > clean.length) return clean;
  const marker = clean.slice(clean.length - metadataChars, clean.length - metadataChars + 2);
  return ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "aa", "ab", "ac", "ad", "ae", "af", "b0", "b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8", "b9", "ba", "bb", "bc", "bd", "be", "bf"].includes(marker)
    ? clean.slice(0, clean.length - metadataChars)
    : clean;
}

export function maskedBytecode(bytecode, immutableReferences = {}, linkReferences = {}) {
  const chars = bytecode.replace(/^0x/, "").toLowerCase().split("");
  const ranges = [];
  for (const references of Object.values(immutableReferences ?? {})) {
    if (Array.isArray(references)) ranges.push(...references);
  }
  for (const sourceReferences of Object.values(linkReferences ?? {})) {
    for (const references of Object.values(sourceReferences ?? {})) {
      if (Array.isArray(references)) ranges.push(...references);
    }
  }
  for (const range of ranges) {
    const start = Number(range.start) * 2;
    const end = start + Number(range.length) * 2;
    for (let index = start; index < end && index < chars.length; index += 1) chars[index] = "?";
  }
  return chars.join("");
}

export function bytecodeMatches(onchain, artifact) {
  const deployed = artifact.deployedBytecode?.object ?? artifact.deployedBytecode ?? "";
  if (!deployed || deployed === "0x") return { match: "mismatch", reason: "artifact_has_no_deployed_bytecode" };
  const leftRaw = maskedBytecode(onchain, artifact.immutableReferences, artifact.deployedLinkReferences);
  const rightRaw = maskedBytecode(deployed, artifact.immutableReferences, artifact.deployedLinkReferences);
  const immutableValues = {};
  for (const [sourceId, references] of Object.entries(artifact.immutableReferences ?? {})) {
    immutableValues[sourceId] = references.map((reference) => `0x${onchain.replace(/^0x/, "").slice(reference.start * 2, (reference.start + reference.length) * 2)}`);
  }
  const libraryValues = {};
  for (const [sourceName, libraries] of Object.entries(artifact.deployedLinkReferences ?? {})) {
    for (const [libraryName, references] of Object.entries(libraries ?? {})) {
      libraryValues[`${sourceName}:${libraryName}`] = references.map((reference) => `0x${onchain.replace(/^0x/, "").slice(reference.start * 2, (reference.start + reference.length) * 2)}`);
    }
  }
  if (leftRaw === rightRaw) return { match: "full_match", metadataStripped: false, immutableValues, libraryValues };
  const left = stripCborMetadata(leftRaw);
  const right = stripCborMetadata(rightRaw);
  if (left === right) return { match: "partial_match", metadataStripped: true, immutableValues, libraryValues };
  return { match: "mismatch", reason: "runtime_bytecode_differs" };
}

export function extractPush4Selectors(bytecode) {
  const clean = typeof bytecode === "string" ? bytecode.replace(/^0x/, "").toLowerCase() : "";
  const selectors = new Set();
  for (const match of clean.matchAll(/63([0-9a-f]{8})(?:14|80[0-9a-f]{0,16}14)/g)) selectors.add(`0x${match[1]}`);
  return [...selectors].sort();
}

function invariant(condition, message) {
  if (!condition) throw new Error(`Manifest validation failed: ${message}`);
}

function validConfidenceBasis(value) {
  return (
    value &&
    typeof value === "object" &&
    Number.isFinite(value.confidence) &&
    value.confidence >= 0 &&
    value.confidence <= 1 &&
    typeof value.basis === "string" &&
    value.basis.trim().length > 0
  );
}

export function validateManifest(manifest) {
  invariant(manifest && typeof manifest === "object", "root must be an object");
  invariant(manifest.manifest_version === "1.3.0", "manifest_version must be 1.3.0");
  invariant(typeof manifest.run?.id === "string", "run.id is required");
  invariant(typeof manifest.run?.repo?.url === "string", "run.repo.url is required");
  invariant(typeof manifest.run?.repo?.commit === "string" && /^[0-9a-f]{40}$/i.test(manifest.run.repo.commit), "run.repo.commit must be a full Git commit");
  invariant(Array.isArray(manifest.run?.completed_phases), "run.completed_phases must be an array");
  invariant(Array.isArray(manifest.contracts), "contracts must be an array");
  invariant(Array.isArray(manifest.privileged_functions), "privileged_functions must be an array");
  invariant(Array.isArray(manifest.roles), "roles must be an array");

  const contractIds = new Set();
  for (const contract of manifest.contracts) {
    invariant(typeof contract.id === "string" && contract.id.length > 0, "every contract needs an id");
    invariant(!contractIds.has(contract.id), `duplicate contract id ${contract.id}`);
    contractIds.add(contract.id);
    invariant(/^0x[0-9a-f]{40}$/i.test(contract.address), `invalid contract address for ${contract.id}`);
    invariant(["full_match", "partial_match", "mismatch", "no_source"].includes(contract.verification?.match), `invalid verification match for ${contract.id}`);
    if (contract.criticality !== null && contract.criticality !== undefined) {
      invariant(validConfidenceBasis(contract.criticality), `criticality for ${contract.id} needs confidence and basis`);
    }
  }

  const functionIds = new Set();
  for (const fn of manifest.privileged_functions) {
    invariant(typeof fn.id === "string" && fn.id.length > 0, "every function needs an id");
    invariant(!functionIds.has(fn.id), `duplicate function id ${fn.id}`);
    functionIds.add(fn.id);
    if (fn.interpretation !== null && fn.interpretation !== undefined) {
      invariant(validConfidenceBasis(fn.interpretation), `interpretation for ${fn.id} needs confidence and basis`);
    }
  }

  const roleIds = new Set();
  for (const role of manifest.roles) {
    invariant(typeof role.id === "string" && role.id.length > 0, "every role needs an id");
    invariant(!roleIds.has(role.id), `duplicate role id ${role.id}`);
    roleIds.add(role.id);
    invariant(Array.isArray(role.holders), `holders for ${role.id} must be an array`);
    if (role.semantic !== null && role.semantic !== undefined) {
      invariant(validConfidenceBasis(role.semantic), `semantic label for ${role.id} needs confidence and basis`);
    }
  }

  const knownIds = new Set([...contractIds, ...functionIds, ...roleIds]);
  for (const recommendation of manifest.monitoring_plan?.recommendations ?? []) {
    invariant(Array.isArray(recommendation.factIds), "monitoring recommendation factIds must be an array");
    invariant(recommendation.factIds.every((id) => knownIds.has(id)), "monitoring recommendation references an unknown fact");
    invariant(validConfidenceBasis(recommendation), "monitoring recommendation needs confidence and basis");
  }
  return manifest;
}

function holderAddresses(role) {
  return new Set((role?.holders ?? []).map((holder) => holder.address?.toLowerCase()).filter(Boolean));
}

export function diffManifests(previous, next) {
  if (!previous) return { baseline: true, changes: [] };
  const previousKind = previous.run?.execution_plan?.repositoryAssessment?.kind;
  const nextKind = next.run?.execution_plan?.repositoryAssessment?.kind;
  if (!previousKind || !nextKind || previousKind !== nextKind) {
    return { baseline: true, reason: "incompatible_or_legacy_scope", previousRunId: previous.run?.id ?? null, changes: [] };
  }
  const changes = [];
  const previousContracts = new Map(previous.contracts.map((contract) => [contract.id, contract]));
  const nextContracts = new Map(next.contracts.map((contract) => [contract.id, contract]));
  for (const [id, contract] of nextContracts) {
    if (!previousContracts.has(id)) changes.push({ kind: "contract_added", id, address: contract.address });
    else {
      const before = previousContracts.get(id);
      if (before.proxy?.implementation !== contract.proxy?.implementation) {
        changes.push({ kind: "implementation_changed", id, before: before.proxy?.implementation ?? null, after: contract.proxy?.implementation ?? null });
      }
    }
  }
  for (const [id, contract] of previousContracts) {
    if (!nextContracts.has(id)) changes.push({ kind: "contract_removed", id, address: contract.address });
  }
  const previousRoles = new Map(previous.roles.map((role) => [role.id, role]));
  for (const role of next.roles) {
    const before = holderAddresses(previousRoles.get(role.id));
    const after = holderAddresses(role);
    for (const address of after) if (!before.has(address)) changes.push({ kind: "role_holder_added", roleId: role.id, address });
    for (const address of before) if (!after.has(address)) changes.push({ kind: "role_holder_removed", roleId: role.id, address });
  }
  return { baseline: false, previousRunId: previous.run?.id ?? null, changes };
}
