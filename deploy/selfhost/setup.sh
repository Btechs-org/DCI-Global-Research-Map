#!/usr/bin/env bash
#
# Install, or update, the map's backend on one Linux VM.
#
#   cp dci.env.example dci.env     # then fill it in
#   bash setup.sh                  # first install, and after any change to dci.env
#   SLIM=1 bash setup.sh           # same, with the unused Supabase services off
#
# Safe to run again: Supabase is installed on the first run only, nothing
# generated is regenerated, and the database's data is never touched.
#
# Needs Ubuntu, Debian or a RHEL-family system, a user who can sudo, and
# this repository cloned on the VM.

set -euo pipefail

# Written against this release. Move it with Supabase's update.sh, not by editing this line alone.
SUPABASE_REF="self-hosted/v0.8.6"
INSTALL_DIR="${INSTALL_DIR:-/opt/dci}"

HERE=$(cd "$(dirname "$0")" && pwd)
REPO_DIR=$(cd "$HERE/../.." && pwd)
PROJECT="$INSTALL_DIR/supabase"
ENV_FILE="$PROJECT/.env"

log() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

if [ "$(id -u)" = "0" ]; then SUDO=""; else SUDO="sudo"; fi

# ---- 1. settings

[ -f "$HERE/dci.env" ] || die "dci.env not found. Run: cp '$HERE/dci.env.example' '$HERE/dci.env' and fill it in."

set -a
# shellcheck disable=SC1091
. "$HERE/dci.env"
set +a

: "${API_DOMAIN:?API_DOMAIN is empty in dci.env}"
: "${SITE_URL:?SITE_URL is empty in dci.env}"
: "${MAIL_FROM_ADDRESS:?MAIL_FROM_ADDRESS is empty in dci.env}"
MAIL_FROM_NAME="${MAIL_FROM_NAME:-DCI Global Research Map}"
RESEND_API_KEY="${RESEND_API_KEY:-}"
GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}"
GOOGLE_SECRET="${GOOGLE_SECRET:-}"
TURNSTILE_SECRET_KEY="${TURNSTILE_SECRET_KEY:-}"
AUTH_CAPTCHA_ENABLED="${AUTH_CAPTCHA_ENABLED:-false}"

