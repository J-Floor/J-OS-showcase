#!/usr/bin/env bash
# Activates the chat-ingest release that CI uploaded to the inbox. Installed as
# /usr/local/sbin/chat-ingest-activate; run by chat-ingest-activate.service,
# which chat-ingest-activate.path starts when the upload lands. Runs as root.
#
# The inbox is writable by the deploy key, so its content is untrusted: the
# tarball must match the hash in release.json, may not contain links, and is
# only copied, never run, here. Steps:
#   1. Nothing to do unless release.json and a matching release.tar.gz exist
#      (an upload still in progress fails the hash and is picked up when its
#      last file lands) and the release is not already current.
#   2. Unpack into /opt/chat-ingest/releases/<sha>, owned by root, read-only to
#      the bot.
#   3. Refuse, leaving the current release running, when the sidecar's Python
#      dependencies changed and the venv was not rebuilt for them (see
#      docs/DEPLOYMENT.md, Chat 9). After the rebuild, start this unit again.
#   4. Point /opt/chat-ingest/current at it, restart the listener if it is
#      running (the nightly extractor picks it up at its next run) and keep the
#      five newest releases.
set -euo pipefail

INBOX=${CHAT_INGEST_INBOX:-/var/lib/chat-ingest-inbox}
ROOT=${CHAT_INGEST_ROOT:-/opt/chat-ingest}
VENV_STAMP=${CHAT_INGEST_VENV_STAMP:-/var/lib/chat-ingest/sidecar-venv/.pyproject.sha256}
BUN=${CHAT_INGEST_BUN:-/home/chat-ingest/.bun/bin/bun}
KEEP=5

log() { printf '%s\n' "$*"; }
die() {
	printf 'error: %s\n' "$*" >&2
	exit 1
}

# ------------------------------------------------------------ 1. the upload
[[ -f "$INBOX/release.json" && -f "$INBOX/release.tar.gz" ]] || {
	log "inbox empty, nothing to do"
	exit 0
}
sha=$(jq -r '.sha // empty' "$INBOX/release.json")
want=$(jq -r '.tar_sha256 // empty' "$INBOX/release.json")
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$want" =~ ^[0-9a-f]{64}$ ]] || die "release.json is malformed"
have=$(sha256sum "$INBOX/release.tar.gz" | cut -d' ' -f1)
if [[ "$have" != "$want" ]]; then
	log "release $sha: tarball does not match its hash yet (upload in progress?), waiting"
	exit 0
fi

install -d -o root -g root -m 755 "$ROOT" "$ROOT/releases"
target="$ROOT/releases/$sha"
if [[ "$(readlink "$ROOT/current" 2>/dev/null || true)" == "releases/$sha" ]]; then
	log "release $sha is already current"
	exit 0
fi

# ------------------------------------------------------------ 2. unpack
if [[ ! -d "$target" ]]; then
	staging="$ROOT/releases/.incoming-$sha"
	rm -rf "$staging"
	install -d -o root -g root -m 755 "$staging"
	tar -xzf "$INBOX/release.tar.gz" -C "$staging" --no-same-owner --no-same-permissions
	if [[ -n "$(find "$staging" \( -type l -o ! -type f ! -type d \) -print -quit)" ]]; then
		rm -rf "$staging"
		die "release $sha contains links or special files; refused"
	fi
	[[ -f "$staging/app/listener/main.js" && -f "$staging/app/extract/main.js" && -f "$staging/RELEASE.json" ]] ||
		{
			rm -rf "$staging"
			die "release $sha is incomplete"
		}
	[[ "$(jq -r .sha "$staging/RELEASE.json")" == "$sha" ]] || {
		rm -rf "$staging"
		die "release $sha: RELEASE.json names another commit"
	}
	chmod -R u=rwX,go=rX "$staging"
	mv -T "$staging" "$target"
	log "unpacked release $sha"
fi

# ------------------------------------------------------------ 3. sidecar deps
needed=$(jq -r .sidecar_pyproject_sha256 "$target/RELEASE.json")
if [[ -f "$VENV_STAMP" ]]; then
	built=$(tr -d '[:space:]' <"$VENV_STAMP")
	if [[ "$built" != "$needed" ]]; then
		die "release $sha changes the sidecar's Python dependencies; the venv was built for another version. Rebuild it from $target/sidecar/pyproject.toml (docs/DEPLOYMENT.md, Chat 9), then: systemctl start chat-ingest-activate"
	fi
else
	log "warning: no sidecar venv stamp at $VENV_STAMP (first install?); build the venv before the first extraction"
fi

built_with=$(jq -r .bun_version "$target/RELEASE.json")
if [[ -x "$BUN" ]]; then
	# Bun belongs to the bot user, so it runs as that user, never as root.
	running_with=$(runuser -u chat-ingest -- "$BUN" --version || echo unknown)
	[[ "$running_with" == "$built_with" ]] ||
		log "warning: release $sha was built with Bun $built_with, the server runs Bun $running_with"
fi

# ------------------------------------------------------------ 4. switch
ln -sfn "releases/$sha" "$ROOT/current.new"
mv -T "$ROOT/current.new" "$ROOT/current"
log "release $sha is current"

if systemctl is-active --quiet chat-ingest-listener.service; then
	systemctl restart chat-ingest-listener.service
	log "listener restarted"
fi

current_sha=$sha
mapfile -t old < <(
	find "$ROOT/releases" -mindepth 1 -maxdepth 1 -type d ! -name '.*' ! -name "$current_sha" -printf '%T@ %p\n' |
		sort -rn | tail -n +"$KEEP" | cut -d' ' -f2-
)
for dir in "${old[@]}"; do
	rm -rf -- "$dir"
	log "pruned $(basename "$dir")"
done
