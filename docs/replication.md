# Replication and recovery

Core places files using consistent hashing with 100 virtual points per node and up to three targets. It dispatches work to the Core queue and separately prefixed edge queues. The Core worker records job state in PostgreSQL. Each edge worker must obtain version metadata before caching. An older job must never write bytes under the new version number.

A completed Core job does not guarantee edge residency. Check `bypassed`, per-job `lastError`, `cacheResidency` and actual `X-Cache` headers. An oversized object can have three complete jobs and zero warm edges. A three-node stack cannot maintain three distinct healthy copies with one node down.

## Controlled DLQ test

Use a disposable development database. The helper restricts failure injection to a small, newly uploaded probe. It queues a missing storage path for Frankfurt, using three attempts and exponential delays starting at two seconds. The normal processor records the failure. Replay looks up the latest version, submits new work, and clears the failure on recovery.

```sh
read -rs -p 'Local admin password ' PRAVAH_TEST_PASSWORD
export PRAVAH_TEST_PASSWORD
node scripts/dev/live/recovery.mjs queue
# Inspect the row in Dead letter queue and use the ID printed above
node scripts/dev/live/recovery.mjs replay REPLICATION_ID
unset PRAVAH_TEST_PASSWORD
```

Replace `REPLICATION_ID` with the printed ID before running replay. For manual control, `bash scripts/dev/test-dlq.sh prepare` creates the file. Upload it without renaming, wait for completion, then use `bash scripts/dev/test-dlq.sh queue FILE_ID`. Never replay an unrelated incident during a demo. The [live runbook](live-testing.md) describes the separate offline deletion test.
