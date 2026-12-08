#!/bin/bash
# Task 581 — runs migration 230 on a THROWAWAY loopback Postgres (Homebrew postgresql@17), never a shared database.
#   bash _docs/task/581-spot-check-own-ticket.sql-check.sh [workdir]
# A fresh, unique data dir under $TMPDIR (or the given workdir); unix socket only (listen_addresses=''); the server is stopped at the end.
# Nothing is deleted: remove the printed data dir yourself if you want the space back.
# Order: stubs → 229 → 230 → 230 again (idempotent) → tests → rollback (229's function block) → check own_ticket is gone.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}"
BASE="${1:-${TMPDIR:-/tmp}}"
DIR="$(mktemp -d "$BASE/pg581.XXXXXX")"
SQL="$REPO/_docs/task/581-spot-check-own-ticket.sql-check.sql"
echo "data dir: $DIR"
"$PGBIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
"$PGBIN/pg_ctl" -D "$DIR/data" -o "-c listen_addresses='' -k $DIR -p 55481" -l "$DIR/log" -w start >/dev/null
trap '"$PGBIN/pg_ctl" -D "$DIR/data" -m fast -w stop >/dev/null' EXIT
psql() { "$PGBIN/psql" -h "$DIR" -p 55481 -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

sed -n '/===== STUBS =====/,/===== END STUBS =====/p' "$SQL" | psql
psql -f "$REPO/supabase/migrations/229_spot_checks.sql"
psql -f "$REPO/supabase/migrations/230_spot_check_own_ticket.sql"
psql -f "$REPO/supabase/migrations/230_spot_check_own_ticket.sql"
echo "PASS 230 applies twice (idempotent)"
sed -n '/===== TESTS =====/,/===== END TESTS =====/p' "$SQL" | psql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'

# Rollback = re-run section 5 of 229 (the function and its revoke / grant).
sed -n '/^create or replace function public.spot_check_mark_line(/,/^grant execute on function public.spot_check_mark_line/p' "$REPO/supabase/migrations/229_spot_checks.sql" | psql
left=$(psql -tA -c "select position('own_ticket' in prosrc) from pg_proc where oid = 'public.spot_check_mark_line(uuid, text, text, text)'::regprocedure")
[ "$left" = "0" ] || { echo "FAIL rollback: own_ticket still in the function"; exit 1; }
echo "PASS rollback (229's function block) removes own_ticket"
echo "all 581 SQL checks passed"
