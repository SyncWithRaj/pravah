# Pravah infrastructure

The [local deployment guide](../docs/deployment.md) covers the verified Docker Compose setup. It runs Core, three logical edge regions, the dashboard, storage and observability on one host. The [release checks](../docs/reports/release.md) describe the environment used for testing.

## Start locally

From the repository root on a fresh development checkout, run

```sh
make start
docker compose ps -a
curl -fsS http://localhost:3000/api/v1/health
```

Open [the dashboard](http://localhost:8080). For a previously initialized stack, use `docker compose start` to resume stopped containers. `make dev` runs Compose with a rebuild and skips the first-run dependency, database and seed steps. Check [existing data precautions](../docs/deployment.md#existing-local-data) before upgrading.

| Component | Purpose |
|---|---|
| [Docker](docker/README.md) | Core and Edge images, Compose services and broker troubleshooting |
| [Dashboard](../dashboard/README.md) | React build and static Nginx server on port 8080 |
| [Edge proxy](nginx/README.md) | Proxy on port 8000 forwarding to the Mumbai edge |

## Deployment experiments

These configurations are outside the local verification results. Review environment-specific settings, credentials, resource costs and rollback steps before using them.

| Directory | Scope |
|---|---|
| [Kubernetes](k8s/README.md) | Example workloads, storage, ingress and network policies |
| [k6 jobs](k8s/benchmarks/README.md) | Historical load scenarios with target rates |
| [Helm](helm/README.md) | Chart metadata and example values only |
| [Terraform](terraform/README.md) | EC2 and EKS reference configurations |
