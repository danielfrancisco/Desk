#!/usr/bin/env bash
# Backs up everything a Desk deployment can't recreate: the Postgres database
# and the uploaded files volume. Writes ./backups/<timestamp>/{db.dump,uploads.tar}.
#
# Usage:  scripts/backup.sh
# Cron:   0 3 * * *  cd /path/to/desk && scripts/backup.sh >> backups/backup.log 2>&1
#
# Restore with scripts/restore.sh. Copy the backups/ directory somewhere
# off-machine — a backup on the same disk as the database protects nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

STAMP=$(date +%Y%m%d-%H%M%S)
DIR="backups/$STAMP"
mkdir -p "$DIR"

# Database, in pg_dump custom format (compressed, restorable with pg_restore).
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-desk}" -Fc "${POSTGRES_DB:-desk}" > "$DIR/db.dump"

# Uploaded files (course files, branding icons, avatars).
docker compose exec -T server tar -C /data -cf - uploads > "$DIR/uploads.tar"

# Keep the newest 14 backups; prune the rest.
ls -1dt backups/*/ 2>/dev/null | tail -n +15 | xargs -r rm -rf

echo "Backup written to $DIR ($(du -sh "$DIR" | cut -f1))"
