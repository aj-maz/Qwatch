import catalog from "../../dashboard/catalog.json" with { type: "json" };

const ID_PATTERN = /^[a-z][a-z0-9._:-]{0,127}$/i;
const COLLECTION_MODES = new Set(["quick_action", "form", "conversation"]);
const PRIORITIES = new Set(["blocking", "important", "optional"]);
const LAYOUT_ZONES = new Set(["primary", "supporting", "full"]);
const LAYOUT_EMPHASIS = new Set(["high", "normal", "quiet"]);
const DATASET_TARGET_KINDS = {
  "attention.list": ["attention_item"],
  "changes.material": ["material_change"],
  "authority.exposure": ["authority_holder"],
  "verification.coverage": [],
  "admin_input.open_requests": [],
};
const componentById = new Map(catalog.components.map((entry) => [entry.id, entry]));
const datasetById = new Map(catalog.datasets.map((entry) => [entry.id, entry]));
const capabilityByRef = new Map(
  catalog.feedbackCapabilities.map((entry) => [`${entry.id}@${entry.version}`, entry]),
);

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function boundedText(value, name, maxLength, { optional = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (optional) return undefined;
    throw new Error(`${name} is required`);
  }
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new Error(`${name} must be a non-empty string no longer than ${maxLength} characters`);
  }
  return value.trim();
}

function identifier(value, name) {
  const result = boundedText(value, name, 128);
  if (!ID_PATTERN.test(result)) throw new Error(`${name} is not a valid identifier`);
  return result;
}

function jsonValue(value, depth = 0) {
  if (depth > 8) throw new Error("Dashboard values cannot be nested more than 8 levels");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (value.length > 100) throw new Error("Dashboard arrays are capped at 100 entries");
    return value.map((entry) => jsonValue(entry, depth + 1));
  }
  const candidate = object(value);
  if (!candidate) throw new Error("Dashboard values must be JSON serializable");
  const entries = Object.entries(candidate);
  if (entries.length > 100) throw new Error("Dashboard objects are capped at 100 fields");
  return Object.fromEntries(entries.map(([key, entry]) => [boundedText(key, "JSON key", 128), jsonValue(entry, depth + 1)]));
}

function validateString(value, schema, path) {
  if (typeof value !== "string") throw new Error(`${path} must be a string`);
  if (schema.minLength !== undefined && value.trim().length < schema.minLength) throw new Error(`${path} is too short`);
  if (schema.maxLength !== undefined && value.length > schema.maxLength) throw new Error(`${path} is too long`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) throw new Error(`${path} must be one of ${schema.enum.join(", ")}`);
  if (schema.format === "date-time" && Number.isNaN(Date.parse(value))) throw new Error(`${path} must be a valid date and time`);
  return value.trim();
}

export function validateSchemaValue(value, schema, path = "input", { allowMissing = false } = {}) {
  if (!schema || schema.type !== "object") throw new Error("Feedback capability has an unsupported input schema");
  const candidate = object(value);
  if (!candidate) throw new Error(`${path} must be an object`);
  const properties = object(schema.properties) ?? {};
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const result = {};
  if (!allowMissing) {
    for (const field of required) {
      if (candidate[field] === undefined || candidate[field] === null || candidate[field] === "") {
        throw new Error(`${path}.${field} is required`);
      }
    }
  }
  for (const [key, fieldValue] of Object.entries(candidate)) {
    const fieldSchema = properties[key];
    if (!fieldSchema) {
      if (schema.additionalProperties === false) throw new Error(`${path}.${key} is not allowed`);
      continue;
    }
    if (fieldValue === undefined || fieldValue === null || fieldValue === "") continue;
    if (fieldSchema.type === "string") result[key] = validateString(fieldValue, fieldSchema, `${path}.${key}`);
    else throw new Error(`${path}.${key} uses an unsupported field type`);
  }
  return result;
}

