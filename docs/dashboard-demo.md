# Follow a file through Pravah

Use one generated file to check resumable uploads, replica placement, cache behavior and routing during an edge outage. You need a local development stack and an ADMIN account for the full walkthrough.

## 1. Start the local stack

From the repository root, follow the [deployment prerequisites](deployment.md). On a fresh development installation, run these commands.

```sh
make start
docker compose ps -a
curl -fsS http://localhost:3000/api/v1/health
```

If you stopped an existing stack with `docker compose stop`, use `docker compose start`. Core should return HTTP 200. The one-time `kafka-init` job should exit with code 0. See [troubleshooting](troubleshooting.md) if Core stays unavailable.

Open the [dashboard](http://localhost:8080). On a fresh local stack, sign in as `admin` using the password in the [development seed](../apps/core/prisma/seed.ts). Existing accounts keep their passwords. A newly registered USER cannot upload files. STREAMER can upload, while ADMIN can also inspect replica jobs and purge caches.

## 2. Check the network

Open **Live CDN demo** and select a map marker. Compare its region, edge ID and last heartbeat with the **Edge network** table. Wait for all three edges to report healthy before testing failover.

| Logical region | Region hint | Compose service |
| --- | --- | --- |
| Mumbai | `ap-south-1` | `edge-app` |
| Virginia | `us-east-1` | `edge-node-02` |
| Frankfurt | `eu-central-1` | `edge-node-03` |

All three processes run on the same Docker host. Region hints exercise routing rules. Local timings cannot measure intercontinental latency.

## 3. Upload and resume a file

Create a 14 MiB file in a new temporary directory. The last command prints the path to select in the browser.

```sh
demo_dir=$(mktemp -d)
dd if=/dev/urandom of="$demo_dir/pravah-demo.bin" bs=1048576 count=14
printf '%s\n' "$demo_dir/pravah-demo.bin"
```

1. In **Uploads**, select the file and click **Start upload**. The default 5 MiB chunk size gives three parts.
2. Click **Pause** during transfer. Wait for **Paused**, then choose **Resume**. If the transfer finishes too quickly, use browser network throttling for another attempt and disable it before testing delivery.
3. To check recovery across a reload, refresh while paused. Reopen **Uploads** and select the same file when prompted. Check which chunks the server already acknowledged.
4. After assembly, open **Files** and check the filename, size and version. Use the file ID to distinguish repeated uploads.

## 4. Inspect replica placement

In **Replication**, select the uploaded file. Compare the target of three replicas with the distinct edge IDs and job states. If a job fails, inspect its error and the corresponding edge heartbeat before retrying.

A completed job describes past work. Cached bytes can later be evicted or purged. Files above 20 MiB can also complete replication jobs with a cache bypass. Check delivery separately.

## 5. Compare delivery and cache results

Open [Request explorer](http://localhost:8080/explorer), select the file and choose `ap-south-1`. Keep [Live activity](http://localhost:8080/activity) open in a second tab to compare cache events with the responses.

1. Click **Send request**, then **Repeat**. Compare the serving edge, HTTP status, bytes, duration and `X-Cache`. Replication may have warmed the first request.
2. Choose **Purge cache** for this test file and confirm. Check the edge acknowledgement count. If an edge did not confirm, inspect its health and the per-edge response in **API Inspector**.
3. Send twice to the same region. A `MISS` followed by a `HIT` indicates a fill and reuse. If another request warmed the cache first, both responses may be hits.
4. Switch to `eu-central-1` and send again. A `PEER_HIT` indicates that another edge supplied the bytes. If the header is unavailable, leave the cache result unknown.
5. Click **Test range** and inspect `Content-Range`. HTTP 206 confirms partial delivery. Neither the status code nor elapsed time establishes a cache hit.

## 6. Test failover and recovery

Only perform this step on a local stack where you can interrupt one edge. Select `us-east-1`, send a request and verify that `edge-node-02` served it. Keep the same file and region selected.

```sh
docker compose stop edge-node-02
```

Watch **Edge network** and **Live activity**. Heartbeats normally arrive every ten seconds. Core checks every five seconds after a 15-second heartbeat expiry. You may see **DEGRADED** before **DOWN**. Once the edge is down, send the same request again and compare the serving edge with the baseline.

Check **Replication**. If both remaining healthy edges already have jobs, re-placement may dispatch zero new jobs. Two healthy nodes cannot provide three distinct healthy replicas.

Restore the edge even if you stop the test early.

```sh
docker compose start edge-node-02
docker compose ps edge-node-02
```

Wait for a fresh heartbeat and **HEALTHY**. Repeat the request and check the selected edge, replica jobs and outstanding failures. A resumed heartbeat alone does not confirm replica repair.

## 7. Finish

Delete only the test file through **Files** if you no longer need it. To stop the stack and retain local data, run `docker compose stop`.

For more checks, see [live testing](live-testing.md), [cache behavior](caching.md) and [replication recovery](replication.md).
