# Helm chart status

The [chart descriptor](pravah-cdn/Chart.yaml) defines the chart name and version. [Example values](pravah-cdn/values.yaml) describe configuration options. The chart has no resource templates, so installing it will not create Core, Edge or any supporting services. The chart version alone does not identify a verified application release.

From the repository root, inspect the chart without changing a cluster.

```sh
helm show chart ./infra/helm/pravah-cdn
helm show values ./infra/helm/pravah-cdn
```

Use [Docker Compose](../../docs/deployment.md) for the tested local setup. The [Kubernetes manifests](../k8s/README.md) are separate examples. Helm does not render them.
