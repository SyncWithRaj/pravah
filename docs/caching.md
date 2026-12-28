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

For a controlled check, let replication finish, purge the file, then use the same edge twice. The first fetch should be a MISS, followed by HIT. Switch to another cold edge to observe PEER_HIT. A different client or an active worker can warm the edge first.

Manual purge, version completion and deletion send signed requests to the registered edges. An acknowledgement must identify the file and the expected node. Failed sends enter the Core Redis sorted set `purge:pending`. Core checks up to ten due entries every ten seconds, rescheduling failures. Preserve Redis persistence for recovery. This is a retry mechanism, with a possible stale interval during recovery. It does not revoke browser caches. HLS keys are indexed by file with TTLs and removed with the disk directory.
