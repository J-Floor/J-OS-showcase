#!/usr/bin/env bash
# Mutation report: fallow changes the access-control and door modules in small
# ways and runs the tests aimed at them. Writes the report to
# apps/web/reports/mutation/ and prints the open tasks.
set -euo pipefail

cd apps/web

files=(
	convex/auth.ts
	convex/door.ts
	convex/doorActions.ts
	convex/doorInternal.ts
	convex/lib/authGuard.ts
	convex/lib/doorActuation.ts
	convex/lib/doorLocks.ts
	convex/lib/doorPresence.ts
	convex/lib/roles.ts
	src/lib/ability.tsx
)
report=reports/mutation

mkdir -p "$report"
# Operators, runner config and concurrency come from the `mutation` block of
# .fallowrc.jsonc. --no-cache: the cache does not key on import.meta.glob,
# which convex-test uses.
status=0
bunx fallow mutation "${files[@]}" --no-cache --format json >"$report/fallow.json" || status=$?
# fallow writes a failed run's error into the JSON report, not to stderr.
if [[ "$status" -ne 0 ]]; then
	cat "$report/fallow.json" >&2
	exit "$status"
fi
bunx fallow mutation export --report "$report/fallow.json" >"$report/mutation.json"
bunx fallow mutation tasks --report "$report/fallow.json"
