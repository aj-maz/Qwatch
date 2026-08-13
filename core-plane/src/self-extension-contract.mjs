import { createHash } from "node:crypto";

export const SELF_EXTENSION_MAX_SOURCE_BYTES = 512 * 1024;
export const SELF_EXTENSION_MAX_ARGUMENT_BYTES = 64 * 1024;
export const SELF_EXTENSION_MAX_RESULT_BYTES = 1024 * 1024;

const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{6,128}$/;
const EXTENSION_ID_PATTERN = /^qwatch\.extension\.[a-z0-9][a-z0-9._-]{2,80}$/;
const TOOL_NAME_PATTERN = /^ext_[a-z0-9][a-z0-9_]{2,62}$/;
const SAFE_PATH_PATTERN = /^[A-Za-z0-9._/-]{1,240}$/;
const ALLOWED_SCHEMA_TYPES = new Set(["object", "array", "string", "integer", "number", "boolean"]);
const SECRET_KEY_PATTERN = /(?:^|_)(?:api_?key|secret|password|passwd|private_?key|access_?token|refresh_?token|authorization)(?:$|_)/i;
const SECRET_VALUE_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bBearer\s+[A-Za-z0-9._~-]{16,}\b/i,
  /https?:\/\/[^\s/@:]+:[^\s/@]+@/i,
];

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function hash(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function boundedText(value, label, minimum, maximum) {
  if (typeof value !== "string" || value.trim().length < minimum || value.length > maximum || value.includes("\0")) {
    throw new Error(`${label} must be ${minimum}-${maximum} characters`);
  }
  return value.trim();
}

function boundedTextArray(value, label, { minimumItems = 1, maximumItems = 20, maximumLength = 500 } = {}) {
  if (!Array.isArray(value) || value.length < minimumItems || value.length > maximumItems) {
    throw new Error(`${label} must contain ${minimumItems}-${maximumItems} entries`);
  }
  return value.map((entry, index) => boundedText(entry, `${label}[${index}]`, 1, maximumLength));
}

function assertNoSecretMaterial(value, path = "initialArguments") {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoSecretMaterial(entry, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) throw new Error(`${path}.${key} may contain secret material`);
      assertNoSecretMaterial(nested, `${path}.${key}`);
    }
    return;
  }
  if (typeof value === "string" && SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value))) {
    throw new Error(`${path} may contain secret material`);
  }
}

function normalizeEnum(value, label) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) throw new Error(`${label} must contain 1-50 values`);
  for (const entry of value) {
    if (!["string", "number", "boolean"].includes(typeof entry) && entry !== null) throw new Error(`${label} contains an unsupported value`);
  }
  return [...new Set(value)];
}

