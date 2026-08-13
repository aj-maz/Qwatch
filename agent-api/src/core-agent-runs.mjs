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

export async function getCoreAgentRunActivity({ url, token, runId, limit = 100, fetchImpl = fetch, timeoutMs = 5_000 }) {
  if (!url || !token) throw new Error("Core AgentRun persistence is not configured");
  if (typeof runId !== "string" || !runId) throw new Error("AgentRun activity runId is required");
  const activityUrl = new URL(`${url.replace(/\/$/, "")}/activity`);
  activityUrl.searchParams.set("runId", runId);
  activityUrl.searchParams.set("limit", String(limit));
  const response = await fetchImpl(activityUrl, {
    method: "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Core AgentRun activity rejected with HTTP ${response.status}`);
  const value = await response.json();
  if (!Array.isArray(value?.agents)) throw new Error("Core AgentRun activity returned an invalid envelope");
  return value.agents;
}
