# Architecture

The [topology diagram](../README.md#architecture) shows the local services. One Core process coordinates three edge processes. PostgreSQL holds users, keys, file ownership, version pointers, renditions, edge registrations and per-file replica jobs. MinIO holds the bytes. Losing the database cannot be repaired by replaying Redis jobs alone.

## Write path

```mermaid
sequenceDiagram
  participant Client
  participant Core
  participant DB as PostgreSQL
  participant Storage as MinIO
  participant Queue as Kafka and BullMQ
  Client->>Core: Initialize a file or version
  Core->>DB: Allocate numbered part records
  loop Each unverified part
    Client->>Core: Multipart bytes and SHA-256
    Core->>Storage: Write validated chunk
    Core->>DB: Record acknowledgement
  end
  Client->>Core: Complete upload
  Core->>DB: Claim assembly
  Core->>Storage: Assemble and optionally gzip
  Core->>DB: Store immutable version and advance pointer
  Core->>Queue: Publish file event and dispatch work
  Core-->>Client: Completed file ID
```

The browser uses 5 MiB chunks, verifies acknowledgements, and records resumable progress locally. The server's verified indices decide where to resume. Assembly, object writes, SQL and event publishing span several systems. A failed request after a write requires checking version state before retrying. Video rendition workers run asynchronously.

## Read path

```mermaid
sequenceDiagram
  participant C as Client
  participant A as Core
  participant E as Selected edge
  participant P as Peer
  participant S as MinIO
  C->>A: Request owned file and supply region
  A->>A: Authorize and select a healthy edge
  A-->>C: Signed 302
  C->>E: GET with version and signature
  E->>E: Validate signature and read local cache
  alt Local hit
    E-->>C: HIT
  else Cold cache
    E->>A: Signed placement lookup
    E->>P: Authenticated cache-only read
    alt Peer has bytes
      P-->>E: Cached version
      E-->>C: PEER_HIT
    else No usable peer
      E->>S: Read version object
      E-->>C: MISS
    end
  end
```

A known region without a local match uses haversine distance to choose a healthy alternative. With no usable hint or healthy node, ordinary file downloads fall back to Core. HLS master discovery requires an eligible edge. A peer request cannot recurse into another fill.

## Failure domains and observability

Each edge sends a heartbeat every ten seconds. Core checks 15-second Redis keys every five seconds. One missed check degrades a node and three move it down. A subsequent heartbeat returns it to healthy. The registry refreshes from PostgreSQL every five minutes. Local edges share a Redis process with separate database indices, so a Redis outage affects all three.

Kafka carries events, BullMQ manages retries, Socket.IO updates the console, Prometheus scrapes metrics, Promtail ships logs to Loki, and Jaeger collects OpenTelemetry spans. Grafana combines metrics and logs. The request explorer shows final browser-visible headers. Use traces to examine intermediate hops.

Read [cache rules](caching.md), [replication](replication.md) and [HLS](streaming.md) for the failure cases. Prior design diagrams and milestone reports are [archived](reports/README.md).
