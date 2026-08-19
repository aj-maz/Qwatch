import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(execFileSync("docker", ["compose", "config", "--format", "json"], { cwd: root, encoding: "utf8" }));
const services = config.services ?? {};

for (const name of ["convex-backend", "convex-key-init", "convex-init", "dao-orchestrator", "world-router", "fabric-runner-init", "app"]) {
  assert(services[name], `Bootstrap service ${name} is missing`);
}

assert.equal(services["convex-init"].depends_on?.["convex-backend"]?.condition, "service_healthy", "Convex deployment must wait for the backend");
assert.equal(services["convex-init"].depends_on?.["convex-key-init"]?.condition, "service_completed_successfully", "Convex deployment must wait for the admin key");
assert.deepEqual(services["convex-init"].entrypoint, ["/bin/bash", "./docker/convex-init.sh"], "Convex deployment must use the bootstrap script");
assert.equal(services["convex-init"].restart, "no", "Convex deployment must be a one-shot service");

assert.equal(services["dao-orchestrator"].depends_on?.["convex-init"]?.condition, "service_completed_successfully", "DAO orchestration must wait for deployed Convex functions");
assert.equal(services["fabric-runner-init"].depends_on?.["world-router"]?.condition, "service_healthy", "Fabric runner deployment must wait for Core");
assert.deepEqual(services["fabric-runner-init"].command, ["/scripts/deploy-fabric-runner.mjs"], "Fabric runner deployment must use the deploy script");
assert.equal(services["fabric-runner-init"].restart, "no", "Fabric runner deployment must be a one-shot service");
assert.equal(services.app.depends_on?.["fabric-runner-init"]?.condition, "service_completed_successfully", "The app must not accept work before the Fabric runner is deployed");

const coreDockerfile = readFileSync(path.join(root, "core-plane/Dockerfile"), "utf8");
for (const asset of ["Dockerfile", "package.json", "src/command.mjs", "src/server.mjs"]) {
  assert(
    coreDockerfile.includes(`COPY repo-runner/${asset} /repo-runner/${asset}`),
    `Fabric runner deployment image must include repo-runner/${asset}`,
  );
}

process.stdout.write("Clean bootstrap Compose contract passed\n");
