#!/usr/bin/env bash
# Moves production's uploaded files from the blobl-storyteller-dev Blob store to
# blob-storyteller-prod, and points production's attachment rows at the copies.
#
# Production's browser uploads went to the dev store because production's
# BLOB_READ_WRITE_TOKEN was the dev store's. This copies every file an
# attachment row points at (attachments.url and attachments.preview_url) to the
# same pathname in the prod store, then rewrites those addresses. The dev
# store's files are left where they are; local development still reads them.
#
# Usage, from anywhere in the repo:
#   db/move_blobs_to_prod.sh             plan: check every file, write nothing
#   db/move_blobs_to_prod.sh --copy      copy the files the prod store lacks
#   db/move_blobs_to_prod.sh --repoint   point rows at copies that are in place
#
# Run --repoint within a day of --copy: the nightly blob-sweep deletes any
# prod-store file no row points at once it is 24 hours old (GRACE_MS).
#
# Every mode can be run again: a file already copied is skipped, and a row
# already pointing at the prod store is not selected. Uploads made before
# production's token is switched land in the dev store; a second --copy and
# --repoint picks them up.
#
# Needs the vercel CLI signed in to the storyteller4 scope, db/.env.production
# (the direct Neon DATABASE_URL `just backup` uses), psql on PATH or from
# Postgres.app, curl, jq and node. --copy asks for blob-storyteller-prod's
# read-write token without echoing it, unless PROD_BLOB_READ_WRITE_TOKEN is
# set, and refuses a token that belongs to any other store.
set -euo pipefail

TEAM_ID=team_Kak4WXFUVIhiLfi9YcjLoP66
PROD_STORE_ID=p4sV2vEhIRiyD2ms
DEV_STORE_ID=WVzM0saTkQ9rOOoC
DEV_HOST=https://wvzm0satkq9roooc.public.blob.vercel-storage.com/
PROD_HOST=https://p4sv2vehiriyd2ms.public.blob.vercel-storage.com/

mode="${1:-plan}"
case "$mode" in
    plan | --copy | --repoint) ;;
    *) echo "usage: $0 [--copy | --repoint]" >&2; exit 2 ;;
esac

cd "$(dirname "$0")"
log() { printf '%s  %s\n' "$(date '+%H:%M:%S')" "$*"; }
die() { log "$*" >&2; exit 1; }

for tool in vercel curl jq node; do
    command -v "$tool" >/dev/null || die "$tool is not installed"
done
PSQL="$(command -v psql || echo /Applications/Postgres.app/Contents/Versions/latest/bin/psql)"
[ -x "$PSQL" ] || die "psql was not found on PATH or in Postgres.app"
[ -f .env.production ] || die "db/.env.production is missing: put the direct Neon DATABASE_URL in it"

set -a
source .env.production
set +a
# The URL may carry search_path for dbmate, which libpq rejects; drop it.
DB_URL="$(printf '%s' "$DATABASE_URL" | sed -E \
    -e 's/&search_path=[^&]*//g' \
    -e 's/\?search_path=[^&]*&/?/' \
    -e 's/\?search_path=[^&]*$//')"
unset DATABASE_URL
sql() { "$PSQL" -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 "$DB_URL" "$@"; }

stamp="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p backups
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# --- The prod store must be able to take writes --------------------------------

state="$(vercel api "/v1/storage/stores/store_$PROD_STORE_ID?teamId=$TEAM_ID" --method GET 2>/dev/null \
    | jq -r '(.store // .) | "\(.status)\t\(.usageQuotaExceeded)\t\(.count)"')" \
    || die "could not read blob-storyteller-prod's state from Vercel (is the CLI signed in?)"
IFS=$'\t' read -r store_status quota_exceeded store_count <<<"$state"
log "blob-storyteller-prod: status $store_status, quota exceeded $quota_exceeded, $store_count files"
if [ "$mode" = --copy ] && { [[ "$store_status" == *suspended* ]] || [ "$quota_exceeded" = true ]; }; then
    die "the store is not taking writes; make room on the account (or change plan) first"
fi

# --- What production points at in the dev store --------------------------------

