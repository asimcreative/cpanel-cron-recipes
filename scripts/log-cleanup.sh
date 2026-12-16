#!/usr/bin/env bash
#
# log-cleanup.sh - stop log files from eating your shared hosting quota
#
# cPanel > Cron Jobs, "Once Per Day" at 04:00 (0 4 * * *):
#
#   /bin/bash /home/USER/cron/log-cleanup.sh /home/USER/public_html /home/USER/logs >> /home/USER/logs/cleanup.log 2>&1
#
# Two jobs, both safe to run every day:
#
# 1. Delete old logs: files matching the log patterns that have not been
#    written to for DAYS days (rotated logs like laravel-2026-01-01.log,
#    app.log.1, access.log.gz, and stale error_log files).
#
# 2. Shrink big live logs: a log file larger than MAX_SIZE_MB is cut down to
#    its last KEEP_LINES lines. The file is rewritten in place (same inode),
#    so PHP or Laravel can keep writing to it. This is where the famous
#    multi-gigabyte cPanel "error_log" in public_html goes.
#
# Folders named vendor, node_modules, .git and wp-content/uploads are skipped.
#
# Settings (environment variables):
#   DAYS         Delete logs not modified for this many days (default 14)
#   MAX_SIZE_MB  Shrink live logs bigger than this (default 50, 0 = never)
#   KEEP_LINES   Lines to keep when shrinking (default 2000)
#   PATTERNS     File name patterns, space separated. Default:
#                "*.log *.log.[0-9]* *.log.gz error_log php_errorlog"
#   DRY_RUN=1    Only print what would be done
#   QUIET=1      Print nothing unless something fails
#
# With no folder arguments it cleans $HOME/logs and $HOME/public_html.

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

DEFAULT_PATTERNS='*.log *.log.[0-9]* *.log.gz error_log php_errorlog'

# Print matching files, NUL separated. Extra find tests come after the dir.
find_logs() {
    local dir=$1
    shift
    local -a names=() patterns
    read -r -a patterns <<< "${PATTERNS:-$DEFAULT_PATTERNS}"
    local pattern
    for pattern in "${patterns[@]}"; do
        ((${#names[@]} > 0)) && names+=(-o)
        names+=(-name "$pattern")
    done
    find "$dir" \( -name vendor -o -name node_modules -o -name .git -o -path '*/wp-content/uploads' \) -prune \
        -o -type f \( "${names[@]}" \) "$@" -print0
}

size_of() {
    wc -c < "$1" | tr -d ' '
}

DELETED=0
DELETED_BYTES=0
SHRUNK=0
SAVED_BYTES=0
FAILED=0

delete_old() {
    local dir=$1 days=$2 file size
    while IFS= read -r -d '' file; do
        size=$(size_of "$file")
        if [[ "${DRY_RUN:-0}" == 1 ]]; then
            say "would delete $file ($size bytes)"
        elif rm -f -- "$file"; then
            say "deleted $file"
        else
            log "could not delete $file" >&2
            FAILED=$((FAILED + 1))
            continue
        fi
        DELETED=$((DELETED + 1))
        DELETED_BYTES=$((DELETED_BYTES + size))
    done < <(find_logs "$dir" -mtime +"$days")
}

shrink_big() {
    local dir=$1 max_mb=$2 keep=$3 file before after tmp
    while IFS= read -r -d '' file; do
        # Compressed archives cannot be trimmed line by line.
        [[ "$file" == *.gz ]] && continue
        before=$(size_of "$file")
        if [[ "${DRY_RUN:-0}" == 1 ]]; then
            say "would shrink $file ($before bytes) to its last $keep lines"
            SHRUNK=$((SHRUNK + 1))
            continue
        fi
        tmp=$(mktemp "${TMPDIR:-/tmp}/log-cleanup.XXXXXX") || { FAILED=$((FAILED + 1)); continue; }
        if tail -n "$keep" -- "$file" > "$tmp" && cat "$tmp" > "$file"; then
            after=$(size_of "$file")
            say "shrank $file from $before to $after bytes"
            SHRUNK=$((SHRUNK + 1))
            SAVED_BYTES=$((SAVED_BYTES + before - after))
        else
            log "could not shrink $file" >&2
            FAILED=$((FAILED + 1))
        fi
        rm -f -- "$tmp"
    done < <(find_logs "$dir" -size +"$max_mb"M)
}

main() {
    local days=${DAYS:-14} max_mb=${MAX_SIZE_MB:-50} keep=${KEEP_LINES:-2000}
    [[ "$days" =~ ^[0-9]+$ ]] || die "DAYS must be a number"
    [[ "$max_mb" =~ ^[0-9]+$ ]] || die "MAX_SIZE_MB must be a number"
    [[ "$keep" =~ ^[0-9]+$ ]] || die "KEEP_LINES must be a number"

    local -a dirs=("$@")
    ((${#dirs[@]} > 0)) || dirs=("$HOME/logs" "$HOME/public_html")

    local dir
    for dir in "${dirs[@]}"; do
        if [[ ! -d "$dir" ]]; then
            [[ $# -gt 0 ]] && log "$dir is not a folder, skipped" >&2 && FAILED=$((FAILED + 1))
            continue
        fi
        [[ "$dir" == / ]] && die "refusing to clean /"
        delete_old "$dir" "$days"
        ((max_mb > 0)) && shrink_big "$dir" "$max_mb" "$keep"
    done

    local prefix=''
    [[ "${DRY_RUN:-0}" == 1 ]] && prefix='dry run: '
    say "${prefix}deleted $DELETED file(s) ($((DELETED_BYTES / 1024)) KB), shrank $SHRUNK file(s) (saved $((SAVED_BYTES / 1024)) KB)"
    ((FAILED == 0)) || exit 1
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
