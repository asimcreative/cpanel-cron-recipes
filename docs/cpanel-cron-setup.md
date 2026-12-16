# Setting up cron jobs in cPanel

A step by step guide for shared hosting accounts. Replace `USER` with your
cPanel username everywhere (it is shown in the right sidebar of cPanel, and
your home folder is `/home/USER`).

## 1. Upload the scripts

1. Open **cPanel > File Manager** and go to your home folder (`/home/USER`,
   one level above `public_html`).
2. Create a folder called `cron`, and a folder called `logs`.
3. Upload the scripts you need from [`scripts/`](../scripts) into `cron`.

Keep scripts, logs and backups **outside `public_html`**, so nobody can
download them from the web.

You do not need to make the scripts executable: the cron lines below start
them with `/bin/bash`, which works even when the upload lost the `x` bit.

If your plan has **Terminal** (cPanel > Advanced > Terminal) or SSH, this is
quicker:

```bash
mkdir -p ~/cron ~/logs
cd ~/cron
curl -fsSLO https://raw.githubusercontent.com/asimcreative/cpanel-cron-recipes/main/scripts/laravel-schedule.sh
```

## 2. Set the cron email

At the top of **cPanel > Cron Jobs** is **Cron Email**. cron mails anything a
job prints to this address. That is useful for alerts (the SSL check relies
on it) and annoying for chatty jobs, so every recipe either logs to a file
with `>> /home/USER/logs/NAME.log 2>&1` or prints only when something fails.

## 3. Add the job

Under **Add New Cron Job**:

1. Pick a schedule in **Common Settings**, or type the five fields
   (Minute, Hour, Day, Month, Weekday). Not sure what a schedule means?
   Paste it into the [cron explainer](https://asimcreative.github.io/cpanel-cron-recipes/).
2. Paste the command, for example:

   ```text
   /bin/bash /home/USER/cron/laravel-schedule.sh /home/USER/laravel-app >> /home/USER/logs/schedule.log 2>&1
   ```

3. Click **Add New Cron Job**. It runs at the next matching minute.

## 4. Check that it works

- Wait for the next run and read the log: **File Manager > logs**, or
  `tail -n 50 ~/logs/schedule.log` in Terminal.
- Run the same command yourself in Terminal. If it works there but not in
  cron, the difference is almost always `PATH` or the current folder (see
  [troubleshooting](troubleshooting.md)).

## Finding the right PHP binary

cron uses a minimal `PATH`, so plain `php` may be missing or an old version.
On cPanel servers:

| Path | What it is |
| --- | --- |
| `/usr/local/bin/php` | cPanel's PHP CLI. Picks the PHP version set in MultiPHP Manager for the folder you run it from. The scripts `cd` into your app first, so this usually does the right thing. |
| `/opt/cpanel/ea-php83/root/usr/bin/php` | A fixed version (here 8.3). Change `83` to `82`, `84` and so on. |
| `/opt/alt/php83/usr/bin/php` | CloudLinux "alt-php" builds, used by PHP Selector. |

Check the version with:

```bash
/usr/local/bin/php -v
```

All scripts accept `PHP_BIN`, for example:

```text
PHP_BIN=/opt/cpanel/ea-php83/root/usr/bin/php /bin/bash /home/USER/cron/laravel-schedule.sh /home/USER/laravel-app >> /home/USER/logs/schedule.log 2>&1
```

## Settings in the cron line

Every script reads its settings from environment variables. In a cron line,
put them before `/bin/bash`:

```text
KEEP=14 BACKUP_DIR=/home/USER/backups/db /bin/bash /home/USER/cron/db-backup.sh USER_shop >> /home/USER/logs/db-backup.log 2>&1
```

## The server time zone

cron runs on the server's clock, which is often UTC or the data centre's
zone, not yours. Pakistan (PKT) is UTC+5, so a job you want at 02:00 in
Karachi on a UTC server is `0 21 * * *` (21:00 UTC the day before). Check the
server's time with `date` in Terminal, and use the **UTC** switch in the
explainer to compare.

## Limits on shared hosting

- Some hosts only allow jobs every 5 or 15 minutes. If "Once Per Minute" is
  refused, run the Laravel scheduler every 5 minutes and schedule tasks on
  5 minute boundaries.
- CloudLinux limits processes per account ("entry processes" and "number of
  processes"). The lock files in these scripts stop runs from piling up.
- Long running processes may be killed after a while. The queue worker
  restarts itself every `MAX_TIME` seconds (default 55 minutes) and cron
  starts a new one, so a killed worker is back within a minute.
