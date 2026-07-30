import assert from "node:assert/strict";
import test from "node:test";
import {observationFact, resolveNamedIntent, youtubeMap} from "../src/twin.mjs";

test("draft intent resolves to the local twin and public inspection uses the real connector", () => {
  const draft = resolveNamedIntent(youtubeMap(), "prepare-first-channel-draft");
  const inspect = resolveNamedIntent(youtubeMap(), "inspect-public-video");
  assert.equal(draft.resolved, true);
  assert.deepEqual(draft.plan.map((step) => step.uri), ["youtube-twin://local/channel-draft/command/prepare"]);
  assert.equal(inspect.resolved, true);
  assert.deepEqual(inspect.plan.map((step) => step.uri), ["youtube://host/video/query/metadata"]);
});

test("upload fails closed because the current connector has no reviewed upload route", () => {
  const result = resolveNamedIntent(youtubeMap(), "upload-approved-video");
  assert.equal(result.resolved, false);
  assert.equal(result.gap.kind, "provider_not_implemented");
  assert.equal(result.gap.execution_policy, "discovery-only");
});

test("observation is query-only and contains no credential material", () => {
  const fact = observationFact({drafts: [{id: "one"}], observedAt: "2026-07-30T00:00:00.000Z"});
  assert.match(fact.uri, /\/query\//);
  assert.equal(fact.payload.external_upload_enabled, false);
  assert.doesNotMatch(JSON.stringify(fact), /access[_-]?token|password|api[_-]?key/i);
});
