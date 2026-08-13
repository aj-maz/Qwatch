import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeSelfExtensionRequest,
  SELF_EXTENSION_MAX_SOURCE_BYTES,
  validateExtensionValue,
  verifySmokeResult,
} from "../src/self-extension-contract.mjs";

function request(overrides = {}) {
  return {
    runId: "run_cactus_123",
    extensionId: "qwatch.extension.cactus-governance",
    gap: {
      objective: "Discover a Cactus organization and return governance contract candidates.",
      basis: "The active World has contract adjudication but no name-to-Cactus organization resolver.",
      assumptions: ["Only public governance pages are queried."],
      limitations: ["A public page may omit contracts or require JavaScript rendering."],
    },
    tool: {
      name: "ext_cactus_governance_discover",
      description: "Resolve a public Cactus governance page into bounded contract candidates.",
      inputSchema: {
        type: "object",
        properties: {
          runId: { type: "string", maxLength: 128 },
          organizationUrl: { type: "string", minLength: 8, maxLength: 2_000 },
        },
        required: ["runId", "organizationUrl"],
        additionalProperties: false,
      },
      outputSchema: {
        type: "object",
        properties: {
          organizationUrl: { type: "string", maxLength: 2_000 },
          candidates: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                address: { type: "string", maxLength: 42 },
                basis: { type: "string", maxLength: 500 },
              },
              required: ["address", "basis"],
              additionalProperties: false,
            },
          },
        },
        required: ["organizationUrl", "candidates"],
        additionalProperties: false,
      },
    },
    source: {
      dockerfile: "FROM node:22-alpine\nCOPY src /app\nENTRYPOINT [\"node\",\"/app/index.mjs\"]",
      files: [{ path: "src/index.mjs", content: "console.log('{}')" }, { path: "src/index.test.mjs", content: "// fixture" }],
      testCommand: ["node", "--test", "/app/index.test.mjs"],
    },
    initialArguments: { runId: "run_cactus_123", organizationUrl: "https://www.tally.xyz/gov/example" },
    smokeAssertions: [{ path: "organizationUrl", operator: "equals", value: "https://www.tally.xyz/gov/example" }, { path: "candidates", operator: "exists" }],
    networkPolicy: "egress",
    ...overrides,
  };
}

test("normalizes a deterministic, bounded, run-scoped self-extension request", () => {
  const first = normalizeSelfExtensionRequest(request());
  const second = normalizeSelfExtensionRequest(request());
  assert.equal(first.requestHash, second.requestHash);
  assert.equal(first.schemaVersion, "qwatch-self-extension-request-v1");
  assert.equal(first.tool.inputSchema.additionalProperties, false);
  assert.equal(first.source.sourceBytes, Buffer.byteLength(first.source.dockerfile) + first.source.files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0));
  assert.equal(first.networkPolicy, "egress");
});

test("validates initial arguments and independently checks smoke output", () => {
  const normalized = normalizeSelfExtensionRequest(request());
  assert.doesNotThrow(() => validateExtensionValue(normalized.tool.inputSchema, normalized.initialArguments));
  const output = { organizationUrl: normalized.initialArguments.organizationUrl, candidates: [{ address: "0x1111111111111111111111111111111111111111", basis: "contracts panel" }] };
  assert.deepEqual(verifySmokeResult(normalized, output), { result: output, resultBytes: Buffer.byteLength(JSON.stringify(output)), verified: true });
  assert.throws(() => verifySmokeResult(normalized, { organizationUrl: "wrong", candidates: [] }), /Smoke assertion failed/);
});

test("rejects schema escape and unbounded schema shapes", () => {
  assert.throws(() => normalizeSelfExtensionRequest(request({ tool: { ...request().tool, inputSchema: { ...request().tool.inputSchema, additionalProperties: true } } })), /additionalProperties must be false/);
  assert.throws(() => normalizeSelfExtensionRequest(request({ tool: { ...request().tool, inputSchema: { ...request().tool.inputSchema, $ref: "https://attacker.invalid/schema" } } })), /\$ref is not allowed/);
  const noRunId = structuredClone(request()); delete noRunId.tool.inputSchema.properties.runId; noRunId.tool.inputSchema.required = ["organizationUrl"];
  assert.throws(() => normalizeSelfExtensionRequest(noRunId), /must require a string runId/);
});

test("rejects unsafe source paths, oversized source, and missing tests", () => {
  assert.throws(() => normalizeSelfExtensionRequest(request({ source: { ...request().source, files: [{ path: "../escape", content: "x" }] } })), /path is unsafe/);
  assert.throws(() => normalizeSelfExtensionRequest(request({ source: { ...request().source, dockerfile: `FROM scratch\n# ${"x".repeat(SELF_EXTENSION_MAX_SOURCE_BYTES)}` } })), /source\.dockerfile|source exceeds/);
  assert.throws(() => normalizeSelfExtensionRequest(request({ source: { ...request().source, testCommand: [] } })), /testCommand/);
  assert.throws(() => normalizeSelfExtensionRequest(request({ source: { ...request().source, files: [{ path: "src/index.mjs", content: 'const token = "Bearer abcdefghijklmnopqrstuvwxyz"' }] } })), /secret material/);
});

test("rejects reserved aliases, malformed objectives, secret material, and cross-run invocation", () => {
  assert.throws(() => normalizeSelfExtensionRequest(request(), { reservedToolNames: ["ext_cactus_governance_discover"] }), /collides/);
  assert.throws(() => normalizeSelfExtensionRequest(request({ gap: { ...request().gap, objective: "too short" } })), /gap\.objective/);
  assert.throws(() => normalizeSelfExtensionRequest(request({ initialArguments: { runId: "run_cactus_123", organizationUrl: "https://user:password@example.com" } })), /secret material/);
  assert.throws(() => normalizeSelfExtensionRequest(request({ initialArguments: { runId: "another_run", organizationUrl: "https://www.tally.xyz/gov/example" } })), /must match/);
});
