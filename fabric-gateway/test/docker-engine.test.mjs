import assert from "node:assert/strict";
import test from "node:test";

import { DockerEngineClient } from "../src/docker-engine.mjs";

test("volume restore helper is writable only where Docker extraction requires it", async () => {
  let helperConfig;
  const calls = [];
  const fetchImpl = async (url, options) => {
    const pathname = new URL(url).pathname;
    calls.push([options.method, pathname]);
    if (options.method === "GET" && pathname.includes("/images/")) return Response.json({ Id: "sha256:fixture" });
    if (options.method === "GET" && pathname.includes("/volumes/")) return new Response("not found", { status: 404 });
    if (options.method === "POST" && pathname === "/volumes/create") return Response.json({ Name: "qwatch-fabric-fixture-data" });
    if (options.method === "POST" && pathname === "/containers/create") {
      helperConfig = JSON.parse(options.body);
      return Response.json({ Id: "restore-helper" });
    }
    if (options.method === "PUT" && pathname.includes("/archive")) return Response.json({});
    if (options.method === "DELETE" && pathname.includes("/containers/")) return Response.json({});
    throw new Error(`Unexpected Docker request: ${options.method} ${url}`);
  };
  const docker = new DockerEngineClient({ baseUrl: "http://fabric-daemon.invalid", fetchImpl });

  const result = await docker.importVolume({
    volume: "qwatch-fabric-fixture-data",
    image: "qwatch-fabric/fixture:v1",
    bytes: Buffer.from("archive"),
  });

  assert.equal(result.restoredBytes, 7);
  assert.equal(helperConfig.HostConfig.ReadonlyRootfs, false);
  assert.equal(helperConfig.HostConfig.NetworkMode, "none");
  assert.deepEqual(helperConfig.HostConfig.CapDrop, ["ALL"]);
  assert.deepEqual(helperConfig.HostConfig.SecurityOpt, ["no-new-privileges"]);
  assert.deepEqual(helperConfig.HostConfig.Mounts, [{ Type: "volume", Source: "qwatch-fabric-fixture-data", Target: "/snapshot", ReadOnly: false }]);
  assert(calls.some(([method, pathname]) => method === "PUT" && pathname.includes("/archive")));
  assert(calls.some(([method, pathname]) => method === "DELETE" && pathname.includes("/containers/")));
});
