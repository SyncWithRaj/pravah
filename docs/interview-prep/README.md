# Learning and interview preparation

Use Pravah to practice explaining how a distributed system behaves when a request succeeds, a cache is cold or a node fails. Start with one file and follow its ID through the system.

## Choose a starting point

| Goal | Resource | How to use it |
| --- | --- | --- |
| Learn the building blocks | [Concepts syllabus](concepts.md) | Pick a topic, find its implementation and explain which service owns the state. |
| Practice technical answers | [Question bank](interview-prep-pravah.md) | Answer a question before reading the sample. Use your own experience for behavioural questions. |
| Check a prediction | [Dashboard walkthrough](../dashboard-demo.md) | Compare your expected edge, cache result and replica count with the observed values. |

The sample answers are study notes. They include historical examples and proposed improvements. Check the current code and the linked guides before quoting defaults, security controls or test results.

## Practice with one file

1. **Upload and resume.** Pause an upload and reload the page. Which chunks can the browser skip, and what happens if its local state disagrees with Core? Follow the [write path](../architecture.md#write-path) and inspect the [upload handlers](../../apps/core/src/upload/).
2. **Placement and routing.** Explain why the edge chosen for delivery can differ from the first replica target. Compare the [hash ring](../../apps/core/src/common/replication/hash-ring.ts) with [request routing](../../apps/core/src/common/routing/). What changes if a node joins?
3. **Cache evidence.** Purge the file, repeat a request, then change the region. Use [cache headers](../caching.md) to distinguish a local hit, a peer fill and an origin fetch. Why can HTTP 206 occur in more than one case?
4. **Failure and recovery.** Predict how many distinct healthy targets remain after one of three edges stops. Check the [replication guide](../replication.md) and explain why a completed job alone cannot establish current cache residency.
5. **Access control.** Use the [permission matrix](../authentication.md) to explain whether a VIEWER key can delete a file, whether an ADMIN owns every file and how refresh token reuse affects a session.

## Review an answer

Use a concrete observation, explain the mechanism, then name a limitation. For example, a request can return HTTP 206 with `X-Cache: HIT`. The status describes the byte range and the header describes the cache lookup. A faster second request alone cannot identify the source.

For performance questions, cite the [benchmark setup](../benchmarks.md), payload size, concurrency and cache state. Distinguish [local verification](../reports/release.md) from the [multi-region design](../designs/eks_multiregion_architecture_design.md). Three local containers exercise routing logic on one host.
