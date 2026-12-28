# Changelog

## Unreleased

- Preserve gzip metadata across edge fills and use stable Core ETags across origin and replication paths.
- Extend signed invalidation to version creation and deletion. Retry missed edge deliveries in Redis and clear indexed HLS entries.
- Separate VIEWER permissions from USER writes, restrict key roles and make refresh rotation atomic.
- Preserve existing records during development seeding. Validate production settings and wait for service readiness during bootstrap.
- Expose replica bypass counts and distinguish job completion from cache residency. Add automated recovery, log ingestion and media checks.
- Keep the Mumbai proxy reachable after Edge replacement and forward signed HLS reads for authorization and purge handling. Keep repeat Edge builds complete.
- Align Grafana provisioning with dashboard IDs. Document local measurements, architecture, operations and the recorded dashboard walkthrough.

See [verification](docs/reports/release.md) for evidence and limitations.
