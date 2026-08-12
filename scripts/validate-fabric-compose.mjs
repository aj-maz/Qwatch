import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(execFileSync("docker", ["compose", "config", "--format", "json"], { cwd: root, encoding: "utf8" }));
const services = config.services ?? {};
const daemon = services["fabric-daemon"];
const gateway = services["fabric-gateway"];
const router = services["world-router"];
const agent = services["agent-api"];

assert(daemon && gateway && router && agent, "Fabric boundary services are missing");
assert.match(daemon.image, /dind-rootless$/, "Fabric daemon image must be rootless");
assert.equal(daemon.ports, undefined, "Fabric daemon must not publish host ports");
assert.deepEqual(Object.keys(daemon.networks).sort(), ["fabric-control", "fabric-egress"], "Fabric daemon must have only private control and daemon-only egress");
assert.equal(Object.keys(config.networks["fabric-control"] ?? {}).includes("internal"), true, "Fabric control network must be internal");

assert.equal(gateway.privileged ?? false, false, "Fabric Gateway must not be privileged");
assert.deepEqual(gateway.cap_drop, ["ALL"], "Fabric Gateway must drop every capability");
assert.equal(gateway.ports, undefined, "Fabric Gateway must not publish host ports");
assert.deepEqual(Object.keys(gateway.networks), ["fabric-control"], "Fabric Gateway must only join the private control network");
assert.equal(gateway.volumes, undefined, "Fabric Gateway must not mount host or Core storage");
assert.equal(Object.keys(gateway.environment ?? {}).some((name) => /^(?:CORE_|.*DATABASE|.*BACKUP|DOCKER_HOST)$/.test(name)), false, "Fabric Gateway environment contains forbidden Core authority");

assert.equal(router.environment.FABRIC_DOCKER_URL, undefined, "World Router must not receive direct daemon authority");
assert.equal(Object.keys(router.networks).includes("fabric-control"), true, "World Router must cross Fabric only through the gateway network");
assert.equal(Object.keys(agent.networks ?? {}).some((name) => name.startsWith("fabric-")), false, "Agent API must not join a Fabric network");
assert.equal(agent.environment.FABRIC_GATEWAY_TOKEN, undefined, "Agent API must not receive the Fabric Gateway credential");

for (const [serviceName, service] of Object.entries(services)) {
  for (const mount of service.volumes ?? []) {
    assert.equal(String(mount.source ?? "").includes("docker.sock") || String(mount.target ?? "").includes("docker.sock"), false, `${serviceName} mounts a Docker socket`);
  }
  if (serviceName !== "fabric-daemon") assert.equal(Object.keys(service.networks ?? {}).includes("fabric-egress"), false, `${serviceName} must not join Fabric egress`);
}

process.stdout.write("Fabric Compose isolation contract passed\n");
