#!/usr/bin/env bash
# Task 509c — seed + per-role RLS matrix for migration 211 on a throwaway local Postgres (loopback TCP, no unix socket).
# Stand-ins for the tables/policies 211 touches (verbatim from migrations 026, 048, 147, 185, 186, 190):
#   before 211 vs after 211 (defaults): the ONLY change is developer allow -> deny on every staff operation;
#   admin / super_admin / pm unchanged, marketing / hr / client unchanged, client policies untouched;
#   narrowed / widened / missing-row cells, per-column guards (status vs soft delete vs seen), service_role / postgres bypass,
#   seed (25 rows, idempotent, no history, history trigger still logs), marker + grants, 211 without 196, rollback block.
# Usage: bash _docs/task/509c-rls.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new/unique per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54513; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg509c" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509c" -U "$(whoami)" >/dev/null || { echo "initdb failed (scratch dir must be fresh)"; exit 1; }
$B/pg_ctl -D "$S/pg509c" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509c.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
ok()   { echo "PASS  $1"; }
bad()  { echo "FAIL  $1"; FAIL=1; }
eq()   { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

P >/dev/null <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
create table profiles (id uuid primary key, role text not null, customer_id text);
create function get_my_role() returns text language sql stable security definer as $$ select role from profiles where id = auth.uid() $$;
create function get_my_customer_id() returns text language sql stable security definer as $$ select customer_id from profiles where id = auth.uid() $$;
-- inbox (026 tickets + 147 rename + 185/186 columns) and inbox_messages (026 ticket_messages + 190), policies verbatim from 048/147/026
create table inbox (id uuid primary key default gen_random_uuid(), customer_id text, subject text default 's', status text default 'open', priority text default 'normal',
  resolved_at timestamptz, updated_at timestamptz default now(),
  deleted_at timestamptz, deleted_by uuid, unread_count integer not null default 0, last_client_message_at timestamptz, seen_at timestamptz, seen_by uuid);
create table inbox_messages (id uuid primary key default gen_random_uuid(), inbox_id uuid references inbox(id) on delete cascade, visibility text not null default 'public',
  body text default 'b', deleted_at timestamptz, deleted_by uuid);
alter table inbox enable row level security; alter table inbox_messages enable row level security;
create policy inbox_staff_all on inbox for all to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer')) with check (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
create policy inbox_client_read on inbox for select to authenticated using (get_my_role() = 'client' and customer_id = get_my_customer_id());
create policy inbox_client_insert on inbox for insert to authenticated with check (get_my_role() = 'client' and customer_id = get_my_customer_id());
create policy inbox_messages_staff_all on inbox_messages for all to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer')) with check (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
create policy inbox_messages_client_read on inbox_messages for select to authenticated
  using (get_my_role() = 'client' and visibility = 'public' and exists (select 1 from inbox t where t.id = inbox_id and t.customer_id = get_my_customer_id()));
create policy inbox_messages_client_insert on inbox_messages for insert to authenticated
  with check (get_my_role() = 'client' and visibility = 'public' and exists (select 1 from inbox t where t.id = inbox_id and t.customer_id = get_my_customer_id()));
grant all on inbox, inbox_messages to authenticated, service_role;
grant select on profiles to authenticated, service_role;
insert into profiles values
 ('00000000-0000-0000-0000-000000000001','admin',null), ('00000000-0000-0000-0000-000000000002','super_admin',null),
 ('00000000-0000-0000-0000-000000000003','pm',null), ('00000000-0000-0000-0000-000000000004','developer',null),
 ('00000000-0000-0000-0000-000000000005','marketing',null), ('00000000-0000-0000-0000-000000000006','hr',null),
 ('00000000-0000-0000-0000-000000000007','client','C1');
insert into inbox (id, customer_id) values ('a0000000-0000-0000-0000-000000000001','C1'), ('a0000000-0000-0000-0000-000000000002','C2'), ('a0000000-0000-0000-0000-000000000003','C1');
insert into inbox_messages (id, inbox_id, visibility) values
 ('b0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','public'),
 ('b0000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','internal'),
 ('b0000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','public');
SQL
P -f "$M/196_role_permissions.sql" >/dev/null || { echo "196 failed"; exit 1; }
CNT() { P -c "select count(*) from role_permissions where action like 'desk.%'"; }

uid_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; marketing) echo 5;; hr) echo 6;; client) echo 7;; esac; }
try() {
  local who=$1 sql=$2 pre out
  case $who in
    service_role) pre="set local role service_role;";;
    postgres) pre="";;
    *) pre="set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-00000000000$(uid_of $who)',true);";;
  esac
  out=$(P 2>/dev/null <<SQL
begin; $pre
$sql
rollback;
SQL
) || { echo deny; return; }
  [ "$(echo "$out" | tail -1)" = "1" ] && echo allow || echo deny
}
upd() { echo "with u as (update $1 set $2 where $3 returning 1) select count(*) from u;"; }
I1='a0000000-0000-0000-0000-000000000001'; I2='a0000000-0000-0000-0000-000000000002'; I3='a0000000-0000-0000-0000-000000000003'
M1='b0000000-0000-0000-0000-000000000001'; M2='b0000000-0000-0000-0000-000000000002'; M3='b0000000-0000-0000-0000-000000000003'
OPS=(
 "inbox-select|select count(*) from inbox where id='$I1';"
 "inbox-insert|with i as (insert into inbox (customer_id, subject) values ('C1','n') returning 1) select count(*) from i;"
 "inbox-update-status|$(upd inbox "status='closed', resolved_at=now()" "id='$I1'")"
 "inbox-update-priority|$(upd inbox "priority='high'" "id='$I1'")"
 "inbox-update-seen|$(upd inbox "unread_count=0, seen_at=now()" "id='$I1'")"
 "inbox-soft-delete|$(upd inbox "deleted_at=now()" "id='$I1'")"
 "inbox-hard-delete|with d as (delete from inbox where id='$I3' returning 1) select count(*) from d;"
 "msg-select|select count(*) from inbox_messages where id='$M1';"
 "msg-insert-public|with i as (insert into inbox_messages (inbox_id, visibility) values ('$I1','public') returning 1) select count(*) from i;"
 "msg-insert-internal|with i as (insert into inbox_messages (inbox_id, visibility) values ('$I1','internal') returning 1) select count(*) from i;"
 "msg-update-body|$(upd inbox_messages "body='z'" "id='$M1'")"
 "msg-update-body-internal|$(upd inbox_messages "body='z'" "id='$M2'")"
 "msg-update-visibility|$(upd inbox_messages "visibility='internal'" "id='$M1'")"
 "msg-soft-delete|$(upd inbox_messages "deleted_at=now()" "id='$M3'")"
 "msg-hard-delete|with d as (delete from inbox_messages where id='$M3' returning 1) select count(*) from d;"
 "client-select-own|select count(*) from inbox where id='$I1';"
 "client-select-other|select count(*) from inbox where id='$I2';"
 "client-msg-read-public|select count(*) from inbox_messages where id='$M1';"
 "client-msg-read-internal|select count(*) from inbox_messages where id='$M2';"
 "client-insert-own-thread|with i as (insert into inbox (customer_id, subject) values ('C1','c') returning 1) select count(*) from i;"
 "client-insert-other-thread|with i as (insert into inbox (customer_id, subject) values ('C2','c') returning 1) select count(*) from i;"
 "client-msg-insert-public|with i as (insert into inbox_messages (inbox_id, visibility) values ('$I1','public') returning 1) select count(*) from i;"
 "client-msg-insert-internal|with i as (insert into inbox_messages (inbox_id, visibility) values ('$I1','internal') returning 1) select count(*) from i;"
)
ROLES=(admin super_admin pm developer marketing hr client)
matrix() { : > "$1"; for r in "${ROLES[@]}"; do for o in "${OPS[@]}"; do echo "$r|${o%%|*}|$(try "$r" "${o#*|}")" >> "$1"; done; done; }
cell() { grep "^$2|$3|" "$1" | cut -d'|' -f3; }

echo "== before 211 (old policies)"
matrix "$S/m_before.txt"
eq "before: developer reads the inbox (the drift)" "$(cell "$S/m_before.txt" developer inbox-select)" allow
eq "before: developer replies (message insert)" "$(cell "$S/m_before.txt" developer msg-insert-public)" allow
eq "before: pm reads the inbox" "$(cell "$S/m_before.txt" pm inbox-select)" allow
eq "before: marketing denied" "$(cell "$S/m_before.txt" marketing inbox-select)" deny
eq "before: client reads own thread" "$(cell "$S/m_before.txt" client client-select-own)" allow

echo "== apply 211"
P -f "$M/211_desk_rls_my_permission.sql" >/dev/null 2>"$S/err208.txt" && ok "211 applies" || { bad "211 failed: $(head -3 "$S/err208.txt")"; exit 1; }
eq "seed rows" "$(CNT)" 25
eq "seed wrote no history" "$(P -c "select count(*) from role_permissions_history where action like 'desk.%'")" 0
eq "pm seeded all" "$(P -c "select count(*) from role_permissions where role='pm' and action like 'desk.%' and scope='all'")" 5
eq "non-pm seeded none" "$(P -c "select count(*) from role_permissions where role<>'pm' and action like 'desk.%' and scope='none'")" 20
eq "history trigger still enabled" "$(P -c "select count(*) from pg_trigger where tgrelid='role_permissions'::regclass and tgenabled='O' and not tgisinternal")" 2
P -f "$M/211_desk_rls_my_permission.sql" >/dev/null 2>&1 && ok "211 is idempotent (second run)" || bad "211 second run failed"
eq "still 25 rows after re-run" "$(CNT)" 25
eq "old *_staff_all policies are gone" "$(P -c "select count(*) from pg_policies where policyname in ('inbox_staff_all','inbox_messages_staff_all')")" 0
eq "client policies untouched (4)" "$(P -c "select count(*) from pg_policies where policyname in ('inbox_client_read','inbox_client_insert','inbox_messages_client_read','inbox_messages_client_insert')")" 4

echo "== after 211 (defaults): only developer changes, allow -> deny"
matrix "$S/m_after.txt"
sed -E 's/^developer\|([^|]*)\|.*/developer|\1|deny/' "$S/m_before.txt" > "$S/m_expected.txt"
if diff "$S/m_expected.txt" "$S/m_after.txt" >/dev/null; then ok "after = before with developer denied everywhere"; else bad "unexpected matrix change"; diff "$S/m_expected.txt" "$S/m_after.txt" | head -20; fi
changed=$(diff "$S/m_before.txt" "$S/m_after.txt" | grep -c '^>' || true)
echo "      cells changed vs before: $changed (all developer allow -> deny)"
eq "no non-developer cell changed" "$(diff "$S/m_before.txt" "$S/m_after.txt" | grep '^>' | grep -vc '^> developer|')" 0

echo "== narrowed / widened / missing rows"
setrow() { P -c "insert into role_permissions (role, action, scope) values ('$1', '$2', '$3') on conflict (role, action) do update set scope = excluded.scope" >/dev/null; }
chk() { eq "$1" "$(try "$2" "$3")" "$4"; }
OP() { local n=$1; for o in "${OPS[@]}"; do [ "${o%%|*}" = "$n" ] && { echo "${o#*|}"; return; }; done; }
# pm narrowed
setrow pm desk.reply none
chk "pm no reply: inbox insert denied" pm "$(OP inbox-insert)" deny
chk "pm no reply but add_note: message insert still allowed" pm "$(OP msg-insert-internal)" allow
setrow pm desk.add_note none
chk "pm no reply, no note: message insert denied" pm "$(OP msg-insert-public)" deny
chk "pm no reply, no note, delete_restore all: body edit denied (delete_restore never covers an edit)" pm "$(OP msg-update-body)" deny
chk "pm no reply, no note, delete_restore all: message soft delete still allowed" pm "$(OP msg-soft-delete)" allow
setrow pm desk.delete_restore none
chk "pm no reply/note/delete_restore: message update denied" pm "$(OP msg-update-body)" deny
chk "pm no delete_restore: message soft delete denied" pm "$(OP msg-soft-delete)" deny
chk "pm no delete_restore: message hard delete denied" pm "$(OP msg-hard-delete)" deny
chk "pm no delete_restore: thread soft delete denied (guard)" pm "$(OP inbox-soft-delete)" deny
chk "pm no delete_restore: thread hard delete denied" pm "$(OP inbox-hard-delete)" deny
chk "pm no delete_restore: status change still allowed" pm "$(OP inbox-update-status)" allow
chk "pm still reads" pm "$(OP inbox-select)" allow
setrow pm desk.reply all; setrow pm desk.add_note all; setrow pm desk.delete_restore all
setrow pm desk.set_status none
chk "pm no set_status: status denied (guard)" pm "$(OP inbox-update-status)" deny
chk "pm no set_status: priority (other column) denied (guard)" pm "$(OP inbox-update-priority)" deny
chk "pm no set_status: seen allowed (view_inbox)" pm "$(OP inbox-update-seen)" allow
chk "pm no set_status: soft delete allowed (delete_restore)" pm "$(OP inbox-soft-delete)" allow
setrow pm desk.set_status all
setrow pm desk.view_inbox none
chk "pm no view_inbox: inbox select denied" pm "$(OP inbox-select)" deny
chk "pm no view_inbox: message select denied" pm "$(OP msg-select)" deny
chk "pm no view_inbox: nothing visible so status update touches 0 rows" pm "$(OP inbox-update-status)" deny
setrow pm desk.view_inbox all
chk "pm restored" pm "$(OP inbox-update-status)" allow
# developer widened
for k in view_inbox reply set_status add_note delete_restore; do setrow developer desk.$k all; done
chk "developer widened: select" developer "$(OP inbox-select)" allow
chk "developer widened: status" developer "$(OP inbox-update-status)" allow
chk "developer widened: message insert" developer "$(OP msg-insert-public)" allow
chk "developer widened: soft delete" developer "$(OP inbox-soft-delete)" allow
chk "marketing still denied (no rows widened)" marketing "$(OP inbox-select)" deny
setrow developer desk.set_status none; setrow developer desk.delete_restore none
chk "developer view+reply+note only: status denied" developer "$(OP inbox-update-status)" deny
chk "developer view only-ish: seen allowed" developer "$(OP inbox-update-seen)" allow
chk "developer no delete_restore: soft delete denied" developer "$(OP inbox-soft-delete)" deny
chk "developer no delete_restore: message soft delete denied (guard)" developer "$(OP msg-soft-delete)" deny
chk "developer still replies" developer "$(OP msg-insert-public)" allow
for k in view_inbox reply set_status add_note delete_restore; do setrow developer desk.$k none; done
chk "developer back to none" developer "$(OP inbox-select)" deny
# developer with ONE message key (view_inbox always on so the rows are visible): visibility-checked insert + guarded update
setd() { for k in reply add_note delete_restore; do setrow developer desk.$k none; done; setrow developer desk.view_inbox all; for k in "$@"; do setrow developer desk.$k all; done; }
setd reply
chk "dev only reply: public insert allowed" developer "$(OP msg-insert-public)" allow
chk "dev only reply: internal insert denied" developer "$(OP msg-insert-internal)" deny
chk "dev only reply: public body edit allowed" developer "$(OP msg-update-body)" allow
chk "dev only reply: internal body edit denied" developer "$(OP msg-update-body-internal)" deny
chk "dev only reply: public -> internal denied (needs add_note too)" developer "$(OP msg-update-visibility)" deny
chk "dev only reply: message soft delete denied" developer "$(OP msg-soft-delete)" deny
chk "dev only reply: message hard delete denied" developer "$(OP msg-hard-delete)" deny
setd add_note
chk "dev only add_note: internal insert allowed" developer "$(OP msg-insert-internal)" allow
chk "dev only add_note: public insert denied" developer "$(OP msg-insert-public)" deny
chk "dev only add_note: internal body edit allowed" developer "$(OP msg-update-body-internal)" allow
chk "dev only add_note: public body edit denied" developer "$(OP msg-update-body)" deny
chk "dev only add_note: public -> internal denied (needs reply too)" developer "$(OP msg-update-visibility)" deny
chk "dev only add_note: message soft delete denied" developer "$(OP msg-soft-delete)" deny
setd delete_restore
chk "dev only delete_restore: public insert denied" developer "$(OP msg-insert-public)" deny
chk "dev only delete_restore: internal insert denied" developer "$(OP msg-insert-internal)" deny
chk "dev only delete_restore: public body edit denied" developer "$(OP msg-update-body)" deny
chk "dev only delete_restore: internal body edit denied" developer "$(OP msg-update-body-internal)" deny
chk "dev only delete_restore: visibility change denied" developer "$(OP msg-update-visibility)" deny
chk "dev only delete_restore: message soft delete allowed" developer "$(OP msg-soft-delete)" allow
chk "dev only delete_restore: message hard delete allowed" developer "$(OP msg-hard-delete)" allow
chk "dev only delete_restore: body + soft delete in ONE update denied (body is an edit)" developer "$(upd inbox_messages "body='z', deleted_at=now()" "id='$M3'")" deny
setd reply add_note
chk "dev reply+add_note: public -> internal allowed" developer "$(OP msg-update-visibility)" allow
chk "dev reply+add_note: both inserts allowed" developer "$(OP msg-insert-internal)" allow
chk "dev reply+add_note: message soft delete still denied" developer "$(OP msg-soft-delete)" deny
setd reply delete_restore
chk "dev reply+delete_restore: public body edit allowed" developer "$(OP msg-update-body)" allow
chk "dev reply+delete_restore: internal body edit denied" developer "$(OP msg-update-body-internal)" deny
chk "dev reply+delete_restore: soft delete allowed" developer "$(OP msg-soft-delete)" allow
for k in view_inbox reply add_note delete_restore; do setrow developer desk.$k none; done
# pm at the defaults keeps every message operation (admin/pm hold all keys)
for o in msg-insert-public msg-insert-internal msg-update-body msg-update-body-internal msg-update-visibility msg-soft-delete msg-hard-delete; do chk "pm defaults: $o allowed" pm "$(OP $o)" allow; chk "admin: $o allowed" admin "$(OP $o)" allow; done
# marketing with only view_inbox sees the inbox (DB level; the catalog ceiling keeps Settings from granting it)
setrow marketing desk.view_inbox all
chk "marketing view_inbox row: select allowed at DB level" marketing "$(OP inbox-select)" allow
chk "marketing view_inbox row: writes denied" marketing "$(OP inbox-update-status)" deny
setrow marketing desk.view_inbox none
# missing rows -> none
P -c "alter table role_permissions disable trigger role_permissions_log; delete from role_permissions where action like 'desk.%'; alter table role_permissions enable trigger role_permissions_log;" >/dev/null
chk "no desk rows: admin still allowed" admin "$(OP inbox-select)" allow
chk "no desk rows: super_admin still allowed" super_admin "$(OP inbox-update-status)" allow
chk "no desk rows: pm denied (my_permission = none)" pm "$(OP inbox-select)" deny
chk "no desk rows: client policies unaffected" client "$(OP client-select-own)" allow
P -f "$M/211_desk_rls_my_permission.sql" >/dev/null 2>&1 && eq "re-applying 211 restores the 25 rows" "$(CNT)" 25
chk "pm allowed again" pm "$(OP inbox-select)" allow

echo "== guard bypass: service_role / postgres"
chk "service_role updates any column" service_role "$(upd inbox "status='closed', deleted_at=now()" "id='$I1'")" allow
chk "postgres updates any column" postgres "$(upd inbox "priority='x', deleted_at=now()" "id='$I1'")" allow
chk "service_role soft-deletes a message" service_role "$(OP msg-soft-delete)" allow

echo "== marker and grants"
eq "desk_rls_converted() as authenticated" "$(P -c "begin; set local role authenticated; select desk_rls_converted(); rollback;" | grep -c '^t$')" 1
eq "desk_rls_converted() as anon is denied" "$(P -c "begin; set local role anon; select desk_rls_converted(); rollback;" 2>&1 | grep -c 'permission denied')" 1
eq "desk_rls_converted() as service_role" "$(P -c "begin; set local role service_role; select desk_rls_converted(); rollback;" | grep -c '^t$')" 1

echo "== 211 refuses to run without 196"
$B/psql -h 127.0.0.1 -p $PORT -d postgres -qAt -c "create database nopre;" >/dev/null
$B/psql -h 127.0.0.1 -p $PORT -d nopre -qAt -c "create table inbox (id int); create table inbox_messages (id int);" >/dev/null
out=$($B/psql -h 127.0.0.1 -p $PORT -d nopre -v ON_ERROR_STOP=1 -qAt -f "$M/211_desk_rls_my_permission.sql" 2>&1 || true)
echo "$out" | grep -q "needs migration 196" && ok "211 without 196 raises" || bad "211 without 196 did not raise: $out"

echo "== rollback block from the 211 header restores the old matrix"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/211_desk_rls_my_permission.sql" | grep -E '^-- ' | sed -e 's/^-- //' \
  | grep -vE '^(─|then re-apply|cell, which|Rollback)' > "$S/rollback208.sql"
P -f "$S/rollback208.sql" >/dev/null 2>"$S/errrb208.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb208.txt")"
eq "desk rows cleared" "$(CNT)" 0
eq "marker dropped" "$(P -c "select count(*) from pg_proc where proname='desk_rls_converted'")" 0
matrix "$S/m_rolled.txt"
diff "$S/m_before.txt" "$S/m_rolled.txt" >/dev/null && ok "after rollback the matrix equals the pre-211 matrix" || { bad "rollback matrix differs"; diff "$S/m_before.txt" "$S/m_rolled.txt" | head; }

echo; [ $FAIL -eq 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
