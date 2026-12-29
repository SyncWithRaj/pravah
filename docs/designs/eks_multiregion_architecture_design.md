# 🌐 Pravah CDN: Multi-Region EKS Architecture & Deployment Blueprint

---

## 1. Executive Architecture Summary

This blueprint proposes a hub-and-spoke deployment on Amazon EKS. Mumbai (`ap-south-1`) hosts Core and an edge. Virginia (`us-east-1`) and Frankfurt (`eu-central-1`) host regional edges.

The design explores regional caching, horizontal scaling, DNS failover and invalidation across regions. The diagrams illustrate proposed paths. Latency, throughput and recovery time depend on the deployment and workload. See the [benchmark methodology](../benchmarks.md) for the scope of measured results and the [deployment guide](../deployment.md) for supported setup steps.

---

## 2. Multi-Region Topological Blueprint

```mermaid
flowchart TB
    subgraph Clients["Global Viewers & Creators"]
        ViewerAPAC["Viewers (Asia/India)"]
        ViewerUS["Viewers (Americas)"]
        ViewerEU["Viewers (Europe/EMEA)"]
        Creator["Content Creators / Ingestion"]
    end

    subgraph DNS["Global Traffic Management (AWS Route 53)"]
        GeoDNS["Route 53 Latency-Based GeoDNS Routing\n(https://cdn.pravah.io)"]
    end

    ViewerAPAC -->|DNS query| GeoDNS
    ViewerUS -->|DNS query| GeoDNS
    ViewerEU -->|DNS query| GeoDNS
    Creator -->|Ingest / API| GeoDNS

    subgraph MumbaiCluster["🇮🇳 Mumbai Region (ap-south-1) - Hub & APAC Edge"]
        MumbaiALB["AWS ALB (L7 Ingress Controller)"]
        
        subgraph MumbaiEdgeNS["Namespace: pravah-edge"]
            MumbaiEdgePods["pravah-edge Pods\n(HPA: 3-100 Replicas)\nL1 RAM Cache (tmpfs)"]
            MumbaiEdgeRedis["edge-redis\n(Stampede Mutex Lock)"]
        end

        subgraph MumbaiCoreNS["Namespace: pravah-core (Central Origin)"]
            CoreAPI["core-api-gateway Pods\n(HPA: 3-25 Replicas)"]
            DashboardUI["dashboard-ui Pod\n(Control Center)"]
            TranscoderWorkers["transcoder-worker Pods\n(Multi-threaded FFmpeg Ladders)"]
            PostgresDB[("PostgreSQL 16\n(Metadata, RBAC, Versions)\nEBS GP3 Volume")]
            MinIOS3[("MinIO S3 Object Storage\n(Master Videos & Transcoded Segments)\nEBS GP3 Volume")]
            RedpandaKafka["Redpanda Kafka (3-Node HA Cluster)\n(Cache Invalidation & Telemetry Bus)"]
            CoreRedis["redis-core\n(BullMQ Transcoding Queue)"]
        end
    end

    subgraph VirginiaCluster["🇺🇸 North Virginia Region (us-east-1) - Americas Edge"]
        VirginiaALB["AWS ALB (L7 Ingress Controller)"]
        subgraph VirginiaEdgeNS["Namespace: pravah-edge"]
            VirginiaEdgePods["pravah-edge Pods\n(HPA: 3-100 Replicas)\nL1 RAM Cache (tmpfs)"]
            VirginiaEdgeRedis["edge-redis\n(Stampede Mutex Lock)"]
        end
    end

    subgraph FrankfurtCluster["🇩🇪 Frankfurt Region (eu-central-1) - EMEA Edge"]
        FrankfurtALB["AWS ALB (L7 Ingress Controller)"]
        subgraph FrankfurtEdgeNS["Namespace: pravah-edge"]
            FrankfurtEdgePods["pravah-edge Pods\n(HPA: 3-100 Replicas)\nL1 RAM Cache (tmpfs)"]
            FrankfurtEdgeRedis["edge-redis\n(Stampede Mutex Lock)"]
        end
    end

    GeoDNS -->|Route APAC| MumbaiALB
    GeoDNS -->|Route Americas| VirginiaALB
    GeoDNS -->|Route EMEA| FrankfurtALB

    MumbaiALB --> MumbaiEdgePods
    MumbaiALB --> CoreAPI
    MumbaiALB --> DashboardUI

    VirginiaALB --> VirginiaEdgePods
    FrankfurtALB --> FrankfurtEdgePods

    VirginiaEdgePods -.->|Origin Fill on Cache Miss| MinIOS3
    FrankfurtEdgePods -.->|Origin Fill on Cache Miss| MinIOS3
    MumbaiEdgePods -.->|Internal ClusterIP Origin Fill| MinIOS3

    RedpandaKafka -.->|Kafka Event: cache.invalidate| VirginiaEdgePods
    RedpandaKafka -.->|Kafka Event: cache.invalidate| FrankfurtEdgePods
    RedpandaKafka -.->|Kafka Event: cache.invalidate| MumbaiEdgePods

    CoreAPI --> CoreRedis
    CoreRedis --> TranscoderWorkers
    TranscoderWorkers --> MinIOS3
    CoreAPI --> PostgresDB
```

