# Terraform reference configurations

These AWS configurations document earlier deployment experiments. The [current verification record](../../docs/reports/release.md) covers Docker Compose on one host. You can run Pravah locally without AWS or Terraform.

| Configuration | Purpose |
|---|---|
| [Multi-region EC2](ec2-multi-region/README.md) | Core and edge instances, regional networking and monitoring |
| [Single-region EKS](eks-load-test/README.md) | Historical Kubernetes and k6 experiment in Mumbai |
| [Multi-region EKS](eks-multiregion-deployment/README.md) | Separate Mumbai, Virginia and Frankfurt clusters |

## Reviewing a configuration

Use a separate directory and state for each environment. Review the selected module's provider versions, AWS identity, regions, quotas, image references, network exposure and expected charges. Protect Terraform state, saved plans and private variables as sensitive files.

For example, to inspect the multi-region EKS configuration with Terraform 1.5 or later, run these commands from the repository root. Initialization downloads providers and modules.

```sh
terraform -chdir=infra/terraform/eks-multiregion-deployment init -backend=false
terraform -chdir=infra/terraform/eks-multiregion-deployment validate
```

Validation checks configuration consistency. A deployment also requires a reviewed plan, cluster prerequisites, service health checks and a recovery procedure. For local performance measurements, see [the benchmark methodology](../../docs/benchmarks.md).

## Teardown

Review the selected account, state and workspace before planning removal. Back up required data and inspect the proposed deletions with `terraform plan -destroy`. Resources created outside this state, including Kubernetes-managed load balancers, can continue to incur charges. Verify remaining resources in each region after teardown.
