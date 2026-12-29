# Test Pravah on your local Docker stack

Use two browser windows and a terminal. Sign in separately in each window. Keep [Live activity](http://localhost:8080/activity) visible in one window during uploads, cache tests and edge changes. Keep signed URLs and keys private. For a shorter test using one binary file, follow the [dashboard walkthrough](dashboard-demo.md).

## 1. Check the stack

From the repository root run

```bash
docker compose ps -a
curl -fsS http://localhost:3000/api/v1/health
```

Look for Core status `ok`, the three edge containers running and `kafka-init` exited with code 0. If you previously stopped Frankfurt, restore it with `docker compose start edge-node-03`. If you used the separate Community broker and the stack is stopped, use `make dev-community`. A running stack needs no bootstrap. Avoid `make clean` on a populated stack because it deletes volumes.

## 2. Sign in

Open [the console](http://localhost:8080). Use the local seeded administrator from [seed.ts](../apps/core/prisma/seed.ts) if that account exists. The email identifier works even if the username differs. Reload and confirm that your role remains ADMIN. If sign-in fails, check whether the seeded account exists without printing any hashes.

```bash
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT username, role FROM users WHERE role = 'ADMIN';
SQL
```

A seed rerun does not reset an existing password. If the admin password has changed, use the seeded STREAMER account for uploads and playback while arranging a reset with the database owner. Creating an account from the sign-in screen gives USER access.

## 3. Establish the network baseline

1. Open [Edge network](http://localhost:8080/network). Switch among map, diagram and table. Open Mumbai, Frankfurt and Virginia and check their regions and changing heartbeat times.
2. Check **Connected** in the header. Compare System health with the network view. The coordinates describe logical regions on your machine.
3. Open Live activity. Verify pause, filters and expanded event details after generating traffic. Charts need observed events. A quiet session can start empty.

## 4. Exercise your three files by hand

The runner expects exactly one video, one image and one text file directly in `testing files/`. It creates `pravah-test.txt` if missing. In a new checkout with no media, use FFmpeg to create non-sensitive samples. The `-n` option prevents overwrites.

```sh
mkdir -p 'testing files'
ffmpeg -n -f lavfi -i testsrc2=size=1280x720:rate=24 -f lavfi -i anullsrc=r=44100:cl=stereo -t 12 -c:v libx264 -crf 18 -pix_fmt yuv420p -c:a aac 'testing files/motion.mp4'
ffmpeg -n -f lavfi -i testsrc=size=1280x720 -frames:v 1 -update 1 'testing files/pattern.png'
make test-fixtures
```

Use the top-level files in `testing files/`. The automated run creates separate copies with a unique prefix, so you can skip the manual uploads if you only need to explore their results.

1. In [Uploads](http://localhost:8080/uploads) select the MP4 first. Start upload, press **Pause** while a part is being sent, and wait for **Paused**. Reload, reselect the unchanged file, and verify the count resumes from acknowledged parts. If localhost finishes too quickly, temporarily throttle uploads in browser network tools. Return to normal speed before the remaining tests.
2. Watch assembly finish. Open **Files**, select the MP4 and check the file ID, size, current version, jobs and transcode records. For example, a 43,253,745-byte video uses nine parts with the default 5 MiB chunk size. Start transcoding early by uploading the video first.
3. Upload the PNG and `pravah-test.txt` separately. In Files switch grid/table, filter and search. Open the PNG, preview it, and download it. Download the text and compare both files with the originals using `cmp`. A smaller stored text version is expected when gzip saves space.
4. To create a second text version, run the following. Choose **Upload new version** on the original text record, select the new file, confirm and start upload. Download v1 and v2 and compare with their respective source files.

```bash
mkdir -p temp
{ cat 'testing files/pravah-test.txt'; printf '\nVersion two\n'; } > temp/pravah-test-v2.txt
```

5. Copy a signed URL for the PNG and open it in a private browser window. Verify the delivered file, then close the window. Treat the URL as a temporary credential.
6. Download the MP4 through the file drawer. Pause and resume without closing the drawer. Compare the saved bytes. For example, with the original names and the default downloads folder, run

```bash
for src in 'testing files/'*.png 'testing files/'*.mp4 'testing files/pravah-test.txt'; do
  cmp "$src" "$HOME/Downloads/$(basename "$src")" && printf 'Matched %s\n' "$src"
done
```

## 5. Inspect delivery, cache and replication

1. In [Request explorer](http://localhost:8080/explorer), choose the PNG and `ap-south-1`. Send, then Repeat. Compare status, actual X-Cache, edge, elapsed time and bytes. A warm first request is possible.
2. Use **Test range**. Look for HTTP 206 and a matching Content-Range. Only X-Cache establishes the cache result. Repeat for `us-east-1` and `eu-central-1`.
3. As ADMIN request a purge for the test PNG only. Check the edge confirmation count in Request Explorer and the per-edge results in API Inspector. Live Activity shows only the invalidation announcement. Repeat the pair and record the results, including any PEER_HIT.
4. In Replication compare the small PNG with the MP4. A job can say COMPLETE after bypassing cache population above 20 MiB. Use the size suite to inspect actual residency.
5. In Analytics watch throughput after requests. Check [Prometheus](http://localhost:9090/targets), [Grafana](http://localhost:3002) and [Jaeger](http://localhost:16686) separately. The API Inspector shows only this browser tab's Core calls. CLI calls do not populate it.

## 6. Verify adaptive HLS playback

Open [Video streaming](http://localhost:8080/streaming), choose the MP4 and wait for **Master published**. Press **Load stream** and Play. Seek, pause, resume, try fullscreen and switch from Auto to two listed qualities. Check the buffer and segment history. A 1920 × 1080 input is eligible for six profiles, down to 144p. Only the returned manifest proves which are available. The CLI checks every variant and samples a transport segment per variant. Browser playback is a separate check.

## 7. Test actual failover

Use a local stack where a temporary disruption is acceptable. Set Request explorer to Frankfurt (`eu-central-1`) and send a baseline request. Then run

```bash
docker compose stop edge-node-03
```

Watch for DEGRADED then DOWN. The heartbeat key expires after 15 seconds and Core checks every five seconds, declaring DOWN after three missed scans. Repeat the same request to observe which healthy edge responds. Check replication and activity. Two remaining healthy nodes cannot provide three healthy copies. Always restore Frankfurt.

```bash
docker compose start edge-node-03
docker compose ps edge-node-03
```

Wait for HEALTHY and repeat again. The re-placement button redistributes jobs and cannot stop a container. Do not trigger fleet-wide repairs or replay existing dead letters to manufacture activity.

## 8. Run the API tests from the host

Use Node 24. Start with one command. Each run creates fresh uploads retained in Files. Supply the dashboard login at the terminal prompts. Password input is hidden. Search for the printed `live-…` prefix in Files after refreshing. Logs under `temp/live-*.log` omit credentials, signed URLs, raw responses and input filenames.

| Command | Coverage |
| --- | --- |
| `make test-live` | Your three files, authentication, refresh, temporary API keys, roles, health, WebSocket events, duplicate and bad chunks, SHA-256 downloads, versions, routing, ranges, purge, replication, DLQ reads, HLS and deletion of a generated probe |
| `make test-sizes SIZE_GROUP=2` | Just the 2 MiB group plus the tiny input checks. Substitute 5, 12, 20, 50, 100 or 256 |
| `make test-sizes` | All size groups. Allow about 1.3 GiB of additional object storage plus caches |
| `make test-all-live` | Both suites once. Use this instead of running the preceding commands individually |
| `make test-fixtures` | Recreate missing boundary files locally without uploading anything |

The CLI tests loopback only. Use ADMIN for full coverage. The temporary API keys have one-day expiry and are revoked in a finally block. If interrupted, inspect API keys for the run prefix and revoke leftovers. Failures are reported individually. Do not rerun a whole suite just to inspect one failing size. The dashboard refreshes metadata, but a CLI upload does not control the browser's local upload progress bar.

## 9. Check the boundaries

Each trio in `testing files/boundaries/` is one byte below, exactly at and one byte above its threshold. One MiB is 1,048,576 bytes. Sparse files consume little local space but transfer their full length. PNG test patterns have valid ancillary padding, so their encoded sizes are exact.

| Boundary | What to verify |
| --- | --- |
| 0 and 1 byte | Empty upload rejected. One byte assembles and downloads |
| 2 MiB | Below uses Redis data. Exactly at and above use disk. The size suite reads only this run's per-file Redis metadata, data length and local disk length inside the serving edge |
| 5 MiB | One, one and two dashboard chunks. The last chunk may be smaller |
| 12 MiB | Preview image appears below and at the threshold. Above it the UI hides the preview. Check Files by hand |
| 20 MiB | Core full-read cache eligibility for supported types and replication cutoff use stored bytes. Above it replication can report COMPLETE with a bypass. Demand fills are separate |
| 50 MiB | The installed multipart parser rejects a single part at and above 50 MiB. The runner retries those files with regular parts. A 50 MiB file is allowed |
| 100 MiB | An edge origin fill caches through the exact limit. Above it the runner checks for no resident object and repeats. Nginx's body limit is separate from Core uploads |
| 256 MiB | Browser buffer fallback allows up to this limit without a save picker. Check a browser without showSaveFilePicker. The CLI streams the files and cannot exercise the browser buffer restriction |
| 500 MiB | Aggregate LRU accounting per cache, not an object limit. The tests use isolated counters to avoid intentionally evicting other users' objects. Disk entries count at one tenth on insertion |
| 10,000 parts | Init DTO upper bound. Tests check the boundary without actually creating ten thousand rows. The UI increases part size for large files |

## 10. Verify permissions, developer tools and cleanup

1. Create a temporary USER key from an ADMIN session, try the API key lab, revoke it and confirm access is denied. Keep the plaintext key out of logs. Check the Inspector's sanitized cURL, search, filters and clear history.
2. Sign out. Test STREAMER uploads and VIEWER browsing where those local accounts exist. A new USER account should see neither uploads nor administration. Verify ordinary users cannot view your admin files. A new account persists.
3. Use Ctrl/Cmd + K to open Live CDN demo. Check theme, presentation, focus and fullscreen. Leave presentation to use developer tools and destructive actions.
4. Search Files for your exact test prefix. Delete only test uploads you no longer need, confirming each selection. Leave other files, queues and volumes intact. The suite does not call internal HMAC routes, bulk replay, administrative failover or DLQ deletion. Exercise those only in an isolated, disposable environment with known jobs.

### Local test account

If the default login fails, check for your saved local development credentials first. A second option on your own isolated Docker instance is to use the seeded STREAMER account if present. There is no HTTP password reset route. Seeding adds missing development records and preserves existing passwords and uploads.

## 11. Automated recovery drill

Use **only an isolated local development stack**. This test creates small probes, expires one generated key, temporarily stops Frankfurt, waits for rerouting and starts it again. It requires Docker access. Avoid running it concurrently with the media or boundary suites.

```bash
read -rs -p 'Local test admin password ' PRAVAH_TEST_PASSWORD
export PRAVAH_TEST_PASSWORD
node scripts/dev/live/recovery.mjs all
unset PRAVAH_TEST_PASSWORD
```

The queue mode creates and checks a real three-attempt failure. The replay mode targets only the generated probe. The offline mode verifies VIEWER denial, key expiry, old version eviction, healthy-region fallback, deletion during downtime and rejection of both previously signed URLs after restart. If interrupted, run `docker compose start edge-node-03` and check the health view.

For a full run without a skipped queue detail check, run `queue` first, then `make test-live`, then `replay REPLICATION_ID` and `offline`. A successful purge requires acknowledgements. The media run checks Loki readiness and ingestion from both services, refresh-token reuse and family revocation, each HLS variant and eviction of a master, child playlist and segment. The suite leaves its test files for inspection.
