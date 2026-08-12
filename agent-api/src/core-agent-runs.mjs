export async function postCoreAgentRunUpdate({ url, token, update, fetchImpl = fetch, timeoutMs = 5_000 }) {
  if (!url || !token) throw new Error("Core AgentRun persistence is not configured");
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(update),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Core AgentRun persistence rejected with HTTP ${response.status}`);
  return await response.json();
}

export async function getCoreRecoverableAgentRuns({ url, token, fetchImpl = fetch, timeoutMs = 5_000 }) {
  if (!url || !token) throw new Error("Core AgentRun persistence is not configured");
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Core AgentRun recovery rejected with HTTP ${response.status}`);
  const value = await response.json();
  if (!Array.isArray(value?.runs)) throw new Error("Core AgentRun recovery returned an invalid envelope");
  return value.runs;
}
