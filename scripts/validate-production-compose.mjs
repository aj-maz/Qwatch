import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const overlay = await readFile(new URL("../compose.production.yaml", import.meta.url), "utf8");
for (const forbidden of ["qwatch-local-", "node --watch", "./agent-api", "./dao-orchestrator", "./repo-runner", "- .:/app"]) if (overlay.includes(forbidden)) throw new Error(`Production overlay contains forbidden development/literal value: ${forbidden}`);
const env = { ...process.env, QWATCH_CORE_DB_PASSWORD: "fixture-core-password", QWATCH_PROJECTION_DB_PASSWORD: "fixture-projection-password", QWATCH_CONVEX_INSTANCE_SECRET: "fixture-instance-secret", QWATCH_DAO_SERVICE_TOKEN: "fixture-dao-token", QWATCH_INTERNAL_AGENT_TOKEN: "fixture-agent-token", QWATCH_CORE_MIRROR_TOKEN: "fixture-mirror-token", QWATCH_LEGACY_READ_TOKEN: "fixture-read-token", QWATCH_FABRIC_GATEWAY_TOKEN: "fixture-fabric-token", QWATCH_RUNNER_TOKEN: "fixture-runner-token", QWATCH_PUBLIC_CONVEX_URL: "https://convex.example.invalid", QWATCH_M12_CONFORMANCE_REPORT_HASH: "a".repeat(64), QWATCH_M12_LEGACY_ARCHIVE_OBJECT_ID: `sha256:${"b".repeat(64)}` };
const configured = spawnSync("docker", ["compose", "-f", "compose.yaml", "-f", "compose.production.yaml", "--profile", "*", "config", "--format", "json"], { cwd: new URL("..", import.meta.url), env, encoding: "utf8" });
if (configured.status !== 0) throw new Error(configured.stderr || "Production Compose did not render");
const config = JSON.parse(configured.stdout); const services = config.services;
for (const name of ["agent-api", "dao-orchestrator"]) if ((services[name].command ?? []).includes("--watch")) throw new Error(`${name} uses a production watcher`);
for (const [name, service] of Object.entries(services)) for (const volume of service.volumes ?? []) if (volume.type === "bind") throw new Error(`${name} has a production host bind`);
for (const name of ["postgres", "convex-backend", "convex-dashboard"]) if ((services[name].ports ?? []).length) throw new Error(`${name} exposes a production administration port`);
if (!services["dao-orchestrator"].profiles?.includes("legacy-recovery") || !services["repo-runner"].profiles?.includes("legacy-recovery")) throw new Error("Legacy monolith and direct runner must be recovery-profile only");
if (!services["convex-dashboard"].profiles?.includes("development-only")) throw new Error("Convex dashboard must be development-only");
if (services["world-router"].environment?.LEGACY_RUNTIME_SEALED !== "true") throw new Error("Production legacy write seal is not enabled");
if ("RUNNER_TOKEN" in (services["dao-orchestrator"].environment ?? {}) || "RUNNER_TOKEN" in (services["world-router"].environment ?? {})) throw new Error("Application/Core handlers retain direct runner authority");
console.log("Production Compose seal contract passed");
