#!/usr/bin/env bash
# Builds a self-contained chat-ingest release for the bot's server, where it is
# unpacked into /opt/chat-ingest/releases/<sha> by chat-ingest-activate.
#
#   bash apps/chat-ingest/deploy/build-release.sh <out-dir> [git-sha]
#
# Writes two files to <out-dir>, the only files CI ships:
#   release.tar.gz  the bundled listener and extractor (no node_modules), the
#                   Baileys WASM they load at startup and the Python sidecar.
#                   Units, the env example and the Ollama files are installed by
#                   infra/ansible (role chat_ingest), not shipped here.
#   release.json    {"sha", "tar_sha256"}: activation unpacks the tarball only
#                   when its hash matches, so a half-finished upload is ignored
#
# Run after `bun install` in the workspace root. Each bundle is started once
# with an empty environment and must stop at the missing-config check, which
# proves its whole module graph (WASM included) loads without node_modules.
set -euo pipefail

out_dir=${1:?usage: build-release.sh <out-dir> [git-sha]}
here=$(cd "$(dirname "$0")" && pwd)
app_dir=$(dirname "$here")
sha=${2:-$(git -C "$app_dir" rev-parse HEAD)}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "error: '$sha' is not a full git SHA" >&2; exit 1; }

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

cd "$app_dir"
bun build src/listener/main.ts src/extract/main.ts \
	--target=bun --root src --outdir "$stage/app" --sourcemap=linked

# baileys-core reads its WASM from ./wasm beside the bundle that inlines it.
baileys_core_entry=$(bun -e '
	const baileys = Bun.resolveSync("@whiskeysockets/baileys", process.cwd());
	console.log(Bun.resolveSync("@whiskeysockets/baileys-core", baileys));
')
cp -R "$(dirname "$baileys_core_entry")/wasm" "$stage/app/listener/wasm"

install -d "$stage/sidecar"
cp sidecar/extract.py sidecar/test_extract.py sidecar/pyproject.toml "$stage/sidecar/"

for entry in listener extract; do
	output=$(cd "$stage" && env -i PATH="$PATH" HOME="$stage" timeout 30 \
		bun "app/$entry/main.js" 2>&1 || true)
	if ! grep -q 'Missing required environment variable' <<<"$output"; then
		printf 'error: the %s bundle did not reach the config check:\n%s\n' "$entry" "$output" >&2
		exit 1
	fi
done

pyproject_sha256=$(sha256sum sidecar/pyproject.toml | cut -d' ' -f1)
jq -n --arg sha "$sha" --arg bun "$(bun --version)" --arg py "$pyproject_sha256" \
	'{sha: $sha, bun_version: $bun, sidecar_pyproject_sha256: $py}' >"$stage/RELEASE.json"

mkdir -p "$out_dir"
tar -C "$stage" --owner=0 --group=0 --numeric-owner --sort=name -czf "$out_dir/release.tar.gz" .
tar_sha256=$(sha256sum "$out_dir/release.tar.gz" | cut -d' ' -f1)
jq -n --arg sha "$sha" --arg tar "$tar_sha256" '{sha: $sha, tar_sha256: $tar}' >"$out_dir/release.json"
echo "release $sha: $(du -h "$out_dir/release.tar.gz" | cut -f1), tar sha256 $tar_sha256"
