# Troubleshooting

Start with `docker compose ps -a` and `docker compose logs --tail 60 SERVICE`. Review logs locally and redact URL queries and credentials before sharing.

| Symptom | Check | Recovery |
|---|---|---|
| Compose include missing | Run `git rev-parse --show-toplevel`. Both included YAML files must exist under `infra/docker` | Run from the checkout containing the root Compose file. Restore missing tracked files from the matching revision |
| Core resets the connection after restart | Check Kafka initialization and the consumer join | Wait for `/api/v1/health` to return 200. Inspect `core-app` and `kafka-init` if it never connects |
| Redpanda restarts | Check broker logs and volume selection | Keep the old volume. Review [broker notes](../infra/docker/README.md) before using an empty community volume |
| Loki 503 | Check `curl -i http://localhost:3100/ready` and Loki logs | Retry after the ingester delay. Check `promtail` discovery and `{app="pravah-core"}` in Grafana Explore |
| Grafana data source missing | Confirm IDs `Prometheus` and `Loki` match the JSON dashboard | Export local edits first. Recreate the disposable Grafana container to reprovision both sources |
| Missing nodes | Confirm development seed ran and heartbeat requests reach Core | Check the internal service secret, service DNS and health registry refresh |
| Unexpected HIT after purge | Inspect `allEdgesConfirmed` and worker activity | Wait for pending deliveries. Pause competing reads and repeat the same version on one edge |
| HLS unavailable | Check the master, eligible nodes, FFmpeg logs and signed URL expiry | Wait for publication, reload the stream and inspect the first failed request |
| Login 401 or route 403 | Check expiry, account, role and ownership | Sign in again for an expired session. Reissue stale keys after a role change |
| Install blocked by build policy | Check Node and pnpm versions and workspace build approvals | Use `pnpm install --frozen-lockfile` at the root. Keep the lockfile and per-package build list intact |

Never troubleshoot by removing volumes containing user data. For an existing Redpanda store, changing broker flags cannot retroactively change all persisted settings.
