import assert from "node:assert/strict";
import test from "node:test";
import {observationFact, resolveNamedIntent, youtubeMap} from "../src/twin.mjs";

const doctor = {
  ok: true,
  connector: "youtube",
  version: "0.2.0",
  routes: [
    "youtube://host/channel-draft/command/prepare",
    "youtube://host/video/query/metadata",
    "youtube://host/transcript/query/fetch",
    "youtube://host/highlights/query/extract",
  ],
  binding: {environment: "staging", account_bound: true, channel_bound: false},
};

test("draft and public inspection intents resolve only to the concrete connector", () => {
  const draft = resolveNamedIntent(youtubeMap({doctor}), "prepare-first-channel-draft");
  const inspect = resolveNamedIntent(youtubeMap({doctor}), "inspect-public-video");
  assert.equal(draft.resolved, true);
  assert.deepEqual(draft.plan.map((step) => step.uri), ["youtube://host/channel-draft/command/prepare"]);
  assert.deepEqual(draft.plan.map((step) => step.connector), ["urirun-connector-youtube"]);
  assert.equal(inspect.resolved, true);
  assert.deepEqual(inspect.plan.map((step) => step.uri), ["youtube://host/video/query/metadata"]);
});

test("missing live connector discovery fails closed", () => {
  const result = resolveNamedIntent(youtubeMap(), "prepare-first-channel-draft");
  assert.equal(result.resolved, false);
  assert.equal(result.gap.kind, "connector_unavailable");
});

test("upload fails closed because the connector has no reviewed upload route", () => {
  const result = resolveNamedIntent(youtubeMap({doctor}), "upload-approved-video");
  assert.equal(result.resolved, false);
  assert.equal(result.gap.kind, "provider_not_implemented");
  assert.equal(result.gap.execution_policy, "discovery-only");
});

test("observation is query-only and contains safe connector binding facts", () => {
  const fact = observationFact({doctor, drafts: [{id: "one"}], observedAt: "2026-07-30T00:00:00.000Z"});
  assert.match(fact.uri, /\/query\//);
  assert.equal(fact.payload.connector_ready, true);
  assert.equal(fact.payload.environment, "staging");
  assert.equal(fact.payload.account_bound, true);
  assert.equal(fact.payload.external_upload_enabled, false);
  assert.doesNotMatch(JSON.stringify(fact), /access[_-]?token|password|api[_-]?key/i);
});
