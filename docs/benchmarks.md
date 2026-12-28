# Local delivery measurements

Measured on 28 December 2026 using an Intel Core i7-8650U at 1.90 GHz, eight logical CPUs, 15 GiB RAM, Linux 7.3.11-arch1-2 and Node v24.22.1. All three edge processes, Core and storage ran in Docker Compose on this host. [Raw samples and host metadata](../benchmarks/reports/local-warm-2026-12-28.json) are included.

| Warm 1 MiB path | Requests | Median | p95 |
|---|---:|---:|---:|
| Direct Core with bearer authentication | 40 | 19.23 ms | 26.33 ms |
| Direct Mumbai edge using a signed URL | 40 | 13.35 ms | 18.86 ms |

[Sampler](../benchmarks/local-delivery.mjs) uploads a random binary object and waits for replication. It warms both paths, then runs sequential requests at concurrency one, Core first. Each sample includes local HTTP, response transfer and SHA-256 validation. The sampler requires HIT and aborts on a mismatch. It uses nearest-rank percentiles and removes its own object in a finally block. The edge sample reuses a signed URL and excludes initial authorization and redirect latency.

```bash
read -rs -p 'Local test admin password ' PRAVAH_TEST_PASSWORD
export PRAVAH_TEST_PASSWORD
node benchmarks/local-delivery.mjs
unset PRAVAH_TEST_PASSWORD
```

Use this as a single-host regression baseline. Results vary with CPU load, cache pressure and background transcodes. It provides no estimate of maximum throughput, tail latency under load or internet delivery. Older cloud reports in `benchmarks/reports` describe separate experiments.
