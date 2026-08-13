import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  assertManifestPersistenceBudget,
  externalizeContractBytecode,
  MANIFEST_PERSISTENCE_BUDGET_BYTES,
} from "../src/phases.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

test("externalizes repeated deployed bytecode and keeps the Convex projection bounded", () => {
  const contracts = Array.from({ length: 655 }, (_, index) => ({
    id: `1:0x${index.toString(16).padStart(40, "0")}`,
    address: `0x${index.toString(16).padStart(40, "0")}`,
    chainId: 1,
    contractName: `Contract${index}`,
    status: "resolved",
    deployedBytecode: `0x${"ab".repeat(900)}`,
    verification: { rung: "bytecode_only", match: "no_source" },
  }));
  const inlineBytes = Buffer.byteLength(JSON.stringify({ manifest: { contracts }, reportMarkdown: "# Report" }));
  assert.ok(inlineBytes > 1024 * 1024, `fixture must reproduce the platform limit, measured ${inlineBytes}`);

  const projectedContracts = contracts.map(externalizeContractBytecode);
  const manifest = { contracts: projectedContracts };
  const measuredBytes = assertManifestPersistenceBudget(manifest, "# Report");
  assert.ok(measuredBytes < MANIFEST_PERSISTENCE_BUDGET_BYTES);

  for (const [index, projected] of projectedContracts.entries()) {
    assert.equal("deployedBytecode" in projected, false);
    assert.equal(projected.deployed_bytecode_ref, `artifacts/facts/fact-tables.json#/contracts/${index}/deployedBytecode`);
    assert.equal(projected.deployed_bytecode_hash, sha256(contracts[index].deployedBytecode));
    assert.equal(projected.deployed_bytecode_size, Buffer.byteLength(contracts[index].deployedBytecode));
  }
});

test("fails locally with measured bytes before an oversized projection reaches Convex", () => {
  assert.throws(
    () => assertManifestPersistenceBudget({ contracts: [{ evidence: "x".repeat(1_000) }] }, "report", 100),
    /Manifest projection exceeds the persistence budget \(.* bytes > 100 bytes\)/,
  );
});
