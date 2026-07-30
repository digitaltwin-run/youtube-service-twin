import {readFileSync} from "node:fs";
import {buildTwinFact} from "@uri-twin/core";
import {composeMap, defineCapability, resolveIntent} from "@uri-twin/core/capability";

export const baseline = JSON.parse(readFileSync(new URL("../baseline/youtube-surface.v1.json", import.meta.url), "utf8"));

export const YOUTUBE_INTENTS = Object.freeze(Object.fromEntries(
  Object.entries(baseline.workflows).map(([name, workflow]) => [name, workflow.requires.map(String)]),
));

export function reviewedBaseline() {
  return {
    ...baseline,
    capabilities: baseline.capabilities.map((entry) => defineCapability({
      id: entry.id,
      twinFamily: baseline.twin_family,
      effect: entry.effect,
      transport: entry.transport,
      status: entry.status || "available",
      risk: entry.risk,
      requiresCredentials: entry.requires_credentials || [],
      requiresCapabilities: entry.requires_capabilities || [],
      requiresFeatureFlags: entry.requires_feature_flags || [],
      providedBy: entry.provided_by,
      summary: entry.summary,
    })),
  };
}

export function observedFromApi({drafts = []} = {}) {
  return {
    connectors: ["urirun-connector-youtube", "youtube-service-twin"],
    routes: [
      "youtube://host/doctor/query/report",
      "youtube://host/video/query/metadata",
      "youtube://host/transcript/query/fetch",
      "youtube://host/highlights/query/extract",
      "youtube-twin://local/channel-draft/command/prepare"
    ],
    resources: drafts.map((draft) => ({
      type: "youtube.channel-draft",
      id: draft.id,
      service: "youtube-draft-sandbox",
      attributes: {state: draft.state, revision: draft.revision, content_hash: draft.content_hash},
    })),
  };
}

export function youtubeMap({drafts = [], credentials = [], instanceId = "local-youtube-sandbox", observedAt} = {}) {
  return composeMap({baseline: reviewedBaseline(), observed: observedFromApi({drafts}), credentials, instanceId, observedAt});
}

export function resolveNamedIntent(map, intent) {
  const requires = YOUTUBE_INTENTS[intent];
  if (!requires) throw new Error(`youtube_intent_unknown:${intent}`);
  return resolveIntent(map, {intent, requires});
}

export function observationFact({drafts = [], observedAt} = {}) {
  return buildTwinFact({
    twinType: "youtube.service",
    instanceId: "local-youtube-sandbox",
    uri: "youtube-twin://local/service/query/observation",
    observedAt,
    freshnessMs: 60_000,
    payload: {mode: "draft-and-public-read", draft_count: drafts.length, external_upload_enabled: false},
    redacted: ["external credentials are never loaded by the twin API"],
  });
}