export function normalizeExtensionSchema(schema, { label = "schema", requireRunId = false, depth = 0 } = {}) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || depth > 5) throw new Error(`${label} must be a bounded JSON schema`);
  if (!ALLOWED_SCHEMA_TYPES.has(schema.type)) throw new Error(`${label}.type is unsupported`);
  const allowedCommon = new Set(["type", "description", "enum"]);
  let allowed = allowedCommon;
  const normalized = { type: schema.type };
  if (schema.description !== undefined) normalized.description = boundedText(schema.description, `${label}.description`, 1, 500);
  if (schema.enum !== undefined) normalized.enum = normalizeEnum(schema.enum, `${label}.enum`);
  if (schema.type === "object") {
    allowed = new Set([...allowedCommon, "properties", "required", "additionalProperties"]);
    if (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties) || Object.keys(schema.properties).length > 32) {
      throw new Error(`${label}.properties must contain at most 32 fields`);
    }
    if (schema.additionalProperties !== false) throw new Error(`${label}.additionalProperties must be false`);
    const properties = {};
    for (const [name, child] of Object.entries(schema.properties)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)) throw new Error(`${label}.properties contains an invalid name`);
      properties[name] = normalizeExtensionSchema(child, { label: `${label}.properties.${name}`, depth: depth + 1 });
    }
    const required = schema.required === undefined ? [] : schema.required;
    if (!Array.isArray(required) || required.length > Object.keys(properties).length || required.some((name) => typeof name !== "string" || !(name in properties))) {
      throw new Error(`${label}.required must reference declared properties`);
    }
    if (requireRunId && (properties.runId?.type !== "string" || !required.includes("runId"))) {
      throw new Error(`${label} must require a string runId property`);
    }
    normalized.properties = properties;
    normalized.required = [...new Set(required)];
    normalized.additionalProperties = false;
  } else if (schema.type === "array") {
    allowed = new Set([...allowedCommon, "items", "maxItems", "minItems"]);
    if (!Number.isInteger(schema.maxItems) || schema.maxItems < 1 || schema.maxItems > 100) throw new Error(`${label}.maxItems must be 1-100`);
    if (schema.minItems !== undefined && (!Number.isInteger(schema.minItems) || schema.minItems < 0 || schema.minItems > schema.maxItems)) throw new Error(`${label}.minItems is invalid`);
    normalized.items = normalizeExtensionSchema(schema.items, { label: `${label}.items`, depth: depth + 1 });
    normalized.maxItems = schema.maxItems;
    if (schema.minItems !== undefined) normalized.minItems = schema.minItems;
  } else if (schema.type === "string") {
    allowed = new Set([...allowedCommon, "minLength", "maxLength"]);
    if (!Number.isInteger(schema.maxLength) || schema.maxLength < 1 || schema.maxLength > 20_000) throw new Error(`${label}.maxLength must be 1-20000`);
    if (schema.minLength !== undefined && (!Number.isInteger(schema.minLength) || schema.minLength < 0 || schema.minLength > schema.maxLength)) throw new Error(`${label}.minLength is invalid`);
    normalized.maxLength = schema.maxLength;
    if (schema.minLength !== undefined) normalized.minLength = schema.minLength;
  } else if (["integer", "number"].includes(schema.type)) {
    allowed = new Set([...allowedCommon, "minimum", "maximum"]);
    if (schema.minimum !== undefined && !Number.isFinite(schema.minimum)) throw new Error(`${label}.minimum is invalid`);
    if (schema.maximum !== undefined && !Number.isFinite(schema.maximum)) throw new Error(`${label}.maximum is invalid`);
    if (schema.minimum !== undefined && schema.maximum !== undefined && schema.minimum > schema.maximum) throw new Error(`${label} numeric bounds are invalid`);
    if (schema.minimum !== undefined) normalized.minimum = schema.minimum;
    if (schema.maximum !== undefined) normalized.maximum = schema.maximum;
  }
  for (const key of Object.keys(schema)) if (!allowed.has(key)) throw new Error(`${label}.${key} is not allowed`);
  return normalized;
}

export function validateExtensionValue(schema, value, path = "value") {
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path} must be an object`);
    for (const required of schema.required ?? []) if (value[required] === undefined) throw new Error(`${path}.${required} is required`);
    for (const key of Object.keys(value)) if (!(key in (schema.properties ?? {}))) throw new Error(`${path}.${key} is not allowed`);
    for (const [key, nested] of Object.entries(value)) validateExtensionValue(schema.properties[key], nested, `${path}.${key}`);
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) throw new Error(`${path} must be an array`);
    if (schema.minItems !== undefined && value.length < schema.minItems) throw new Error(`${path} is below minItems`);
    if (value.length > schema.maxItems) throw new Error(`${path} exceeds maxItems`);
    value.forEach((entry, index) => validateExtensionValue(schema.items, entry, `${path}[${index}]`));
  } else if (schema.type === "string") {
    if (typeof value !== "string") throw new Error(`${path} must be a string`);
    if (schema.minLength !== undefined && value.length < schema.minLength) throw new Error(`${path} is too short`);
    if (value.length > schema.maxLength) throw new Error(`${path} is too long`);
  } else if (schema.type === "integer") {
    if (!Number.isSafeInteger(value)) throw new Error(`${path} must be an integer`);
  } else if (schema.type === "number") {
    if (!Number.isFinite(value)) throw new Error(`${path} must be a number`);
  } else if (schema.type === "boolean" && typeof value !== "boolean") {
    throw new Error(`${path} must be a boolean`);
  }
  if (["integer", "number"].includes(schema.type)) {
    if (schema.minimum !== undefined && value < schema.minimum) throw new Error(`${path} is below minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) throw new Error(`${path} exceeds maximum`);
  }
  if (schema.enum && !schema.enum.some((entry) => Object.is(entry, value))) throw new Error(`${path} is not an allowed value`);
  return value;
}

