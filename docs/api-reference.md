# HTTP API

Core uses `http://localhost:3000/api/v1`. Send `Authorization: Bearer <access_token>` or an `X-API-Key` on routes that accept machine keys. Account management requires a JWT. See [role matrix](authentication.md). Signed redirects go to a different origin. Do not forward credentials.

## Swagger UI

On a fresh checkout, follow [local deployment](deployment.md). With the rest of the Compose stack already running, rebuild just Core from the repository root.

```sh
docker compose up -d --build --no-deps core-app
curl -fsS http://localhost:3000/api/docs/openapi.json | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).info.title"
```

Open [Swagger UI](http://localhost:3000/api/docs). The spec at [openapi.json](http://localhost:3000/api/docs/openapi.json) uses the same host and the `/api/v1` base path. Both routes require `NODE_ENV=development` and default to enabled in that environment. Set `SWAGGER_ENABLED=false` in the root `.env` and recreate Core to disable them. Production always excludes the routes.

1. Expand **Service → GET /health**, choose **Try it out**, then **Execute**. Expect HTTP 200 and `status: ok`.
2. Under **Authentication**, execute `POST /auth/login` using your development username or email and password. Copy only the `access_token` value.
3. Select **Authorize → bearer** and paste the raw token without the word `Bearer`. Execute `GET /auth/me` and `GET /metadata/files`.
4. To test a machine key, clear the bearer authorization first. Select **Authorize → apiKey**, paste the key and try `GET /admin/health/nodes`. A VIEWER key should receive 403 on `GET /admin/dlq`. Key management and `/auth/me` require a login JWT.
5. Clear both authorizations and close the tab when finished. Revoke any temporary key through the dashboard.

Swagger sends real requests. Use disposable data for mutations. Login, refresh, key creation and signed-link responses can contain credentials. Redact credentials and signed URLs before sharing responses or generated cURL commands. The UI disables persistent authorization and external validation.

For direct downloads leave `X-Test-Client-Region` empty. Swagger blocks cross-origin redirects to protect credentials. Use **Request Explorer** for regional delivery. HLS master discovery returns JSON and requires a valid region hint. Internal service calls, signed edge routes and compatibility aliases are intentionally excluded from the interactive spec.

## Authentication

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/register` | Public | Create account (role always `USER`) |
| `POST` | `/auth/login` | Public | Returns access + refresh token |
| `POST` | `/auth/refresh` | Refresh token | Rotate token pair. Reuse revokes the family |
| `GET` | `/auth/me` | JWT | Current user |
| `POST` | `/auth/api-keys` | JWT except VIEWER | Issue a machine key (one-time plaintext) |
| `GET` | `/auth/api-keys` | JWT | List caller's keys |
| `DELETE` | `/auth/api-keys/:id` | JWT except VIEWER | Revoke a key |

## Upload

All upload routes require ADMIN or STREAMER. Ownership checks also apply to existing files and sessions.

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/upload/init` | JWT / API key | Create upload session and chunk slots |
| `POST` | `/upload/:fileId/versions` | Owner | Start a new version |
| `PUT` | `/upload/:fileId/chunk/:index` | Owner | Upload one chunk (multipart, checksum required) |
| `GET` | `/upload/status/:fileId` | Owner | Verified chunk indices for resume |
| `POST` | `/upload/complete` | Owner | Assemble, create version, emit event |

## Download

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/download/:fileId` | Owner | Current version. A known region hint enables a redirect |
| `GET` | `/download/:fileId/versions/:n` | Owner | Specific version. Supports `Range` and `If-None-Match` |
| `GET` | `/download/:fileId/signed` | Owner | MinIO presigned URL |
| `GET` | `/download/:fileId/hls` | Owner | Signed master URL, edge ID, version and expiry |

## Metadata

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/metadata/files` | JWT or key | Caller's files |
| `GET` | `/metadata/files/:fileId` | Owner | File detail |
| `GET` | `/metadata/files/:fileId/versions` | Owner | Version history |
| `DELETE` | `/metadata/files/:fileId` | Owner except VIEWER | Delete file and objects |

## Edge content

These paths are relative to an edge origin on port 3001, 4001 or 5001, without the Core prefix.

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/edge/content/:fileId` | Signed URL / HMAC | Binary content with hybrid cache |
| `GET` | `/edge/content/:fileId/hls/*` | Signed URL / HMAC | HLS playlist or segment |
| `POST` | `/edge/content/:fileId/purge` | HMAC (internal) | Evict all versions from cache |

Edges expose `GET /health` and `GET /metrics` for monitoring. Core also handles versioned `GET /edge/content/:fileId?v=N` and `GET /edge/content/:fileId/hls/*?v=N` under its API prefix. Use the download API to obtain a signed edge URL.

## Internal (service-to-service)

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/internal/metadata/files/:fileId` | HMAC | Origin metadata for an edge |
| `GET` | `/internal/metadata/files/:fileId/versions/:version` | HMAC | Version metadata |
| `GET` | `/internal/placement/:fileId/v/:version` | HMAC | Replica list ordered by distance |
| `POST` | `/admin/health/heartbeat` | HMAC | Edge heartbeat |

## Administration

The table lists user-facing permissions. Core also allows authenticated INTERNAL calls on the replication, DLQ and cache administration controllers. Edge heartbeats and direct edge purges require signed service requests.

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/admin/health/nodes` | All user roles | Edge inventory |
| `GET` | `/admin/health/nodes/healthy` | All user roles | Healthy edges only |
| `GET` | `/admin/replication/status/:fileId` | ADMIN | Replication state per edge |
| `GET` | `/admin/replication/failed` | ADMIN | Failed jobs |
| `POST` | `/admin/replication/retry` | ADMIN | Retry a replication |
| `POST` | `/admin/replication/failover/:edgeId` | ADMIN | Request replica re-placement without stopping the node |
| `GET` | `/admin/dlq` | ADMIN | List dead letters and failed replication jobs |
| `GET` | `/admin/dlq/:id` | ADMIN | Look up a replication record by ID |
| `POST` | `/admin/dlq/replay` | ADMIN | Requeue by replication ID, or all matching jobs by file ID |
| `POST` | `/admin/dlq/replay-all` | ADMIN | Attempt every listed job and return the replayed IDs |
| `DELETE` | `/admin/dlq/:id` | ADMIN | Clear the dead-letter flag. A FAILED job can remain listed |
| `POST` | `/admin/cache/purge` | ADMIN | Request eviction on registered edges and return per-edge acknowledgements |
| `GET` | `/admin/transcoding/status/:fileId` | ADMIN or owning STREAMER | Transcode state |
| `GET` | `/metrics` | Public | Prometheus exposition |
| `GET` | `/admin/transcoding/status/:fileId/version/:versionId` | ADMIN or owning STREAMER | Renditions for a version |
| `GET` | `/admin/api-keys` | ADMIN JWT | Audit keys |
| `DELETE` | `/admin/api-keys/:id` | ADMIN JWT | Revoke by ID |
| `GET` | `/health` | Public | Process liveness |

## Request and response examples

Use an isolated local account. Login accepts `{"identifier":"name-or-email","password":"…"}` and returns `access_token`, `refresh_token` and `user`. Refresh accepts `{"refresh_token":"…"}`. An ADMIN creating a restricted key can send `{"name":"reporting","role":"VIEWER","expiresInDays":1}`. Only the creation response contains `apiKey`.

1. As STREAMER or ADMIN preparing a 1 KiB binary file, send `{"name":"sample.bin","mimeType":"application/octet-stream","totalSize":1024,"totalChunks":1}` to upload init. Keep the returned `fileId`.
2. Send multipart fields `file` and `checksum` (hex SHA-256 of that part) to chunk 0. Each part is limited to 50 MiB. Use the status response's `verifiedChunks` after an interruption.
3. Complete with `{"fileId":"…"}`. Check the resulting `status` and version list. Version creation uses the same init body and a new set of parts.
4. Request bytes with `Range: bytes=0-99` on uncompressed files. Expect 206 with `Content-Range`. Core supports `If-None-Match` and 304. Send `X-Test-Client-Region: eu-central-1` on a current-version request to observe a 302 when a route is healthy.
5. A purge takes `{"fileId":"…"}`. Check `allEdgesConfirmed` and `edges`. For a failed job, submit `{"replicationId":"…"}` to replay or retry and query the status again.

### Interpreting operational responses

| Operation | Response fields | How to verify |
|---|---|---|
| Cache purge | `success`, `edges[].edgeId`, `edges[].confirmed`, `allEdgesConfirmed` | A request can succeed with unreachable edges. Check confirmations before repeating the download. |
| Single replay | `success`, `replicationId`, `message` | Look up the same job in `GET /admin/replication/status/:fileId` until it reaches a terminal state. |
| Bulk replay | `replayedCount`, `replayedIds` | Compare IDs with the original queue. Individual replay errors can leave jobs out of the response. |

For a single job, use its `id` from `GET /admin/dlq` as `replicationId`. Using `fileId` instead on the replay endpoint can requeue multiple nodes. See [replication recovery](replication.md).

Check HTTP status and application-level `success` when present. Invalid inputs typically produce 400, invalid credentials 401, insufficient role or ownership 403, missing resources 404, oversized chunks 413, and rate limits 429. For runnable requests and expected payloads see the [live client](../scripts/dev/live/run.mjs) and [file tests](../scripts/dev/live/files.mjs).