export function feedbackCapability(reference) {
  const value = capabilityByRef.get(reference);
  if (!value) throw new Error(`Unknown feedback capability: ${reference}`);
  return value;
}

function normalizeInteraction(value, componentId, datasetId, index) {
  const candidate = object(value);
  if (!candidate) throw new Error(`blocks[].interactions[${index}] must be an object`);
  const capabilityRef = boundedText(candidate.capability, "interaction capability", 180);
  const capability = feedbackCapability(capabilityRef);
  const target = boundedText(candidate.target, "interaction target", 200);
  if (!target.startsWith("$")) throw new Error("Interaction targets must be data references beginning with $");
  const targetKinds = target === "$block.id" ? ["dashboard_block"] : DATASET_TARGET_KINDS[datasetId] ?? [];
  if (targetKinds.length === 0 || !targetKinds.some((kind) => capability.targetKinds.includes(kind))) {
    throw new Error(`${capabilityRef} is not compatible with ${target} from ${datasetId}`);
  }
  const presentation = object(candidate.presentation) ?? {};
  const collection = object(candidate.collection) ?? {};
  const modes = Array.isArray(collection.modes)
    ? [...new Set(collection.modes.filter((mode) => COLLECTION_MODES.has(mode)))].slice(0, 3)
    : ["form", "conversation"];
  if (modes.length === 0) throw new Error(`Interaction ${capabilityRef} needs a supported collection mode`);
  const allowedFields = new Set(Object.keys(capability.inputSchema.properties ?? {}));
  const fields = Array.isArray(collection.fields)
    ? [...new Set(collection.fields.filter((field) => typeof field === "string" && allowedFields.has(field)))].slice(0, 20)
    : [...allowedFields];
  for (const required of capability.inputSchema.required ?? []) {
    if (!fields.includes(required)) fields.push(required);
  }
  return {
    capability: capabilityRef,
    target,
    presentation: {
      label: boundedText(presentation.label ?? capability.title, "interaction label", 80),
      description: boundedText(presentation.description ?? capability.description, "interaction description", 300, { optional: true }),
      importance: ["primary", "secondary", "overflow"].includes(presentation.importance) ? presentation.importance : "secondary",
    },
    collection: { modes, fields, agentPrefill: collection.agentPrefill !== false },
    componentId,
  };
}

function normalizeBlock(value, index) {
  const candidate = object(value);
  if (!candidate) throw new Error(`blocks[${index}] must be an object`);
  const id = identifier(candidate.id, `blocks[${index}].id`);
  const componentId = boundedText(candidate.component, `blocks[${index}].component`, 100);
  const component = componentById.get(componentId);
  if (!component) throw new Error(`Unknown dashboard component: ${componentId}`);
  const componentVersion = Number(candidate.componentVersion ?? component.version);
  if (componentVersion !== component.version) throw new Error(`Unsupported ${componentId} version: ${componentVersion}`);
  const data = object(candidate.data);
  if (!data) throw new Error(`blocks[${index}].data is required`);
  const datasetId = boundedText(data.dataset, `blocks[${index}].data.dataset`, 100);
  const dataset = datasetById.get(datasetId);
  if (!dataset || !component.compatibleDatasets.includes(datasetId)) {
    throw new Error(`${datasetId} is not compatible with ${componentId}`);
  }
  const rawParams = object(data.params) ?? {};
  const params = Object.fromEntries(
    Object.entries(rawParams)
      .filter(([key]) => dataset.params.includes(key))
      .map(([key, entry]) => [key, jsonValue(entry)]),
  );
  const layout = object(candidate.layout) ?? {};
  const columns = Math.max(4, Math.min(12, Math.floor(Number(layout.columns) || 12)));
  const zone = LAYOUT_ZONES.has(layout.zone) ? layout.zone : component.defaultZone;
  const emphasis = LAYOUT_EMPHASIS.has(layout.emphasis) ? layout.emphasis : component.defaultEmphasis;
  const interactions = Array.isArray(candidate.interactions)
    ? candidate.interactions.slice(0, 8).map((entry, interactionIndex) => normalizeInteraction(entry, id, datasetId, interactionIndex))
    : [];
  return {
    id,
    title: boundedText(candidate.title ?? component.title, `blocks[${index}].title`, 120),
    description: boundedText(candidate.description, `blocks[${index}].description`, 500, { optional: true }),
    component: componentId,
    componentVersion,
    data: { dataset: datasetId, params },
    layout: { columns, order: index, zone, emphasis },
    interactions,
  };
}

