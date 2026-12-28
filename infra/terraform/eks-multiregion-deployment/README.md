# Pravah CDN — Multi-Region EKS Deployment Architecture

This Terraform example describes three AWS regions. The [local release checks](../../../docs/reports/release.md) cover Compose only. Provisioning these clusters incurs AWS charges.

- **Mumbai (`ap-south-1`)**: Central Origin Hub (Postgres, MinIO, Kafka, Transcoders) and APAC Edge
- **North Virginia (`us-east-1`)**: Americas Edge Spoke
- **Frankfurt (`eu-central-1`)**: EMEA Europe Edge Spoke

---

## Architecture Files

| File | Description |
| :--- | :--- |
| **`providers.tf`** | Configures multi-region AWS providers (`mumbai`, `virginia`, `frankfurt`). |
| **`network.tf`** | Provisions 3 isolated VPCs (`10.10.0.0/16`, `10.20.0.0/16`, `10.30.0.0/16`) with NAT Gateways and public/private subnets. |
| **`eks_mumbai.tf`** | Central Hub EKS Cluster with Core Stateful node group, FFmpeg Transcoder compute group, and APAC Edge group. |
| **`eks_virginia.tf`**| Americas Spoke EKS Cluster with auto-scaling Edge node group. |
| **`eks_frankfurt.tf`**| EMEA Europe Spoke EKS Cluster with auto-scaling Edge node group. |
| **`load_generator.tf`**| Dedicated high-bandwidth EC2 instance with k6 for 100,000 RPS benchmark execution. |
| **`variables.tf` / `outputs.tf`** | Configurable cluster parameters and kubeconfig connection commands. |

---

## Deployment Instructions

### 1. Initialize Terraform
```bash
cd infra/terraform/eks-multiregion-deployment
terraform init
```

### 2. Validate Configuration
```bash
terraform validate
```

### 3. Review Plan & Deploy
```bash
terraform plan -out=tfplan
terraform apply tfplan
```

### 4. Connect `kubectl` to Regional Clusters
```bash
# Print the connection commands for the configured clusters
terraform output mumbai_kubeconfig_command
terraform output virginia_kubeconfig_command
terraform output frankfurt_kubeconfig_command
```

Review the generated commands before running them. They use the deployed cluster names and regions. Confirm access with `kubectl config get-contexts`.

### 5. Prepare Kubernetes workloads

Review the [cluster prerequisites](../../k8s/README.md#before-deployment) for each context. Configure the namespace, credentials and service discovery in every region. Select the hub or spoke workloads for that context and verify their service selectors and autoscaling targets before rollout.

## Running Distributed Benchmarks

These historical jobs generate substantial load. Review their targets, account limits and costs before using them in isolated, authorized test clusters.
```bash
# Deploy Mumbai k6 job
kubectl --context pravah-mumbai apply -f ../../k8s/benchmarks/61-k6-mumbai-34k.yaml

# Deploy Virginia and Frankfurt k6 jobs
kubectl --context pravah-virginia apply -f ../../k8s/benchmarks/62-k6-spoke-36k.yaml
kubectl --context pravah-frankfurt apply -f ../../k8s/benchmarks/62-k6-spoke-36k.yaml
```
