#!/usr/bin/env bash
# The PR Code health job: dryer over the repo, then crapper for each package
# whose shard blobs were downloaded. With a base ref, the crap gate reports only
# files changed since that base; without one, it checks everything.
# Usage: code-health.sh <base-ref or ""> <score: true|false>
set -euo pipefail

base="$1"
score="$2"
status=0

bash scripts/quality/duplication.sh || status=1

if [[ "$score" == true ]]; then
	changed_list=""
	if [[ -n "$base" ]]; then
		changed_list=$(mktemp)
		trap 'rm -f "$changed_list"' EXIT
		git -c core.quotePath=off diff --name-only --diff-filter=d "$base...HEAD" >"$changed_list"
	fi
	# A plain assignment fails the script when the listing fails.
	listing=$(bun scripts/quality/gate.ts packages)
	mapfile -t packages <<<"$listing"
	for package in "${packages[@]}"; do
		[[ -d "$package/.vitest/blob" ]] || continue
		if (cd "$package" && bunx vitest --merge-reports --coverage --reporter=dot); then
			bash scripts/quality/risk-scores.sh "$package" ${changed_list:+"$changed_list"} || status=1
		else
			status=1
		fi
	done
fi
exit "$status"
