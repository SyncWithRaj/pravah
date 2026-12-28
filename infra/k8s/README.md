# Kubernetes reference manifests

These manifests describe an experimental AWS deployment. Use the [local Compose guide](../../docs/deployment.md) for the tested release. Review the resource names and dependencies below before applying anything to a cluster.

## Manifest groups

Numeric prefixes group related resources. Kubernetes reconciles them asynchronously. Check readiness separately.

```
infra/k8s/
├── 00-namespace.yaml             # Dedicated namespace: pravah-system
├── 01-configmap.yaml             # Cluster-wide environment configuration (CORS, URLs, Ports)
├── 02-secrets.yaml               # SecretStore and ExternalSecret for AWS Secrets Manager
├── 03-rbac.yaml                  # ServiceAccounts, Roles, and RoleBindings for microservices
│
├── 10-postgres-statefulset.yaml  # Central relational metadata store (PostgreSQL 16)
├── 11-redis-cluster.yaml         # In-memory edge cache & distributed mutex lock store
├── 12-redpanda-kafka.yaml        # High-performance event streaming bus (RedPanda)
├── 13-minio-s3.yaml              # Origin object storage (S3-compatible MinIO)
│
├── 20-core-deployment.yaml       # Central Control Plane API deployment (apps/core)
├── 21-core-service.yaml          # Core Service (type: LoadBalancer / ClusterIP)
├── 30-edge-deployment.yaml       # Hub Edge Node deployment (Mumbai ap-south-1)
├── 31-edge-service.yaml          # Edge Service (type: ClusterIP on port 3001)
├── 32-spoke-edge-deployment.yaml # Spoke Edge Node deployment (Virginia & Frankfurt)
│
├── 40-edge-hpa.yaml              # Horizontal Pod Autoscaler for Edge (CPU/Memory/RPS targets)
├── 41-core-hpa.yaml              # Horizontal Pod Autoscaler for Core Control Plane
│
├── 50-ingress.yaml               # Ingress router (Nginx / ALB path-based routing)
├── 51-network-policy.yaml        # Network policies for pod traffic
│
└── benchmarks/                   # Distributed k6 load testing jobs & manifests
    ├── 60-k6-benchmark-job.yaml  # Baseline 100k RPS k6 load generator
    ├── 61-k6-mumbai-*.yaml       # Mumbai hub load generator stages (34k to 55k RPS)
    └── 62-k6-spoke-*.yaml        # Spoke cluster load generator stages (22k to 36k RPS)
```

## Before deployment

- Verify the active context and namespace. Review regional image URLs, image tags, storage classes, service addresses and ingress settings.
- The [secrets manifest](02-secrets.yaml) requires compatible External Secrets CRDs, a controller, AWS access for the service account and the referenced secrets. Applying the manifest alone does not supply credentials.
- Select the correct workload for each region. Check that Service selectors and autoscaler targets match the deployed workloads. The spoke deployment has a different name from the Mumbai deployment.
- Confirm that the cluster supports the configured ingress, network policies and autoscaling metrics.

## Inspect an existing test cluster

```sh
kubectl config current-context
kubectl get pods,svc,ingress,hpa -n pravah-system
kubectl get secretstore,externalsecret -n pravah-system
kubectl logs -l app=pravah-edge -n pravah-system --tail=100
```

For the Mumbai edge service, use `kubectl port-forward -n pravah-system svc/pravah-edge-service 3001:3001` when the local port is free. Check `http://localhost:3001/health` in another terminal.

## Load tests

The [k6 manifests](benchmarks/README.md) define historical target rates. Review the destination, authorization, capacity and cost before running a job on an isolated test cluster. If the baseline job is already deployed, inspect it with `kubectl logs -n pravah-system job/pravah-100k-benchmark`.