# One line per address: id, column, url, content type, size in bytes.
rows="$(sql <<SQL
SELECT id_attachment, 'url', url, coalesce(content_type, ''), coalesce(byte_size::text, '')
FROM irun.attachments WHERE starts_with(url, '$DEV_HOST')
UNION ALL
SELECT id_attachment, 'preview_url', preview_url, '', ''
FROM irun.attachments WHERE starts_with(preview_url, '$DEV_HOST')
ORDER BY 1, 2 DESC;
SQL
)"
total="$(printf '%s' "$rows" | grep -c . || true)"
log "production points at $total files in the dev store"
[ "$total" -gt 0 ] || { log "nothing to do"; exit 0; }

# The rows are split on tabs and lines, their ids go back into SQL, and their
# paths and content types become command arguments: a tab or line break inside
# a value would shift the fields, so any such row stops the run.
broken="$(sql <<SQL
SELECT count(*) FROM irun.attachments
WHERE (starts_with(url, '$DEV_HOST') AND (url ~ '[[:cntrl:]]' OR content_type ~ '[[:cntrl:]]'))
   OR (starts_with(preview_url, '$DEV_HOST') AND preview_url ~ '[[:cntrl:]]');
SQL
)"
[ "$broken" = 0 ] || die "$broken attachment rows hold control characters; fix them by hand first"
while IFS=$'\t' read -r id column url ctype size; do
    [[ "$id" =~ ^[0-9]+$ ]] || die "unexpected attachment id: $id"
    [[ "$column" == url || "$column" == preview_url ]] || die "#$id: unexpected column $column"
    [[ "$url" == "$DEV_HOST"* && "$url" != *"'"* ]] || die "#$id: unexpected address $url"
    [[ "${url#"$DEV_HOST"}" != -* && "$ctype" != -* ]] || die "#$id: a path or content type starts with -"
    [[ -z "$size" || "$size" =~ ^[0-9]+$ ]] || die "#$id: unexpected size $size"
done <<<"$rows"

# "<http status> <content-length>" of an address, from a HEAD request.
probe() {
    { curl -sS -I --max-time 60 "$1" || true; } | tr -d '\r' \
        | awk 'NR == 1 { code = $2 } tolower($1) == "content-length:" { len = $2 } END { print code + 0, len + 0 }'
}

# The copy's address keeps the original's encoded path; only the host changes.
# Waits up to a minute for a copy to answer at its address with the expected
# size. The check before the upload asked for the same address and got a 404,
# and Vercel's edge serves that 404 back for a while (a query string does not
# get past it), so a copy that is in place can look missing for some seconds.
confirm() {
    local tries=0
    while :; do
        read -r dst_code dst_len <<<"$(probe "$1")"
        [ "$dst_code" = 200 ] && [ "$dst_len" = "$2" ] && return 0
        tries=$((tries + 1))
        [ "$tries" -lt 20 ] || return 1
        sleep 3
    done
}
prod_url() { printf '%s%s' "$PROD_HOST" "${1#"$DEV_HOST"}"; }

# --- Plan: check every file ----------------------------------------------------

if [ "$mode" = plan ]; then
    copied=0 missing=0 conflict=0 broken=0 bytes=0 n=0
    while IFS=$'\t' read -r id column url ctype size; do
        n=$((n + 1))
        read -r src_code src_len <<<"$(probe "$url")"
        read -r dst_code dst_len <<<"$(probe "$(prod_url "$url")")"
        if [ "$src_code" != 200 ]; then
            broken=$((broken + 1)); log "[$n/$total] SOURCE $src_code  #$id $column $url"
        elif [ "$dst_code" = 200 ] && [ "$dst_len" = "$src_len" ]; then
            copied=$((copied + 1))
        elif [ "$dst_code" = 200 ]; then
            conflict=$((conflict + 1)); log "[$n/$total] CONFLICT prod has $dst_len bytes, dev $src_len  #$id $column"
        else
            missing=$((missing + 1)); bytes=$((bytes + src_len))
        fi
    done <<<"$rows"
    log "already copied $copied, to copy $missing ($((bytes / 1048576)) MB), conflicts $conflict, unreadable sources $broken"
    exit 0
