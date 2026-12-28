#!/usr/bin/env bash
# Local Compose only. The worker handles the failure, retries and DLQ normally.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-}" in
  prepare)
    mkdir -p 'testing files'
    file=$(mktemp 'testing files/dlq-probe-XXXXXXXX.txt')
    printf 'Pravah isolated DLQ test %s\n' "$file" > "$file"
    printf 'Upload this as a NEW file and wait for replication: %s\n' "$file"
    ;;
  queue)
    [[ "${2:-}" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo 'Pass the probe File ID from Files > Copy ID.' >&2; exit 1; }
    docker compose exec -T -w /app/apps/core core-app node - "$2" <<'NODE'
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Queue } = require('bullmq');
const { randomUUID } = require('node:crypto');
const env = process.env;
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
async function run() {
  const fileId = process.argv[2];
  const file = await db.file.findUnique({ where: { id: fileId },
    include: { currentVersion: true, replications: true } });
  if (!file || !/^dlq-probe-[a-zA-Z0-9]{8}\.txt$/.test(file.name) ||
      file.status !== 'COMPLETED' || file.currentVersion?.versionNumber !== 1 ||
      Number(file.totalSize) > 256 || !file.replications.length ||
      file.replications.some(r => r.status !== 'COMPLETE' || r.isDeadLetter || r.replayedAt)) {
    throw new Error('Use a fresh prepared probe with completed replication only.');
  }
  const edgeNodeId = 'edge-node-03';
  if (!file.replications.some(r => r.edgeNodeId === edgeNodeId)) {
    throw new Error('Probe has no Frankfurt replica.');
  }
  const queue = new Queue('replication.normal', { connection: {
    host: env.REDIS_HOST || 'redis', port: Number(env.REDIS_PORT || 6379),
    password: env.REDIS_PASSWORD || undefined,
  }});
  try {
    await queue.add('replicate-file', { fileId, edgeNodeId, versionId: '1',
      storagePath: 'dlq-probe-missing/' + randomUUID() },
      { jobId: 'dlq-probe-' + fileId, attempts: 3,
        backoff: { type: 'exponential', delay: 2000 }, removeOnFail: true, removeOnComplete: true });
    console.log('Queued one missing-object probe for', file.name, edgeNodeId);
  } finally { await queue.close(); }
}
run().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.$disconnect());
NODE
    ;;
  *) echo 'Use prepare or queue <probe-file-id>' >&2; exit 1 ;;
esac
