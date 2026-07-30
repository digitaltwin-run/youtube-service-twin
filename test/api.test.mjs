import assert from "node:assert/strict";
import test from "node:test";
import {createTwinServer} from "../src/server.mjs";

async function withServer(run) {
  const server = createTwinServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test("API creates one idempotent local draft and exposes it to uri-twin", async () => withServer(async (base) => {
  const options = {method: "POST", headers: {"idempotency-key": "launch-1", "content-type": "application/json"}, body: "{}"};
  const first = await fetch(`${base}/api/v1/drafts`, options);
  const repeat = await fetch(`${base}/api/v1/drafts`, options);
  assert.equal(first.status, 201);
  assert.equal(repeat.status, 200);
  assert.deepEqual((await first.json()).draft, (await repeat.json()).draft);
  const map = await (await fetch(`${base}/api/v1/uri-twin/map`)).json();
  assert.equal(map.resources.length, 1);
  assert.equal(map.resources[0].type, "youtube.channel-draft");
}));

test("resolver is descriptive and no upload HTTP route exists", async () => withServer(async (base) => {
  const resolution = await (await fetch(`${base}/api/v1/uri-twin/resolve`, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({intent: "upload-approved-video"})})).json();
  assert.equal(resolution.resolution.resolved, false);
  assert.equal(resolution.resolution.gap.kind, "provider_not_implemented");
  assert.equal((await fetch(`${base}/api/v1/upload`, {method: "POST"})).status, 404);
}));

test("draft API rejects undeclared fields instead of retaining credential material", async () => withServer(async (base) => {
  const response = await fetch(`${base}/api/v1/drafts`, {
    method: "POST",
    headers: {"idempotency-key": "unsafe-input", "content-type": "application/json"},
    body: JSON.stringify({launch_pack: {access_token: "must-not-be-stored"}}),
  });
  assert.equal(response.status, 400);
  const drafts = await (await fetch(`${base}/api/v1/drafts`)).json();
  assert.deepEqual(drafts.items, []);
}));

test("OpenAPI declares responses and the idempotency contract", async () => withServer(async (base) => {
  const document = await (await fetch(`${base}/openapi.json`)).json();
  assert.equal(document.openapi, "3.1.0");
  for (const item of Object.values(document.paths)) {
    for (const operation of Object.values(item)) assert.ok(operation.responses);
  }
  assert.equal(document.paths["/api/v1/drafts"].post.parameters[0].name, "Idempotency-Key");
}));
