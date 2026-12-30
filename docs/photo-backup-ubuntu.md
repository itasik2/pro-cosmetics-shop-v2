# Local photo backup (Ubuntu)

The backup runs on the owner's computer, not on Vercel. It reads the current
product catalog, primary/gallery/variant images and SKU mapping using a
dedicated read-only PostgreSQL role with SELECT on Product and ProductImage.
Do not use the production owner credential. Configure this role with an
administrator and keep its connection string outside Git. No customer/order
data is queried. Use the existing repository checkout with dependencies
installed (npm ci, compatible Node version).

1. Create ~/.config/procosmetics/photo-backup.env with permissions 0600:
```
DATABASE_URL=YOUR_READ_ONLY_CONNECTION_URL
PHOTO_BACKUP_DIR=/home/YOUR_USER/backups/procosmetics/photos
# Optional: an already-mounted external disk, not just a directory.
PHOTO_BACKUP_EXTERNAL_MOUNT=/media/YOUR_USER/YOUR_DISK
```
2. Create ~/.config/systemd/user/procosmetics-photo-backup.service:
```ini
[Unit]
Description=ProCosmetics catalog photo backup

[Service]
Type=oneshot
EnvironmentFile=%h/.config/procosmetics/photo-backup.env
WorkingDirectory=%h/pro-cosmetics-shop-v2
ExecStart=/bin/bash %h/pro-cosmetics-shop-v2/scripts/photo-backup-local.sh
```
Change repository path if needed. Ensure node and rsync are installed and
available in the service PATH (adjust for nvm installs).
3. Create ~/.config/systemd/user/procosmetics-photo-backup.timer:
```ini
[Unit]
Description=Daily ProCosmetics photo backup

[Timer]
OnStartupSec=3min
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
```
4. Run systemctl --user daemon-reload; systemctl --user enable --now
procosmetics-photo-backup.timer. For a first test run
systemctl --user start procosmetics-photo-backup.service.
Inspect journalctl --user -u procosmetics-photo-backup.service -n 50.
This runs after login and daily while the user manager is active; no always-on
server required. No deletion or remote upload is performed.

Files: objects/<sha256>, dated snapshots and latest.json with mapping from
product/variant/SKU to URL and object hash. Identical bytes are stored once.
A verified prior copy is reused for HTTP 304. Servers without ETag or
Last-Modified may resend bytes; hashes avoid duplicate local storage.
A failed URL is reported; any verified previous copy remains available.
Exit 2 denotes incomplete source downloads; exit 3 indicates an absent
configured external disk if there were no download failures. Never treat a
partial snapshot as a complete backup. Historical snapshots/objects are kept;
monitor disk capacity. External copy uses rsync without deletion, only when
the configured mount is present. Disconnect that disk when not backing up.

Restore is manual for now: choose a dated snapshot, verify SHA256 and size
of each object, upload the bytes to the chosen storage, and reconcile
references by product ID, variant ID and image URL after backing up the
database. Do not replace live links before validating uploads. This protects
catalog photos, not database contents, unused Blob objects or original
supplier files not referenced by products. The first real backup must run
on the owner's Ubuntu machine. A read-only database credential must be
provisioned locally before running it.
