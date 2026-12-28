#!/usr/bin/env bash
# Explicit opt-in for an existing local development stack. Keep custom
# volume choices and all credentials intact. Run from the repository root.
set -euo pipefail

if [[ ! -f .env || -L .env ]]; then
  echo 'Expected a local .env file. For a new installation use make start.' >&2
  exit 1
fi

volume=pravah_redpanda_community
if [[ -n ${REDPANDA_DATA_VOLUME:-} && $REDPANDA_DATA_VOLUME != "$volume" ]]; then
  echo 'A different REDPANDA_DATA_VOLUME is exported. Check your shell settings.' >&2
  exit 1
fi
if grep -Eq '^[[:space:]]*(export[[:space:]]+)?REDPANDA_DATA_VOLUME[[:space:]]*=' .env; then
  if ! env -u REDPANDA_DATA_VOLUME docker compose config --environment | grep -Fx "REDPANDA_DATA_VOLUME=$volume" >/dev/null; then
    echo 'Existing broker selection preserved. Review REDPANDA_DATA_VOLUME in .env.' >&2
    exit 1
  fi
else
  # An existing .env may lack a terminating newline.
  printf '\nREDPANDA_DATA_VOLUME=%s\n' "$volume" >> .env
fi
echo "Community broker selected in .env ($volume)."
