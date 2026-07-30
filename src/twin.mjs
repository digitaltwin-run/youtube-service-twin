import {readFileSync} from "node:fs";
import {buildTwinFact} from "@uri-twin/core";
import {composeMap, defineCapability, resolveIntent} from "@uri-twin/core/capability";

export const baseline = JSON.parse(readFileSync(new URL("../baseline/youtube-surface.v2.json", import.meta.url), "utf8"));

export const YOUTUBE_CONNECTOR_ID = "urirun-connector-youtube";
export const YOUTUBE_DISCOVERY_URI = "youtube://host/doctor/query/report";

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

export function observedFromConnector({doctor = null, drafts = []} = {}) {
  const ready = Boolean(doctor?.ok && doctor?.connector === "youtube");
  const routes = ready && Array.isArray(doctor.routes) ? doctor.routes.map(String) : [];
  const binding = ready && doctor.binding && typeof doctor.binding === "object" ? doctor.binding : {};
  return {
    connectors: ready ? [YOUTUBE_CONNECTOR_ID] : [],
    routes,
    bindings: {
      environment: String(binding.environment || "unknown"),
      account_scope: binding.account_bound ? "bound" : "unbound",
      channel_scope: binding.channel_bound ? "bound" : "unbound",
    },
    resources: drafts.map((draft) => ({
      type: "youtube.channel-draft",
      id: draft.id,
      service: "youtube-uri-process-api",
      attributes: {state: draft.state, revision: draft.revision, content_hash: draft.content_hash},
    })),
  };
}

export function youtubeMap({doctor = null, drafts = [], credentials = [], instanceId = "local-youtube-twin", observedAt} = {}) {
  return composeMap({baseline: reviewedBaseline(), observed: observedFromConnector({doctor, drafts}), credentials, instanceId, observedAt});
}

export function resolveNamedIntent(map, intent) {
  const requires = YOUTUBE_INTENTS[intent];
  if (!requires) throw new Error(`youtube_intent_unknown:${intent}`);
  return resolveIntent(map, {intent, requires});
}

export function observationFact({doctor = null, drafts = [], observedAt} = {}) {
  const binding = doctor?.binding && typeof doctor.binding === "object" ? doctor.binding : {};
  return buildTwinFact({
    twinType: "youtube.service",
    instanceId: "local-youtube-twin",
    uri: "youtube-twin://local/service/query/observation",
    observedAt,
    freshnessMs: 60_000,
    payload: {
      mode: "poa-orchestrator",
      connector_ready: Boolean(doctor?.ok),
      connector_version: String(doctor?.version || ""),
      environment: String(binding.environment || "unknown"),
      account_bound: Boolean(binding.account_bound),
      channel_bound: Boolean(binding.channel_bound),
      draft_count: drafts.length,
      external_upload_enabled: false,
    },
    redacted: ["raw environment variables, account identifiers and credentials remain in the connector/runtime boundary"],
  });
}
