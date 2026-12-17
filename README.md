# cPanel Cron Recipes: cron jobs for shared hosting, plus a cron expression explainer

cPanel Cron Recipes is a free, open-source set of ready-to-use cron job scripts for cPanel and shared hosting, plus an online cron expression explainer that turns any crontab line into plain English with the next run times. The scripts run the Laravel scheduler and queue worker without Supervisor, WordPress real cron, MySQL backups with rotation, log cleanup, cache warming and SSL expiry alerts. Built by [Muhammad Asim Saleem](https://www.asimsaleem.dev).

**Live demo: [asimcreative.github.io/cpanel-cron-recipes](https://asimcreative.github.io/cpanel-cron-recipes/)** · Get the scripts: `git clone https://github.com/asimcreative/cpanel-cron-recipes.git`

[![Live demo](https://img.shields.io/badge/demo-cron%20explainer-ff6c2c)](https://asimcreative.github.io/cpanel-cron-recipes/) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Bash 4+](https://img.shields.io/badge/bash-4%2B-4EAA25?logo=gnubash&logoColor=white)
![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen)
[![CI](https://github.com/asimcreative/cpanel-cron-recipes/actions/workflows/ci.yml/badge.svg)](https://github.com/asimcreative/cpanel-cron-recipes/actions/workflows/ci.yml)

[![Cron expression explainer showing a cron line in plain English, its five fields and the next run times](docs/screenshot.png)](https://asimcreative.github.io/cpanel-cron-recipes/)

## Sample output

What the explainer says for a few expressions (output of `describe()` from `js/lib/describe.js`; the notes in brackets summarise the warnings the page's Checks panel shows for them):

```text
*/5 * * * *          Every 5 minutes
0 2 * * *            At 02:00, every day
30 9 * * 1-5         At 09:30, Monday through Friday
0 0 1 * 1            At 00:00, on day 1 of the month, and also on Monday   (warning: OR, not AND)
* 2 * * *            Every minute, between 02:00 and 02:59                (warning: 60 runs, not 1)
```

## Why

Shared hosting gives you cPanel's Cron Jobs page and nothing else: no Supervisor, no systemd, no root. The usual one-liners copied from Stack Overflow half work. The queue worker piles up a new process every minute, `wget` fills your home folder with `wp-cron.php.1`, `.2`, `.3`, a `%` in `date +%F` silently cuts the command, and backups overwrite the last good copy when a dump fails. These recipes avoid those traps, each one a single file you upload and point cron at. They are tested with stubbed commands and local test servers (see the tests folder), not on every hosting provider, so run a recipe once by hand on your account before you add the cron line.

## Recipes

| Script | Schedule | What it does |
| --- | --- | --- |
| [laravel-schedule.sh](scripts/laravel-schedule.sh) | `* * * * *` | `php artisan schedule:run` with the right PHP binary, from the app folder, optional lock |
| [laravel-queue-worker.sh](scripts/laravel-queue-worker.sh) | `* * * * *` | Laravel queue worker **without Supervisor**: keeps 1 (or `WORKERS`) `queue:work` alive with lock files, replaces dead workers within a minute |
| [wp-cron.sh](scripts/wp-cron.sh) | `*/5 * * * *` | WordPress real cron with WP-CLI, PHP or HTTP, multisite aware, `--check` for `DISABLE_WP_CRON` |
| [db-backup.sh](scripts/db-backup.sh) | `30 2 * * *` | MySQL / MariaDB backups with `mysqldump`, verified gzip files, rotation by count and age |
| [log-cleanup.sh](scripts/log-cleanup.sh) | `0 4 * * *` | Deletes old logs and trims giant `error_log` files in place |
| [cache-warmer.sh](scripts/cache-warmer.sh) | `15 */6 * * *` | Visits every URL in your sitemap (index and `.gz` supported) so the page cache is warm |
| [ssl-expiry-check.sh](scripts/ssl-expiry-check.sh) | `0 8 * * *` | Silent while certificates are fine; cron emails you when one is about to expire |

Every script:

- is **self-contained**: one file, Bash 4+, no dependencies beyond what a cPanel server already has (`curl`, `gzip`, `openssl`, `mysqldump`);
- uses **lock folders** (`mkdir`, atomic everywhere, unlike `flock` which is not always installed) with PID checks, so a run killed by the host never blocks the next one;
- **prints timestamps**, exits non-zero on failure, and has a `QUIET=1` mode so cron only emails you when something is wrong;
- takes its settings from **environment variables** documented at the top of the file.

## Quick start

1. Upload the scripts you need to `/home/USER/cron/` and create `/home/USER/logs/` (or use Terminal, see [the setup guide](docs/cpanel-cron-setup.md)).
2. In **cPanel > Cron Jobs**, add the line from the table. For example, the Laravel scheduler and a queue worker:

   ```text
   * * * * * /bin/bash /home/USER/cron/laravel-schedule.sh /home/USER/laravel-app >> /home/USER/logs/schedule.log 2>&1
   * * * * * /bin/bash /home/USER/cron/laravel-queue-worker.sh /home/USER/laravel-app >> /home/USER/logs/queue.log 2>&1
   ```

3. Wait a minute and read the log.

## Laravel queue worker without Supervisor

Laravel's docs say to use Supervisor, which shared hosting does not have. The common workaround, `* * * * * php artisan queue:work`, starts a new worker every minute that never exits. Within an hour you hit the process limit and the account is suspended.

`laravel-queue-worker.sh` runs every minute and:

1. looks at the lock in `~/.cron-locks/`; if its worker is alive (PID check, and on Linux a check that the process really is `queue:work`), it exits silently;
2. otherwise it `exec`s into `php artisan queue:work --max-time=3300`, so the lock holds the worker's own PID;
3. the worker exits after about 55 minutes (fresh memory, fresh code) or after `php artisan queue:restart`, and the next cron minute starts a new one.

```text
# Two workers for the high and default queues, database driver
WORKERS=2 QUEUE=high,default CONNECTION=database /bin/bash /home/USER/cron/laravel-queue-worker.sh /home/USER/laravel-app >> /home/USER/logs/queue.log 2>&1

# Low traffic: process what is waiting, then exit (uses less memory)
MODE=drain /bin/bash /home/USER/cron/laravel-queue-worker.sh /home/USER/laravel-app >> /home/USER/logs/queue.log 2>&1
```

## WordPress real cron

```php
// wp-config.php
define('DISABLE_WP_CRON', true);
```

```text
*/5 * * * * /bin/bash /home/USER/cron/wp-cron.sh /home/USER/public_html >> /home/USER/logs/wp-cron.log 2>&1
```

It uses WP-CLI when available (`wp cron event run --due-now`, every site with `MULTISITE=1`), falls back to `php wp-cron.php`, or calls `https://example.com/wp-cron.php?doing_wp_cron` over HTTP when you pass a URL.

## MySQL backups with rotation

```ini
# /home/USER/.my.cnf  (chmod 600) - keeps the password out of the cron line
[client]
user=USER_dbuser
password="your password"
```

```text
30 2 * * * KEEP=14 /bin/bash /home/USER/cron/db-backup.sh USER_shop USER_blog >> /home/USER/logs/db-backup.log 2>&1
```

Writes `~/backups/mysql/<db>/<db>-YYYYMMDD-HHMMSS.sql.gz` with `--single-transaction --routines --triggers --no-tablespaces`, checks the gzip and the `-- Dump completed` footer, and only then rotates. A failed dump never deletes the older good backups.

## Cron expression explainer

The [live page](https://asimcreative.github.io/cpanel-cron-recipes/) runs entirely in your browser:

- paste an expression or a **whole crontab line**; the command is shown too;
- plain English description, cPanel's five fields explained one by one;
- the **next 8 run times** in your time zone or UTC, 24 or 12 hour clock;
- **checks** for real mistakes: `*` in the minute field, day of month plus day of week (OR), days that do not exist, unescaped `%`, plain `php`, missing output redirect, `queue:work` that never exits, `wget` litter, 6-field Quartz expressions and `?`/`L`/`W`/`#`;
- cPanel's "Common Settings" as one-click presets and a shareable link.

The logic is plain ES modules in [`js/lib/`](js/lib) and can be used on its own:

```js
import { describe } from './js/lib/describe.js';
import { nextRuns } from './js/lib/schedule.js';
import { lint } from './js/lib/lint.js';

describe('30 9 * * 1-5');                 // "At 09:30, Monday through Friday"
nextRuns('0 0 29 2 *', { count: 2, utc: true }); // the next two 29 Februaries
lint('* 2 * * *');                         // [{ level: 'warning', code: 'every-minute-in-hour', ... }]
```

It follows Vixie cron and cronie, which cPanel servers use: `0` and `7` are Sunday, names like `JAN` and `MON-FRI`, `a/n` steps, the `@daily` style macros, and the rule that day of month and day of week are combined with OR when both are restricted.

## Guides

- [Setting up cron jobs in cPanel](docs/cpanel-cron-setup.md): uploading, cron email, PHP paths, settings in the cron line, server time zone, limits.
- [Cron job troubleshooting](docs/troubleshooting.md): works in Terminal but not in cron, `%`, CRLF, wrong times, Laravel and WordPress specifics.

## FAQ

### Is it free?

Yes. The scripts, guides and the explainer are open source under the MIT licence. The explainer runs entirely in your browser and sends nothing anywhere.

### Does this need root or SSH?

No. Everything works from cPanel's File Manager and Cron Jobs pages. Terminal just makes uploading faster.

### My host only allows cron every 5 minutes. Can I use the Laravel scheduler?

Yes. Run `laravel-schedule.sh` with `*/5 * * * *` and schedule your tasks on 5 minute boundaries (`everyFiveMinutes()`, `dailyAt('02:05')`).

### Should I turn on `LOCK=1` for the scheduler?

Only if runs pile up and hit your process limit. Laravel already stops a task from overlapping itself with `->withoutOverlapping()`, and skipping a whole minute can skip a task that was due in it.

### Where do the lock files go?

`~/.cron-locks/`, one folder per job. Change it with `LOCK_DIR`.

### Will it work on a VPS, DirectAdmin or Plesk?

Yes. The scripts are plain Bash for any Linux server; only the guides talk about cPanel's screens.

### Windows line endings broke the script. How do I fix it?

Run `sed -i 's/\r$//' ~/cron/*.sh`. Download the raw files from GitHub to avoid it.

## Development

```bash
npm test          # node --test: explainer logic and every script
npx serve .       # the explainer page at http://localhost:3000
```

The script tests run each script with Bash against stub `php`, `wp` and `mysqldump` programs, temporary folders, and HTTP/TLS servers on `127.0.0.1`. They never touch your home folder or the internet. On Windows they use Git Bash.

```text
index.html, css/, js/main.js   the explainer page
js/lib/                        parse, schedule, describe, lint (no DOM)
js/recipes.js                  the recipe cards
scripts/                       the cron scripts
docs/                          guides
tests/                         node:test suites
```

## License

[MIT](LICENSE) © 2026 Muhammad Asim Saleem.

Built by [Asim Saleem](https://www.asimsaleem.dev), a Laravel and PHP developer in Karachi who has set up more cron jobs on shared hosting than he would like to admit.
