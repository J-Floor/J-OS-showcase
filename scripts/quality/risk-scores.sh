#!/usr/bin/env bash
# Scores one package from its existing coverage, then applies the gate, to the
# listed changed files only when a list is given.
set -euo pipefail

package="$1"
changed_list="${2:-}"
# A plain assignment fails the script when the package is unknown.
roots=$(bun scripts/quality/gate.ts roots "$package")
read -ra roots_list <<<"$roots"

(cd "$package" && crapper --use-existing-coverage "${roots_list[@]}" >/dev/null)
bun scripts/quality/gate.ts crap "$package" ${changed_list:+"$changed_list"}
