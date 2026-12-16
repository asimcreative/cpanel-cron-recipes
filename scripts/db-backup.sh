#!/usr/bin/env bash
#
# db-backup.sh - nightly MySQL / MariaDB backups with rotation, for cPanel
#
# 1. Put the database user's credentials in a file only you can read, so the
#    password never appears in the cron command, the process list or a log:
#
#      # /home/USER/.my.cnf   (chmod 600)
#      [client]
#      user=USER_dbuser
#      password="the password"
#      host=localhost
#
# 2. cPanel > Cron Jobs, "Once Per Day" at 02:30 (30 2 * * *):
#
#      /bin/bash /home/USER/cron/db-backup.sh USER_shop USER_blog >> /home/USER/logs/db-backup.log 2>&1
#
# Each run writes BACKUP_DIR/<db>/<db>-YYYYMMDD-HHMMSS.sql.gz, checks that the
# dump finished ("-- Dump completed" footer) and that the gzip is valid, and
# only then keeps it. Old backups are removed per database: the newest KEEP
# files are kept, and with KEEP_DAYS anything older than that many days goes.
# A failed dump never deletes older backups.
#
# Settings (environment variables):
#   MYSQL_CNF    Credentials file (default $HOME/.my.cnf)
#   BACKUP_DIR   Where backups go (default $HOME/backups/mysql). Keep it
#                OUTSIDE public_html.
#   KEEP         Newest backups to keep per database (default 7)
#   KEEP_DAYS    Also delete backups older than this many days (default 0 = off)
#   DATABASES    Space separated list, instead of arguments
#   ALL=1        Back up every database the user can see (needs the mysql client)
#   GZIP_LEVEL   1 (fast) to 9 (small), default 6
#   MYSQLDUMP    mysqldump binary (default mysqldump). MYSQL: mysql binary.
#   DUMP_OPTS    Extra mysqldump options
#   QUIET=1      Print nothing unless a backup fails
#
# Exit codes: 0 all backups ok, 1 one or more failed, 2 usage or setup error.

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

human_size() {
    local bytes=$1
    if ((bytes >= 1073741824)); then
        awk -v b="$bytes" 'BEGIN { printf "%.1f GB", b / 1073741824 }'
    elif ((bytes >= 1048576)); then
        awk -v b="$bytes" 'BEGIN { printf "%.1f MB", b / 1048576 }'
    elif ((bytes >= 1024)); then
        awk -v b="$bytes" 'BEGIN { printf "%.1f KB", b / 1024 }'
    else
        printf '%d B' "$bytes"
    fi
}

file_size() {
    wc -c < "$1" | tr -d ' '
}

list_databases() {
    local mysql=${MYSQL:-mysql}
    "$mysql" --defaults-extra-file="$MYSQL_CNF" -N -B -e 'SHOW DATABASES' \
        | grep -Ev '^(information_schema|performance_schema|mysql|sys)$'
}

# Keep the newest $KEEP backups of one database, and drop any older than
# $KEEP_DAYS. Names carry a sortable timestamp, so a name sort is a date sort.
rotate() {
    local dir=$1 db=$2 keep=${KEEP:-7} days=${KEEP_DAYS:-0} file count=0 removed=0
    while IFS= read -r file; do
        [[ -n "$file" ]] || continue
        count=$((count + 1))
        if ((count > keep)); then
            rm -f -- "$file" && removed=$((removed + 1))
        fi
    done < <(find "$dir" -maxdepth 1 -type f -name "$db-[0-9]*.sql.gz" | LC_ALL=C sort -r)

    if ((days > 0)); then
        while IFS= read -r file; do
            [[ -n "$file" ]] || continue
            rm -f -- "$file" && removed=$((removed + 1))
        done < <(find "$dir" -maxdepth 1 -type f -name "$db-[0-9]*.sql.gz" -mtime +"$days")
    fi
    # Leftovers of runs that were killed half way.
    find "$dir" -maxdepth 1 -type f -name "$db-*.partial" -mmin +720 -delete 2>/dev/null
    ((removed > 0)) && say "$db: removed $removed old backup(s)"
    return 0
}

