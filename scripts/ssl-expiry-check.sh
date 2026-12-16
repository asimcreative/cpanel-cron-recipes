#!/usr/bin/env bash
#
# ssl-expiry-check.sh - get an email before an SSL certificate expires
#
# cron emails whatever a job prints. This script prints NOTHING while all
# certificates are fine, and a short report when one is close to expiry or
# cannot be checked. So a daily cron job is an alert system for free.
#
# cPanel > Cron Jobs: set "Cron Email" to your address, then "Once Per Day"
# at 08:00 (0 8 * * *):
#
#   /bin/bash /home/USER/cron/ssl-expiry-check.sh example.com www.example.com mail.example.com:993
#
# or keep the list in a file, one host per line (# comments allowed):
#
#   DOMAINS_FILE=/home/USER/cron/domains.txt /bin/bash /home/USER/cron/ssl-expiry-check.sh
#
# Hosts may be written as host, host:port, or a URL. The default port is 443.
#
# Settings (environment variables):
#   WARN_DAYS     Warn when a certificate expires within this many days (default 14)
#   TIMEOUT       Seconds to wait for each server (default 10)
#   DOMAINS_FILE  File with one host per line
#   VERBOSE=1     Also print certificates that are fine
#
# Needs openssl (installed on every cPanel server).
# Exit codes: 0 all fine, 1 expiring soon or not checkable, 2 usage error.

set -uo pipefail

die() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 2
}

# "https://Example.com:8443/path" -> "example.com 8443"
parse_target() {
    local target=$1 host port
    target=${target#*://}
    target=${target%%/*}
    host=${target%%:*}
    port=443
    [[ "$target" == *:* ]] && port=${target##*:}
    printf '%s %s\n' "$(tr '[:upper:]' '[:lower:]' <<< "$host")" "$port"
}

# Seconds since the epoch for an openssl date such as "Mar 14 12:00:00 2027 GMT".
to_epoch() {
    date -u -d "$1" +%s 2>/dev/null \
        || date -u -j -f '%b %e %T %Y %Z' "$1" +%s 2>/dev/null
}

# Whole days from now_epoch until the end date (negative when expired).
days_until() {
    local end now=${2:-$(date +%s)}
    end=$(to_epoch "$1") || return 1
    [[ -n "$end" ]] || return 1
    local diff=$((end - now))
    if ((diff < 0)); then
        printf '%d\n' $(((diff - 86399) / 86400))
    else
        printf '%d\n' $((diff / 86400))
    fi
}

# Print the notAfter date of the certificate served at host:port.
fetch_end_date() {
    local host=$1 port=$2 timeout=${TIMEOUT:-10} pem
    local -a run=()
    command -v timeout >/dev/null 2>&1 && run=(timeout "$timeout")
    pem=$(printf '' | "${run[@]}" openssl s_client -servername "$host" -connect "$host:$port" 2>/dev/null) || true
    [[ "$pem" == *"BEGIN CERTIFICATE"* ]] || return 1
    openssl x509 -noout -enddate 2>/dev/null <<< "$pem" | sed 's/^notAfter=//'
}

read_targets() {
    local line
    while IFS= read -r line || [[ -n "$line" ]]; do
        line=${line%%#*}
        line=$(tr -d '[:space:]' <<< "$line")
        [[ -n "$line" ]] && printf '%s\n' "$line"
    done < "$1"
}

main() {
    command -v openssl >/dev/null 2>&1 || die "openssl is not installed"
    local warn=${WARN_DAYS:-14}
    [[ "$warn" =~ ^[0-9]+$ ]] || die "WARN_DAYS must be a number"

    local -a targets=("$@")
    if [[ -n "${DOMAINS_FILE:-}" ]]; then
        [[ -r "$DOMAINS_FILE" ]] || die "cannot read $DOMAINS_FILE"
        mapfile -t -O "${#targets[@]}" targets < <(read_targets "$DOMAINS_FILE")
    fi
    ((${#targets[@]} > 0)) || die "usage: $0 example.com [host:port ...]  (or DOMAINS_FILE=file)"

    local target host port end days problems=0 report=''
    for target in "${targets[@]}"; do
        read -r host port < <(parse_target "$target")
        if ! end=$(fetch_end_date "$host" "$port") || [[ -z "$end" ]]; then
            report+="ERROR    $host:$port  could not read a certificate (DNS, firewall or no TLS on this port)"$'\n'
            problems=$((problems + 1))
            continue
        fi
        if ! days=$(days_until "$end"); then
            report+="ERROR    $host:$port  could not understand the expiry date '$end'"$'\n'
            problems=$((problems + 1))
            continue
        fi
        if ((days < 0)); then
            report+="EXPIRED  $host:$port  expired $((-days)) day(s) ago ($end)"$'\n'
            problems=$((problems + 1))
        elif ((days <= warn)); then
            report+="WARNING  $host:$port  expires in $days day(s) ($end)"$'\n'
            problems=$((problems + 1))
        elif [[ "${VERBOSE:-0}" == 1 ]]; then
            report+="OK       $host:$port  $days day(s) left ($end)"$'\n'
        fi
    done

    if ((problems > 0)); then
        printf 'SSL certificate check: %d of %d need attention (warning at %d days)\n\n' \
            "$problems" "${#targets[@]}" "$warn"
        printf '%s' "$report"
        printf '\nAutoSSL: cPanel > SSL/TLS Status > Run AutoSSL. Let'"'"'s Encrypt: check DNS points here.\n'
        exit 1
    fi
    printf '%s' "$report"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
