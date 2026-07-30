import assert from "node:assert/strict";
import test from "node:test";
import {createTwinServer} from "../src/server.mjs";
import {createUriProcessClient, unwrapUriProcessResult} from "../src/uri-process.mjs";

const ROUTES = [
  "youtube://host/channel-draft/command/prepare",
  "youtube://host/doctor/query/report",
  "youtube://host/environment/query/status",
  "youtube://host/video/query/metadata",
  "youtube://host/transcript/query/fetch",
  "youtube://host/highlights/query/extract",
];

function fakeRuntime({routes = ROUTES, rejectDraft = false} = {}) {
  const calls = [];
  return {
    configured: true,
    calls,
    async run(uri, payload, options) {
      calls.push({uri, payload, options});
      if (uri === "youtube://host/doctor/query/report") {
        return {ok: true, connector: "youtube", action: "doctor-report", status: "ready", version: "0.2.0", routes, binding: {environment: "test", account_bound: true, channel_bound: false}};
      }
      if (uri === "youtube://host/channel-draft/command/prepare") {
        if (rejectDraft) return {ok: false, connector: "youtube", action: "channel-draft-prepare", error: "invalid"};
        const draft = {id: "youtube-draft-abc", state: "draft", revision: 1, content_hash: "sha256:abc", launch_pack: payload.launch_pack || {}, binding: {environment: "test", account_bound: true}, external_effects: []};
        return {ok: true, connector: "youtube", action: "channel-draft-prepare", published: false, external_effects: [], draft};
      }
      throw new Error(`unexpected_uri:${uri}`);
    },
  };
}

async function withServer(run, options = {}) {
  const uriProcess = options.uriProcess || fakeRuntime(options);
  const server = createTwinServer({uriProcess});
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`, uriProcess); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test("API resolves POA and delegates draft creation to the exact connector URI", async () => withServer(async (base, runtime) => {
  const options = {method: "POST", headers: {"idempotency-key": "launch-1", "content-type": "application/json"}, body: JSON.stringify({launch_pack: {channel_name: "Subactor"}})};
  const first = await fetch(`${base}/api/v1/drafts`, options);
  const repeat = await fetch(`${base}/api/v1/drafts`, options);
  assert.equal(first.status, 201);
  assert.equal(repeat.status, 200);
  const created = await first.json();
  assert.deepEqual(created.draft, (await repeat.json()).draft);
  assert.equal(created.poa.uri_process, "youtube://host/channel-draft/command/prepare");
  assert.equal(created.poa.connector, "urirun-connector-youtube");
  assert.deepEqual(runtime.calls.map((call) => call.uri), [
    "youtube://host/doctor/query/report",
    "youtube://host/channel-draft/command/prepare",
  ]);
  assert.deepEqual(runtime.calls[1].payload, {launch_pack: {channel_name: "Subactor"}});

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

test("missing connector route fails closed before draft execution", async () => withServer(async (base, runtime) => {
  const response = await fetch(`${base}/api/v1/drafts`, {method: "POST", headers: {"idempotency-key": "missing-route", "content-type": "application/json"}, body: "{}"});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "uri_process_provider_unavailable");
  assert.deepEqual(runtime.calls.map((call) => call.uri), ["youtube://host/doctor/query/report"]);
}, {routes: ROUTES.filter((uri) => !uri.includes("channel-draft"))}));

test("connector rejection and undeclared twin fields are not persisted", async () => withServer(async (base) => {
  const rejected = await fetch(`${base}/api/v1/drafts`, {method: "POST", headers: {"idempotency-key": "rejected", "content-type": "application/json"}, body: "{}"});
  assert.equal(rejected.status, 422);

  const unsafe = await fetch(`${base}/api/v1/drafts`, {
    method: "POST",
    headers: {"idempotency-key": "unsafe", "content-type": "application/json"},
    body: JSON.stringify({account_id: "caller-cannot-select-account"}),
  });
  assert.equal(unsafe.status, 400);
  const drafts = await (await fetch(`${base}/api/v1/drafts`)).json();
  assert.deepEqual(drafts.items, []);
}, {rejectDraft: true}));

test("OpenAPI declares POA responses and the idempotency contract", async () => withServer(async (base) => {
  const document = await (await fetch(`${base}/openapi.json`)).json();
  assert.equal(document.openapi, "3.1.0");
  assert.equal(document.info.version, "0.2.0");
  for (const item of Object.values(document.paths)) {
    for (const operation of Object.values(item)) assert.ok(operation.responses);
  }
  assert.equal(document.paths["/api/v1/drafts"].post.parameters[0].name, "Idempotency-Key");
}));

test("URI runtime envelopes are unwrapped to the connector value", () => {
  const value = {ok: true, result: {uri: "youtube://host/doctor/query/report", result: {type: "function-subprocess", value: {ok: true, connector: "youtube", routes: ROUTES}}}};
  assert.deepEqual(unwrapUriProcessResult(value), value.result.result.value);
});

test("URI Process client sends the exact POA envelope and unwraps runtime response", async () => {
  const requests = [];
  const client = createUriProcessClient({
    runUrl: "http://runtime.invalid/run",
    token: "opaque-test-token",
    fetchImpl: async (url, options) => {
      requests.push({url, options});
      return new Response(JSON.stringify({ok: true, result: {value: {ok: true, connector: "youtube", action: "doctor-report", routes: ROUTES}}}), {status: 200});
    },
  });
  const result = await client.run("youtube://host/doctor/query/report", {}, {mode: "execute"});
  assert.equal(result.connector, "youtube");
  assert.equal(requests[0].url, "http://runtime.invalid/run");
  assert.deepEqual(JSON.parse(requests[0].options.body), {uri: "youtube://host/doctor/query/report", mode: "execute", payload: {}});
  assert.equal(requests[0].options.headers.authorization, "Bearer opaque-test-token");
  assert.equal(requests[0].options.headers["x-urirun-token"], "opaque-test-token");
});