function normalizeFiles(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 40) throw new Error("source.files must contain 1-40 files");
  const seen = new Set();
  let totalBytes = 0;
  const normalized = files.map((file, index) => {
    if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error(`source.files[${index}] must be an object`);
    if (Object.keys(file).some((key) => !["path", "content"].includes(key))) throw new Error(`source.files[${index}] contains an unsupported field`);
    if (typeof file.path !== "string" || !SAFE_PATH_PATTERN.test(file.path) || file.path.startsWith("/") || file.path.split("/").includes("..")) throw new Error(`source.files[${index}].path is unsafe`);
    if (seen.has(file.path)) throw new Error(`source.files contains duplicate path ${file.path}`);
    if (typeof file.content !== "string" || file.content.length > 128 * 1024 || file.content.includes("\0")) throw new Error(`source.files[${index}].content is invalid`);
    seen.add(file.path);
    totalBytes += Buffer.byteLength(file.content);
    return { path: file.path, content: file.content };
  });
  return { files: normalized, totalBytes };
}

function normalizeTestCommand(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32 || value.some((entry) => typeof entry !== "string" || entry.length < 1 || entry.length > 500 || entry.includes("\0"))) {
    throw new Error("source.testCommand must contain 1-32 bounded arguments");
  }
  return [...value];
}

function normalizeSmokeAssertions(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) throw new Error("smokeAssertions must contain 1-20 assertions");
  return value.map((assertion, index) => {
    if (!assertion || typeof assertion !== "object" || Array.isArray(assertion)) throw new Error(`smokeAssertions[${index}] must be an object`);
    if (Object.keys(assertion).some((key) => !["path", "operator", "value"].includes(key))) throw new Error(`smokeAssertions[${index}] contains an unsupported field`);
    const path = boundedText(assertion.path, `smokeAssertions[${index}].path`, 1, 200);
    if (!/^[A-Za-z][A-Za-z0-9_.]{0,199}$/.test(path)) throw new Error(`smokeAssertions[${index}].path is invalid`);
    if (!["exists", "equals", "includes"].includes(assertion.operator)) throw new Error(`smokeAssertions[${index}].operator is invalid`);
    if (assertion.operator !== "exists" && assertion.value === undefined) throw new Error(`smokeAssertions[${index}].value is required`);
    return assertion.operator === "exists" ? { path, operator: assertion.operator } : { path, operator: assertion.operator, value: assertion.value };
  });
}