---

## 3. Pod Inventory & Responsibilities

| Pod / Service | Workload Type | Cluster & Namespace | Primary Responsibilities |
| :--- | :--- | :--- | :--- |
| **`pravah-edge`** | Deployment + HPA | All 3 Clusters (`pravah-edge`) | Serves HLS video streams (`.m3u8`, `.ts`) and byte-range downloads. Uses a memory-backed volume for hot data. |
| **`edge-redis`** | StatefulSet / Pod | All 3 Clusters (`pravah-edge`) | Coordinates distributed mutex locks (`acquireStampedeLock`) to eliminate **Thundering Herd / Cache Stampedes**. |
| **`core-api-gateway`** | Deployment + HPA | Mumbai (`pravah-core`) | Handles user auth, scoped API keys (`ADMIN`, `STREAMER`, `VIEWER`), chunked resumable upload ingestion, and presigned S3 URLs. |
| **`transcoder-worker`** | Deployment + HPA | Mumbai (`pravah-core`) | Consumes BullMQ jobs to encode raw videos into 6 adaptive HLS resolution ladders (`1080p` to `144p`) via multi-threaded FFmpeg. |
| **`postgres-0`** | StatefulSet (EBS) | Mumbai (`pravah-core`) | Persistent relational database storing file metadata, version trees, SHA-256 hashes, user accounts, and API keys. |
| **`minio-0`** | StatefulSet (EBS) | Mumbai (`pravah-core`) | S3-compatible object storage repository storing master uploaded videos and transcoded chunks. |
| **`redpanda-0..2`** | StatefulSet (3 Nodes) | Mumbai (`pravah-core`) | High-throughput Kafka event streaming bus broadcasting `cache.invalidate`, telemetry metrics, and node heartbeats. |
| **`redis-core`** | StatefulSet / Pod | Mumbai (`pravah-core`) | BullMQ job queue manager for background transcoding orchestration. |
| **`dashboard-ui`** | Deployment | Mumbai (`pravah-core`) | Operational Web Control Center dashboard (Nginx alpine serving single-page application). |

---

## 4. Reverse Proxying & Traffic Routing Architecture

### Layer 7 Reverse Proxy (NGINX Ingress Controller)
In each EKS cluster, an **NGINX Ingress Controller** serves as the Layer 7 Reverse Proxy and front door:
- **Single Public Entrypoint**: Eliminates the need to expose raw internal container ports (`3000`, `3001`, `8080`, `9000`).
- **Path-Based Routing Rules**:
  - `/edge/*` $\to$ Forwards to `pravah-edge-service:3001` (Video streaming).
  - `/api/*`  $\to$ Forwards to `pravah-core-service:3000` (Core REST APIs).
  - `/`      $\to$ Forwards to `pravah-dashboard:80` (Web UI).
- **Streaming**. The proposed ingress disables proxy buffering for HLS segments.

### Regional DNS and failover

The proposed deployment uses latency-based DNS records and health checks for the three regional load balancers. If Frankfurt becomes unavailable, measure when new requests begin reaching a healthy region. Health check intervals, DNS caching and existing connections all affect recovery time. The local Compose stack uses application-level redirects instead.

---

## 5. End-to-End Operational Lifecycle Flows

### Flow A: Video Ingestion & Background Transcoding
```mermaid
sequenceDiagram
    autonumber
    actor Creator as Content Creator
    participant Gateway as Mumbai Core Gateway
    participant MinIO as MinIO S3 Origin
    participant Redis as BullMQ Redis
    participant Transcoder as FFmpeg Worker Pods
    participant Kafka as Redpanda Kafka

    Creator->>Gateway: POST /upload/init (Metadata & Chunks)
    Gateway->>MinIO: Store raw video parts
    Creator->>Gateway: POST /upload/complete (SHA-256 verify)
    Gateway->>MinIO: Assemble multipart upload
    Gateway->>Redis: Enqueue Transcode Job (fileId, resolutions)
    Gateway-->>Creator: 200 OK (Upload Complete)

    Redis->>Transcoder: Pick up Job
    Transcoder->>MinIO: Read raw video stream
    Transcoder->>Transcoder: Encode 6 ladders (1080p -> 144p HLS)
    Transcoder->>MinIO: Write master.m3u8, index.m3u8, segment_*.ts
    Transcoder->>Kafka: Publish event: transcoding.completed
```

