import {createServer} from "node:http";
import {fileURLToPath} from "node:url";
import {createUriProcessClient} from "./uri-process.mjs";
import {
  observationFact,
  resolveNamedIntent,
  youtubeMap,
  YOUTUBE_CONNECTOR_ID,
  YOUTUBE_DISCOVERY_URI,
} from "./twin.mjs";

const DRAFT_INTENT = "prepare-first-channel-draft";
const DRAFT_URI = "youtube://host/channel-draft/command/prepare";

function json(response, status, payload) {
  const output = JSON.stringify(payload);
  response.writeHead(status, {"content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(output)});
  response.end(output);
}

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  if (Buffer.concat(chunks).length > 64 * 1024) throw Object.assign(new Error("request_too_large"), {statusCode: 413});
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function draftPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("request_must_be_object");
  const unknown = Object.keys(input).filter((key) => key !== "launch_pack");
  if (unknown.length) throw new Error(`unknown_field:request.${unknown.sort()[0]}`);
  return input.launch_pack === undefined ? {} : {launch_pack: input.launch_pack};
}

function assertDraftResult(result) {
  if (!result || typeof result !== "object" || result.ok !== true) {
    throw Object.assign(new Error(`connector_rejected_draft:${String(result?.error || "unknown")}`), {statusCode: 422});
  }
  if (result.connector !== "youtube" || result.action !== "channel-draft-prepare") {
    throw Object.assign(new Error("connector_result_contract_mismatch"), {statusCode: 502});
  }
  if (result.published !== false || !Array.isArray(result.external_effects) || result.external_effects.length !== 0) {
    throw Object.assign(new Error("connector_result_external_effect_violation"), {statusCode: 502});
  }
  const draft = result.draft;
  if (!draft || typeof draft !== "object" || draft.state !== "draft" || typeof draft.content_hash !== "string") {
    throw Object.assign(new Error("connector_draft_invalid"), {statusCode: 502});
  }
  return draft;
}

async function connectorDoctor(uriProcess) {
  try {
    const result = await uriProcess.run(YOUTUBE_DISCOVERY_URI, {}, {mode: "execute"});
    if (!result || result.ok !== true || result.connector !== "youtube" || !Array.isArray(result.routes)) {
      return {ok: false, connector: "youtube", status: "invalid_discovery_result", routes: []};
    }
    return result;
  } catch (error) {
    return {ok: false, connector: "youtube", status: "unavailable", routes: [], error: error.message};
  }
}

function openApi() {
  const ok = {"200": {description: "Successful response", content: {"application/json": {schema: {type: "object"}}}}};
  return {openapi: "3.1.0", info: {title: "YouTube Service Twin POA API", version: "0.2.0"}, paths: {
    "/health": {get: {summary: "Twin liveness and URI runtime configuration", responses: ok}},
    "/api/v1/observation": {get: {summary: "Safe uri-twin fact built from connector discovery", responses: ok}},
    "/api/v1/uri-twin/map": {get: {summary: "Reviewed baseline composed with live connector facts", responses: ok}},
    "/api/v1/uri-twin/resolve": {post: {summary: "Resolve a named intent without executing it", requestBody: {required: true, content: {"application/json": {schema: {type: "object", required: ["intent"], additionalProperties: false, properties: {intent: {type: "string"}}}}}}, responses: ok}},
    "/api/v1/drafts": {
      get: {summary: "List connector-produced draft receipts retained by this twin", responses: ok},
      post: {
        summary: "Resolve and execute the connector-owned channel draft URI Process",
        parameters: [{name: "Idempotency-Key", in: "header", required: true, schema: {type: "string"}}],
        responses: {"201": {description: "Connector draft created"}, "400": {description: "Invalid input"}, "422": {description: "Connector rejected input"}, "503": {description: "URI Process provider unavailable"}},
      },
    },
  }};
}

export function createTwinServer({uriProcess = createUriProcessClient()} = {}) {
  const drafts = [];
  const idempotency = new Map();

  async function state() {
    const doctor = await connectorDoctor(uriProcess);
    return {doctor, map: youtubeMap({doctor, drafts})};
  }

  return createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    try {
      if (request.method === "GET" && url.pathname === "/health") {
        return json(response, 200, {ok: true, mode: "poa-orchestrator", uri_process_runtime_configured: uriProcess.configured !== false, external_upload_enabled: false});
      }
      if (request.method === "GET" && url.pathname === "/openapi.json") return json(response, 200, openApi());
      if (request.method === "GET" && url.pathname === "/api/v1/observation") {
        const {doctor} = await state();
        return json(response, 200, observationFact({doctor, drafts}));
      }
      if (request.method === "GET" && url.pathname === "/api/v1/uri-twin/map") {
        const {map} = await state();
        return json(response, 200, map);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/drafts") return json(response, 200, {items: drafts});
      if (request.method === "POST" && url.pathname === "/api/v1/uri-twin/resolve") {
        const input = await body(request);
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => key !== "intent")) {
          throw new Error("resolve_request_invalid");
        }
        const {map} = await state();
        return json(response, 200, {map_hash: map.map_hash, resolution: resolveNamedIntent(map, input.intent)});
      }
      if (request.method === "POST" && url.pathname === "/api/v1/drafts") {
        const key = String(request.headers["idempotency-key"] || "").trim();
        if (!key) return json(response, 400, {ok: false, error: "idempotency_key_required"});
        if (idempotency.has(key)) return json(response, 200, idempotency.get(key));
        if (drafts.length >= 100) return json(response, 429, {ok: false, error: "draft_capacity_reached"});

        const payload = draftPayload(await body(request));
        const {doctor, map} = await state();
        const resolution = resolveNamedIntent(map, DRAFT_INTENT);
        if (!resolution.resolved) {
          return json(response, 503, {ok: false, error: "uri_process_provider_unavailable", gap: resolution.gap, connector_status: doctor.status});
        }
        if (resolution.plan.length !== 1 || resolution.plan[0].uri !== DRAFT_URI || resolution.plan[0].connector !== YOUTUBE_CONNECTOR_ID) {
          throw Object.assign(new Error("resolved_process_boundary_violation"), {statusCode: 502});
        }

        const connectorResult = await uriProcess.run(resolution.plan[0].uri, payload, {mode: "execute"});
        const draft = assertDraftResult(connectorResult);
        drafts.push(draft);
        const result = {
          ok: true,
          draft,
          poa: {
            schema: "digitaltwin-run.poa-receipt/v1",
            intent: DRAFT_INTENT,
            map_hash: map.map_hash,
            connector: YOUTUBE_CONNECTOR_ID,
            uri_process: resolution.plan[0].uri,
            effect: resolution.plan[0].effect,
          },
        };
        idempotency.set(key, result);
        return json(response, 201, result);
      }
      return json(response, 404, {ok: false, error: "route_not_found"});
    } catch (error) {
      return json(response, Number(error.statusCode) || 400, {ok: false, error: error.message});
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || "127.0.0.1";
  createTwinServer().listen(port, host, () => process.stdout.write(`youtube-service-twin listening on ${host}:${port}\n`));
}
