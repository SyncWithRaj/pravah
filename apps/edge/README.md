# Pravah Edge

Edge serves signed file and HLS requests, fills missing cache entries and reports health to Core. Use `make start` from the repository root. The three local processes represent Mumbai on 3001, Virginia on 4001 and Frankfurt on 5001. [Nginx](../../infra/nginx/README.md) fronts Mumbai on 8000.

## Delivery path

1. The [content controller](src/content/edge-content.controller.ts) checks the signed URL or service request. A peer request must authenticate and must not start another peer lookup.
2. The [cache](src/cache/cache.service.ts) looks up the requested version. Small objects use Redis. At 2 MiB the default switches to disk with Redis metadata. The file index also tracks HLS entries for eviction.
3. On a binary miss, Core placement supplies peer candidates. A cache-only peer read can yield `PEER_HIT`. Otherwise the edge uses origin metadata and MinIO. Preserve the content encoding of compressed text across fills.
4. For [HLS](../../docs/streaming.md), the edge rewrites playlist links with scoped signatures. A signed purge clears indexed entries and local files. Check the master, a child playlist and a segment separately.
5. The [replication worker](src/replication/) can warm files independently of client reads. Compare job records with actual response headers and [cache thresholds](../../docs/caching.md).
6. [Heartbeat](src/heartbeat/) and [metrics](src/metrics/) expose different signals. Compare Core's health registry to the process endpoint during failover.

## Development

```sh
pnpm --filter edge build
pnpm --filter edge test
curl -fsS http://localhost:3001/health
curl -fsS http://localhost:3001/metrics
```

The root [environment template](../../.env.example) separates local process defaults from container overrides. Use [local deployment](../../docs/deployment.md) to start both service definitions and the shared dependencies. See [live testing](../../docs/live-testing.md) for feedback from a real outage and [benchmarks](../../docs/benchmarks.md) for measured local timings.
