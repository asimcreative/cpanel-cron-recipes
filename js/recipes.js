// The ready recipes shown on the page. Each cron line is checked by
// tests/recipes.test.js: it must parse, and its script must exist.

export const REPO = 'https://github.com/asimcreative/cpanel-cron-recipes';

export const RECIPES = [
  {
    id: 'laravel-schedule',
    title: 'Laravel scheduler',
    text: 'Runs php artisan schedule:run every minute with the right PHP binary, from the app folder, with an optional lock.',
    script: 'scripts/laravel-schedule.sh',
    line: '* * * * * /bin/bash /home/USER/cron/laravel-schedule.sh /home/USER/laravel-app >> /home/USER/logs/schedule.log 2>&1',
  },
  {
    id: 'laravel-queue',
    title: 'Laravel queue worker without Supervisor',
    text: 'Keeps one (or WORKERS) queue:work process alive with a lock file. Crashed workers are replaced within a minute.',
    script: 'scripts/laravel-queue-worker.sh',
    line: '* * * * * /bin/bash /home/USER/cron/laravel-queue-worker.sh /home/USER/laravel-app >> /home/USER/logs/queue.log 2>&1',
  },
  {
    id: 'wp-cron',
    title: 'WordPress real cron',
    text: 'Set DISABLE_WP_CRON in wp-config.php and run due events with WP-CLI, PHP or HTTP instead of on page visits.',
    script: 'scripts/wp-cron.sh',
    line: '*/5 * * * * /bin/bash /home/USER/cron/wp-cron.sh /home/USER/public_html >> /home/USER/logs/wp-cron.log 2>&1',
  },
  {
    id: 'db-backup',
    title: 'MySQL backups with rotation',
    text: 'Nightly mysqldump with the password in ~/.my.cnf, verified gzip files, and the newest 7 kept per database.',
    script: 'scripts/db-backup.sh',
    line: '30 2 * * * /bin/bash /home/USER/cron/db-backup.sh USER_shop USER_blog >> /home/USER/logs/db-backup.log 2>&1',
  },
  {
    id: 'log-cleanup',
    title: 'Log cleanup',
    text: 'Deletes old logs and cuts giant error_log files down to their last lines, so they stop eating your disk quota.',
    script: 'scripts/log-cleanup.sh',
    line: '0 4 * * * /bin/bash /home/USER/cron/log-cleanup.sh /home/USER/public_html /home/USER/logs >> /home/USER/logs/cleanup.log 2>&1',
  },
  {
    id: 'cache-warmer',
    title: 'Cache warmer',
    text: 'Visits every URL in your sitemap, gently, so LiteSpeed Cache or WP Rocket has pages ready before visitors arrive.',
    script: 'scripts/cache-warmer.sh',
    line: '15 */6 * * * /bin/bash /home/USER/cron/cache-warmer.sh https://example.com/sitemap.xml >> /home/USER/logs/cache-warmer.log 2>&1',
  },
  {
    id: 'ssl-expiry',
    title: 'SSL expiry alert',
    text: 'Prints nothing while certificates are fine. When one is close to expiry, cron emails you the report.',
    script: 'scripts/ssl-expiry-check.sh',
    line: '0 8 * * * /bin/bash /home/USER/cron/ssl-expiry-check.sh example.com www.example.com mail.example.com:993',
  },
];
