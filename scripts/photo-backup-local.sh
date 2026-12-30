#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${PHOTO_BACKUP_DIR:?Set PHOTO_BACKUP_DIR}"
: "${DATABASE_URL:?Set read-only DATABASE_URL}"
cd "$(dirname "$0")/.."
mkdir -p "$PHOTO_BACKUP_DIR"
exec 9>"$PHOTO_BACKUP_DIR/.backup.lock"
flock -n 9 || exit 0
status=0
./node_modules/.bin/tsx scripts/backup-product-photos.ts || status=$?
# Replicate even partial snapshots; never delete historical objects.
if [[ -n "${PHOTO_BACKUP_EXTERNAL_MOUNT:-}" ]]; then
 if mountpoint -q "$PHOTO_BACKUP_EXTERNAL_MOUNT"; then
  destination="$PHOTO_BACKUP_EXTERNAL_MOUNT/procosmetics-photos"
  mkdir -p "$destination"
  rsync -a --exclude=.backup.lock --exclude='*.tmp' "$PHOTO_BACKUP_DIR/" "$destination/"
 else
  echo "External backup disk not mounted; local backup retained" >&2
  [[ "$status" -ne 0 ]] || status=3
 fi
fi
exit "$status"
