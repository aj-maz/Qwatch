function sanitizedDocument(table, document) {
  const value = structuredClone(document);
  if (["rpcProviders", "rpcSecretStaging"].includes(table)) {
    delete value.endpoint;
    delete value.secretRef;
  }
  return value;
}

export async function postCoreShadowDocument({ url, token, table, document, correlationId, mutationKey, fetchImpl = fetch, timeoutMs = 2_000 }) {
  if (!url || !token || !document?._id) return { published: false, reason: "not_configured_or_missing" };
  const safe = sanitizedDocument(table, document);
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ mutationId: `${mutationKey}:${table}:${safe._id}`, table, legacyId: safe._id, operation: "upsert", document: safe, correlationId, occurredAt: new Date().toISOString() }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Core shadow publication rejected with HTTP ${response.status}`);
  return { published: true, ...(await response.json()) };
}

export async function postCoreShadowDocuments(options, entries) {
  const results = [];
  for (const [table, documents] of entries) {
    for (const document of (Array.isArray(documents) ? documents : [documents]).filter(Boolean)) results.push(await postCoreShadowDocument({ ...options, table, document }));
  }
  return results;
}
