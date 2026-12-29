# Cloudinary retirement (staged, no live link changes)

Prerequisite: PR 225 local backup, run successfully on Ubuntu with a read-only
database credential. Review its failure report first. This tool deliberately
does not fetch Cloudinary again or write to the database.

1. Set PHOTO_BACKUP_DIR to the verified backup directory.
2. Audit the snapshot: npx tsx scripts/stage-cloudinary-retirement.ts
3. Review the report. Missing originals must be recovered from authorized
   supplier sources or verified historical backups, not replaced with guesses.
4. With explicit approval of the Blob storage cost and target, set
   PHOTO_MIGRATION_BLOB_HOST to the existing store's public Blob hostname
   (no scheme), and BLOB_READ_WRITE_TOKEN locally via a secure environment
   file. Do not commit or share the secret.
5. Run npx tsx scripts/stage-cloudinary-retirement.ts --stage.
   It checks local SHA256 and image metadata, stages immutable content-addressed
   objects, and reads each target back to verify identical bytes. Existing
   matching objects are reused; conflicting bytes cause a failure. No deletes.
6. Review the report before any database update. A separate transactional
   reconciliation step must check that product/gallery/variant references
   still match the source URLs and handle unique gallery collisions.
   Preserve provenance and original URLs in the migration log. Do not turn
   off Cloudinary until all remaining dependencies (including blog/settings,
   proposals, originals, and older orders) have been audited.

The first audit is free of Blob writes. Stage mode writes public image
copies and may incur storage and transfer charges. Neither mode changes the
live catalog. This is not automatic restoration or a complete retirement.
