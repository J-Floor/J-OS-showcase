#!/usr/bin/env bash
# Scores one package from its existing coverage, then applies the gate, to the
# listed changed files only when a list is given.
set -euo pipefail

package="$1"
changed_list="${2:-}"
case "$package" in
	apps/web) roots=(convex src) ;;
	packages/design-system) roots=(src) ;;
	*)
		echo "Unknown package: $package" >&2
		exit 2
		;;
esac

(cd "$package" && crapper --use-existing-coverage "${roots[@]}" >/dev/null)
bun scripts/quality/gate.ts crap "$package" ${changed_list:+"$changed_list"}
