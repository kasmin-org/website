#!/usr/bin/env bash
# Deploys the built site as one ZIP: uploads it with a one-time PHP script via FTPS, and the script unpacks it on the
# server and swaps the site in a few milliseconds (server/deploy.php, README "Deployment").
#
# Usage: scripts/zip-deploy.sh <dist folder>
# Environment: FTP_SERVER, FTP_USERNAME, FTP_PASSWORD (FTPS, explicit TLS, the FTP root is the document root),
#              SITE_URL (https://… of the same document root).
#              For tests only: DEPLOY_CA_FILE (an additional CA certificate, certificates are always checked),
#              DEPLOY_CONNECT_TO (curl --connect-to for the HTTPS calls).
# Exit codes:  0  deployed
#              10 not deployed and the site is unchanged – use the hash-based upload instead (fallback)
#              1  failed; the site may be incomplete – run the deployment again (it replaces every entry of the build)
set -euo pipefail

dist=${1:?usage: zip-deploy.sh <dist folder>}
: "${FTP_SERVER:?}" "${FTP_USERNAME:?}" "${FTP_PASSWORD:?}" "${SITE_URL:?}"
[[ $SITE_URL == https://* ]] || { echo "SITE_URL must use https" >&2; exit 1; }
[ -f "$dist/index.html" ] || { echo "$dist/index.html missing" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
started=$(date +%s.%N)

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
chmod 700 "$tmp"

log() { echo "[zip-deploy] $*"; }
seconds_since() { awk -v a="$1" -v b="$(date +%s.%N)" 'BEGIN { printf "%.1f", b - a }'; }
mask() { if [ "${GITHUB_ACTIONS:-}" = true ]; then echo "::add-mask::$1"; fi; }
random_name() { local s; s=$(head -c 2000 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9'); echo "${s:0:$1}"; }

# Secrets never appear on a command line: curl reads the FTP login from a config file.
esc() { local v=${1//\\/\\\\}; echo "${v//\"/\\\"}"; }
printf 'user = "%s:%s"\n' "$(esc "$FTP_USERNAME")" "$(esc "$FTP_PASSWORD")" > "$tmp/ftp.conf"
tls=(--ssl-reqd --proto "=ftp")
https=(--proto "=https")
if [ -n "${DEPLOY_CA_FILE:-}" ]; then tls+=(--cacert "$DEPLOY_CA_FILE"); https+=(--cacert "$DEPLOY_CA_FILE"); fi
if [ -n "${DEPLOY_CONNECT_TO:-}" ]; then https+=(--connect-to "$DEPLOY_CONNECT_TO"); fi
ftp_put() { curl -sS "${tls[@]}" -K "$tmp/ftp.conf" --retry 3 --ftp-create-dirs -T "$1" "ftp://$FTP_SERVER/$2"; }
ftp_quote() { curl -sS "${tls[@]}" -K "$tmp/ftp.conf" -Q "$1" --list-only "ftp://$FTP_SERVER/" -o /dev/null; }

# ---- Package
t=$(date +%s.%N)
node "$here/ftp-state.mjs" "$dist" > "$tmp/.ftp-deploy-sync-state.json"
(cd "$dist" && zip -q -r -X "$tmp/site.zip" . -x '.git*' '*/.git*' 'node_modules/*' '*/node_modules/*' '.ftp-deploy-sync-state.json')
(cd "$tmp" && zip -q -X site.zip .ftp-deploy-sync-state.json)
zip_bytes=$(stat -c %s "$tmp/site.zip")
read -r entries unpacked < <(node -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1])); console.log(s.data.length, s.data.reduce((a, r) => a + (r.size ?? 0), 0))' "$tmp/.ftp-deploy-sync-state.json")
log "ZIP: $((zip_bytes / 1048576)) MiB, $entries entries, $((unpacked / 1048576)) MiB unpacked ($(seconds_since "$t") s)"

# ---- One-time credential: random names and token, only the token's hash goes to the server.
script="$(random_name 48).php"
work=".kasmin-deploy-$(random_name 32)"
token=$(openssl rand -hex 32)
mask "$script"; mask "$work"; mask "$token"
if [ ${#script} -ne 52 ] || [ ${#work} -ne 47 ] || [ ${#token} -ne 64 ]; then echo "random names failed" >&2; exit 1; fi
printf '{"hash":"%s","expires":%d,"script":"%s","zip_bytes":%d,"unpacked_bytes":%d}\n' \
	"$(printf %s "$token" | sha256sum | cut -d' ' -f1)" "$(( $(date +%s) + 1800 ))" "$script" "$zip_bytes" "$unpacked" > "$tmp/credential.json"
printf '%s\n' '# Working folder of a running deployment (server/deploy.php): never served.' \
	'<IfModule mod_authz_core.c>' '    Require all denied' '</IfModule>' \
	'<IfModule !mod_authz_core.c>' '    Order deny,allow' '    Deny from all' '</IfModule>' > "$tmp/deny.htaccess"
sed "s/__KASMIN_DEPLOY_WORK_DIR__/$work/" "$here/../server/deploy.php" > "$tmp/deploy.php"
grep -q "const WORK_DIR = '$work';" "$tmp/deploy.php"

# Removes what this run uploaded, as far as FTP can (the script normally does that itself).
ftp_cleanup() {
	ftp_quote "DELE $script" 2>/dev/null || true
	for f in credential.json site.zip .htaccess state.json lock; do ftp_quote "DELE $work/$f" 2>/dev/null || true; done
	ftp_quote "RMD $work" 2>/dev/null || true
}

# ---- Calls of the script: POST, the token in the body (never in the URL), one token per call.
call() {
	printf 'action=%s&token=%s' "$1" "$token" > "$tmp/body"
	rm -f "$tmp/response"
	local code
	code=$(curl -sS "${https[@]}" --max-time 300 -X POST -H 'Content-Type: application/x-www-form-urlencoded' \
		--data-binary @"$tmp/body" -o "$tmp/response" -w '%{http_code}' "$SITE_URL/$script") || code=000
	rm -f "$tmp/body"
	if ! jq -e . "$tmp/response" >/dev/null 2>&1; then echo '{"ok":false,"error":"no JSON answer"}' > "$tmp/response"; fi
	local next
	next=$(jq -r '.next_token // empty' "$tmp/response")
	if [ -n "$next" ]; then mask "$next"; token=$next; fi
	log "$1 → HTTP $code $(jq -c 'del(.next_token)' "$tmp/response")"
	[ "$code" = 200 ]
}

fallback() { log "$1 – the site is unchanged, use the hash-based upload"; ftp_cleanup; exit 10; }

t=$(date +%s.%N)
if ! { ftp_put "$tmp/deny.htaccess" "$work/.htaccess" && ftp_put "$tmp/credential.json" "$work/credential.json" \
	&& ftp_put "$tmp/deploy.php" "$script"; }; then
	fallback "upload of the deployment script failed"
fi
log "script and credential uploaded ($(seconds_since "$t") s)"

if ! call probe || [ "$(jq -r .ok "$tmp/response")" != true ]; then
	fallback "the server cannot unpack the ZIP"
fi

t=$(date +%s.%N)
if ! ftp_put "$tmp/site.zip" "$work/site.zip"; then
	call abort || true
	fallback "upload of the ZIP failed"
fi
upload_s=$(seconds_since "$t")
log "ZIP uploaded in $upload_s s ($(awk -v b="$zip_bytes" -v s="$upload_s" 'BEGIN { printf "%.1f", b / 1048576 / (s > 0 ? s : 1) }') MiB/s)"

phase=probed
for _ in $(seq 1 200); do
	if call step; then
		phase=$(jq -r .phase "$tmp/response")
		if [ "$(jq -r .done "$tmp/response")" = true ]; then
			log "deployed: $SITE_URL ($(seconds_since "$started") s in total, server: $(jq -c .timings "$tmp/response"))"
			if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
				{
					echo "### ZIP deployment to $SITE_URL"
					echo "| ZIP | entries | upload | server | total |"
					echo "|---|---|---|---|---|"
					echo "| $((zip_bytes / 1048576)) MiB | $entries | $upload_s s | $(jq -r '.timings | to_entries | map("\(.key) \(.value)") | join(", ")' "$tmp/response") | $(seconds_since "$started") s |"
				} >> "$GITHUB_STEP_SUMMARY"
			fi
			exit 0
		fi
		continue
	fi
	site=$(jq -r '.site // empty' "$tmp/response")
	case "$site" in
		previous) fallback "the server refused or could not finish the deployment" ;;
		new) log "the new site is live, but cleaning up failed – the next deployment removes the rest"; ftp_cleanup; exit 0 ;;
		broken) ftp_cleanup; echo "::error::the site could not be put back; run the deployment again" >&2; exit 1 ;;
	esac
	# No answer (network, time limit, a killed PHP process). After the swap: the new site is live.
	if [ "$phase" = clean ]; then log "no answer after the swap – the new site is live"; ftp_cleanup; exit 0; fi
	# The call that got no answer may have died in the middle of the swap (killed, so no shutdown handler ran). One
	# more call puts the previous site back from the script's journal, whatever the token (this one is used up).
	# Afterwards the swap has happened completely or not at all, and the state file on the server describes the files
	# there, so the hash-based upload is safe.
	if [ "$phase" = swap ]; then
		for _ in 1 2 3 4 5 6; do
			if call abort || [ "$(jq -r '.error // empty' "$tmp/response")" != busy ]; then break; fi
			sleep 10 # the call is still running
		done
		case "$(jq -r '.site // empty' "$tmp/response")" in
			broken) ftp_cleanup; echo "::error::the site could not be put back; run the deployment again" >&2; exit 1 ;;
			new) log "the new site is live"; ftp_cleanup; exit 0 ;;
		esac
	fi
	fallback "no valid answer from the server (phase $phase)"
done
ftp_cleanup
fallback "the deployment did not finish"
