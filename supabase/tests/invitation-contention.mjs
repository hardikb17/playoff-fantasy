// Explicitly authorized development runs only. This test commits synthetic rows.
// Run from repository root. See docs/INVITATIONS.md for cleanup and limits.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

const ref = "yxpuuraezuhsnddlluvt";
const run = randomUUID();
const accounts = [];
const leagues = [randomUUID(), randomUUID()];
const tables = [
  "app_private.invitation_audit_events", "app_private.invitation_delivery_attempts",
  "app_private.invitation_requests", "app_private.league_invitations",
  "public.league_memberships", "public.leagues",
];
const ids = leagues.map(id => `'${id}'`).join(",");
const filter = table => `${table === "public.leagues" ? "id" : "league_id"} in (${ids})`;
const counts = tables.map(t => `(select count(*) from ${t} where ${filter(t)})`).join("+");

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function cli(args, input = "") {
  const link = JSON.parse(readFileSync("supabase/.temp/linked-project.json", "utf8"));
  check(link.ref === ref && link.name === "playoff-fantasy-dev" &&
    readFileSync("supabase/.temp/project-ref", "utf8").trim() === ref, "Development link required");
  return new Promise((resolve, reject) => {
    // Use the authenticated CLI version. Keep all API keys and SQL inputs in memory.
    const child = execFile("npx", ["--yes", "supabase@2.122.0", ...args, "-o", "json"],
      (error, stdout, stderr) => {
        if (error) {
          const code = stderr.match(/SQLSTATE [A-Z0-9]{5}/)?.[0] ?? "CLI failure";
          const reason = stderr.match(/TEST: [a-z ]+/i)?.[0] ?? "";
          reject(new Error(`${code} ${reason}`));
          return;
        }
        try { resolve(JSON.parse(stdout)); } catch { reject(new Error("Invalid CLI response")); }
      });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
async function sql(statement) {
  return (await cli(["db", "query", "--linked", "--file", "/dev/stdin"], statement)).rows;
}

function actor(id) {
  return `set local "request.jwt.claim.sub" = '${id}';
    set local "request.jwt.claims" = '{"sub":"${id}","role":"authenticated"}';
    set local role authenticated;`;
}

async function test(league, stale) {
  const mode = stale ? "repeatable read" : "read committed";
  const winner = randomUUID(), loser = randomUUID();
  const issue = (key, side) => `public.issue_invitation('${league}','${key}',
    'SYNTHETIC ${side}','${side}-${league}@example.invalid')`;
  const a = issue(winner, "winner"), b = issue(loser, "contender");
  const label = `pf-${league}`;
  const first = `begin isolation level read committed;
    set local statement_timeout='30s';
    ${actor(accounts[0])}
    do $$ begin
      if ${a}->>'status' is distinct from 'prepared' then raise exception 'TEST: winner failed'; end if;
    end $$;
    reset role;
    do $$ begin
      for i in 1..200 loop
        perform pg_stat_clear_snapshot();
        if exists (select 1 from pg_stat_activity s where s.pid<>pg_backend_pid()
          and position('${label}' in s.query)>0
          and pg_backend_pid()=any(pg_blocking_pids(s.pid))) then return; end if;
        perform pg_sleep(0.1);
      end loop;
      raise exception 'TEST: no matching blocked contender';
    end $$;
    select 'observed blocking' as evidence;
    commit;`;
  const second = `/* ${label} */ begin isolation level ${mode};
    set local statement_timeout='30s';
    ${actor(accounts[1])}
    do $$ begin
      if current_setting('transaction_isolation') <> '${mode}' then raise exception 'TEST: isolation mismatch'; end if;
      ${stale ? `begin
        perform ${b};
        raise exception 'TEST: missing serialization error';
      exception when sqlstate '40001' then null; end;` :
      `if ${b}->>'status' is distinct from 'capacity_full' then raise exception 'TEST: loser overbooked'; end if;`}
    end $$;
    select '${stale ? "40001" : "capacity_full"}' as evidence;
    ${stale ? "rollback" : "commit"};`;

  // Both processes must finish before any fixture cleanup, including on failure.
  const results = await Promise.allSettled([sql(first), delay(3500).then(() => sql(second))]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  check(results[0].value[0]?.evidence === "observed blocking" &&
    results[1].value[0]?.evidence === (stale ? "40001" : "capacity_full"), "Missing evidence");
  console.log(mode, ...results.map(r => r.value[0].evidence));

  const requests = `from app_private.invitation_requests where league_id='${league}'`;
  const record = key => `(select result ${requests} and request_key='${key}'
    and actor_user_id='${key === winner ? accounts[0] : accounts[1]}' and operation='issue')`;
  const snapshot = `(select jsonb_agg(to_jsonb(r) order by r.id)
    from app_private.invitation_requests r where r.league_id='${league}')`;
  const retry = `begin isolation level ${mode};
    do $$ begin
      if (select count(*) ${requests}) <> ${stale ? 1 : 2} or
         ${record(winner)}->>'status' is distinct from 'prepared' or
         ${stale ? record(loser)+" is not null" : record(loser)+"->>'status' is distinct from 'capacity_full'"}
      then raise exception 'TEST: wrong committed outcomes'; end if;
    end $$;
    ${actor(accounts[1])}
    do $$ begin
      if ${b}->>'status' is distinct from 'capacity_full' then raise exception 'TEST: retry overbooked'; end if;
    end $$;
    commit;`;
  await sql(retry);
  // Check a fresh committed snapshot before either replay can recreate a missing row.
  const [row] = await sql(`begin;
    do $$ begin
      if (select count(*) ${requests}) <> 2 or
         ${record(loser)} is distinct from '{"status":"capacity_full"}'::jsonb or
         ${record(winner)}->>'status' is distinct from 'prepared'
      then raise exception 'TEST: retry did not persist both outcomes'; end if;
      perform set_config('pf.snapshot',${snapshot}::text,true);
    end $$;
    ${actor(accounts[0])}
    do $$ begin perform set_config('pf.result',(${a})::text,true); end $$;
    reset role;
    ${actor(accounts[1])}
    do $$ begin
      if ${b}->>'status' is distinct from 'capacity_full' then raise exception 'TEST: replay failed'; end if;
    end $$;
    reset role;
    select current_setting('pf.snapshot')::jsonb=${snapshot} and
      current_setting('pf.result')::jsonb=${record(winner)} and
      ${record(loser)} = '{"status":"capacity_full"}'::jsonb and
      (select count(*) ${requests})=2 and
      (select count(*) from app_private.league_invitations where league_id='${league}')=1 and
      exists(select 1 from app_private.league_invitations where league_id='${league}'
        and state='pending' and expires_at>clock_timestamp() and id=(${record(winner)}->>'invitation_id')::uuid) and
      (select count(*) from app_private.invitation_delivery_attempts where league_id='${league}')=1 and
      (select count(*) from app_private.invitation_audit_events where league_id='${league}')=1 and
      exists(select 1 from app_private.invitation_requests r
        join app_private.invitation_delivery_attempts d on d.request_id=r.id
        join app_private.invitation_audit_events e on e.request_id=r.id and e.invitation_id=d.invitation_id
        where r.league_id='${league}' and r.request_key='${winner}' and r.actor_user_id='${accounts[0]}'
          and d.id=(r.result->>'attempt_id')::uuid and d.state='prepared'
          and d.invitation_id=(r.result->>'invitation_id')::uuid and e.event_type='issued'
          and e.actor_user_id=r.actor_user_id) and
      (select count(*) from public.league_memberships where league_id='${league}' and departed_at is null)+1
        =(select manager_count from public.leagues where id='${league}') as ok;
    rollback;`);
  check(row?.ok, "Final invariant failed");
  console.log(mode, "PASS: retry and replay, one reservation, two outcomes, one attempt and audit event");
}

async function main() {
  check(process.argv[2] === ref, "Pass the authorized development ref");
  const prefix = "pf3b2-" + run;
  const baseline = `select (${counts}) as app_rows,
    (select count(*) from auth.users where email in ('${prefix}-0@example.invalid','${prefix}-1@example.invalid')) as fixtures`;
  const empty = async () => {
    const [row] = await sql(baseline);
    check(Number(row.app_rows) === 0 && Number(row.fixtures) === 0, "Fixture count mismatch");
  };
  await empty();
  const keys = await cli(["projects","api-keys","--project-ref",ref,"--reveal"]);
  const key = (Array.isArray(keys) ? keys : keys.api_keys ?? keys.keys).find(k => k.name === "service_role")?.api_key;
  check(key, "Admin API unavailable");
  const { admin } = createClient(`https://${ref}.supabase.co`,key,
    {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}).auth;
  console.log("Synthetic cleanup label:", prefix);
  try {
    for (let i=0; i<2; i++) {
      const { data, error } = await admin.createUser({email:`${prefix}-${i}@example.invalid`, email_confirm:true});
      check(!error && data.user?.id, "Fixture creation failed");
      accounts.push(data.user.id);
      check(data.user.email_confirmed_at, "Unconfirmed fixture");
    }
    await sql(`begin;
      ${leagues.map(id => `insert into public.leagues(id,name,season_year,manager_count,draft_rounds)
        values ('${id}','SYNTHETIC ${prefix}',2026,3,8);
        insert into public.league_memberships(league_id,user_id,display_name,role) values
        ('${id}','${accounts[0]}','SYNTHETIC A','commissioner'),
        ('${id}','${accounts[1]}','SYNTHETIC B','commissioner');`).join("\n")}
      commit;`);
    await test(leagues[0],false);
    await test(leagues[1],true);
  } finally {
    await sql(`begin;
      do $$ begin
        if exists(select 1 from public.leagues where id in (${ids}) and name <> 'SYNTHETIC ${prefix}')
        then raise exception 'TEST: cleanup scope mismatch'; end if;
      end $$;
      ${tables.map(t=>`delete from ${t} where ${filter(t)};`).join("\n")}
      commit;`);
    const removed = await Promise.allSettled(accounts.map(id=>admin.deleteUser(id)));
    await empty();
    if (accounts.length) {
      const [remaining] = await sql(`select count(*) as n from auth.users
        where id in (${accounts.map(id => `'${id}'`).join(",")})`);
      check(Number(remaining.n) === 0, "Temporary Auth IDs remain");
    }
    check(removed.every(r=>r.status==="fulfilled" && !r.value.error), "Auth cleanup failed");
    console.log("Cleanup PASS: zero fixture rows and zero temporary Auth users");
  }
}
main().catch(error => {
  console.error("Contention check failed:", /^(SQLSTATE|CLI failure)/.test(error.message)
    ? error.message : "check fixture setup, assertions and cleanup");
  process.exitCode = 1;
});
