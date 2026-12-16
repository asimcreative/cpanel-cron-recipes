#!/usr/bin/env bash
#
# laravel-queue-worker.sh - keep Laravel queue workers alive on shared
# hosting, without Supervisor
#
# cPanel > Cron Jobs > Common Settings: "Once Per Minute" (* * * * *)
#
#   /bin/bash /home/USER/cron/laravel-queue-worker.sh /home/USER/laravel-app >> /home/USER/logs/queue.log 2>&1
#
# Every minute cron runs this script. It checks a lock file: if a worker is
# already running it exits at once, otherwise it starts one. The worker
# itself stops after MAX_TIME seconds (or when the queue is empty in
# MODE=drain), so a fresh worker with fresh code and memory takes over
# within a minute. A crashed or killed worker is also replaced within a minute.
#
# The script execs into PHP, so the PID in the lock IS the worker's PID and
# a dead worker is always detected, even after a server restart.
#
# Settings (environment variables):
#   MODE         keepalive (default): run up to MAX_TIME, then exit; cron restarts it.
#                drain: process what is waiting and exit (--stop-when-empty).
#                Uses less memory; jobs may wait up to a minute.
#   CONNECTION   Queue connection (default: the app's QUEUE_CONNECTION)
#   QUEUE        Queues in priority order, e.g. high,default
#   WORKERS      Number of parallel workers (default 1). Each cron run fills one free slot.
#   MAX_TIME     Seconds a keepalive worker lives (default 3300, just under an hour)
#   TRIES        --tries (default 3)
#   TIMEOUT      --timeout per job in seconds (default 60)
#   MEMORY       --memory limit in MB (default 128)
#   SLEEP        --sleep seconds when the queue is empty (default 3)
#   PHP_BIN      PHP CLI binary. Default: /usr/local/bin/php, then /usr/bin/php, then php
#   LOCK_DIR     Where lock directories live. Default: $HOME/.cron-locks
#
# After a deploy run "php artisan queue:restart": workers finish their
# current job and exit, and cron starts new ones with the new code.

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

# A PID is only "ours" if the process is alive and, where /proc exists, its
# command line is a queue worker. This guards against PID reuse.
lock_owner_alive() {
    local pid=$1
    [[ "$pid" =~ ^[0-9]+$ ]] || return 1
    kill -0 "$pid" 2>/dev/null || return 1
    if [[ -r "/proc/$pid/cmdline" ]]; then
        # Read the command line into a variable instead of piping it into
        # `grep -q`: with pipefail, grep exiting early can make tr fail with
        # SIGPIPE and the live worker would look dead (a duplicate starts).
        local cmdline
        cmdline=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null) || cmdline=''
        [[ "$cmdline" == *'queue:work'* ]] && return 0
        # The lock is written just before exec, so give a brand new lock a moment.
        [[ -n "$(find "$LOCK_PATH/pid" -newermt '5 seconds ago' 2>/dev/null)" ]] && return 0
        return 1
    fi
    return 0
}

LOCK_PATH=''

# Short, safe lock name: app folder name plus a checksum of the app path
# and queue list, so two apps (or two queue sets) never share a lock.
lock_name() {
    local app=${1%/} key=$2 base
    base=${app##*/}
    printf '%s-%s' "${base//[^A-Za-z0-9._-]/_}" "$(printf '%s' "$key" | cksum | cut -d' ' -f1)"
}

# Try to take a worker slot. Returns 0 with LOCK_PATH set, or 1 if busy.
acquire_slot() {
    local name=$1 dir="${LOCK_DIR:-$HOME/.cron-locks}" pid
    mkdir -p "$dir" || die "cannot create lock directory $dir"
    LOCK_PATH="$dir/$name.lock"
    if mkdir "$LOCK_PATH" 2>/dev/null; then
        return 0
    fi
    pid=$(cat "$LOCK_PATH/pid" 2>/dev/null || true)
    if [[ -z "$pid" ]] && [[ -z "$(find "$LOCK_PATH" -maxdepth 0 -mmin +1 2>/dev/null)" ]]; then
        return 1
    fi
    lock_owner_alive "$pid" && return 1
    log "worker slot ${name##*-} (pid ${pid:-unknown}) is gone, starting a new one"
    rm -rf "$LOCK_PATH"
    mkdir "$LOCK_PATH" 2>/dev/null
}

build_args() {
    local mode=${MODE:-keepalive}
    ARGS=(artisan queue:work)
    [[ -n "${CONNECTION:-}" ]] && ARGS+=("$CONNECTION")
    [[ -n "${QUEUE:-}" ]] && ARGS+=("--queue=$QUEUE")
    ARGS+=("--tries=${TRIES:-3}" "--timeout=${TIMEOUT:-60}" "--memory=${MEMORY:-128}" "--sleep=${SLEEP:-3}")
    case "$mode" in
        keepalive) ARGS+=("--max-time=${MAX_TIME:-3300}") ;;
        drain) ARGS+=(--stop-when-empty) ;;
        *) die "MODE must be keepalive or drain, not '$mode'" ;;
    esac
    ARGS+=(--no-interaction)
}

main() {
    local app="${1:-${APP_DIR:-}}"
    [[ -n "$app" ]] || die "usage: $0 /path/to/laravel-app"
    [[ "$app" == / ]] || app=${app%/}
    [[ -f "$app/artisan" ]] || die "no artisan file in $app (is this a Laravel app?)"

    local workers=${WORKERS:-1}
    [[ "$workers" =~ ^[1-9][0-9]*$ ]] || die "WORKERS must be a positive number"

    local php
    php=$(find_php)
    [[ -n "$php" ]] || die "no PHP binary found; set PHP_BIN=/usr/local/bin/php"

    build_args

    local base slot
    base="queue-$(lock_name "$app" "$app ${CONNECTION:-} ${QUEUE:-}")"
    for ((slot = 1; slot <= workers; slot++)); do
        if acquire_slot "$base-$slot"; then
            printf '%s\n' "$$" > "$LOCK_PATH/pid"
            date '+%s' > "$LOCK_PATH/started"
            cd "$app" || die "cannot cd into $app"
            log "starting worker $slot/$workers (pid $$): php ${ARGS[*]}"
            # exec keeps the PID, so the lock always points at the live worker.
            exec "$php" "${ARGS[@]}"
        fi
    done
    # All slots busy: nothing to do, stay quiet so cron sends no email.
    exit 0
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