fi

# --- Copy: the files the prod store lacks --------------------------------------

if [ "$mode" = --copy ]; then
    token="${PROD_BLOB_READ_WRITE_TOKEN:-}"
    if [ -z "$token" ]; then
        read -rsp "blob-storyteller-prod read-write token: " token
        echo
    fi
    # The dashboard's copy button gives the whole .env line, so take the token
    # out of `export BLOB_READ_WRITE_TOKEN="…"` as well as on its own.
    token="$(printf '%s' "$token" | tr -d '\r\n' | sed -E \
        -e 's/^[[:space:]]+|[[:space:]]+$//g' \
        -e 's/^export[[:space:]]+//' \
        -e 's/^[A-Z_]*BLOB_READ_WRITE_TOKEN[[:space:]]*=[[:space:]]*//' \
        -e "s/^[\"']//; s/[\"']\$//")"
    # A read-write token is vercel_blob_rw_<store id>_<secret>. Say what is
    # wrong with one that does not fit without printing any of it.
    IFS=_ read -r _ _ _ token_store _ <<<"$token"
    if [ "$token_store" != "$PROD_STORE_ID" ]; then
        if [[ "$token" != vercel_blob_rw_* ]]; then
            why="it does not start with vercel_blob_rw_ (${#token} characters were entered)"
        elif [ "$token_store" = "$DEV_STORE_ID" ]; then
            why="it is blobl-storyteller-dev's token"
        elif [[ "$token" == *"$PROD_STORE_ID"* ]]; then
            why="it names blob-storyteller-prod, but not where a read-write token does"
        else
            why="it belongs to another store"
        fi
        die "that token is not blob-storyteller-prod's: $why"
    fi

    out="backups/blob-move-$stamp.tsv"
    printf 'id\tcolumn\tbytes\tresult\tfrom\tto\n' >"$out"
    n=0 done_count=0 skipped=0 lost=0
    while IFS=$'\t' read -r id column url ctype size; do
        n=$((n + 1))
        to="$(prod_url "$url")"
        read -r src_code src_len <<<"$(probe "$url")"
        # A file the dev store no longer has cannot be copied; its row is
        # left pointing where it does, and --repoint leaves it alone too.
        if [ "$src_code" != 200 ]; then
            lost=$((lost + 1))
            log "[$n/$total] #$id $column: the source answers $src_code, skipped: $url"
            printf '%s\t%s\t\t%s\t%s\t%s\n' "$id" "$column" "source-$src_code" "$url" "$to" >>"$out"
            continue
        fi
        read -r dst_code dst_len <<<"$(probe "$to")"
        if [ "$dst_code" = 200 ]; then
            [ "$dst_len" = "$src_len" ] || die "[$n/$total] #$id $column: the prod store already has a different file at $to"
            skipped=$((skipped + 1))
            printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "$column" "$src_len" already "$url" "$to" >>"$out"
            continue
        fi

        pathname="$(node -e 'process.stdout.write(decodeURIComponent(process.argv[1]))' -- "${url#"$DEV_HOST"}")"
        # Named for its extension only, so the CLI can infer a type the row lacks.
        base="${pathname##*/}"
        ext="${base##*.}"
        [ "$ext" != "$base" ] || ext=bin
        file="$work/file.$ext"
        curl -fsS --max-time 600 -o "$file" "$url" || die "[$n/$total] #$id $column: download failed"
        got="$(stat -f %z "$file")"
        [ "$got" = "$src_len" ] || die "[$n/$total] #$id $column: downloaded $got bytes, expected $src_len"
        [ -z "$size" ] || [ "$size" = "$got" ] || die "[$n/$total] #$id $column: the row says $size bytes, the file has $got"

        args=(blob put "$file" "--pathname=$pathname" --access public "--rw-token=$token")
        [ -z "$ctype" ] || args+=("--content-type=$ctype")
        # Run outside the linked project, so only the token decides the store.
        # A file the check above missed (see confirm) is refused as already
        # there; confirm then decides whether it is the same file.
        if ! result="$(cd "$work" && vercel "${args[@]}" 2>&1)" \
            && ! grep -qi 'already exists' <<<"$result"; then
            printf '%s\n' "$result" | grep -v 'vercel_blob_rw_' >&2
            die "[$n/$total] #$id $column: the upload was refused"
        fi
        confirm "$to" "$got" \
            || die "[$n/$total] #$id $column: the copy is not at $to (got $dst_code, $dst_len bytes for a minute)"
        rm -f "$file"
        done_count=$((done_count + 1))
        printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "$column" "$got" copied "$url" "$to" >>"$out"
        log "[$n/$total] copied #$id $column ($((got / 1024)) KB)"
    done <<<"$rows"
    log "copied $done_count, already there $skipped, missing from the dev store $lost; log in db/$out"
    exit 0
fi

# --- Repoint: rows whose copy is in place --------------------------------------

url_ids=() preview_ids=() n=0 waiting=0
while IFS=$'\t' read -r id column url ctype size; do
    n=$((n + 1))
    read -r src_code src_len <<<"$(probe "$url")"
    read -r dst_code dst_len <<<"$(probe "$(prod_url "$url")")"
    if [ "$dst_code" = 200 ] && { [ "$src_code" != 200 ] || [ "$dst_len" = "$src_len" ]; } \
        && { [ -z "$size" ] || [ "$size" = "$dst_len" ]; }; then
        if [ "$column" = url ]; then url_ids+=("$id"); else preview_ids+=("$id"); fi
    else
        waiting=$((waiting + 1))
        log "[$n/$total] no matching copy in the prod store, left alone: #$id $column"
    fi
done <<<"$rows"
[ $((${#url_ids[@]} + ${#preview_ids[@]})) -gt 0 ] || die "no copies are in place yet; run --copy first"

ids_url="{$(IFS=,; echo "${url_ids[*]}")}"
ids_preview="{$(IFS=,; echo "${preview_ids[*]}")}"

# The way back, written before anything changes.
revert="backups/blob-move-revert-$stamp.sql"
cat >"$revert" <<SQL
-- Points the rows db/move_blobs_to_prod.sh --repoint moved on $stamp back at the dev store.
BEGIN;
UPDATE irun.attachments
SET url = '$DEV_HOST' || substr(url, length('$PROD_HOST') + 1),
    updated_at = updated_at + interval '1 microsecond'
WHERE id_attachment = ANY('$ids_url'::bigint[]) AND starts_with(url, '$PROD_HOST');
UPDATE irun.attachments
SET preview_url = '$DEV_HOST' || substr(preview_url, length('$PROD_HOST') + 1),
    updated_at = updated_at + interval '1 microsecond'
WHERE id_attachment = ANY('$ids_preview'::bigint[]) AND starts_with(preview_url, '$PROD_HOST');
COMMIT;
SQL

# updated_at moves by a microsecond rather than to now(): the set_updated_at
# trigger leaves an updated_at the statement changed itself, so the story
# library, newest first by updated_at, keeps its order.
counts="$(sql <<SQL
BEGIN;
WITH moved AS (
    UPDATE irun.attachments
    SET url = '$PROD_HOST' || substr(url, length('$DEV_HOST') + 1),
        updated_at = updated_at + interval '1 microsecond'
    WHERE id_attachment = ANY('$ids_url'::bigint[]) AND starts_with(url, '$DEV_HOST')
    RETURNING 1
) SELECT count(*) FROM moved;
WITH moved AS (
    UPDATE irun.attachments
    SET preview_url = '$PROD_HOST' || substr(preview_url, length('$DEV_HOST') + 1),
        updated_at = updated_at + interval '1 microsecond'
    WHERE id_attachment = ANY('$ids_preview'::bigint[]) AND starts_with(preview_url, '$DEV_HOST')
    RETURNING 1
) SELECT count(*) FROM moved;
COMMIT;
SQL
)"
read -r -d '' moved_urls moved_previews <<<"$counts" || true
log "repointed $moved_urls files and $moved_previews PDF previews; $waiting still waiting for a copy"
log "to undo: psql \"\$DATABASE_URL\" -f db/$revert"
