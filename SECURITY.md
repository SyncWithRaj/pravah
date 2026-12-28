# Security and disclosure

This repository describes a local development environment. Use generated data on a trusted machine. No version has been independently certified for public deployment.

## Report a concern privately

Use GitHub private vulnerability reporting if enabled, or contact the repository owner privately. Include the affected revision, service, expected permission, observed result and a minimal reproduction using disposable data. Redact passwords, signed links, tokens, object paths and personal content. Keep details out of public issues until a fix is coordinated.

## Operating boundaries

- Keep `PRAVAH_BIND` on loopback. Local HTTP, development users, Docker socket access for log discovery and a shared environment file assume a trusted host. Give deployed services only the credentials and network access they need.
- Keep `.env`, credential notes, browser traces and private media outside Git. Vite values are public. Use independent random service, signing, access and refresh secrets. Production startup rejects missing and known template settings in [Core](apps/core/src/common/security/production-config.ts) and [Edge](apps/edge/src/common/security/production-config.ts). This check cannot establish entropy or revoke prior credentials.
- Treat a signed URL as a bearer credential. Never attach the user's Authorization header to a redirected URL. Keep URLs short-lived. File purge delivery can be delayed during outages. Deleting a key does not erase downloaded copies or terminate every existing access token.
- For suspected exposure, revoke affected keys and sessions, rotate credentials at their issuing systems, update dependent services and review access records. Check backups and Git history. Removing a file from the current tree cannot revoke a secret.
- Before external deployment, replace demo identities and HTTP, restrict CORS, separate storage, queue and monitoring networks, review broker ACLs and service identities, restrict log collection and test restore procedures. The local bootstrap and seed are development tools.

## Review of the October findings

The IDs refer to the [historical review](docs/reports/archive/security_audit_2026_10.md). This table records controls reviewed and residual work as of 28 December 2026. See [permissions](docs/authentication.md) and [local results](docs/reports/release.md).

| IDs | Current controls and scope |
|---|---|
| V-01–03, V-19 | Internal request signatures, signed edge reads, administrative guards, Kafka SASL and production configuration checks. Validate per-service access and network isolation in each deployment. |
| V-04 | The template contains development placeholders. Bootstrap generates local secrets when creating a new environment. **Historical secret rotation remains unverified.** Rotate previously exposed credentials before reuse. |
| V-05, V-20–21 | Role validation, owner checks, read-only VIEWER access and atomic Redis refresh rotation with reuse detection. An issued access JWT can remain valid until its expiry. |
| V-06–07, V-12 | File and transcode authorization, version-specific lookup and HLS path checks. Redis, disk and object storage remain trusted infrastructure. |
| V-08–09, V-18 | React renders labels as text, telemetry authenticates and joins scoped rooms, and the console limits replica details. Treat logs, admin APIs and traces as sensitive. |
| V-10–11, V-14 | Assembly claims, transactional version setup, upload-state and checksum checks. SQL, storage and job publication are separate operations. Allow for interrupted writes and reconcile before retrying. |
| V-13, V-15 | Paging, part-size limits and request throttling bound individual requests. Large simultaneous fills can still exhaust memory. Set ingress limits and size workers before shared use. |
| V-16–17 | A stable Core consumer group, separate queue configuration and observed job recovery. Preserve offsets and test broker and Redis recovery on the intended infrastructure. |

This review covers code and local integration checks. It does not establish historic credential revocation, exhaustive race coverage or infrastructure security.
