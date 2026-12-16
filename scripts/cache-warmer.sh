#!/usr/bin/env bash
#
# cache-warmer.sh - visit every page in your sitemap so the page cache
# (LiteSpeed Cache, WP Rocket, W3 Total Cache, Laravel response cache,
# Cloudflare) is full before real visitors arrive
#
# cPanel > Cron Jobs, e.g. every 6 hours at minute 15 (15 */6 * * *):
#
#   /bin/bash /home/USER/cron/cache-warmer.sh https://example.com/sitemap.xml >> /home/USER/logs/cache-warmer.log 2>&1
#
# Reads the sitemap (and the child sitemaps of a sitemap index, plain or
# .gz), then requests each URL one at a time with a short pause, so a small
# shared hosting account is not overloaded. Reports failures and slow pages.
#
# Settings (environment variables):
#   MAX_URLS     Stop after this many pages (default 500)
#   DELAY        Seconds to wait between requests (default 0.5)
#   TIMEOUT      Seconds per request (default 30)
#   SLOW         Report pages slower than this many seconds (default 3)
#   USER_AGENT   Default "cpanel-cron-recipes cache-warmer". Some cache plugins
#                only cache for known agents or skip mobile; set it to match.
#   EXTRA_URLS   Space separated URLs to warm as well (home page, shop, ...)
#   QUIET=1      Print only failures and slow pages
#
# Exit codes: 0 all pages answered 2xx/3xx, 1 some failed, 2 sitemap problem.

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

USER_AGENT=${USER_AGENT:-cpanel-cron-recipes cache-warmer}

fetch() {
    local url=$1
    if [[ "$url" == *.gz ]]; then
        curl -fsSL --max-time "${TIMEOUT:-30}" -A "$USER_AGENT" "$url" | gzip -dc
    else
        curl -fsSL --compressed --max-time "${TIMEOUT:-30}" -A "$USER_AGENT" "$url"
    fi
}

# Print the <loc> values of a sitemap document, one per line, unescaped.
extract_locs() {
    tr -d '\r' | tr '\n' ' ' | grep -oE '<loc>[^<]*(<!\[CDATA\[[^]]*\]\]>)?[^<]*</loc>' \
        | sed -E 's#</?loc>##g; s#<!\[CDATA\[##; s#\]\]>##; s/^[[:space:]]+//; s/[[:space:]]+$//' \
        | sed -e 's/&amp;/\&/g' -e 's/&apos;/'"'"'/g' -e 's/&quot;/"/g' -e 's/&lt;/</g' -e 's/&gt;/>/g'
}

collect_urls() {
    local sitemap=$1 body child
    body=$(fetch "$sitemap") || die "could not download $sitemap"
    if grep -q '<sitemapindex' <<< "$body"; then
        while IFS= read -r child; do
            [[ -n "$child" ]] || continue
            fetch "$child" | extract_locs || log "could not download child sitemap $child" >&2
        done < <(extract_locs <<< "$body")
    elif grep -q '<urlset' <<< "$body"; then
        extract_locs <<< "$body"
    else
        die "$sitemap is not a sitemap (no <urlset> or <sitemapindex>)"
    fi
}

main() {
    local sitemap=${1:-${SITEMAP_URL:-}}
    [[ -n "$sitemap" ]] || die "usage: $0 https://example.com/sitemap.xml"
    command -v curl >/dev/null 2>&1 || die "curl is required"
    local max=${MAX_URLS:-500} delay=${DELAY:-0.5} slow=${SLOW:-3}
    [[ "$max" =~ ^[0-9]+$ ]] || die "MAX_URLS must be a number"

    local -a urls=()
    local url
    # shellcheck disable=SC2206 # EXTRA_URLS is a space separated list
    [[ -n "${EXTRA_URLS:-}" ]] && urls+=(${EXTRA_URLS})
    while IFS= read -r url; do
        [[ -n "$url" ]] && urls+=("$url")
    done < <(collect_urls "$sitemap")
    ((${#urls[@]} > 0)) || die "no URLs found in $sitemap"

    # Unique, in sitemap order, capped at MAX_URLS.
    mapfile -t urls < <(printf '%s\n' "${urls[@]}" | awk '!seen[$0]++' | head -n "$max")

    local started ok=0 failed=0 slow_count=0 result code time i=0
    started=$(date +%s)
    say "warming ${#urls[@]} URL(s) from $sitemap"
    for url in "${urls[@]}"; do
        ((i > 0)) && [[ "$delay" != 0 ]] && sleep "$delay"
        i=$((i + 1))
        result=$(curl -s -o /dev/null -L --compressed --max-time "${TIMEOUT:-30}" -A "$USER_AGENT" \
            -w '%{http_code} %{time_total}' "$url" 2>/dev/null) || true
        code=${result%% *}
        time=${result##* }
        if [[ "$code" =~ ^[23][0-9][0-9]$ ]]; then
            ok=$((ok + 1))
            if awk -v t="$time" -v s="$slow" 'BEGIN { exit !(t > s) }'; then
                slow_count=$((slow_count + 1))
                log "SLOW $url ${time}s"
            fi
        else
            failed=$((failed + 1))
            log "FAIL $url (HTTP ${code:-000})" >&2
        fi
    done

    local summary="warmed ${#urls[@]} URL(s) in $(($(date +%s) - started))s: $ok ok, $failed failed, $slow_count slow"
    if ((failed > 0)); then
        log "$summary" >&2
        exit 1
    fi
    say "$summary"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
