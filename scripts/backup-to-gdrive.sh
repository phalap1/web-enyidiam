#!/usr/bin/env bash
# Syncs approved Supabase tributes JSON + private images locally, then mirrors
# them to a Google Drive folder using rclone (free, open-source, lightweight).
#
# One-time setup:
#   1. Install rclone: https://rclone.org/install/ (or `sudo apt install rclone`)
#   2. Configure Google Drive remote: `rclone config` -> name it `gdrive`
#   3. Set RCLONE_REMOTE in .env (default: gdrive:Enyidia-Memorial-Backup)
#   4. Run: ./scripts/backup-to-gdrive.sh  (or DRY_RUN=1 ./scripts/backup-to-gdrive.sh)

set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

REMOTE="${RCLONE_REMOTE:-gdrive:Enyidia-Memorial-Backup}"
FLAGS=(--transfers 4 --checkers 4 --fast-list)
if [ "${DRY_RUN:-0}" = "1" ]; then
  FLAGS+=(--dry-run)
fi

if ! command -v rclone >/dev/null 2>&1; then
  echo "rclone is not installed. Install it first (e.g. apt install rclone) and run 'rclone config'." >&2
  exit 1
fi

echo "==> Exporting approved tributes JSON and private images from Supabase..."
node scripts/sync-tributes.mjs

echo "==> Copying records/tributes-export.json to $REMOTE/json/"
rclone copyto records/tributes-export.json "$REMOTE/json/tributes-export.json" "${FLAGS[@]}"

STAMP="$(date -u +%Y-%m-%d)"
rclone copyto records/tributes-export.json "$REMOTE/json/snapshots/tributes-$STAMP.json" "${FLAGS[@]}"

if [ -d backups/tribute-media ]; then
  echo "==> Syncing private media backup to $REMOTE/tribute-media/"
  rclone copy backups/tribute-media "$REMOTE/tribute-media" "${FLAGS[@]}"
fi

echo "Done. Backup retained at $REMOTE"
