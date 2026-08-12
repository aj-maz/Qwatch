export async function postCoreMirrorEvent({ url, token, event, fetchImpl = fetch, timeoutMs = 2_000 }) {
  if (!url || !token) return { mirrored: false, reason: "not_configured" };
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Core event mirror rejected with HTTP ${response.status}`);
  return { mirrored: true, ...(await response.json()) };
}

export async function postCoreShadowDocument({ url, token, table, document, mutationKey, correlationId, fetchImpl = fetch, timeoutMs = 2_000 }) {
  if (!url || !token || !document?._id) return { published: false, reason: "not_configured_or_missing" };
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ mutationId: `${mutationKey}:${table}:${document._id}`, table, legacyId: document._id, operation: "upsert", document, correlationId, occurredAt: new Date().toISOString() }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Core shadow publication rejected with HTTP ${response.status}`);
  return { published: true, ...(await response.json()) };
}
