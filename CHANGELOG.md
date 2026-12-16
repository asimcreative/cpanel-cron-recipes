# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## 1.0.0 - 2026-12-16

First public release.

### Added

- `laravel-schedule.sh`: Laravel scheduler for cron with PHP binary
  detection, runs from the app folder, optional lock, `QUIET=1`.
- `laravel-queue-worker.sh`: Laravel queue workers without Supervisor,
  using lock folders with PID and process checks, `WORKERS` slots,
  `keepalive` (`--max-time`) and `drain` (`--stop-when-empty`) modes.
- `wp-cron.sh`: WordPress real cron through WP-CLI, `php wp-cron.php` or
  HTTP, multisite support and a `--check` for `DISABLE_WP_CRON`.
- `db-backup.sh`: mysqldump backups with credentials in `~/.my.cnf`,
  verified gzip files and footer, rotation by count (`KEEP`) and age
  (`KEEP_DAYS`).
- `log-cleanup.sh`: deletes old logs and trims oversized live logs such as
  cPanel's `error_log` in place, with `DRY_RUN=1`.
- `cache-warmer.sh`: warms the page cache from a sitemap, sitemap index or
  gzipped sitemap, with delay, limits and failure reporting.
- `ssl-expiry-check.sh`: certificate expiry alerts that print only when
  something needs attention, so cron emails act as alerts.
- Cron expression explainer page: plain English descriptions, per-field
  breakdown, next run times in local time or UTC, 12/24 hour clock, checks
  for common crontab mistakes, cPanel presets and shareable links.
- Parser, scheduler, describer and checker as plain ES modules in `js/lib/`.
- Guides for cPanel cron setup and troubleshooting.
- Tests for the explainer logic and for every script, using stub binaries
  and local HTTP/TLS servers.
