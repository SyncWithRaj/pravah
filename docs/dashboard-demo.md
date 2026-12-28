# Recording Pravah in 60–90 seconds

Compose runs the control plane, storage, event infrastructure and three edge processes on one host. Mumbai, Virginia and Frankfurt are configured coordinates for logical regions. The map uses those coordinates and live health reports. These timings do not measure intercontinental delivery.

## Prepare before recording

From the repository root use a configured local .env with valid secrets. See [setup](../README.md#configuration). Leave an existing .env in place. These shell overrides give the first edge Compose service names even when host-side development variables point to localhost. They apply to the one command only.

```sh
pnpm install --frozen-lockfile
pnpm --filter core exec prisma generate
docker compose config -q
CORE_API_URL=http://core-app:3000 REDIS_HOST=edge-redis MINIO_ENDPOINT=minio KAFKA_BROKERS=redpanda:9092 docker compose up -d --build
docker compose ps
curl -fsS http://localhost:3000/api/v1/health
```

The service names, ports and internal addresses were checked with Compose config. Running containers and browser playback still require verification on a Docker host.

**Only on a new, disposable local database**, apply the schema and create the three regional records and test users. Skip the following block on existing installations. The current seed deletes files, versions, chunks, transcodes, replication records and edge records. The included make start workflow also seeds.

```sh
docker compose exec core-app pnpm --filter core exec prisma db push
docker compose exec core-app pnpm --filter core exec prisma db seed
docker compose restart core-app
```

Open http://localhost:8080. On a disposable seeded instance use the admin username and its local test password defined in apps/core/prisma/seed.ts. On an existing instance sign in with your own ADMIN account. STREAMER can upload and see throughput, but cannot inspect replica jobs or broadcast purges. Creating an account in the UI grants USER. Never record the login or use seeded credentials on a public deployment.

The full stack includes the compiled dashboard. To rebuild only the UI use `docker compose up -d --build dashboard`. For hot development, stop the container with `docker compose stop dashboard`, then run `make ui`. Stop Vite before running `docker compose start dashboard`.

Generate a non-sensitive three-part sample. This creates a new temporary directory. Optionally prepare a short silent test pattern with local FFmpeg.

```sh
demo_dir=$(mktemp -d)
dd if=/dev/urandom of="$demo_dir/pravah-demo.bin" bs=1048576 count=14
ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=24 -t 12 -c:v libx264 -pix_fmt yuv420p "$demo_dir/pravah-demo.mp4"
printf '%s\n' "$demo_dir"
```

Upload the MP4 in Uploads ahead of time. Go to Video streaming, select the video, wait for Master published and load it. Test the actual quality list. Return to Live CDN demo. Use a clean browser profile, hide the bookmarks bar, disable desktop notifications and close developer tools. Choose a 1440×900 or 1920×1080 recording. Turn on Presentation mode and use Fullscreen. Never show signed URLs, API keys, browser network logs or terminal environment dumps.

## Shot list

| Time | Action and narration |
| --- | --- |
| 0–10 s | Start on Live CDN demo. Check Connected, open one map marker and show the heartbeat and region. Explain that the nodes run locally. |
| 10–25 s | Drop pravah-demo.bin into Upload and choose Start upload. Pause during the first part, wait for Paused, then Resume. Each green square represents an acknowledged checksum. For a recovery take, reload while paused, re-enter the demo and reselect the same file. Use a larger file for the pause take if the local transfer is too quick. |
| 25–36 s | After assembly, show Distribution. Call out actual pending, completed or failed records. The target is three distinct healthy nodes. A completion record alone cannot establish current cache occupancy. Above 20 MiB Core can mark a job complete after bypassing cache replication. |
| 36–53 s | Choose us-east-1 and Send request. Show the serving edge, status, X-Cache and duration. Click Repeat and compare both rows. The browser follows Core's redirect. A hidden intermediate routing decision stays unavailable. |
| 53–72 s | Cut to the edge-loss take below. Keep the same region hint, send again after DOWN and compare the actual serving edge. Show recovery if observed. |
| 72–90 s | Select the prepared MP4 and load the signed HLS master. Expand the player, show Auto and a manifest-provided quality, then finish on the network. |

To record a cold-cache attempt, leave Presentation mode, open Request explorer, choose the owned sample and confirm Purge cache. Wait for the edge confirmation count, then request the same file and region twice. If an edge is unconfirmed, check its health and retry after recovery. Replication, peer fills, cache bypass or a delayed invalidation can change both outcomes. Only narrate MISS, HIT or PEER_HIT if the response shows it. A 206 response establishes partial delivery only. Use Test range and inspect Content-Range for a separate take. Never describe a timing difference as proof of caching.

## Real failure and recovery take

Use a local development stack only. Keep a second terminal off-camera. Ensure all three nodes are healthy and start with us-east-1 on edge-node-02.

```sh
docker compose ps edge-app edge-node-02 edge-node-03
docker compose stop edge-node-02
```

The edge sends heartbeats every ten seconds. Core uses a 15-second Redis expiry and scans every five seconds. After expiry, a missed scan can produce DEGRADED and three missed scans produce DOWN. Watch the table and activity feed. Record the actual transitions and edit out waiting time. Core selects healthy nodes when routing with a recognized region. Re-placement may dispatch zero jobs when the only two remaining nodes already have jobs. Three healthy replicas are impossible with just two healthy nodes. The re-placement button does not stop any process.

Always restore the node, even after an interrupted recording.

```sh
docker compose start edge-node-02
docker compose ps edge-node-02
```

Wait for the heartbeat and HEALTHY, then send again. Check the observed response, replica records and any remaining failures. Do not assume repairs or cache fills have finished. The other local edge service names are edge-app and edge-node-03. The proxy shares edge-app's network namespace, so this walkthrough uses edge-node-02.
