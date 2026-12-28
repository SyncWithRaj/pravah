# Working on Pravah

All rights reserved. Contact the maintainer before proposing an external contribution.

Use Node 24 and pnpm from the repository root. Keep backend work in the corresponding service and console code in `dashboard/`. Do not commit credentials, media fixtures, generated clients, build products or browser traces.

```sh
pnpm install --frozen-lockfile
pnpm --filter core exec prisma generate
pnpm run format:check
pnpm lint
pnpm build
pnpm test
node --test scripts/dev/live/*.test.mjs
pnpm --filter dashboard exec playwright install chromium
pnpm --filter dashboard e2e
```

Playwright starts Vite or reuses the server on port 8080. The live account test skips unless both `PRAVAH_TEST_USER` and `PRAVAH_TEST_PASSWORD` are set. See [dashboard verification](dashboard/README.md#verification) for the separate live run.

Add a regression test for each change. For protocol changes, check ownership, stale versions, partial responses and failure paths. Use [live testing](docs/live-testing.md) on a disposable local stack. Summarize the commands, results, skipped checks, migration impact and any visible changes. Review the staged diff for secrets and unrelated files.
