#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mode=${1:-media}
if ! curl --retry 20 --retry-all-errors --retry-delay 2 --max-time 5 -fs http://127.0.0.1:3000/api/v1/health >/dev/null; then
  echo "Core API unavailable on port 3000. Check docker compose ps and docker compose logs --tail 30 core-app." >&2
  exit 1
fi
echo 'Local Docker only. Test uploads will remain in Files. Temporary keys will be revoked.'
if [[ "$mode" != media ]]; then
  echo "Boundary uploads, group ${SIZE_GROUP:-all}. All groups together use about 1.3 GiB of origin storage plus cache."
fi
read -r -p 'Pravah username or email [admin] ' login
IFS= read -rs -p 'Dashboard password (hidden) ' password
printf '\n'
printf '%s\0%s' "${login:-admin}" "$password" | node scripts/dev/live/run.mjs "$mode" "${SIZE_GROUP:-all}"