export function normalizeSelfExtensionRequest(input, { reservedToolNames = [] } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Self-extension request must be an object");
  const allowed = new Set(["runId", "extensionId", "gap", "tool", "source", "initialArguments", "smokeAssertions", "networkPolicy"]);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw new Error(`Self-extension request.${key} is not allowed`);
  if (typeof input.runId !== "string" || !RUN_ID_PATTERN.test(input.runId)) throw new Error("Invalid self-extension runId");
  if (typeof input.extensionId !== "string" || !EXTENSION_ID_PATTERN.test(input.extensionId)) throw new Error("extensionId must use qwatch.extension.<name>");
  if (!input.gap || typeof input.gap !== "object" || Array.isArray(input.gap)) throw new Error("gap must be an object");
  if (Object.keys(input.gap).some((key) => !["objective", "basis", "assumptions", "limitations"].includes(key))) throw new Error("gap contains an unsupported field");
  const gap = {
    objective: boundedText(input.gap.objective, "gap.objective", 20, 1_000),
    basis: boundedText(input.gap.basis, "gap.basis", 20, 2_000),
    assumptions: boundedTextArray(input.gap.assumptions, "gap.assumptions"),
    limitations: boundedTextArray(input.gap.limitations, "gap.limitations"),
  };
  if (!input.tool || typeof input.tool !== "object" || Array.isArray(input.tool)) throw new Error("tool must be an object");
  if (Object.keys(input.tool).some((key) => !["name", "description", "inputSchema", "outputSchema"].includes(key))) throw new Error("tool contains an unsupported field");
  if (typeof input.tool.name !== "string" || !TOOL_NAME_PATTERN.test(input.tool.name)) throw new Error("tool.name must use the ext_<name> namespace");
  if (new Set(reservedToolNames).has(input.tool.name)) throw new Error(`tool.name collides with an existing alias: ${input.tool.name}`);
  const tool = {
    name: input.tool.name,
    description: boundedText(input.tool.description, "tool.description", 20, 1_000),
    inputSchema: normalizeExtensionSchema(input.tool.inputSchema, { label: "tool.inputSchema", requireRunId: true }),
    outputSchema: normalizeExtensionSchema(input.tool.outputSchema, { label: "tool.outputSchema" }),
  };
  if (!input.source || typeof input.source !== "object" || Array.isArray(input.source)) throw new Error("source must be an object");
  if (Object.keys(input.source).some((key) => !["dockerfile", "files", "testCommand"].includes(key))) throw new Error("source contains an unsupported field");
  const dockerfile = boundedText(input.source.dockerfile, "source.dockerfile", 20, 64 * 1024);
  const normalizedFiles = normalizeFiles(input.source.files);
  assertNoSecretMaterial(dockerfile, "source.dockerfile");
  normalizedFiles.files.forEach((file, index) => assertNoSecretMaterial(file.content, `source.files[${index}].content`));
  const sourceBytes = Buffer.byteLength(dockerfile) + normalizedFiles.totalBytes;
  if (sourceBytes > SELF_EXTENSION_MAX_SOURCE_BYTES) throw new Error(`Self-extension source exceeds ${SELF_EXTENSION_MAX_SOURCE_BYTES} bytes`);
  const initialArguments = input.initialArguments;
  validateExtensionValue(tool.inputSchema, initialArguments, "initialArguments");
  if (initialArguments.runId !== input.runId) throw new Error("initialArguments.runId must match the self-extension runId");
  assertNoSecretMaterial(initialArguments);
  const argumentBytes = Buffer.byteLength(canonicalJson(initialArguments));
  if (argumentBytes > SELF_EXTENSION_MAX_ARGUMENT_BYTES) throw new Error(`initialArguments exceeds ${SELF_EXTENSION_MAX_ARGUMENT_BYTES} bytes`);
  const normalized = {
    schemaVersion: "qwatch-self-extension-request-v1",
    runId: input.runId,
    extensionId: input.extensionId,
    gap,
    tool,
    source: { dockerfile, files: normalizedFiles.files, testCommand: normalizeTestCommand(input.source.testCommand), sourceBytes },
    initialArguments: canonicalize(initialArguments),
    smokeAssertions: normalizeSmokeAssertions(input.smokeAssertions),
    networkPolicy: input.networkPolicy === "egress" ? "egress" : input.networkPolicy === "none" || input.networkPolicy === undefined ? "none" : (() => { throw new Error("networkPolicy must be none or egress"); })(),
  };
  return { ...normalized, requestHash: hash(normalized) };
}

function valueAtPath(value, path) {
  return path.split(".").reduce((current, part) => current?.[part], value);
}

export function verifySmokeResult(definition, result) {
  const outputSchema = definition.outputSchema ?? definition.tool?.outputSchema;
  const smokeAssertions = definition.smokeAssertions;
  validateExtensionValue(outputSchema, result, "result");
  const resultBytes = Buffer.byteLength(canonicalJson(result));
  if (resultBytes > SELF_EXTENSION_MAX_RESULT_BYTES) throw new Error(`Capability result exceeds ${SELF_EXTENSION_MAX_RESULT_BYTES} bytes`);
  for (const assertion of smokeAssertions) {
    const actual = valueAtPath(result, assertion.path);
    if (assertion.operator === "exists" && actual === undefined) throw new Error(`Smoke assertion failed: ${assertion.path} does not exist`);
    if (assertion.operator === "equals" && canonicalJson(actual) !== canonicalJson(assertion.value)) throw new Error(`Smoke assertion failed: ${assertion.path} does not equal the expected value`);
    if (assertion.operator === "includes" && !(typeof actual === "string" && actual.includes(String(assertion.value)))) throw new Error(`Smoke assertion failed: ${assertion.path} does not include the expected value`);
  }
  return { result, resultBytes, verified: true };
}
