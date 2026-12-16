#!/usr/bin/env bash
#
# laravel-schedule.sh - run the Laravel scheduler from cPanel cron
#
# cPanel > Cron Jobs > Common Settings: "Once Per Minute" (* * * * *)
#
#   /bin/bash /home/USER/cron/laravel-schedule.sh /home/USER/laravel-app >> /home/USER/logs/schedule.log 2>&1
#
# What it adds over the usual one-liner "php artisan schedule:run":
#   - finds a real PHP CLI binary (cron's PATH often has an old php or none)
#   - runs from the app directory, so cPanel's MultiPHP picks the domain's
#     PHP version and relative paths in your app work
#   - optional lock (LOCK=1) so runs never pile up on a slow or busy server
#   - timestamps and the exit code in the log, and QUIET=1 for silent success
#
# Settings (environment variables):
#   PHP_BIN      PHP CLI binary. Default: /usr/local/bin/php, then /usr/bin/php, then php
#   LOCK=1       Skip this minute if the previous run is still going. Default: 0.
#                Laravel already prevents a task from overlapping itself with
#                ->withoutOverlapping(); turn this on when piled-up processes hit
#                your host's process limit (CloudLinux "entry processes").
#   LOCK_DIR     Where lock directories live. Default: $HOME/.cron-locks
#   QUIET=1      Print nothing unless the scheduler fails.
#
# Exit codes: 0 ok (or skipped because locked), otherwise the scheduler's code.

set -uo pipefail

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

die() {
    log "ERROR: $*" >&2
    exit 2
}

find_php() {
    if [[ -n "${PHP_BIN:-}" ]]; then
        printf '%s\n' "$PHP_BIN"
        return
    fi
    local candidate
    for candidate in /usr/local/bin/php /usr/bin/php; do
        if [[ -x "$candidate" ]]; then
            printf '%s\n' "$candidate"
            return
        fi
    done
    command -v php || true
}

# Lock with mkdir, which is atomic on every filesystem (flock is not always
# installed on shared hosts). The directory holds the owner's PID so a lock
# left behind by a killed run is detected and taken over.
LOCK_PATH=''

lock_owner_alive() {
    local pid=$1
    [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null
}

acquire_lock() {
    local name=$1 dir="${LOCK_DIR:-$HOME/.cron-locks}" pid
    mkdir -p "$dir" || die "cannot create lock directory $dir"
    LOCK_PATH="$dir/$name.lock"
    if ! mkdir "$LOCK_PATH" 2>/dev/null; then
        pid=$(cat "$LOCK_PATH/pid" 2>/dev/null || true)
        if [[ -z "$pid" ]] && [[ -z "$(find "$LOCK_PATH" -maxdepth 0 -mmin +1 2>/dev/null)" ]]; then
            return 1 # another run is creating the lock right now
        fi
        if lock_owner_alive "$pid"; then
            return 1
        fi
        rm -rf "$LOCK_PATH"
        mkdir "$LOCK_PATH" 2>/dev/null || return 1
    fi
    printf '%s\n' "$$" > "$LOCK_PATH/pid"
    trap 'rm -rf "$LOCK_PATH"' EXIT
    trap 'exit 143' TERM
    trap 'exit 130' INT
}

main() {
    local app="${1:-${APP_DIR:-}}"
    [[ -n "$app" ]] || die "usage: $0 /path/to/laravel-app"
    [[ "$app" == / ]] || app=${app%/}
    [[ -f "$app/artisan" ]] || die "no artisan file in $app (is this a Laravel app?)"

    local php
    php=$(find_php)
    [[ -n "$php" ]] || die "no PHP binary found; set PHP_BIN=/usr/local/bin/php"

    if [[ "${LOCK:-0}" == 1 ]]; then
        local name=${app%/}
        name=${name##*/}
        name="schedule-${name//[^A-Za-z0-9._-]/_}-$(printf '%s' "$app" | cksum | cut -d' ' -f1)"
        if ! acquire_lock "$name"; then
            log "previous schedule:run in $app is still running, skipping this minute" >&2
            exit 0
        fi
    fi

    cd "$app" || die "cannot cd into $app"

    local output status
    output=$("$php" artisan schedule:run --no-interaction 2>&1)
    status=$?

    if [[ $status -ne 0 ]]; then
        log "schedule:run failed with exit code $status" >&2
        [[ -n "$output" ]] && printf '%s\n' "$output" >&2
        exit "$status"
    fi
    if [[ "${QUIET:-0}" != 1 ]]; then
        [[ -n "$output" ]] && printf '%s\n' "$output" | while IFS= read -r line; do log "$line"; done
        log "schedule:run finished"
    fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
