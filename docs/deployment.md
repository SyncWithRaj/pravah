# Local deployment and upgrades

Use Linux, Node 24, pnpm, Docker Engine with Compose v2 and BuildKit, Bash, Make, curl and OpenSSL. The local verification host had 15 GiB of memory. Leave room for container builds, object storage and FFmpeg. Start from the repository root with the Docker daemon running.

## New development install

```sh
docker info
docker compose version
make start
docker compose ps -a
curl -fsS http://localhost:3000/api/v1/health
```

When `.env` is missing, bootstrap creates it with private permissions and random credentials for PostgreSQL, Redis, MinIO, JWT, HMAC, Kafka and Grafana. It installs the frozen lockfile, generates Prisma, builds services, syncs the development schema, seeds missing records and waits for HTTP readiness. Kafka initialization is a one-shot service with expected exit code 0. Loki may initially return 503. The first health request starts its readiness delay.

The development accounts are defined in [seed.ts](../apps/core/prisma/seed.ts). The seed requires `NODE_ENV=development`. It creates missing rows only. It never resets a password, changes an existing role or wipes uploads. Core reads registered edges on startup. Use `docker compose restart core-app` after manually adding nodes to skip the periodic registry wait.

| Service | Local URL |
|---|---|
| Dashboard | http://localhost:8080 |
| Core | http://localhost:3000/api/v1/health |
| Swagger UI (development) | http://localhost:3000/api/docs |
| Mumbai, Virginia, Frankfurt | http://localhost:3001/health, http://localhost:4001/health, http://localhost:5001/health |
| Nginx | http://localhost:8000/healthz |
| MinIO | http://localhost:9001 |
| Grafana | http://localhost:3002 |
| Loki | http://localhost:3100/ready |
| Prometheus | http://localhost:9090/targets |
| Jaeger | http://localhost:16686 |

## Existing local data

Back up PostgreSQL and MinIO before changing the schema. Keep the original Compose project name, named volumes and credentials. Do not replace an existing `.env` with generated values. Match POSTGRES settings to DATABASE_URL and keep the browser-facing MinIO endpoint separate from its Docker DNS name. Localhost variables intended for host processes no longer override the Mumbai container's service addresses. Use explicit `EDGE_*` variables only when required.

Use `docker compose config --quiet` to validate without printing secrets. For a schema-compatible update run `docker compose up -d --build`. This can recreate services. Use `make start` on a development installation when schema sync is required. Inspect any Prisma warning. Do not authorize data loss. The dashboard reads Vite settings at build time. To use Vite on port 8080, stop just the dashboard container and run `make ui`.

The proxy now owns host port 8000. When upgrading from a shared network namespace, rebuild and recreate both `edge-app` and `edge-proxy` together using the root Compose configuration. Verify `curl -fsS http://localhost:8000/healthz` for Nginx and `curl -fsS http://localhost:8000/health` for the upstream. See [proxy routing](../infra/nginx/README.md).

The default bind address is loopback. Only the primary Promtail runs locally. The `remote-edge` profile is for a separate log shipper. Do not run both against the same Docker socket during local checks. Grafana reads the provisioned data source IDs on container creation. Its local database is ephemeral. Export any custom dashboards before recreation.

## Production boundary

This Compose setup is a demonstration. Use separate production secrets and infrastructure, restricted ingress, TLS, private Redis and broker networks, least-privilege object storage access, durable backups and reviewed migrations. Use `NODE_ENV=production` in both services. Missing or template secrets fail startup. Replace the development edge URLs, configure private purge origins, and restrict the permitted dashboard origin. Do not seed demo identities. See [security](../SECURITY.md). Existing Terraform, Helm and Kubernetes files are reference material outside the tested local release.
