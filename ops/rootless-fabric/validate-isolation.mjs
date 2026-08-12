import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

function rangeEnd(range) {
  return range.start + range.count - 1;
}

function overlaps(left, right) {
  return left.start <= rangeEnd(right) && right.start <= rangeEnd(left);
}

export function validateIsolationSnapshot(snapshot) {
  const issues = [];
  const core = snapshot?.users?.core;
  const fabric = snapshot?.users?.fabric;
  if (!core || !fabric || core.name !== "qwatch-core" || fabric.name !== "qwatch-fabric") issues.push("required OS users are missing");
  if (core?.uid === fabric?.uid) issues.push("Core and Fabric users are not distinct");
  if (fabric?.groups?.includes("docker")) issues.push("qwatch-fabric belongs to the host docker group");
  if (!core?.subuid || !fabric?.subuid || overlaps(core.subuid, fabric.subuid)) issues.push("subordinate UID ranges are missing or overlap");
  if (!core?.subgid || !fabric?.subgid || overlaps(core.subgid, fabric.subgid)) issues.push("subordinate GID ranges are missing or overlap");

  const coreDaemon = snapshot?.daemons?.core;
  const fabricDaemon = snapshot?.daemons?.fabric;
  if (!coreDaemon?.rootless || !fabricDaemon?.rootless) issues.push("both daemons must report rootless mode");
  if (!coreDaemon?.socket || !fabricDaemon?.socket || coreDaemon.socket === fabricDaemon.socket) issues.push("Core and Fabric daemon sockets are not distinct");
  if (!coreDaemon?.dataRoot || !fabricDaemon?.dataRoot || coreDaemon.dataRoot === fabricDaemon.dataRoot) issues.push("Core and Fabric daemon data roots are not distinct");

  const agent = snapshot?.agentBoundary;
  if (agent?.dockerHost !== fabricDaemon?.socket) issues.push("agent Docker endpoint is not the Fabric daemon");
  if ((agent?.mounts ?? []).some((mount) => /docker\.sock|qwatch\/core|core-(?:objects|postgres)|codex-home|backup/i.test(mount))) issues.push("agent boundary exposes a forbidden socket or Core path");
  if ((agent?.environmentKeys ?? []).some((name) => /^(?:CORE_|.*DATABASE|.*BACKUP|.*REGISTRY_DELETE|DOCKER_HOST_ROOT)/.test(name))) issues.push("agent boundary exposes a Core or recovery credential");

  if ((snapshot?.firewall?.directPublicFabricPorts ?? []).length > 0) issues.push("Fabric publishes a port directly to the public interface");
  if (!Number.isFinite(snapshot?.resourceSlice?.memoryMaxMiB) || snapshot.resourceSlice.memoryMaxMiB <= 0) issues.push("Fabric memory limit is missing");
  if (!Number.isFinite(snapshot?.resourceSlice?.cpuQuotaPercent) || snapshot.resourceSlice.cpuQuotaPercent <= 0) issues.push("Fabric CPU limit is missing");
  if (!Number.isFinite(snapshot?.resourceSlice?.coreMemoryReserveMiB) || snapshot.resourceSlice.coreMemoryReserveMiB <= 0) issues.push("Core memory reserve is missing");
  if (!Number.isFinite(snapshot?.resourceSlice?.coreDiskReserveMiB) || snapshot.resourceSlice.coreDiskReserveMiB <= 0) issues.push("Core disk reserve is missing");

  return { ok: issues.length === 0, issues, checkedAt: snapshot?.capturedAt ?? null };
}

export async function main(argv = process.argv.slice(2)) {
  const snapshotPath = argv[0];
  if (!snapshotPath) throw new Error("Usage: node validate-isolation.mjs <snapshot.json>");
  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
  const result = validateIsolationSnapshot(snapshot);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
