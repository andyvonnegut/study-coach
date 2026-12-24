#!/bin/sh
# Runs the live Claude check (tests/live.test.ts) with the keys from .env.local.
# Costs roughly one US dollar of API usage.
set -a
. ./.env.local
set +a
LIVE=1 exec npx vitest run tests/live.test.ts
