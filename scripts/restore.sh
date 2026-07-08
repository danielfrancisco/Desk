#!/usr/bin/env bash
# Restores a backup made by scripts/backup.sh — REPLACES the current database
# and uploaded files with the backup's contents.
#
# Usage: scripts/restore.sh backups/<timestamp>
set -euo pipefail
cd "$(dirname "$0")/.."

DIR="${1:?Usage: scripts/restore.sh backups/<timestamp>}"
[ -f "$DIR/db.dump" ] || { echo "No db.dump in $DIR" >&2; exit 1; }

echo "This REPLACES the live database and uploads with the contents of $DIR."
read -r -p "Type 'restore' to continue: " CONFIRM
[ "$CONFIRM" = "restore" ] || { echo "Aborted."; exit 1; }

# --clean --if-exists drops and recreates each object before restoring it.
docker compose exec -T db pg_restore \
  -U "${POSTGRES_USER:-desk}" -d "${POSTGRES_DB:-desk}" \
  --clean --if-exists --no-owner < "$DIR/db.dump"

if [ -f "$DIR/uploads.tar" ]; then
  docker compose exec -T server sh -c 'rm -rf /data/uploads && mkdir -p /data/uploads'
  docker compose exec -T server tar -C /data -xf - < "$DIR/uploads.tar"
fi

docker compose restart server
echo "Restored $DIR."
