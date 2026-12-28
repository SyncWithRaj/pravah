# Roadmap

For current behavior and release evidence see [the verification record](docs/reports/release.md). Keep the following P5 work separate from the local release.

| Area | Future work | Evidence needed |
|---|---|---|
| Deployment | Physical multi-region rollout, Kubernetes and Terraform validation | Reproducible deployment, rollback and measured regional failover |
| Tenancy | Per-user bandwidth quotas and advanced API key scopes | Enforcement at origin and edge, role and revocation tests |
| Domains | Custom domains and automated certificates | Ownership verification, renewal and failure handling |
| Operations | Historical analytics and audit logs | Retention policy, redaction and query tests |
| Accounts | Password recovery | Expiring one-use recovery links and revoked sessions |
| Placement | Configurable replication factor | Behavior under node loss and insufficient capacity |

Existing cloud templates and historical experiments do not establish a current live deployment.
