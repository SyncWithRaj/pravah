# Pravah Core

Core owns identities, file metadata, versions, routing and job state. Run `make start` from the repository root for the [development stack](../../docs/deployment.md). Check `http://localhost:3000/api/v1/health` for liveness. The [API reference](../../docs/api-reference.md) lists paths relative to `/api/v1`.

## Follow a request

| Stage | Code | What to check |
|---|---|---|
| Sign-in and refresh | [Auth service](src/auth/auth.service.ts) and [guards](src/auth/guards/) | Password hashes use Argon2. Redis tracks refresh-token families. Separate account management from access via machine keys and signed internal requests |
| Upload | [Upload service](src/upload/upload.service.ts) and [schema](prisma/schema.prisma) | Initialize the session, validate each part's SHA-256, reconcile verified indices and claim assembly before publishing a version |
| Download | [Download](src/download/) and [placement](src/placement/) | Validate ownership before routing. A redirect authorizes a specific file and version. Region selection and replica placement are separate decisions |
| Invalidation | [Cache manager](src/common/cache-manager/) and [metadata](src/metadata/) | Invalidate binary and HLS data when the current version changes or a file is deleted. Retain missed edge deliveries for retry |
| Background work | [Replication](src/replication/) and [transcoding](src/transcoding/) | Check job state, cache bypass and publication of the master manifest independently |
| Events | [Telemetry](src/telemetry/) and [health checks](src/common/health-check/) | Compare scoped socket events, node registry, heartbeats and actual edge responses |

## Development

```sh
pnpm --filter core exec prisma generate
pnpm --filter core build
pnpm --filter core lint
pnpm --filter core test
```

Use the root Compose project for integration. The one-shot `kafka-init` provisions development broker identities and topic permissions before worker startup. Changing a password in the environment alone cannot rotate the corresponding broker account. Verify effective permissions before external use. The example configuration and shared development network are covered in [security guidance](../../SECURITY.md).

See the [permission matrix](../../docs/authentication.md), [architecture diagrams](../../docs/architecture.md) and [replication drill](../../docs/replication.md).