[[ "$API_DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$ ]] \
  || die "API_DOMAIN must be a bare hostname such as api.map.example.edu (got: $API_DOMAIN)"
[[ "$SITE_URL" =~ ^https://[^/[:space:]]+$ ]] \
  || die "SITE_URL must look like https://map.example.edu with no trailing slash (got: $SITE_URL)"
[[ "$MAIL_FROM_ADDRESS" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]] \
  || die "MAIL_FROM_ADDRESS must be an email address (got: $MAIL_FROM_ADDRESS)"
case "$API_DOMAIN$SITE_URL$MAIL_FROM_ADDRESS" in
  *example.edu*) die "dci.env still holds the example.edu placeholders." ;;
esac
case "$AUTH_CAPTCHA_ENABLED" in true|false) ;; *) die "AUTH_CAPTCHA_ENABLED must be true or false" ;; esac
if [ "$AUTH_CAPTCHA_ENABLED" = true ] && [ -z "$TURNSTILE_SECRET_KEY" ]; then
  die "AUTH_CAPTCHA_ENABLED is true but TURNSTILE_SECRET_KEY is empty: nobody could sign in."
fi

[ -n "$RESEND_API_KEY" ]       || echo "NOTE: RESEND_API_KEY is empty. No email will be sent: no sign-up confirmations, no password resets, no notifications."
[ -n "$GOOGLE_CLIENT_ID" ]     || echo "NOTE: GOOGLE_CLIENT_ID is empty. Google sign-in stays off."
[ -n "$TURNSTILE_SECRET_KEY" ] || echo "NOTE: TURNSTILE_SECRET_KEY is empty. The API refuses public submissions without it."

# ---- 2. Supabase, first run only

FIRST_RUN=0
if [ ! -f "$ENV_FILE" ]; then
  FIRST_RUN=1
  log "Installing Docker and self-hosted Supabase ($SUPABASE_REF) in $PROJECT"
  $SUDO mkdir -p "$INSTALL_DIR"
  $SUDO chown "$(id -un)" "$INSTALL_DIR"

  # Their setup script, from the same pinned release as the files it installs.
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git clone --quiet --depth 1 --filter=blob:none --no-checkout \
      --branch "$SUPABASE_REF" https://github.com/supabase/supabase "$tmp/supabase"
  git -C "$tmp/supabase" sparse-checkout set docker
  git -C "$tmp/supabase" checkout --quiet

  # It prints every key it generates: send that to a private file, not the terminal.
  SETUP_LOG="$INSTALL_DIR/supabase-setup.log"
  ( umask 077 && cd "$INSTALL_DIR" \
      && sh "$tmp/supabase/docker/setup.sh" --ref "$SUPABASE_REF" --project-dir supabase --yes > "$SETUP_LOG" 2>&1 ) \
    || die "Supabase's setup failed. Its output is in $SETUP_LOG (which may contain generated keys: do not paste it anywhere public)."
  [ -f "$ENV_FILE" ] || die "Supabase's setup finished without creating $ENV_FILE. See $SETUP_LOG."
fi
chmod 600 "$ENV_FILE"

# A user just added to the docker group cannot use it until the next login.
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"

# ---- 3. the map's settings

# put KEY VALUE [quote]: replace KEY in the project's .env. `quote` wraps
# the value in single quotes so docker compose does not expand a `$` in a
# secret. Keys that Supabase's own scripts read back stay unquoted.
put() {
  local key=$1 value=$2 tmp
  case "$value" in
    *"'"*|*$'\n'*) die "$key must not contain a single quote or a line break" ;;
  esac
  tmp=$(mktemp)
  grep -v "^${key}=" "$ENV_FILE" > "$tmp" || true
  if [ "${3:-}" = quote ]; then
    printf "%s='%s'\n" "$key" "$value" >> "$tmp"
  else
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
  fi
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

log "Writing the map's settings into $ENV_FILE"

if [ "$FIRST_RUN" = 1 ]; then
  # Part of the database user name (postgres.dci). Supavisor records it on
  # first start, so it is set once.
  put POOLER_TENANT_ID dci
fi

put SUPABASE_PUBLIC_URL "https://$API_DOMAIN"
put API_EXTERNAL_URL    "https://$API_DOMAIN/auth/v1"
put PROXY_DOMAIN        "$API_DOMAIN"
put SITE_URL            "$SITE_URL"
put ADDITIONAL_REDIRECT_URLS "$SITE_URL/**"

# The template ships with phone sign-up on and auto-confirmed, which lets
# anyone create an account with a made-up number.
put ENABLE_PHONE_SIGNUP false
put ENABLE_PHONE_AUTOCONFIRM false

put SMTP_HOST smtp.resend.com
put SMTP_PORT 587
put SMTP_USER resend
put SMTP_PASS         "$RESEND_API_KEY" quote
put SMTP_ADMIN_EMAIL  "$MAIL_FROM_ADDRESS"
put SMTP_SENDER_NAME  "$MAIL_FROM_NAME" quote

put RESEND_API_KEY "$RESEND_API_KEY" quote
put RESEND_FROM    "$MAIL_FROM_NAME <$MAIL_FROM_ADDRESS>" quote

if [ -n "$GOOGLE_CLIENT_ID" ] && [ -n "$GOOGLE_SECRET" ]; then
  put GOOGLE_ENABLED true
else
  put GOOGLE_ENABLED false
fi
put GOOGLE_CLIENT_ID "$GOOGLE_CLIENT_ID" quote
put GOOGLE_SECRET    "$GOOGLE_SECRET" quote

put TURNSTILE_SECRET_KEY "$TURNSTILE_SECRET_KEY" quote
put AUTH_CAPTCHA_ENABLED "$AUTH_CAPTCHA_ENABLED"

put DCI_REPO_DIR "$REPO_DIR" quote

# Generated once; the notification timer reads it inside the API's container.
grep -q "^CRON_SECRET=." "$ENV_FILE" || put CRON_SECRET "$(openssl rand -hex 32)"

# ---- 4. the map's containers

log "Adding the map's containers"
mkdir -p "$PROJECT/volumes/proxy/dci"
PROXY_CHANGED=0
cmp -s "$HERE/Caddyfile" "$PROJECT/volumes/proxy/dci/Caddyfile" || PROXY_CHANGED=1
cp "$HERE/Caddyfile" "$PROJECT/volumes/proxy/dci/Caddyfile"
cp "$HERE/docker-compose.dci.yml" "$HERE/docker-compose.dci-slim.yml" "$PROJECT/"

cd "$PROJECT"
sh run.sh config add dci >/dev/null
if [ "${SLIM:-0}" = 1 ]; then
  sh run.sh config add dci-slim >/dev/null
  # Compose only declines to start these; stop any already running.
  $DOCKER compose --profile unused rm --stop --force realtime storage imgproxy functions >/dev/null 2>&1 || true
else
  sh run.sh config remove dci-slim >/dev/null
fi
sh run.sh config

log "Building the API image and starting everything (the first start takes several minutes)"
$DOCKER compose up --detach --build --wait
if [ "$PROXY_CHANGED" = 1 ] && [ "$FIRST_RUN" = 0 ]; then
  # Caddy reads its config at start; a changed file needs a restart.
  $DOCKER compose restart caddy
fi

# ---- 5. timers

log "Installing the nightly backup and the notification timer"
$SUDO tee /etc/cron.d/dci-backend >/dev/null <<EOF
# Installed by $HERE/setup.sh. Edit there, not here.
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
17 3 * * * root PROJECT='$PROJECT' BACKUP_DIR='$INSTALL_DIR/backups' bash '$HERE/backup.sh' >> /var/log/dci-backup.log 2>&1
*/10 * * * * root bash '$HERE/drain-notifications.sh' >/dev/null 2>&1
EOF
$SUDO chmod 644 /etc/cron.d/dci-backend

cat <<EOF

Backend is up.

  Public address   https://$API_DOMAIN   (only /api, /auth/v1 and /rest/v1 answer)
  Check it         curl -s -o /dev/null -w '%{http_code}\n' https://$API_DOMAIN/auth/v1/health
                   (200 or 401 both mean it is reachable; 401 is the gateway asking for a key)
  Website needs    SUPABASE URL  https://$API_DOMAIN
                   ANON KEY      cd $PROJECT && sh run.sh secrets
  Dashboard        ssh -L 8000:localhost:8000 <this VM>, then http://localhost:8000
                   user and password: sh run.sh secrets
  Backups          $INSTALL_DIR/backups, nightly at 03:17 (server time)

Next: deploy/selfhost/README.md, "Moving the data".
EOF
