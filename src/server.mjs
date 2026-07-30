import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {fileURLToPath} from "node:url";
import {observationFact, resolveNamedIntent, youtubeMap} from "./twin.mjs";

const DEFAULT_PACK = Object.freeze({
  channel_name: "Subactor",
  handle_candidates: ["@Subactor", "@SubactorOS", "@SubactorPlatform"],
  description: "Subactor pokazuje, jak budować autonomiczne procesy firmy z kontrolą człowieka, dowodami wykonania i bezpiecznymi bramkami decyzji.",
  first_video: {title: "Subactor: autonomiczna firma pod kontrolą Foundera", format: "3–5 min product walkthrough", state: "outline-only"},
  graphics: ["profile image 800x800", "banner 2560x1440 with safe area 1235x338", "thumbnail template 1280x720"],
  publishing_policy: {mode: "draft-first", human_approval_before_upload: true, verify_rights_before_publish: true},
  connector_tasks: ["Founder creates or selects a YouTube channel if platform terms are accepted", "implement and review an official upload connector", "store OAuth as an opaque vault handle", "request one-time approval for exact video metadata and asset hashes"]
});

const PACK_FIELDS = new Set(["channel_name", "handle_candidates", "description", "first_video", "graphics", "publishing_policy", "connector_tasks"]);
const VIDEO_FIELDS = new Set(["title", "format", "state"]);
const POLICY_FIELDS = new Set(["mode", "human_approval_before_upload", "verify_rights_before_publish"]);

function assertFields(value, allowed, path) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path}_must_be_object`);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`unknown_field:${path}.${key}`);
  }
}

function validatePackInput(input) {
  assertFields(input, new Set(["launch_pack"]), "request");
  if (input.launch_pack === undefined) return {};
  assertFields(input.launch_pack, PACK_FIELDS, "launch_pack");
  for (const key of ["channel_name", "description"]) {
    if (input.launch_pack[key] !== undefined && (typeof input.launch_pack[key] !== "string" || input.launch_pack[key].length > 5000)) {
      throw new Error(`invalid_field:launch_pack.${key}`);
    }
  }
  for (const key of ["handle_candidates", "graphics", "connector_tasks"]) {
    const value = input.launch_pack[key];
    if (value !== undefined && (!Array.isArray(value) || value.length > 20 || value.some((item) => typeof item !== "string" || item.length > 500))) {
      throw new Error(`invalid_field:launch_pack.${key}`);
    }
  }
  if (input.launch_pack.first_video !== undefined) assertFields(input.launch_pack.first_video, VIDEO_FIELDS, "launch_pack.first_video");
  if (input.launch_pack.publishing_policy !== undefined) assertFields(input.launch_pack.publishing_policy, POLICY_FIELDS, "launch_pack.publishing_policy");
  return input.launch_pack;
}

function json(response, status, payload) {
  const output = JSON.stringify(payload);
  response.writeHead(status, {"content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(output)});
  response.end(output);
}

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  if (Buffer.concat(chunks).length > 64 * 1024) throw new Error("request_too_large");
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function openApi() {
  const ok = {"200": {description: "Successful response", content: {"application/json": {schema: {type: "object"}}}}};
  return {openapi: "3.1.0", info: {title: "YouTube Service Twin API", version: "0.1.0"}, paths: {
    "/health": {get: {summary: "Liveness", responses: ok}},
    "/api/v1/observation": {get: {summary: "Safe uri-twin fact", responses: ok}},
    "/api/v1/uri-twin/map": {get: {summary: "Composed capability map without external credentials", responses: ok}},
    "/api/v1/uri-twin/resolve": {post: {summary: "Resolve a named intent without executing it", requestBody: {required: true, content: {"application/json": {schema: {type: "object", required: ["intent"], additionalProperties: false, properties: {intent: {type: "string"}}}}}}, responses: ok}},
    "/api/v1/drafts": {get: {summary: "List local drafts", responses: ok}, post: {summary: "Create an idempotent local launch-pack draft", parameters: [{name: "Idempotency-Key", in: "header", required: true, schema: {type: "string"}}], responses: {"201": {description: "Draft created"}, "400": {description: "Invalid input"}, "429": {description: "Local draft capacity reached"}}}}
  }};
}

export function createTwinServer() {
  const drafts = [];
  const idempotency = new Map();
  return createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    try {
      if (request.method === "GET" && url.pathname === "/health") return json(response, 200, {ok: true, mode: "draft-and-public-read", external_upload_enabled: false});
      if (request.method === "GET" && url.pathname === "/openapi.json") return json(response, 200, openApi());
      if (request.method === "GET" && url.pathname === "/api/v1/observation") return json(response, 200, observationFact({drafts}));
      if (request.method === "GET" && url.pathname === "/api/v1/uri-twin/map") return json(response, 200, youtubeMap({drafts}));
      if (request.method === "GET" && url.pathname === "/api/v1/drafts") return json(response, 200, {items: drafts});
      if (request.method === "POST" && url.pathname === "/api/v1/uri-twin/resolve") {
        const input = await body(request);
        const map = youtubeMap({drafts});
        return json(response, 200, {map_hash: map.map_hash, resolution: resolveNamedIntent(map, input.intent)});
      }
      if (request.method === "POST" && url.pathname === "/api/v1/drafts") {
        const key = String(request.headers["idempotency-key"] || "").trim();
        if (!key) return json(response, 400, {ok: false, error: "idempotency_key_required"});
        if (idempotency.has(key)) return json(response, 200, idempotency.get(key));
        if (drafts.length >= 100) return json(response, 429, {ok: false, error: "draft_capacity_reached"});
        const input = await body(request);
        const pack = {...DEFAULT_PACK, ...validatePackInput(input)};
        const contentHash = `sha256:${createHash("sha256").update(JSON.stringify(pack)).digest("hex")}`;
        const draft = {id: `youtube-draft-${drafts.length + 1}`, state: "draft", revision: 1, content_hash: contentHash, launch_pack: pack, external_effects: []};
        drafts.push(draft);
        const result = {ok: true, draft};
        idempotency.set(key, result);
        return json(response, 201, result);
      }
      return json(response, 404, {ok: false, error: "route_not_found"});
    } catch (error) {
      return json(response, error.message === "request_too_large" ? 413 : 400, {ok: false, error: error.message});
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || "127.0.0.1";
  createTwinServer().listen(port, host, () => process.stdout.write(`youtube-service-twin listening on ${host}:${port}\n`));
}
