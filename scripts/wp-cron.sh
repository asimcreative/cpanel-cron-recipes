#!/usr/bin/env bash
#
# wp-cron.sh - run WordPress scheduled tasks from a real cron job
#
# WordPress normally runs wp-cron.php on page visits: quiet sites miss
# scheduled posts and backups, and busy sites waste PHP workers on it. The
# fix is to turn that off and call it from cron instead.
#
# 1. In wp-config.php, above "That's all, stop editing!":
#
#      define('DISABLE_WP_CRON', true);
#
# 2. cPanel > Cron Jobs, "Once Per Five Minutes" (*/5 * * * *):
#
#      /bin/bash /home/USER/cron/wp-cron.sh /home/USER/public_html >> /home/USER/logs/wp-cron.log 2>&1
#
#    or, if the site lives on another server, over HTTP:
#
#      /bin/bash /home/USER/cron/wp-cron.sh https://example.com >> /home/USER/logs/wp-cron.log 2>&1
#
# How it runs the events, in order of preference:
#   wp-cli  "wp cron event run --due-now" (best: real errors, no web server timeouts)
#   php     "php wp-cron.php" from the WordPress folder (no WP-CLI needed)
#   http    GET https://example.com/wp-cron.php?doing_wp_cron with curl or wget
#
# Settings (environment variables):
#   METHOD       auto (default), wp-cli, php or http
#   WP_CLI       WP-CLI binary. Default: wp in PATH or /usr/local/bin/wp
#   PHP_BIN      PHP CLI binary. Default: /usr/local/bin/php, then /usr/bin/php, then php
#   MULTISITE=1  With WP-CLI, run due events on every site of a multisite network
#   TIMEOUT      Seconds for the HTTP request (default 120)
#   LOCK_DIR     Where lock directories live. Default: $HOME/.cron-locks
#   QUIET=1      Print nothing unless something fails
#
# Add --check to only report whether DISABLE_WP_CRON is set and which
# method would be used.

set -uo pipefail

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

say() {
    [[ "${QUIET:-0}" == 1 ]] || log "$@"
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
        [[ -x "$candidate" ]] && { printf '%s\n' "$candidate"; return; }
    done
    command -v php || true
}

find_wp_cli() {
    if [[ -n "${WP_CLI:-}" ]]; then
        printf '%s\n' "$WP_CLI"
        return
    fi
    command -v wp 2>/dev/null && return
    [[ -x /usr/local/bin/wp ]] && printf '%s\n' /usr/local/bin/wp
}

LOCK_PATH=''

acquire_lock() {
    local name=$1 dir="${LOCK_DIR:-$HOME/.cron-locks}" pid
    mkdir -p "$dir" || die "cannot create lock directory $dir"
    LOCK_PATH="$dir/$name.lock"
    if ! mkdir "$LOCK_PATH" 2>/dev/null; then
        pid=$(cat "$LOCK_PATH/pid" 2>/dev/null || true)
        if [[ -z "$pid" ]] && [[ -z "$(find "$LOCK_PATH" -maxdepth 0 -mmin +1 2>/dev/null)" ]]; then
            return 1
        fi
        if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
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

# Is DISABLE_WP_CRON set to true in wp-config.php (in the folder or one up)?
wp_cron_disabled() {
    local dir=$1 config
    for config in "$dir/wp-config.php" "$dir/../wp-config.php"; do
        [[ -f "$config" ]] || continue
        grep -Eiq "define\(\s*['\"]DISABLE_WP_CRON['\"]\s*,\s*(true|1|'true')\s*\)" "$config" && return 0
        return 1
    done
    return 1
}

choose_method() {
    local target=$1 method=${METHOD:-auto}
    if [[ "$method" != auto ]]; then
        printf '%s\n' "$method"
    elif [[ "$target" =~ ^https?:// ]]; then
        printf 'http\n'
    elif [[ -n "$(find_wp_cli)" ]]; then
        printf 'wp-cli\n'
    else
        printf 'php\n'
    fi
}

run_wp_cli() {
    local dir=$1 wp url status=0
    wp=$(find_wp_cli)
    [[ -n "$wp" ]] || die "WP-CLI not found; set WP_CLI or use METHOD=php"
    if [[ "${MULTISITE:-0}" == 1 ]]; then
        local urls
        # stderr stays out of the list: PHP notices and WP-CLI warnings are
        # printed there even when the command works, and are not site URLs.
        urls=$("$wp" --path="$dir" site list --field=url) || die "could not list sites (see the WP-CLI message above)"
        while IFS= read -r url; do
            [[ "$url" =~ ^https?:// ]] || continue
            say "running due events for $url"
            "$wp" --path="$dir" --url="$url" cron event run --due-now --quiet || status=$?
        done <<< "$urls"
        return "$status"
    fi
    "$wp" --path="$dir" cron event run --due-now --quiet
}

run_php() {
    local dir=$1 php
    php=$(find_php)
    [[ -n "$php" ]] || die "no PHP binary found; set PHP_BIN=/usr/local/bin/php"
    (cd "$dir" && "$php" -q wp-cron.php)
}

run_http() {
    local url=${1%/} timeout=${TIMEOUT:-120}
    [[ "$url" == *wp-cron.php* ]] || url="$url/wp-cron.php"
    [[ "$url" == *\?* ]] || url="$url?doing_wp_cron"
    if command -v curl >/dev/null 2>&1; then
        curl -fsS --max-time "$timeout" -A 'cpanel-cron-recipes wp-cron' -o /dev/null "$url"
    elif command -v wget >/dev/null 2>&1; then
        wget -q -T "$timeout" -U 'cpanel-cron-recipes wp-cron' -O /dev/null "$url"
    else
        die "neither curl nor wget is installed"
    fi
}

main() {
    local check=0
    if [[ "${1:-}" == --check ]]; then
        check=1
        shift
    fi
    local target="${1:-${WP_PATH:-}}"
    [[ -n "$target" ]] || die "usage: $0 [--check] /path/to/wordpress | https://example.com"

    local method
    method=$(choose_method "$target")
    if [[ "$method" != http ]]; then
        [[ -f "$target/wp-load.php" ]] || die "no WordPress in $target (wp-load.php not found)"
    fi

    if [[ $check == 1 ]]; then
        log "method: $method"
        if [[ "$method" == http ]]; then
            log "DISABLE_WP_CRON: cannot check over HTTP; make sure it is set in wp-config.php"
        elif wp_cron_disabled "$target"; then
            log "DISABLE_WP_CRON: true (good: only this cron job runs scheduled events)"
        else
            log "DISABLE_WP_CRON: not set. Add define('DISABLE_WP_CRON', true); to wp-config.php"
            exit 1
        fi
        exit 0
    fi

    local name=${target%/}
    name=${name##*/}
    name="wp-cron-${name//[^A-Za-z0-9._-]/_}-$(printf '%s' "$target" | cksum | cut -d' ' -f1)"
    if ! acquire_lock "$name"; then
        say "previous run for $target is still going, skipping"
        exit 0
    fi

    local status=0
    case "$method" in
        wp-cli) run_wp_cli "$target" || status=$? ;;
        php) run_php "$target" || status=$? ;;
        http) run_http "$target" || status=$? ;;
        *) die "METHOD must be auto, wp-cli, php or http, not '$method'" ;;
    esac

    if [[ $status -ne 0 ]]; then
        log "wp-cron via $method failed with exit code $status" >&2
        exit "$status"
    fi
    say "wp-cron via $method finished"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
