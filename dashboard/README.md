# Pravah CDN console

This workspace package serves the operations UI at http://localhost:8080. It talks to Core and the signed edge URLs returned by Core. It has no mock-data mode, privileged proxy or Docker access.

## Local setup

Use Node 22.13+ or 24 and pnpm 10 as in the repository CI. From the repository root, with the backend configured as described in the [root README](../README.md), run

```sh
pnpm install --frozen-lockfile
pnpm --filter core exec prisma generate
docker compose config -q
CORE_API_URL=http://core-app:3000 REDIS_HOST=edge-redis MINIO_ENDPOINT=minio KAFKA_BROKERS=redpanda:9092 docker compose up -d --build
curl -fsS http://localhost:3000/api/v1/health
```

On a new machine see the [demo guide](../docs/dashboard-demo.md) for container networking and database preparation. **Do not run make seed or make start on a populated database.** The existing seed program deletes file, version, chunk, transcode, replica and node records.

Compose builds a Node stage from dashboard/Dockerfile and serves only dist through Nginx. Non-asset routes fall back to index.html. To rebuild just this service, run `docker compose up -d --build dashboard`.

To switch to Vite on the same port, run

```sh
docker compose stop dashboard
make ui
```

`pnpm dashboard` and `pnpm --filter dashboard dev` also start Vite. Stop Vite before restarting the container. Use `localhost` consistently for the seeded endpoints and dashboard origin.

## Configuration

Vite uses dashboard/.env.local or exported variables. Compose takes build arguments from the shell or root .env. Rebuild the static image after changes. Never put credentials in VITE_* variables.

| Variable | Purpose |
| --- | --- |
| VITE_CORE_API_URL | Absolute browser-facing Core base including /api/v1. Defaults to the page protocol and hostname on port 3000. |
| VITE_ENVIRONMENT | Display name. Defaults to Local on loopback and Remote elsewhere. |
| DASHBOARD_ORIGIN | Core's Socket.IO origin, default http://localhost:8080. Set on Core. |
| MINIO_PUBLIC_ENDPOINT, MINIO_PUBLIC_PORT | Browser-facing storage host and port for Core's presigned downloads. |

Use HTTPS outside localhost. The CSP permits locally bundled scripts, same-origin fonts and workers, loopback HTTP and secure remote connections. Edge endpoints registered in Core must be browser-reachable. A host's localhost points to that host, including when using a remote Docker installation.

## Architecture and permissions

Strict TypeScript and React render a client-only app. TanStack History handles browser routes and TanStack Query owns server reads and invalidation. Tailwind and semantic CSS tokens style the controls, Lucide supplies icons and Inter is served locally. The map is an original simplified SVG coastline drawing with equirectangular placement from server coordinates. Charts are SVG and use received samples only.

- src/app mounts the authenticated console, navigation, demo workspace and account-scoped transfers.
- src/lib/api.ts handles bearer requests, one in-flight refresh per tab, aborts, bounded history and redaction. Session tokens use sessionStorage to survive reloads. Sign-out clears local state. Core offers no logout endpoint. Closing a tab ends its browser session. Avoid duplicating signed-in tabs because copied refresh tokens are single use.
- src/lib/live.ts sends the JWT in Socket.IO handshake auth, waits for connection_ack, reconnects on transport loss and cleans up on rotation. The feed retains 200 events. Throughput retains 450 two-second samples, up to 15 minutes. There is no browser Prometheus access.
- src/features contains the content catalog, transfers, delivery, network, playback, live activity, analytics and administration views. The console uses one in-flight upload and asynchronous Web Crypto SHA-256 over bounded slices. The server verifies each part. Recovery keeps session metadata and verified chunk digests per account in localStorage. Reselect the same file after reload. Pause takes effect between chunks. Forgetting a session only removes the local pointer.
- The command palette opens with Ctrl/Cmd + K. The presentation icon minimizes the sidebar, hides developer tools, destructive operations and account details, and makes fullscreen available. Use non-sensitive filenames. Focus controls expand selected visualizations. Escape exits focus.

### API and migration audit

All paths below are relative to /api/v1 except the signed edge URLs. User-facing roles follow the database-backed guards. Internal service credentials are never requested.

