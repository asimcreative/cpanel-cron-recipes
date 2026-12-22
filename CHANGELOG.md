# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed

- The schedule checker no longer says "0 and 7 both mean Sunday" for a day-of-week step of 7, such as `*/7` or `1-5/7`. Only a 7 used as a day value triggers the note.

## 1.1.0 - 2026-12-21

### Added

- The schedule checker warns when `2>&1` comes before the output redirection (`job.sh 2>&1 > /dev/null`). In that order errors still go to the cron email, not to the file. `docs/troubleshooting.md` explains the order too.

### Fixed

- The schedule checker warned that wget "litters the home directory" for the common combined flags `wget -qO- URL` and `wget -qO /dev/null URL`, and for `--output-document=`. Any `-O` (alone or combined) or `--output-document` writes to one fixed name, so those commands are no longer flagged.
- `wp-cron.sh` with `MULTISITE=1` read the error output of `wp site list` as part of the site list, so a PHP deprecation notice or WP-CLI warning was run as `--url="PHP Deprecated: ..."` and the job failed. Only lines that are URLs are used now, and the messages still reach the log.

## 1.0.1 - 2026-12-16

### Fixed

- `laravel-queue-worker.sh`: the check whether the locked PID is still a queue worker piped `/proc/<pid>/cmdline` into `grep -q`. Under `pipefail`, grep exiting early can make the producer fail with SIGPIPE, so a live worker could look dead and a duplicate worker would start. The command line is now read into a variable and matched in bash.
- `db-backup.sh`: the "Dump completed" footer check uses the same pattern instead of `... | grep -q`.

### Added

- A test that fails if any script ends a pipeline in `grep -q`.

### Changed

- README: "the versions that hold up in production" is replaced by what the recipes avoid and how they are tested, with the advice to run a recipe by hand once before adding the cron line. The static "tests" badge is removed; `npm test` is documented in the README.

## 1.0.0 - 2026-12-16

First public release.

### Added

- `laravel-schedule.sh`: Laravel scheduler for cron with PHP binary detection, runs from the app folder, optional lock, `QUIET=1`.
- `laravel-queue-worker.sh`: Laravel queue workers without Supervisor, using lock folders with PID and process checks, `WORKERS` slots, `keepalive` (`--max-time`) and `drain` (`--stop-when-empty`) modes.
- `wp-cron.sh`: WordPress real cron through WP-CLI, `php wp-cron.php` or HTTP, multisite support and a `--check` for `DISABLE_WP_CRON`.
- `db-backup.sh`: mysqldump backups with credentials in `~/.my.cnf`, verified gzip files and footer, rotation by count (`KEEP`) and age (`KEEP_DAYS`).
- `log-cleanup.sh`: deletes old logs and trims oversized live logs such as cPanel's `error_log` in place, with `DRY_RUN=1`.
- `cache-warmer.sh`: warms the page cache from a sitemap, sitemap index or gzipped sitemap, with delay, limits and failure reporting.
- `ssl-expiry-check.sh`: certificate expiry alerts that print only when something needs attention, so cron emails act as alerts.
- Cron expression explainer page: plain English descriptions, per-field breakdown, next run times in local time or UTC, 12/24 hour clock, checks for common crontab mistakes, cPanel presets and shareable links.
- Parser, scheduler, describer and checker as plain ES modules in `js/lib/`.
- Guides for cPanel cron setup and troubleshooting.
- Tests for the explainer logic and for every script, using stub binaries and local HTTP/TLS servers.