function normalizeInputRequest(value, index) {
  const candidate = object(value);
  if (!candidate) throw new Error(`inputRequests[${index}] must be an object`);
  const target = object(candidate.target);
  if (!target) throw new Error(`inputRequests[${index}].target is required`);
  const capabilityRef = boundedText(candidate.capability, `inputRequests[${index}].capability`, 180);
  const capability = feedbackCapability(capabilityRef);
  const targetKind = identifier(target.kind, `inputRequests[${index}].target.kind`);
  if (!capability.targetKinds.includes(targetKind)) {
    throw new Error(`${capabilityRef} cannot target ${targetKind}`);
  }
  return {
    id: identifier(candidate.id, `inputRequests[${index}].id`),
    target: { kind: targetKind, id: boundedText(target.id, `inputRequests[${index}].target.id`, 300) },
    capability: capabilityRef,
    title: boundedText(candidate.title, `inputRequests[${index}].title`, 120),
    question: boundedText(candidate.question, `inputRequests[${index}].question`, 500),
    whyNeeded: boundedText(candidate.whyNeeded, `inputRequests[${index}].whyNeeded`, 800),
    priority: PRIORITIES.has(candidate.priority) ? candidate.priority : "important",
    evidenceRefs: Array.isArray(candidate.evidenceRefs)
      ? candidate.evidenceRefs.filter((entry) => typeof entry === "string" && entry.trim()).slice(0, 20).map((entry) => entry.slice(0, 1000))
      : [],
    expiresAt: typeof candidate.expiresAt === "string" && !Number.isNaN(Date.parse(candidate.expiresAt)) ? candidate.expiresAt : undefined,
  };
}

export function validateDashboardSpec(value) {
  const candidate = object(value);
  if (!candidate) throw new Error("Dashboard spec must be an object");
  if (candidate.schemaVersion !== catalog.schemaVersion) throw new Error("Unsupported dashboard schema version");
  if (candidate.catalogVersion !== catalog.catalogVersion) throw new Error("Unsupported dashboard catalog version");
  const intent = object(candidate.intent);
  if (!intent) throw new Error("Dashboard intent is required");
  if (!Array.isArray(candidate.blocks) || candidate.blocks.length === 0 || candidate.blocks.length > 12) {
    throw new Error("Dashboard needs between 1 and 12 blocks");
  }
  const blocks = candidate.blocks.map(normalizeBlock);
  if (new Set(blocks.map((block) => block.id)).size !== blocks.length) throw new Error("Dashboard block IDs must be unique");
  const inputRequests = Array.isArray(candidate.inputRequests)
    ? candidate.inputRequests.slice(0, 8).map(normalizeInputRequest)
    : [];
  return {
    schemaVersion: catalog.schemaVersion,
    catalogVersion: catalog.catalogVersion,
    title: boundedText(candidate.title, "dashboard title", 120),
    summary: boundedText(candidate.summary, "dashboard summary", 800, { optional: true }),
    intent: {
      audience: boundedText(intent.audience, "intent.audience", 100),
      objective: boundedText(intent.objective, "intent.objective", 200),
      horizon: boundedText(intent.horizon, "intent.horizon", 100),
    },
    blocks,
    inputRequests,
  };
}

export function publicCatalog() {
  return catalog;
}
