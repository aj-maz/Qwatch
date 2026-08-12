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
