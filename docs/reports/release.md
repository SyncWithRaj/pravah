# Pravah local release checklist

Verified on 28 December 2026 in two disposable Compose projects on one Linux host. The runs used generated media, local development identities and isolated storage. Container, network and image names and corresponding log discovery filters were adjusted for isolation. The clean installations started without `.env`, dependencies or existing data volumes. Docker build caches were available. The original development stack and data were excluded.

## P0 · Release checks

| Check | Result | Evidence |
|---|---|---|
| Frozen install and generation | Passed | `pnpm install --frozen-lockfile` and Prisma generation |
| Build and type checks | Passed twice in succession | `pnpm build` produced Core, Edge and dashboard entry points both times. TypeScript now stores Edge build state inside the output folder cleared by Nest |
| Lint and formatting | Passed | `pnpm lint` covers Core and the dashboard. `pnpm run format:check` covers Core |
| Unit tests | 492 passed | `pnpm test` ran 387 Core, 91 Edge and 14 dashboard tests. The separate Node fixture test also passed |
| Dashboard | 5 passed, 0 skipped | Playwright in Chrome with a live test account. Includes responsive views, role filtering, session handling, request history, resumable upload and a live smoke test |
| Fresh Docker setup | Passed | `docker compose config --quiet` and `make start`. Kafka initializer exited successfully. Repeating the seed preserved the generated probe and its dead letter |
| Media regression | 63 passed, 0 failed, 0 skipped | `make test-live` with a generated MP4, PNG, compressible text and a controlled dead letter |
| Size regression | 170 passed, 0 failed, 0 skipped | `make test-sizes` checked seven threshold groups, including observed Redis and disk storage |
| Browser thresholds | Six local spot checks passed | Chrome decoded the two eligible images and hid preview above 12 MiB. With the save picker disabled, downloads matched the expected lengths below and at 256 MiB. Above the limit the UI suggested a signed URL |

### Findings from repeat checks

An intermediate rebuild of Mumbai left the proxy attached to the old network namespace. Two checks failed in that run. Moving port 8000 to the proxy and resolving the upstream through Docker DNS restored delivery. Replacing Mumbai again caused a temporary 502 during startup, followed by successful upstream health without restarting Nginx. All 63 media checks then passed. The updated HLS check observes proxy bypass and an edge MISS for the master, child and segment after purge.

### What the integration tests established

- [Delivery](../../scripts/dev/live/delivery.mjs) checked gzip headers and decoded bytes, ranges, invalid ranges, versions, signed edge delivery, cache fills, playlists and transport segments.
- [Platform checks](../../scripts/dev/live/platform.mjs) waited for Loki readiness and found recent Core and Edge logs. A temporary startup 503 is possible during the ingester delay.
- An administrator issued temporary keys for USER, VIEWER and STREAMER. Each was used and revoked. A generated key expired by backdating its test record returned 401. An independent VIEWER session could read edge health and could not create or revoke keys, delete files, or access another account's files, downloads and transcode status.
- Live refresh rotation rejected reuse and invalidated the successor. Expired refresh JWT behavior was tested in Core with an expired token. The live run did not wait seven days.
- [Recovery](../../scripts/dev/live/recovery.mjs) observed three attempts and a dead letter for a controlled missing object. Replay cleared the entry and completed all three jobs. A new version evicted the old cache entry and preserved historical origin bytes.
- With Frankfurt stopped, Core marked it down and routed the next request to Mumbai. After deletion and restart, both previous signed file URLs returned 404. HLS purge evicted the master, child playlist and segment. A separate deletion check rejected the previous signed master.
- See the [runbook](../live-testing.md) for test order and side effects. The size, media and recovery runners are in the repository. The browser threshold and extra account checks were performed separately.

## P1 · Repository and dashboard

- [x] Reviewed the previous dashboard against the [React feature inventory](../../dashboard/README.md). The checkout already contained a single dashboard. No legacy directory needed deletion. Role-checked administration and actual container failure tests cover the relevant workflows. Raw token copying and simulated outages were intentionally omitted.
- [x] Retained automated tests, failure injection and live scripts. Checked Git exclusions for private credentials, local fixtures, logs, dependencies and output. No repository `temp/` logs required removal.
- [x] Consolidated architecture guidance. Historical reports, project specification and interview material are [archived](archive/). Archived material remains visible to anyone with repository access.

## P2 · Service behavior

- [x] Split USER and VIEWER permissions, restricted key roles and enforced ownership. See the [matrix](../authentication.md).
- [x] Distinguished completed jobs, size bypass and actual cache residency. Verified retry, dead letters and replay.
- [x] Extended invalidation to version changes, HLS, deletion and offline edge retries. A stale interval remains possible while a node recovers.
- [x] Added startup checks, development-only additive seeding and production configuration validation. Reviewed [historical security findings](../../SECURITY.md). Rotation of previously exposed credentials requires separate confirmation.

## P3 · Documentation

- [x] Wrote local guides for [architecture](../architecture.md), [HTTP API](../api-reference.md), [authentication](../authentication.md), [caching](../caching.md), [replication](../replication.md), [streaming](../streaming.md), [deployment](../deployment.md), [troubleshooting](../troubleshooting.md), [testing](../live-testing.md) and [demonstration](../dashboard-demo.md).
- [x] Added [contribution guidance](../../CONTRIBUTING.md), [security guidance](../../SECURITY.md) and a [changelog](../../CHANGELOG.md). All rights reserved. No license file was added.

## P4 · Presentation

- [x] Updated the [README](../../README.md) with the project mark, CI badge, overview, stack, quick start, topology, design decisions, limitations and repository map.
- [x] Recorded [12 screenshots](../screenshots/README.md) and a [71-second silent walkthrough](../pravah-demo.mp4) using synthetic content.
- [x] Saved [benchmark results and methodology](../benchmarks.md) with hardware details and raw samples. The 40 samples per path cover sequential warm 1 MiB delivery on one host.
The local work is recorded through [commit 0e37c53](https://github.com/SyncWithRaj/pravah/commit/0e37c53c56f633244e660a7559e6714557fd74d5). These results cover the local runs described above. Check [hosted CI](https://github.com/SyncWithRaj/pravah/actions/workflows/ci.yml) on the intended revision before tagging. Review historical material and rotate any exposed credentials before distribution.

### Suggested release description

Pravah now preserves gzip metadata across edge fills, retries missed invalidations and shows when a replication job skipped cache storage. The dashboard demonstrates file versioning, peer delivery, adaptive video playback and recovery. Local checks cover a fresh install and a real container outage.

### Suggested demo caption

I built Pravah to see where a file comes from after a cache miss. This walkthrough follows a chunked upload across three local edge processes, shows a peer serving a cold cache and ends with adaptive video playback. I also stopped one edge during testing and verified that another served the next request.

## P5 · Roadmap only

The [future roadmap](../../TODO.md) stays outside this release. The results above apply to local infrastructure. They do not establish production hardening, physical regional performance or a hosted CI result.