backup_one() {
    local db=$1 dir="$BACKUP_DIR/$1" stamp out tmp
    stamp=$(date '+%Y%m%d-%H%M%S')
    out="$dir/$db-$stamp.sql.gz"
    tmp="$out.partial"
    mkdir -p "$dir" || { log "$db: cannot create $dir" >&2; return 1; }

    local -a opts=(--defaults-extra-file="$MYSQL_CNF" --single-transaction --quick
        --routines --triggers --no-tablespaces --default-character-set=utf8mb4)
    # shellcheck disable=SC2206 # DUMP_OPTS is meant to be split into words
    [[ -n "${DUMP_OPTS:-}" ]] && opts+=($DUMP_OPTS)

    local errors
    errors=$(mktemp "${TMPDIR:-/tmp}/db-backup.XXXXXX")
    if ! "${MYSQLDUMP:-mysqldump}" "${opts[@]}" "$db" 2> "$errors" | gzip -"${GZIP_LEVEL:-6}" > "$tmp"; then
        log "$db: mysqldump failed: $(tr '\n' ' ' < "$errors")" >&2
        rm -f -- "$tmp" "$errors"
        return 1
    fi
    rm -f -- "$errors"

    if ! gzip -t "$tmp" 2>/dev/null; then
        log "$db: the compressed file is damaged, not keeping it" >&2
        rm -f -- "$tmp"
        return 1
    fi
    # Read the last line first, then match: `... | grep -q` under pipefail
    # can fail with SIGPIPE even when the text is there.
    local footer
    footer=$(gzip -dc "$tmp" 2>/dev/null | tail -n 1) || footer=''
    if [[ "$footer" != *'Dump completed'* ]]; then
        log "$db: the dump is incomplete (no 'Dump completed' footer), not keeping it" >&2
        rm -f -- "$tmp"
        return 1
    fi

    mv -- "$tmp" "$out" && chmod 600 "$out"
    say "$db: saved $out ($(human_size "$(file_size "$out")"))"
    rotate "$dir" "$db"
}

main() {
    umask 077
    MYSQL_CNF=${MYSQL_CNF:-$HOME/.my.cnf}
    BACKUP_DIR=${BACKUP_DIR:-$HOME/backups/mysql}

    [[ -r "$MYSQL_CNF" ]] || die "credentials file $MYSQL_CNF not found (see the top of this script)"
    [[ "${KEEP:-7}" =~ ^[1-9][0-9]*$ ]] || die "KEEP must be 1 or more"
    [[ "${KEEP_DAYS:-0}" =~ ^[0-9]+$ ]] || die "KEEP_DAYS must be a number"
    command -v "${MYSQLDUMP:-mysqldump}" >/dev/null 2>&1 || die "mysqldump not found; set MYSQLDUMP"

    local -a databases=("$@")
    if ((${#databases[@]} == 0)) && [[ -n "${DATABASES:-}" ]]; then
        read -r -a databases <<< "$DATABASES"
    fi
    if ((${#databases[@]} == 0)) && [[ "${ALL:-0}" == 1 ]]; then
        mapfile -t databases < <(list_databases)
    fi
    ((${#databases[@]} > 0)) || die "usage: $0 database [database ...]  (or DATABASES=\"a b\", or ALL=1)"

    local db failed=0
    for db in "${databases[@]}"; do
        if [[ ! "$db" =~ ^[A-Za-z0-9_$-]+$ ]]; then
            log "$db: unusual database name, skipped" >&2
            failed=$((failed + 1))
            continue
        fi
        backup_one "$db" || failed=$((failed + 1))
    done

    if ((failed > 0)); then
        log "$failed of ${#databases[@]} database backup(s) failed" >&2
        exit 1
    fi
    say "all ${#databases[@]} database backup(s) done"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
