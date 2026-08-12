import assert from "node:assert/strict";
import test from "node:test";

import { validateIsolationSnapshot } from "../../ops/rootless-fabric/validate-isolation.mjs";

const safe = {
  capturedAt: "2026-08-12T00:00:00.000Z",
  users: {
    core: { name: "qwatch-core", uid: 2001, groups: ["qwatch-core"], subuid: { start: 100000, count: 65536 }, subgid: { start: 100000, count: 65536 } },
    fabric: { name: "qwatch-fabric", uid: 2002, groups: ["qwatch-fabric"], subuid: { start: 165536, count: 65536 }, subgid: { start: 165536, count: 65536 } },
  },
  daemons: { core: { rootless: true, socket: "unix:///run/user/2001/docker.sock", dataRoot: "/srv/qwatch/core/docker" }, fabric: { rootless: true, socket: "unix:///run/user/2002/docker.sock", dataRoot: "/srv/qwatch/fabric/docker" } },
  agentBoundary: { dockerHost: "unix:///run/user/2002/docker.sock", mounts: [], environmentKeys: ["FABRIC_GATEWAY_URL"] },
  firewall: { directPublicFabricPorts: [] },
  resourceSlice: { memoryMaxMiB: 8192, cpuQuotaPercent: 400, coreMemoryReserveMiB: 4096, coreDiskReserveMiB: 20480 },
};

test("accepts distinct rootless users, daemons, roots, sockets, and reserves", () => {
  assert.deepEqual(validateIsolationSnapshot(safe), { ok: true, issues: [], checkedAt: safe.capturedAt });
});

test("rejects host Docker authority, Core mounts/credentials, public ports, and overlapping IDs", () => {
  const unsafe = structuredClone(safe);
  unsafe.users.fabric.groups.push("docker");
  unsafe.users.fabric.subuid = { start: 120000, count: 65536 };
  unsafe.agentBoundary.dockerHost = unsafe.daemons.core.socket;
  unsafe.agentBoundary.mounts = ["/var/run/docker.sock", "/srv/qwatch/core"];
  unsafe.agentBoundary.environmentKeys = ["CORE_DATABASE_URL"];
  unsafe.firewall.directPublicFabricPorts = [8080];
  const result = validateIsolationSnapshot(unsafe);
  assert.equal(result.ok, false);
  assert.match(result.issues.join("\n"), /docker group|overlap|agent Docker endpoint|forbidden socket|Core or recovery credential|public interface/);
});
