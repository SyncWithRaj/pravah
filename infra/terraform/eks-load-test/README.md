# Pravah CDN — High-Concurrency AWS EKS Load Test Suite

This historical experiment used Amazon EKS in Mumbai and Grafana k6. See the [current local measurements](../../../docs/benchmarks.md) for a separate delivery test.

---

## Benchmark Results

A detailed analysis report is available in [`BENCHMARK_ANALYSIS.md`](./BENCHMARK_ANALYSIS.md).

### Summary Highlights:
- **Total Requests Delivered:** 84,645 requests
- **Success Rate:** **98.48% (83,360 / 84,645 HTTP 200s)**
- **Peak Concurrency:** **2,000 Concurrent Virtual Users (VUs)**
- **Total Payload Delivered:** **993 MB (~1 GB data)**
- **Minimum Latency:** **1.77 ms**

---

## Architecture

```
┌──────────────────────────────────────────────────────┐
│                    AWS ap-south-1                    │
│                                                      │
│  ┌─────────────┐     ┌────────────────────────────┐  │
│  │ EC2 Load    │────▶│     EKS Cluster             │  │
│  │ Generator   │     │  ┌────────┐ ┌────────┐     │  │
│  │ (k6 2k VUs) │     │  │Edge x3 │ │Core x3 │     │  │
│  └─────────────┘     │  └────────┘ └────────┘     │  │
│                       │  ┌────┐┌─────┐┌─────┐     │  │
│                       │  │PG  ││Redis││Kafka│     │  │
│                       │  └────┘└─────┘└─────┘     │  │
│                       └────────────────────────────┘  │
└──────────────────────────────────────────────────────┘
```

---

## Historical scripts

Run from this module directory only after reviewing the AWS account, state and target environment. These scripts can provision billable resources and generate high traffic.

### 1. Run Deployment & Test
```bash
bash deploy_and_test.sh
```

### 2. Remove test resources

Review the script and back up any required data first. Check for remaining billable resources after teardown.
```bash
bash destroy.sh
```
