# YouTube Service Twin

Runnable POA orchestrator for the YouTube service surface. It composes a reviewed
baseline with live connector discovery through
[`@uri-twin/core`](https://github.com/uri-twin/uri-twin-core), resolves a named intent,
then dispatches the exact resulting URI Process to
[`urirun-connector-youtube`](https://github.com/urirun-connectors/urirun-connector-youtube).

The ownership boundary is enforced in code:

- `uri-twin` describes capabilities and resolves providers;
- this `digitaltwin-run` service observes, resolves, dispatches and stores receipts;
- the connector alone implements launch-pack preparation and public YouTube reads;
- account/environment selection happens inside the connector from its process bindings;
- AQL/runtime policy owns authority; the twin cannot grant it;
- upload has no connector route and therefore resolves to `provider_not_implemented`.

## Run and test

```sh
npm install
npm test
URI_PROCESS_RUN_URL=http://127.0.0.1:8787/run npm start
```

```sh
curl http://127.0.0.1:8080/health
curl -X POST http://127.0.0.1:8080/api/v1/drafts \
  -H 'content-type: application/json' \
  -H 'idempotency-key: subactor-youtube-v1' \
  -d '{}'
curl -X POST http://127.0.0.1:8080/api/v1/uri-twin/resolve \
  -H 'content-type: application/json' \
  -d '{"intent":"prepare-first-channel-draft"}'
```

`URI_PROCESS_RUN_URL` should point at the governed Control process endpoint in production
(for example `/api/processes/run`), not at a publicly exposed raw node. Configure its
credential through `URI_PROCESS_TOKEN_FILE` where possible; `URI_PROCESS_TOKEN` is a
development fallback. The client sends the opaque credential as both node and bearer auth
so it can also be exercised against an isolated urirun node during conformance tests. The
service fails closed when discovery is unavailable or when the resolved plan does not name
the reviewed connector URI.

API description: `GET /openapi.json`. The in-memory store contains only connector results
and POA receipts; restart resets it. Raw account identifiers, environment variables and
credentials are neither accepted by the public draft endpoint nor retained by the twin.
