# Cron job troubleshooting

The cron job "does not run"? Work down this list. Nine times out of ten it does run, and fails for one of these reasons.

## It works in Terminal but not in cron

cron starts jobs with a tiny environment: `PATH=/usr/bin:/bin`, your home folder as the current folder, no `.bashrc`, and `sh` rather than `bash`.

- Use full paths for everything: `/usr/local/bin/php`, not `php`; `/home/USER/app/artisan`, not `artisan`.
- `cd` into the project first: `cd /home/USER/app && ...`. The scripts in this repo do that for you.
- Start scripts with `/bin/bash script.sh` so they run in bash even if the file lost its executable bit or has a Windows line ending problem.

## The command is cut short at a `%`

In a crontab, `%` means "new line" and everything after it is sent to the command as input. `date +%F` breaks the job. Escape it as `\%` (`date +\%F`) or move the command into a script, where `%` is fine.

## "bad interpreter" or `$'\r': command not found`

The script was saved with Windows line endings (CRLF). Convert it:

```bash
sed -i 's/\r$//' ~/cron/*.sh
```

This repo's `.gitattributes` keeps `.sh` files LF on checkout.

## It runs at the wrong time

- The server is in another time zone. Run `date` in Terminal.
- Day of month and day of week are both set. `0 9 1 * 1` runs on the 1st **and** on every Monday. The explainer warns about this.
- `* 2 * * *` runs every minute from 02:00 to 02:59, sixty times. You wanted `0 2 * * *`.

## It never runs

- `0 0 30 2 *` (30 February) and `0 0 31 4 *` (31 April) never happen. cron does not move the job to the last day of the month.
- The host does not allow the interval you chose. Check the plan limits.

## Too many emails

Every line a job prints is emailed. Redirect output to a log file:

```text
... >> /home/USER/logs/job.log 2>&1
```

or throw it away with `>/dev/null 2>&1`. Note that `>/dev/null` alone still emails errors, because errors go to stderr (`2>`). The order matters: `2>&1 >/dev/null` also still emails errors, because `2>&1` copies where output goes at that moment, which is the email. Put `2>&1` last.

## wget leaves files like `wp-cron.php.1` in your home folder

wget saves every response to a file. Use `wget -q -O /dev/null URL` or `curl -fsS -o /dev/null URL`, or the [wp-cron.sh](../scripts/wp-cron.sh) script.

## Laravel

- **Scheduled tasks run twice**: two cron entries point at the scheduler, or two copies of the app share one cache. Keep exactly one `schedule:run` cron line per app.
- **Tasks are skipped**: `schedule:run` only runs tasks that are due in the current minute. A long task blocks the ones after it; mark long tasks `->runInBackground()` and `->withoutOverlapping()`.
- **The queue is stuck after a deploy**: run `php artisan queue:restart`. The worker exits after its current job and cron starts one with the new code within a minute.
- **Workers pile up**: you are running `queue:work` straight from cron without `--stop-when-empty` or `--max-time`. Use [laravel-queue-worker.sh](../scripts/laravel-queue-worker.sh), which keeps a fixed number of workers with lock files.
- **Locks left behind**: lock folders live in `~/.cron-locks`. The scripts detect locks whose process is gone and take them over; deleting the folder by hand is also safe when no job is running.

## WordPress

- **Scheduled posts show "Missed schedule"**: WP-Cron only runs on page visits. Set `define('DISABLE_WP_CRON', true);` in `wp-config.php` and add [wp-cron.sh](../scripts/wp-cron.sh) every 5 minutes.
- **Check the setup**: `/bin/bash ~/cron/wp-cron.sh --check ~/public_html`.

## Backups

- `mysqldump: Error: 'Access denied; you need (at least one of) the PROCESS privilege(s)'`: add `--no-tablespaces` (db-backup.sh already does).
- `Access denied for user`: check `~/.my.cnf`. cPanel database users are prefixed with your username (`USER_dbuser`), and so are database names.
- Put the password in quotes in `.my.cnf` if it contains `#` or spaces.
