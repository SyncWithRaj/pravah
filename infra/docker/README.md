# Docker development stack

From the repository root, run `make start` for a first installation. See [deployment and upgrades](../../docs/deployment.md) before starting with existing data. The root Compose file integrates both service definitions, shared dependencies and the network.

`Dockerfile.core` and `Dockerfile.edge` use separate Node images, a BuildKit pnpm store and a dependency layer keyed by manifests. Core includes FFmpeg. The [dashboard image](../../dashboard/Dockerfile) serves compiled assets from its final stage. Changes to public Vite variables require a rebuild.

```sh
docker compose config --quiet
docker compose ps -a
docker compose logs --tail 40 core-app edge-app
```

The EC2 scripts are historical deployment experiments outside the tested local workflow.

## Redpanda stops during a broker upgrade

If `docker logs pravah-redpanda` reports a license requirement for
`partition_auto_balancing_continuous` and `core_balancing_continuous`,
new brokers use Community settings. Redpanda reads those settings only
on [first bootstrap](https://docs.redpanda.com/streaming/current/reference/rpk/rpk-redpanda/rpk-redpanda-start/).

For local testing with the images already built, run from the repository root

```bash
make dev-community
docker compose ps -a
docker compose logs --tail 40 redpanda kafka-init
```

This starts the full stack using a separate persistent Kafka volume,
`pravah_redpanda_community`. It starts with empty topics and offsets.
Postgres, Redis and MinIO are shared with the original stack. The original
Kafka volume remains intact. Use the same target on subsequent starts.
To rebuild code against the test broker, use
`REDPANDA_DATA_VOLUME=pravah_redpanda_community make dev`.

If you need the original Kafka history, first back up the original volume.
Follow the [Redpanda upgrade recovery procedure](https://docs.redpanda.com/streaming/current/upgrade/rolling-upgrade/).
Use `REDPANDA_IMAGE` to select the exact pre-upgrade image for both the broker
and provisioning container with the original volume. Once that broker runs,
[disable the two continuous balancing features](https://docs.redpanda.com/streaming/current/get-started/licensing/disable-enterprise-features/)
before retrying the upgrade. Avoid `make clean` and `docker compose down -v`.
