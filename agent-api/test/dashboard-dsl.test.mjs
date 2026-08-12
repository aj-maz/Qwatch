import assert from "node:assert/strict";
import test from "node:test";

import {
  feedbackCapability,
  publicCatalog,
  validateDashboardSpec,
  validateSchemaValue,
} from "../src/dashboard-dsl.mjs";

function validSpec() {
  const catalog = publicCatalog();
  return {
    schemaVersion: catalog.schemaVersion,
    catalogVersion: catalog.catalogVersion,
    title: "Security operations",
    summary: "A compact dashboard for current DAO concerns.",
    intent: { audience: "Security council", objective: "Triage risks", horizon: "current baseline" },
    blocks: [
      {
        id: "urgent-attention",
        component: "attention.queue",
        componentVersion: 1,
        data: { dataset: "attention.list", params: { limit: 8, ignored: "removed" } },
        layout: { columns: 12, zone: "primary", emphasis: "high" },
        interactions: [
          {
            capability: "attention.mark_expected@1",
            target: "$item.id",
            presentation: { label: "Expected", importance: "primary" },
            collection: { modes: ["form", "conversation"], fields: ["reason", "validUntil"], agentPrefill: true },
          },
        ],
      },
    ],
    inputRequests: [],
  };
}

test("validates and normalizes a bidirectional dashboard spec", () => {
  const value = validateDashboardSpec(validSpec());
  assert.equal(value.blocks[0].component, "attention.queue");
  assert.deepEqual(value.blocks[0].layout, { columns: 12, order: 0, zone: "primary", emphasis: "high" });
  assert.deepEqual(value.blocks[0].data.params, { limit: 8 });
  assert.equal(value.blocks[0].interactions[0].capability, "attention.mark_expected@1");
});

test("falls back to component hierarchy defaults", () => {
  const value = validSpec();
  value.blocks[0].layout = { columns: 6, zone: "everything", emphasis: "loudest" };
  const normalized = validateDashboardSpec(value);
  assert.deepEqual(normalized.blocks[0].layout, { columns: 6, order: 0, zone: "primary", emphasis: "high" });
});

test("rejects unknown components and incompatible datasets", () => {
  const unknown = validSpec();
  unknown.blocks[0].component = "arbitrary.react.component";
  assert.throws(() => validateDashboardSpec(unknown), /Unknown dashboard component/);

  const incompatible = validSpec();
  incompatible.blocks[0].data.dataset = "authority.exposure";
  assert.throws(() => validateDashboardSpec(incompatible), /not compatible/);
});

test("validates feedback with full and partial collection modes", () => {
  const capability = feedbackCapability("attention.mark_expected@1");
  assert.deepEqual(
    validateSchemaValue({ reason: "Approved by proposal 42", approvalRef: "proposal:42" }, capability.inputSchema),
    { reason: "Approved by proposal 42", approvalRef: "proposal:42" },
  );
  assert.deepEqual(validateSchemaValue({ approvalRef: "proposal:42" }, capability.inputSchema, "feedback", { allowMissing: true }), { approvalRef: "proposal:42" });
  assert.throws(() => validateSchemaValue({ approvalRef: "proposal:42" }, capability.inputSchema), /reason is required/);
  assert.throws(() => validateSchemaValue({ reason: "Expected", arbitraryMutation: "run" }, capability.inputSchema), /not allowed/);
});

test("rejects input requests whose capability cannot target the entity", () => {
  const value = validSpec();
  value.inputRequests = [
    {
      id: "identify-change",
      target: { kind: "material_change", id: "change:1" },
      capability: "entity.identify_wallet@1",
      title: "Identify this",
      question: "Who controls it?",
      whyNeeded: "Ownership affects response routing.",
      priority: "important",
      evidenceRefs: ["change:1"],
    },
  ];
  assert.throws(() => validateDashboardSpec(value), /cannot target material_change/);
});
