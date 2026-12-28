# Cache behavior

The cache key includes a file and version. Core uses immutable version IDs for download validators. Edge requests use a version number. Replacing a version preserves the old origin object for authorized historical requests.

| Boundary | Behavior |
|---|---|
| Below 2 MiB | Edge binary kept in Redis by default |
| At least 2 MiB | File-backed edge entries with Redis metadata |
| Above 20 MiB | Automatic replication records a size bypass |
| Up to 100 MiB | Origin fallback on an edge can populate the cache |
| Above 100 MiB | Origin fallback serves without retaining the full file |

Thresholds apply to stored bytes. Gzip may reduce text size. The edge preserves the encoding through origin, peer, retry and replication paths. A full decoded response should match the original SHA-256. Use uncompressed files to demonstrate byte ranges. A 206 alone says nothing about where the bytes came from.

## Reading delivery results

| Edge response header | What served this request | Live Activity event |
|---|---|---|
| `X-Cache: HIT` | The selected edge found a local copy in Redis or on disk | `HIT` |
| `X-Cache: PEER_HIT` | The selected edge fetched the file from another edge | `PEER_FILL` |
| `X-Cache: MISS` | The selected edge fetched the file from MinIO | `MISS` |

These are the normal binary delivery paths. A missing header leaves the cache state unknown. See the [request sequence](architecture.md) for the signed redirect and placement lookup.

For a controlled check, use a small PNG, let replication finish, purge the file, wait for all registered edges to confirm, then use the same edge twice. The first fetch should be a MISS, followed by HIT. Switch to another cold edge to observe PEER_HIT. A different client or an active worker can warm the edge first.

Manual purge, version completion and deletion send signed requests to the registered edges. An acknowledgement must identify the file and the expected node. Failed sends enter the Core Redis sorted set `purge:pending`. Core checks up to ten due entries every ten seconds, rescheduling failures. Preserve Redis persistence for recovery. This is a retry mechanism, with a possible stale interval during recovery. It does not revoke browser caches. HLS keys are indexed by file with TTLs and removed with the disk directory.
