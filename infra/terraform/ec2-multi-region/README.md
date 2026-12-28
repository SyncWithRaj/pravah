# Pravah Distributed CDN — Multi-Region AWS Terraform Deployment

This Terraform example describes a regional EC2 deployment. It is outside the [local verification scope](../../../docs/reports/release.md).

---

## 1. Cloud Architecture & Region Topology

```
                               ┌────────────────────────────────────────────────────────┐
                               │               AWS MULTI-REGION TOPOLOGY                │
                               └──────────────────────────┬─────────────────────────────┘
                                                          │
              ┌───────────────────────────────────────────┼───────────────────────────────────────────┐
              │                                           │                                           │
              ▼                                           ▼                                           ▼
┌───────────────────────────┐               ┌───────────────────────────┐               ┌───────────────────────────┐
│   ASIA PACIFIC (MUMBAI)   │               │   US EAST (N. VIRGINIA)   │               │      EUROPE (FRANKFURT)   │
│       (ap-south-1)        │               │        (us-east-1)        │               │       (eu-central-1)      │
├───────────────────────────┤               ├───────────────────────────┤               ├───────────────────────────┤
│ • EC2: Core Node          │               │ • EC2: Edge Node 02       │               │ • EC2: Edge Node 03       │
│   (t3.medium)             │               │   (t3.small)              │               │   (t3.small)              │
│ • PostgreSQL (DB & Meta)  │               │ • Edge Content API (:3001)│               │ • Edge Content API (:3001)│
│ • MinIO S3 Origin Store   │               │ • Edge Redis RAM Cache    │               │ • Edge Redis RAM Cache    │
│ • Redpanda / Kafka Bus    │               │ • Promtail Log Shipper    │               │ • Promtail Log Shipper    │
│ • Prometheus & Grafana    │               └───────────────────────────┘               └───────────────────────────┘
│ • Jaeger Distributed Trace│
│ • EC2: Edge Node 01       │
│   (t3.small - Local Edge) │
└───────────────────────────┘
```

---

## 2. Prerequisites

1. **AWS CLI** installed and authenticated:
   ```bash
   aws configure
   ```
2. **Terraform CLI** ($\ge 1.5.0$):
   ```bash
   terraform version
   ```
3. **AWS EC2 Key Pair**:
   Create an EC2 Key Pair (e.g. `pravah-key`) in `ap-south-1`, `us-east-1`, and `eu-central-1` (or import your public key).

---

## 3. Quickstart Deployment

### Step 1: Configure Variables
```bash
cd infra/terraform/ec2-multi-region
cp -n terraform.tfvars.example terraform.tfvars
```
Review the repository URL, region and SSH source CIDR in `terraform.tfvars`. Restrict SSH to the intended management network. Example sizing and key name follow.
```hcl
aws_key_name       = "pravah-key"
core_instance_type = "t3.medium"
edge_instance_type = "t3.small"
```

### Step 2: Initialize & Validate
```bash
terraform init
terraform validate
```

### Step 3: Review Plan & Deploy
```bash
terraform plan
terraform apply
```

---

## 4. Verification & Testing

After applying a reviewed plan, inspect the configured endpoints from this module directory.

```sh
terraform output core_api_url
terraform output edge_mumbai_url
terraform output edge_us_east_url
terraform output edge_eu_central_url
```

Provisioned addresses alone do not prove application readiness. Verify the Core health route, HTTPS and edge registration before sending credentials. Keep monitoring endpoints private.

To test routing, sign in to the dashboard as the file owner. In **Request explorer**, select an uploaded file and compare `us-east-1` with `eu-central-1`. The client sends a region hint to Core, which can return an HTTP redirect to a healthy edge. Inspect the serving edge on the final response. See the [download API](../../../docs/api-reference.md#download).

## 5. Cleanup

Confirm the AWS account, Terraform workspace and state. Back up any required content. Inspect the deletion plan before destroying resources and check for remaining charges in each region. See [teardown](../README.md#teardown).
