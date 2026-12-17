#!/usr/bin/env bash
#
# Back up the map's database. Run nightly by /etc/cron.d/dci-backend, or by
# hand as root before anything risky:
#
#   sudo bash backup.sh
#
# Each backup is a folder of three files that together restore the backend
# (README.md, "Restoring"):
#   db-data.tar.gz     Postgres's whole data directory
#   db-config.tar.gz   the key that decrypts the secrets stored in the database
#   env                the Supabase project's .env (every password and key)
# Keep copies off the VM, somewhere private.
#
# THE DATABASE IS STOPPED WHILE ITS FILES ARE COPIED, a few seconds at this
# size: a copy of a running database's files cannot be trusted. The website
# shows errors during the pause and recovers by itself.

set -euo pipefail

PROJECT="${PROJECT:-/opt/dci/supabase}"
BACKUP_DIR="${BACKUP_DIR:-/opt/dci/backups}"
KEEP="${KEEP:-14}"

[ -f "$PROJECT/docker-compose.yml" ] || { echo "No Supabase project at $PROJECT" >&2; exit 1; }

# Written as .partial and renamed when complete, so a failed backup is never kept or counted.
stamp=$(date -u +%Y%m%dT%H%M%SZ)
final="$BACKUP_DIR/$stamp"
out="$final.partial"
mkdir -p "$BACKUP_DIR"
rm -rf "$BACKUP_DIR"/*.partial
mkdir "$out"
chmod 700 "$BACKUP_DIR" "$out"

cd "$PROJECT"

# Whatever happens below, the database is started again.
start_db() { docker compose start db >/dev/null; }
trap start_db EXIT

docker compose stop db >/dev/null
tar -C volumes/db -czf "$out/db-data.tar.gz" data
docker cp supabase-db:/etc/postgresql-custom - | gzip > "$out/db-config.tar.gz"

trap - EXIT
start_db

cp .env "$out/env"
chmod 600 "$out"/*

size=$(stat -c %s "$out/db-data.tar.gz")
if [ "$size" -lt 1000000 ]; then
  echo "$(date -u +%FT%TZ) WARNING: $out/db-data.tar.gz is only $size bytes" >&2
  exit 1
fi

mv "$out" "$final"

# Keep the newest $KEEP. Folder names sort by date.
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | head -n -"$KEEP" | xargs -r rm -rf

echo "$(date -u +%FT%TZ) backup $final ($((size / 1024 / 1024)) MB)"