### Flow B: Global Edge Streaming & Autonomous Cache Fill
```mermaid
sequenceDiagram
    autonumber
    actor Viewer as European Viewer (Berlin)
    participant DNS as Route 53 Latency DNS
    participant Ingress as Frankfurt NGINX Ingress
    participant Edge as Frankfurt Edge Pod
    participant Mutex as Frankfurt Edge Redis
    participant Origin as Mumbai MinIO S3 Origin

    Viewer->>DNS: Resolve cdn.pravah.io
    DNS-->>Viewer: Frankfurt ALB IP
    Viewer->>Ingress: GET /edge/content/vid-1/hls/master.m3u8
    Ingress->>Edge: Route to Edge Pod

    alt Cache Hit (99.9% of Traffic)
        Edge-->>Viewer: Return from In-Memory RAM Cache
    else Cache Miss (First Viewer Only)
        Edge->>Mutex: Acquire Stampede Lock (fileId:version)
        Edge->>Origin: Fetch segment from Mumbai MinIO S3
        Origin-->>Edge: Binary stream
        Edge->>Edge: Store in Local RAM Cache (tmpfs)
        Edge->>Mutex: Release Lock
        Edge-->>Viewer: Stream segment
    end
```

### Flow C: Deletion & Instant Global Cache Eviction
```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin / Creator
    participant Gateway as Mumbai Core Gateway
    participant DB as PostgreSQL DB
    participant MinIO as MinIO S3 Origin
    participant Kafka as Redpanda Kafka
    participant MumbaiEdge as Mumbai Edge Pods
    participant VirginiaEdge as Virginia Edge Pods
    participant FrankfurtEdge as Frankfurt Edge Pods

    Admin->>Gateway: DELETE /metadata/files/:fileId
    Gateway->>MinIO: Delete S3 master & HLS chunks
    Gateway->>DB: Delete file records & versions
    Gateway->>Kafka: Broadcast event: cache.invalidate (fileId)
    
    par Regional cache eviction
        Kafka->>MumbaiEdge: Invalidate RAM/NVMe cache
        Kafka->>VirginiaEdge: Invalidate RAM/NVMe cache
        Kafka->>FrankfurtEdge: Invalidate RAM/NVMe cache
    end
    
    Gateway-->>Admin: 200 OK (Cascade Invalidation Completed)
```

---

## 6. Terraform Directory Structure (`infra/terraform/eks-multiregion-deployment/`)

```
infra/terraform/eks-multiregion-deployment/
├── providers.tf             # Multi-region AWS providers (mumbai, virginia, frankfurt) + K8s/Helm
├── versions.tf              # Terraform & provider version constraints
├── network.tf               # 3 isolated VPCs (10.10.0.0/16, 10.20.0.0/16, 10.30.0.0/16)
├── eks_core_mumbai.tf       # Central Core EKS Hub in ap-south-1 (Postgres, MinIO, Kafka, Transcoder)
├── eks_edge_mumbai.tf       # APAC Edge Node Group in Mumbai
├── eks_edge_virginia.tf     # Americas Edge EKS Spoke in us-east-1
├── eks_edge_frankfurt.tf    # EMEA Edge EKS Spoke in eu-central-1
├── route53.tf               # Latency-based DNS routing & automated health checks
├── helm_bootstrap.tf        # Automated deployment of Helm charts onto each regional cluster
├── variables.tf             # Configurable node types, autoscaling thresholds, and cluster sizes
├── outputs.tf               # Kubeconfig connect commands, ALB endpoints, and URLs
└── README.md                # Operations and deployment runbook
```

---

## 7. High-Scale 100k RPS Benchmarking Strategy

Treat 100,000 requests per second as a load-test target. Measure the sustainable rate at a specified payload size, cache state and error budget.

1. Establish a single-pod baseline for warm hits, peer fills and origin reads separately.
2. Increase traffic in steps. Track ready pods, CPU, memory, network throughput and queue depth while autoscaling responds.
3. Compare offered and completed requests per second, error rates and p50, p95 and p99 time to first byte in each region.
4. Repeat during an edge outage and measure recovery time and invalidation acknowledgements. Report any stale responses or failed requests.

Multiplying a single-pod estimate by the maximum replica count overlooks shared limits at the ingress, origin and load generators.
