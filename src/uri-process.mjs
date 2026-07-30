import {readFileSync} from "node:fs";

function unwrap(value) {
  let current = value;
  for (let depth = 0; depth < 12; depth += 1) {
    if (!current || typeof current !== "object" || Array.isArray(current)) break;
    if (current.connector || current.action || current.routes || current.error) break;
    if (current.value && typeof current.value === "object") current = current.value;
    else if (current.result && typeof current.result === "object") current = current.result;
    else break;
  }
  return current;
}

export function unwrapUriProcessResult(value) {
  return unwrap(value);
}

export function createUriProcessClient({
  runUrl = process.env.URI_PROCESS_RUN_URL || (process.env.URIRUN_NODE_URL ? `${process.env.URIRUN_NODE_URL.replace(/\/$/, "")}/run` : ""),
  token = process.env.URI_PROCESS_TOKEN || process.env.URIRUN_NODE_TOKEN || readTokenFile(process.env.URI_PROCESS_TOKEN_FILE || ""),
  fetchImpl = globalThis.fetch,
  timeoutMs = Number(process.env.URI_PROCESS_TIMEOUT_MS || 30_000),
} = {}) {
  const endpoint = String(runUrl || "").trim();
  return {
    configured: Boolean(endpoint),
    async run(uri, payload = {}, {mode = "execute"} = {}) {
      if (!endpoint) throw Object.assign(new Error("uri_process_runtime_not_configured"), {statusCode: 503});
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? {"x-urirun-token": token, authorization: `Bearer ${token}`} : {}),
        },
        body: JSON.stringify({uri, mode, payload: payload || {}}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      let raw;
      try { raw = text ? JSON.parse(text) : {}; }
      catch { raw = {ok: false, error: "uri_process_response_not_json"}; }
      if (!response.ok) {
        throw Object.assign(new Error(`uri_process_runtime_${response.status}`), {statusCode: 502, details: raw});
      }
      return unwrapUriProcessResult(raw);
    },
  };
}

function readTokenFile(filename) {
  if (!filename) return "";
  try { return readFileSync(filename, "utf8").trim(); }
  catch (error) { throw new Error(`uri_process_token_file_unreadable:${error.code || "unknown"}`); }
}
