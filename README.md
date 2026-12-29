<div align="center">
<img src="dashboard/public/mark.svg" width="68" alt="Pravah">

# Pravah CDN

Upload a file, route a request to an edge, and follow its path from origin to cache.

[Dashboard walkthrough](docs/dashboard-demo.md) · [Screenshots](docs/screenshots/README.md) · [API & Swagger](docs/api-reference.md) · [Release checks](docs/reports/release.md)
</div>

![Live dashboard with regional edge health and recent cache events](docs/screenshots/overview.png)

Pravah is a self-hosted CDN built with NestJS, TypeScript, React and FFmpeg. Core handles accounts, files, versioning and routing. Edge processes serve signed requests from local cache, another edge or MinIO. The dashboard shows actual requests, cache state, replication jobs and live events.

## Quick start

Use Linux with Docker Engine, Compose v2, BuildKit, Node.js 24, pnpm, Make, Bash, curl and OpenSSL. Start Docker and run these commands from the repository root on a fresh checkout. For an existing database, read [upgrade and backup instructions](docs/deployment.md#existing-local-data) first.

```sh
make start
docker compose ps -a
curl -fsS http://localhost:3000/api/v1/health
```

Open [the dashboard](http://localhost:8080) and sign in with the local `admin` account from [the development seed](apps/core/prisma/seed.ts). The first run creates a private `.env` if needed, builds containers, syncs the development schema and seeds missing accounts and nodes. Use a local development database only. A new account starts as USER. Uploads require STREAMER or ADMIN.

If startup stalls, check [troubleshooting](docs/troubleshooting.md). A successful `kafka-init` exits with code 0. The remaining services should stay running.

### Explore the Core API

Open [Swagger UI](http://localhost:3000/api/docs) on a development stack or download the [OpenAPI JSON](http://localhost:3000/api/docs/openapi.json). Start with `GET /health`. Follow the [authentication walkthrough](docs/api-reference.md#swagger-ui) to try a protected request with a bearer token or an API key.

### Trace a file through the CDN

1. Upload a small PNG and wait for **Available**. Open **Replication** to check job completion.
2. In **Request explorer**, select the image and `ap-south-1`. Purge and wait for all three confirmations.
3. Send twice. Look for `MISS` then `HIT`. Switch to `eu-central-1` and send again. A cold Frankfurt edge can fetch from the warm Mumbai peer. Look for `PEER_HIT`. A concurrent request can warm either edge first.
4. Compare the response headers with **Live activity**. In [Jaeger](http://localhost:16686), search for an edge request with a placement lookup.

For frontend development, stop the dashboard container with `docker compose stop dashboard` and run `make ui` on port 8080. Stop Vite before restarting the container.

### Stop and resume

Use `docker compose stop` to pause the stack and `docker compose start` to resume it. `make stop` removes the containers but preserves named volumes. `make clean` deletes local volumes.

## Architecture

```mermaid
flowchart LR
  Browser[React console] -->|JWT or API key| Core[NestJS Core]
  Core -->|Metadata| PG[(PostgreSQL)]
  Core -->|Objects| Origin[(MinIO)]
  Core -->|Jobs and refresh state| Redis[(Core Redis)]
  Core -->|Events| Bus[Redpanda]
  Core -->|302 with signed URL| Browser
  Browser -->|File or HLS| Edge[Regional edge]
  Edge --> Cache[(Edge Redis and disk)]
  Edge -->|Cold read| Peer[Peer edge]
  Edge -->|Fallback| Origin
  Edge -->|Heartbeats| Core
  Bus --> Core
  Core -->|Socket.IO| Browser
```

[Architecture](docs/architecture.md) · [Authentication](docs/authentication.md) · [Caching](docs/caching.md) · [Replication and DLQ](docs/replication.md) · [Streaming](docs/streaming.md)

The Compose stack runs **three logical regions on one host**. A region hint selects a known location. These tests measure local delivery, without wide-area latency. On an i7-8650U, 40 sequential warm 1 MiB downloads per path yielded the following client times, including SHA-256 verification.

| Path | Median | p95 |
|---|---:|---:|
| Core with bearer token | 19.23 ms | 26.33 ms |
| Edge with existing signed URL | 13.35 ms | 18.86 ms |

See [method and raw measurements](docs/benchmarks.md). Direct edge times exclude Core redirect and signing.

## Design decisions and limitations

- Signed URLs keep user credentials off edge requests. Anyone holding a valid URL may use it until it expires or the content becomes unavailable.
- Redis stores metadata and small objects. Larger edge objects use disk. Cache fills buffer the object, so large concurrent downloads can consume significant memory.
- Replication jobs and cache residency are separate observations. Eviction, bypass and node loss can leave a successful job without a cached copy.
- Purges contact every registered edge and retry missed deliveries. Recovery is eventually consistent. An in-flight read can refill a cache.
- Compose uses local demo accounts, HTTP and shared infrastructure. See [security](SECURITY.md) before exposing any service.

## Repository structure

| Path | What lives here |
|---|---|
| [apps/core](apps/core) | NestJS API, Prisma schema, Kafka consumers, BullMQ workers |
| [apps/edge](apps/edge) | Fastify delivery, HMAC checks, local cache, heartbeat |
| [dashboard](dashboard) | React, Vite, Tailwind, Playwright |
| [infra](infra) | Compose, Nginx and deployment experiments |
| [observability](observability) | Prometheus, Grafana, Loki and log shipping configurations |
| [scripts/dev](scripts/dev) | Live checks, size fixtures and controlled failure tests |
| [benchmarks](benchmarks) | Reproducible local sampler and historical experiments |
| [docs](docs) | Runbooks, diagrams and verification evidence |

## Learning with Pravah

The [learning and interview guide](docs/interview-prep/README.md) pairs a concepts syllabus and practice questions with hands-on checks for routing, caching, failover and authorization.

## Development

See [contribution workflow](CONTRIBUTING.md), [deployment](docs/deployment.md), [live testing](docs/live-testing.md), [troubleshooting](docs/troubleshooting.md), [demo guide](docs/dashboard-demo.md), [changelog](CHANGELOG.md) and [roadmap](TODO.md).

All rights reserved.
