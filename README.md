# YouTube Service Twin

Runnable, observable YouTube service twin for preparing Subactor's first channel material. It composes a reviewed baseline with live local draft inventory through [`@uri-twin/core`](https://github.com/uri-twin/uri-twin-core), while reusing the real read-only routes from [`urirun-connector-youtube`](https://github.com/urirun-connectors/urirun-connector-youtube).

The boundary is deliberate: this service can create launch-pack drafts, expose safe observations and resolve named intents. It cannot create a YouTube account, accept platform terms, load OAuth values or upload. Upload is represented as a planned capability and resolves to `provider_not_implemented` because the current connector has no upload route.

## Run and test

```sh
npm install
npm test
npm start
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

API description: `GET /openapi.json`. The in-memory draft store is intentional for the first twin: restart resets it, while every returned draft includes a content hash suitable for an external evidence store.
