#!/usr/bin/env bash
# Opens one retire PR per legacy item that is due. An item whose PR is already
# open gets its branch rebuilt from the base and force-pushed, and its PR body
# refreshed, so a conflicted PR is brought up to date. The weekly workflow
# (.github/workflows/legacy-sweep.yml) runs it with the build stats file and
# must start from a checkout of the repo.
#
# Usage: bash scripts/legacy/sweep.sh <stats.json>
#
# DRY_RUN=1 prints the git push and gh commands, with the PR body, instead of
# running them, and skips the open-PR check. SWEEP_BASE sets the base ref each
# retire branch starts from (default origin/main).
set -euo pipefail

readonly BOT_NAME="github-actions[bot]"
readonly BOT_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"

stats=${1:?usage: sweep.sh <stats.json>}
base=${SWEEP_BASE:-origin/main}
dry_run=${DRY_RUN:-0}
# The script cleans untracked files between items: it only runs on a clean tree.
if [[ -n "$(git status --porcelain)" ]]; then
	echo "sweep.sh needs a clean working tree" >&2
	exit 1
fi
home=$(git symbolic-ref --short -q HEAD || git rev-parse HEAD)
body_dir=$(mktemp -d)
trap 'rm -rf "$body_dir"' EXIT
failed=()

# run executes a command, or prints it when DRY_RUN=1.
run() {
	if [[ "$dry_run" == 1 ]]; then
		echo "DRY_RUN: $*"
		return 0
	fi
	"$@"
}

# format_changed formats the staged code files the retire edited, with the repo's
# formatter config: the same result as `bun run format`, for those files only.
format_changed() {
	local changed list
	list=$(git diff --cached --name-only --diff-filter=AM -- \
		'*.ts' '*.tsx' '*.scss') || return 1
	mapfile -t changed <<<"$list"
	if [[ -z "$list" ]]; then
		return 0
	fi
	bunx oxfmt --write -c .oxfmtrc.json "${changed[@]}"
}

# sweep_item <due-json> opens, or refreshes, the retire PR for one due item.
# errexit is off inside a function called from an if, so every step returns on
# failure.
sweep_item() {
	local due=$1 mergeable name rule reason viewers what datastep branch body open
	name=$(jq -r '.item.name' <<<"$due") || return 1
	rule=$(jq -r '.rule' <<<"$due") || return 1
	reason=$(jq -r '.reason' <<<"$due") || return 1
	viewers=$(jq -r '.viewers // empty' <<<"$due") || return 1
	what=$(jq -r '.item.what' <<<"$due") || return 1
	datastep=$(jq -r '.item.dataStep // empty' <<<"$due") || return 1
	branch="legacy/retire-$name"

	# An open PR is left alone (a hand fix on it survives) unless it conflicts
	# with main: then the branch is rebuilt from main and force-pushed.
	open=0
	if [[ "$dry_run" != 1 ]]; then
		open=$(gh pr list --head "$branch" --state open --json number -q length) || return 1
	fi
	if [[ "$open" != 0 ]]; then
		mergeable=$(gh pr view "$branch" --json mergeable -q .mergeable) || return 1
		if [[ "$mergeable" != CONFLICTING ]]; then
			echo "skip $name: PR already open"
			return 0
		fi
	fi

	git switch -q -c "$branch" "$base" || return 1
	bun scripts/legacy/retire.ts "$name" || return 1
	git add -A || return 1
	format_changed || return 1
	git add -A || return 1
	git -c user.name="$BOT_NAME" -c user.email="$BOT_EMAIL" \
		commit -q -m "chore(legacy): retire $name" || return 1
	# The branch is the sweep's own and is rebuilt from the base each run, so a
	# leftover one (a closed PR, or a failed run) is replaced.
	run git push --force -u origin "$branch" || return 1

	body="$body_dir/$name.md"
	{
		printf 'Rule: %s (%s).\n' "$rule" "$reason"
		if [[ -n "$viewers" ]]; then
			printf 'Viewers on older builds: %s.\n' "$viewers"
		fi
		printf '\nWhat: %s\n' "$what"
		if [[ -n "$datastep" ]]; then
			printf '\n## Before merging\n\n%s\n' "$datastep"
		fi
		printf '\nOpened by the weekly legacy sweep. Never merged automatically.\n'
	} >"$body" || return 1
	if [[ "$dry_run" == 1 ]]; then
		echo "PR body ($body):"
		sed 's/^/    | /' "$body"
	fi
	if [[ "$open" != 0 ]]; then
		run gh pr edit "$branch" --body-file "$body" || return 1
	else
		run gh pr create --base main --title "chore(legacy): retire $name" \
			--body-file "$body" || return 1
	fi
	if [[ "$dry_run" == 1 ]]; then
		# Keep the dry run's branch out of the shared refs.
		git checkout -q -f "$home" || return 1
		git clean -fdq || return 1
		git branch -q -D "$branch" || return 1
	fi
}

if [[ "$dry_run" != 1 ]]; then
	gh auth setup-git
fi

due_json=$(bun scripts/legacy/due.ts "$stats")
jq -e 'type == "array"' <<<"$due_json" >/dev/null
mapfile -t dues < <(jq -c '.[]' <<<"$due_json")

for due in "${dues[@]}"; do
	name=$(jq -r '.item.name' <<<"$due")
	if sweep_item "$due"; then
		echo "ok $name"
	else
		echo "FAILED $name" >&2
		failed+=("$name")
	fi
	# A failed item can leave files behind (its plan file): never let them
	# reach the next item's commit.
	git checkout -q -f "$home"
	git clean -fdq
done

if ((${#failed[@]} > 0)); then
	echo "failed: ${failed[*]}" >&2
	exit 1
fi
