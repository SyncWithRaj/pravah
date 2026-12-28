# HTTP API

Core uses `http://localhost:3000/api/v1`. Send `Authorization: Bearer <access_token>` or an `X-API-Key` on routes that accept machine keys. Account management requires a JWT. See [role matrix](authentication.md). Signed redirects go to a different origin. Do not forward credentials.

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

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/admin/health/nodes` | All user roles | Edge inventory |
| `GET` | `/admin/health/nodes/healthy` | All user roles | Healthy edges only |
| `GET` | `/admin/replication/status/:fileId` | ADMIN | Replication state per edge |
| `GET` | `/admin/replication/failed` | ADMIN | Failed jobs |
| `POST` | `/admin/replication/retry` | ADMIN | Retry a replication |
| `POST` | `/admin/replication/failover/:edgeId` | ADMIN | Force failover re-placement |
| `GET` | `/admin/dlq` | ADMIN | List dead-letter records |
| `GET` | `/admin/dlq/:id` | ADMIN | Single record |
| `POST` | `/admin/dlq/replay` | ADMIN | Replay one |
| `POST` | `/admin/dlq/replay-all` | ADMIN | Replay all |
| `DELETE` | `/admin/dlq/:id` | ADMIN | Purge record |
| `POST` | `/admin/cache/purge` | ADMIN | Invalidate cache for a file |
| `GET` | `/admin/transcoding/status/:fileId` | ADMIN or owning STREAMER | Transcode state |
| `GET` | `/metrics` | Public | Prometheus exposition |
| `GET` | `/admin/transcoding/status/:fileId/version/:versionId` | ADMIN or owning STREAMER | Renditions for a version |
| `GET` | `/admin/api-keys` | ADMIN JWT | Audit keys |
| `DELETE` | `/admin/api-keys/:id` | ADMIN JWT | Revoke by ID |
| `GET` | `/health` | Public | Process liveness |

## Request and response examples

Use an isolated local account. Login accepts `{"identifier":"name-or-email","password":"…"}` and returns `access_token`, `refresh_token` and `user`. Refresh accepts `{"refresh_token":"…"}`. Key creation accepts `{"name":"reporting","role":"VIEWER","expiresInDays":1}`. Only the creation response contains `apiKey`.

1. As STREAMER or ADMIN send `{"name":"clip.mp4","mimeType":"video/mp4","totalSize":1024,"totalChunks":1}` to upload init. Keep the returned `fileId`.
2. Send multipart fields `file` and `checksum` (hex SHA-256 of that part) to chunk 0. Each part is limited to 50 MiB. Use the status response's `verifiedChunks` after an interruption.
3. Complete with `{"fileId":"…"}`. Check the resulting `status` and version list. Version creation uses the same init body and a new set of parts.
4. Request bytes with `Range: bytes=0-99` on uncompressed files. Expect 206 with `Content-Range`. Core supports `If-None-Match` and 304. Send `X-Test-Client-Region: eu-central-1` on a current-version request to observe a 302 when a route is healthy.
5. A purge takes `{"fileId":"…"}`. Check `allEdgesConfirmed` and `edges`. For a failed job, submit `{"replicationId":"…"}` to replay or retry and query the status again.

Check HTTP status and application-level `success`. Invalid inputs typically produce 400, invalid credentials 401, insufficient role or ownership 403, missing resources 404, oversized chunks 413, and rate limits 429. For runnable requests and expected payloads see the [live client](../scripts/dev/live/run.mjs) and [file tests](../scripts/dev/live/files.mjs).
