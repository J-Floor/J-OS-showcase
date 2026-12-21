#!/usr/bin/env bash
# Links the bot's phone. Installed as /usr/local/sbin/chat-ingest-link. The QR
# shows in a browser through your SSH tunnel:
#   ssh -t -o ExitOnForwardFailure=yes -L 8080:127.0.0.1:8080 root@<server> chat-ingest-link discover
# then open the address it prints.
#   discover   list the groups the phone is in, linking it first if needed
#   history    link again and store the group's recent messages
# A link that is not completed changes nothing: the old one is put back.
# Stop with Ctrl+C. The QR is a secret until it is scanned: run this yourself.
set -euo pipefail
ENV_FILE=${ENV_FILE:-/etc/chat-ingest/env}
DATA=${DATA:-/var/lib/chat-ingest}
PORT=${PORT:-8080}
RUN=${RUN:-"sudo -u chat-ingest -H bash -c 'set -a; . /etc/chat-ingest/env; set +a; cd /opt/chat-ingest/current && CHAT_DISCOVER=\$1 exec /home/chat-ingest/.bun/bin/bun app/listener/main.js' _"}
case "${1:-}" in
discover) flag=1 ;;
history)
	flag=0
	grep -q '^CHAT_GROUP_ID=.*@g\.us' "$ENV_FILE" || { echo "The group id is not set yet." >&2; exit 1; }
	;;
*) echo "usage: chat-ingest-link discover|history" >&2; exit 1 ;;
esac
case "$(systemctl show "${LISTENER:-chat-ingest-listener}" -p ActiveState --value)" in
inactive | failed) ;;
*) echo "Stop chat-ingest-listener first." >&2; exit 1 ;;
esac
# Two processes on one session would log the bot out. The bot inherits the lock,
# so it holds as long as any of them runs.
exec 9>"${LOCK:-/run/chat-ingest-link.lock}"
flock -n 9 || { echo "Another chat-ingest-link is still running." >&2; exit 1; }
umask 077
web=$(mktemp -d)
token=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
server=
is_linked() { sqlite3 "$DATA/auth.db" "select value from creds" 2>/dev/null | grep -q '"me":{'; }
# The script command this shell started, if it still runs.
bot_pid() { ps --ppid $$ -o pid=,comm= | awk '$2 == "script" { print $1 }'; }
cleanup() {
	trap '' HUP INT TERM
	bot=$(bot_pid)
	if [ -n "$bot" ]; then
		kill "$bot" 2>/dev/null || true
		for _ in 1 2 3 4 5 6 7 8 9 10; do [ -n "$(bot_pid)" ] || break; sleep 0.5; done
	fi
	[ -z "$server" ] || kill "$server" 2>/dev/null || true
	if [ -d "$web/old" ] && ! is_linked; then
		rm -f "$DATA"/auth.db "$DATA"/auth.db-wal "$DATA"/auth.db-shm
		cp -p "$web"/old/* "$DATA"/ 2>/dev/null || true
	fi
	rm -rf "$web"
}
trap cleanup EXIT
trap 'exit 1' HUP TERM
cat >"$web/server.py" <<'PY'
import http.server, os, sys, time
web, port, token = sys.argv[1], int(sys.argv[2]), os.environ["TOKEN"]
PAGE = b"""<!doctype html><meta name=viewport content="width=device-width"><title>Link the bot</title>
<style>body{font:18px system-ui;text-align:center;margin:24px;background:#fff;color:#111}img{width:min(80vw,440px)}</style>
<p id=t>Starting...</p><img id=q hidden>
<script>async function f(){try{const r=await fetch(location.pathname+'/qr?'+Date.now());if(r.status==200){q.src=URL.createObjectURL(await r.blob());q.hidden=false;t.textContent='On the bot phone: WhatsApp, Linked devices, Link a device. The code changes by itself.'}else{q.hidden=true;t.textContent=r.status==410?'Scanned or expired. Look at the terminal.':'Waiting for a code...'}}catch{q.hidden=true;t.textContent='Stopped.'}}setInterval(f,2000);f()</script>"""
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get("Host") not in (f"localhost:{port}", f"127.0.0.1:{port}"): return self.reply(403, b"")
        if self.path == f"/{token}": return self.reply(200, PAGE, "text/html")
        if not self.path.startswith(f"/{token}/qr"): return self.reply(404, b"")
        try:
            path = os.path.join(web, "qr.svg")
            if time.time() - os.path.getmtime(path) > 65: return self.reply(410, b"")
            self.reply(200, open(path, "rb").read(), "image/svg+xml")
        except FileNotFoundError: self.reply(425 if not os.path.exists(os.path.join(web, "seen")) else 410, b"")
    def reply(self, code, body, kind="text/plain"):
        self.send_response(code); self.send_header("Content-Type", kind); self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
PY
TOKEN=$token python3 -I "$web/server.py" "$web" "$PORT" 9>&- &
server=$!
sleep 1
kill -0 "$server" 2>/dev/null || { echo "Port $PORT is in use on the server." >&2; exit 1; }
if [ "$flag" = 1 ] && is_linked; then
	echo "The phone is linked already. Reading its groups. Ctrl+C stops."
else
	# A fresh link: WhatsApp sends the recent messages only then.
	mkdir "$web/old"
	for file in auth.db auth.db-wal auth.db-shm; do
		[ ! -e "$DATA/$file" ] || mv "$DATA/$file" "$web/old/"
	done
	echo "Open http://localhost:$PORT/$token in your browser and scan the code there. Ctrl+C stops."
fi
# A dropped connection does not reach the bot by itself: stop it once the
# terminal is gone, and the shell then cleans up.
(
	trap '' HUP
	while sleep 2 && [ -d "$web" ]; do
		{ : >/dev/tty; } 2>/dev/null && continue
		bot=$(bot_pid)
		[ -z "$bot" ] || kill "$bot"
		break
	done
) 9>&- >/dev/null 2>&1 &
# script gives the bot a terminal, which it needs before it hands out a link code.
script -qefc "$RUN $flag" /dev/null </dev/tty | while IFS= read -r line; do
	line=${line%$'\r'}
	code=${line#*Linked devices: }
	if [ "$code" != "$line" ]; then
		printf '%s' "$code" | qrencode -t SVG -m 3 -o "$web/new.svg"
		mv "$web/new.svg" "$web/qr.svg"
		touch "$web/seen"
	else
		printf '%s\r\n' "$line"
	fi
done