| Capability | Source contract and changes from the old playground |
| --- | --- |
| Authentication | POST /auth/register and /auth/login, GET /auth/me and POST /auth/refresh. New users have USER access. Token copying and credential-bearing logs were removed. |
| Files | All dashboard roles can list and manage their own content via /metadata/files and /:id/versions. Page size is 50. Search, type filtering and sorting apply to the current page. Raster previews are bounded. Deletion requires confirmation. ADMIN receives only node IDs and job states in the paged replica summary. |
| Ingestion | STREAMER and ADMIN use /upload/init or /upload/:id/versions, multipart PUT /upload/:id/chunk/:zeroBasedIndex with file and checksum, /upload/status/:id and /upload/complete. The old simulated dropout is replaced with actual pause, retry and reconciliation. Version initialization replaces any active server upload for that file. |
| Delivery | Owner GET /download/:id with X-Test-Client-Region uses real routing. Without a region Core serves directly. Explorer reports final headers, Fetch redirect flag and decoded body bytes. No assumption that 206 or a fast response implies HIT. TTFB is shown only if Resource Timing exposes it. Copy signed URL uses /download/:id/signed and grants temporary storage access. |
| Downloads | Version-pinned GET /download/:id/versions/:number uses Core. Resume validates status and Content-Range before writing. Keep the drawer open. Browsers with a file picker stream to disk. Others buffer up to 256 MiB. Gzip objects cannot resume from decoded offsets. The old saved byte counter alone could not restore downloaded bytes. |
| HLS | GET /download/:id/hls checks the owner and signs the current version's master for one hour. Edge rewrites child playlists and segments. hls.js chooses actual levels. Native HLS has limited diagnostics. /admin/transcoding/status/:id/version/:versionId is for STREAMER owners and ADMIN. The old hardcoded v1 request was incompatible with authenticated playback. |
| Edge health | All dashboard roles use GET /admin/health/nodes. The timestamp reflects the latest Redis heartbeat observed by this Core process. The old fixed distances are gone. The architecture view describes configured paths. |
| Cache | STREAMER and ADMIN receive process cache metrics. Only ADMIN sees POST /admin/cache/purge. Core accepts the request and contacts every registered edge over signed internal HTTP. The dashboard shows the acknowledgement count and lists unconfirmed edges. The cache.invalidated activity event reports the Kafka announcement only. |
| Replication | ADMIN uses /admin/replication/status/:id, /failed, /retry and /failover/:edgeId. The last action requests re-placement and does not stop a server. Job records are per file and node. COMPLETE may include a cache bypass over 20 MiB. Failed-job file sizes are serialized as decimal strings. |
| DLQ | ADMIN sees /admin/dlq, /replay and /replay-all with confirmations. The backend includes failed jobs alongside dead letters. |
| Developer | JWT users create, list and revoke their own /auth/api-keys. Non-admin key roles follow their owner. Newly issued secrets appear once. The key lab calls unified-auth endpoints. Inspector shows sanitized Core calls, including timing to headers for binary requests. Browser-internal redirects and hls.js requests are outside the inspector. |

Core and Edge emit cache.access. Core may omit node, region and version and reports zero bytes on misses. The overview counts cache events since Core started, not all HTTP requests. It counts peer fills as hits. The zero-traffic ratio is unavailable. Session latency is the producer's cache measurement, separate from browser timings. Core also emits download.activity for the same access, which the UI omits to avoid double counting. Owners and ADMIN receive cache.access, upload.progress, cache.invalidated and dlq.alert. ADMIN and STREAMER receive telemetry.throughput, edge.health_changed, replication.status and replication.repaired. Repair events describe dispatch. Node RAM, disk occupancy, eviction totals, current workload and confirmed replica residency are unavailable through these APIs.

### Manual file purge

Core sends an HMAC-signed POST to each registered edge with a four-second timeout per edge. Compose supplies `EDGE_PURGE_ORIGINS` as a comma-separated list of `edgeId=http://service:port` entries. With this override enabled, unmapped edges stay unconfirmed. Without it Core uses the registered URLs. Keep these addresses and the signing secret on the server.

For the admin purge response, `success` means acceptance. Inspect `edges` and `allEdgesConfirmed` for delivery acknowledgements. Acknowledged file eviction covers cached original versions on that edge, including disk-backed copies. HLS playlists and segments in Redis have separate TTLs. An offline edge needs another purge after recovery. Replication or concurrent traffic can refill caches immediately.

## Verification

```sh
pnpm --filter dashboard typecheck
pnpm --filter dashboard lint
pnpm --filter dashboard test
pnpm --filter dashboard build
pnpm --filter dashboard preview
```

Stop preview before switching servers. Playwright starts Vite or uses the existing server. The isolated tests intercept network calls. A separate read-only live test runs only with the two account variables below. Captures are written under dashboard/test-results and may include filenames and infrastructure IDs. Review before sharing.

```sh
pnpm --filter dashboard exec playwright install chromium
pnpm --filter dashboard e2e
read -r -p 'Local test username: ' PRAVAH_TEST_USER
read -rs -p 'Password: ' PRAVAH_TEST_PASSWORD
export PRAVAH_TEST_USER PRAVAH_TEST_PASSWORD
pnpm --filter dashboard e2e --grep 'live account'
unset PRAVAH_TEST_PASSWORD PRAVAH_TEST_USER
pnpm --filter core test --runInBand
pnpm --filter edge test --runInBand
```

## Troubleshooting

- Offline telemetry with successful API reads can indicate an origin mismatch, missing WebSocket upgrade forwarding or a rejected JWT. Check Core logs and the displayed environment. A role without throughput rights sees owner events only.
- No edges after first setup can indicate an unseeded database or an old in-memory registry. Core refreshes its registry every five minutes. Check the edge containers' Core URL, Redis, Kafka, MinIO and signing configuration.
- A stream may have completed tracks before the master is uploaded. Wait for Master published, then reload. Confirm the chosen edge can reach internal metadata and storage.
- For a 401 after rotation, sign in again. For a 403, check ownership and role. Rate limits apply to authentication, chunk and purge requests. A stale or failed assembly may require a new session.
- A blocked signed redirect can indicate mixed content, missing exposed response headers or a container-only hostname. The console does not recover credentials from a hidden redirect.
