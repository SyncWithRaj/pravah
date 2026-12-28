# Pravah CDN — Docker and Container Infrastructure

This directory contains production Dockerfiles, Compose configurations, and automated deployment scripts for containerizing and deploying the Pravah Distributed CDN.

---

## Directory Structure

```
infra/docker/
├── Dockerfile.core            # Multi-stage production container for Core Control Plane
├── Dockerfile.edge            # Multi-stage optimized container for Edge Data Plane
│
├── docker-compose.core.yml    # Compose stack for Core (PostgreSQL, Redis, Kafka, MinIO, Core API)
├── docker-compose.edge.yml    # Compose stack for Edge (Local Redis, Edge Node, Promtail)
│
├── deploy-core.sh             # EC2 deployment automation for Central Core (Mumbai)
├── deploy-edge.sh             # EC2 deployment automation for Edge PoP nodes
└── setup-ec2.sh               # Base EC2 bootstrap script (Docker, Compose, kernel tuning)
```

---

## BuildKit High-Speed Build Optimization

All Dockerfiles utilize Docker BuildKit with dedicated cache mounts for `pnpm`:

```dockerfile
# Uses host-level pnpm cache mount to prevent redundant network downloads
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
```

### Enabling BuildKit Locally
```bash
export DOCKER_BUILDKIT=1
export COMPOSE_DOCKER_CLI_BUILD=1
```

---

## Local Development Stacks

### Redpanda stops during a broker upgrade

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

### 1. Launch Central Core Dependencies
```bash
docker compose -f infra/docker/docker-compose.core.yml up -d
```
Starts:
* PostgreSQL 16 on port `5432`
* Redis Cache on port `6379`
* MinIO S3 on ports `9000` (API) and `9001` (Console)
* RedPanda (Kafka) on ports `9092` and `19092`
* Core API on port `3000`

### 2. Launch Local Edge Node
```bash
docker compose -f infra/docker/docker-compose.edge.yml up -d
```
Starts:
* Edge Redis Cache on port `6380`
* Edge Fastify Service on port `3001`

---

## Production EC2 Deployment

* **Deploy Core Node:**
  ```bash
  bash infra/docker/deploy-core.sh
  ```
* **Deploy Edge PoP Node:**
  ```bash
  bash infra/docker/deploy-edge.sh
  ```

The Compose dashboard service builds [dashboard/Dockerfile](../../dashboard/Dockerfile) from the repository root. The final stage serves only compiled assets. See the [dashboard guide](../../dashboard/README.md).
