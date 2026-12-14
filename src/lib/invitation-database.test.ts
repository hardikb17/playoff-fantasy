import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// Disposable in-memory PostgreSQL with synthetic roles and identity rows.
// No Supabase endpoint, Auth provisioning, email provider or network.
test("local PostgreSQL: invitation regression and privileged delivery lifecycle", async () => {
  const db = new PGlite();
  const users = Array.from({ length: 4 }, () => crypto.randomUUID());
  const league = crypto.randomUUID();
  const actor = users[0];
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      grant usage on schema auth to authenticated,anon,service_role;
      create table auth.users as select * from (values
        ${users.map((id, i) => `('${id}'::uuid,'fixture${i}@example.invalid',${i === 3 ? "null" : "now()"})`).join(",")}
      ) as fixtures(id,email,email_confirmed_at);
      alter table auth.users add primary key(id);
    `);
    for (const file of readdirSync("supabase/migrations").filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
    }
    for (const file of ["foundation-verification", "league-membership-reads", "league-invitations"]) {
      const sql = readFileSync(`supabase/tests/${file}.sql`, "utf8").replace(
        /REPLACE_WITH_(?:UN)?CONFIRMED_(?:TEST_AUTH_USER_)?([ABCD])_UUID/g, (_, c) => users["ABCD".indexOf(c)]);
      const results = await db.exec(sql);
      assert.ok(results.some(r => r.rows.some(row => Object.values(row as object).includes("PASS"))));
    }

    await db.exec(`
      insert into public.nfl_seasons values(2026,2027,now());
      insert into public.leagues(id,name,season_year,manager_count,draft_rounds)
        values('${league}','SYNTHETIC',2026,3,8);
      insert into public.league_memberships(league_id,user_id,display_name,role)
        values('${league}','${actor}','A','commissioner');
      set "request.jwt.claim.sub" = '${actor}';
    `);
    const call = async (role: string, expression: string) => {
      try {
        const result = await db.exec(`begin; set local role ${role}; select ${expression} as result; commit;`);
        return (result[2].rows[0] as {result: Record<string, string>}).result;
      } catch (e) { await db.exec("rollback;"); throw e; }
    };
    const issue = await call("authenticated", `public.issue_invitation('${league}',gen_random_uuid(),'B','fixture1@example.invalid')`);
    const id = issue.invitation_id;
    const lease = crypto.randomUUID();
    const transition = (step: string, attempt = issue.attempt_id, owner = actor, key = lease, body = "null") =>
      `public.invitation_dispatch('${league}','${attempt}','${owner}','${key}','${step}',${body})`;
    const admin = (expr: string) => call("service_role",expr);
    const resend = () => call("authenticated",`public.prepare_invitation_resend('${league}','${id}',gen_random_uuid())`);
    const age = () => db.exec(`update app_private.league_invitations set created_at=created_at-interval '2 minutes',
      expires_at=expires_at-interval '2 minutes',last_prepared_at=last_prepared_at-interval '61 seconds' where id='${id}';
      update app_private.invitation_delivery_attempts set deadline=now()-interval '1 second' where state='sending';`);
    for (const role of ["anon","authenticated"]) {
      await assert.rejects(call(role, transition("accepted")), {code:"42501"});
    }
    assert.equal((await admin(transition("start",issue.attempt_id,users[1]))).status,"unavailable");
    await db.exec(`insert into public.league_scoring_versions(league_id,version) values('${league}',1);
      insert into public.drafts(league_id,season_year,scoring_version,manager_count,rounds,status,
        order_finalized_at,pool_finalized_at,frozen_at,started_at,pick_cutoff_at)
        values('${league}',2026,1,3,8,'paused',now(),now(),now(),now(),now()+interval '1 day');`);
    assert.equal((await admin(transition("start"))).status,"unavailable");
    await db.exec("delete from public.drafts");
    const grant = await admin(transition("start"));
    assert.equal(grant.email,"fixture1@example.invalid");
    assert.deepEqual(await admin(transition("start")), {status:"sending"});
    assert.equal((await resend()).status,"cooldown");
    const payload = JSON.stringify({to:grant.email,from:"test@example.invalid",subject:"Synthetic",text:"Review"});
    const notify = (body: string) => transition("notify", issue.attempt_id, actor, lease, `'${body}'`);
    assert.equal((await admin(notify('{"to":"other@example.invalid"}'))).status,"unavailable");
    await db.exec("update public.league_memberships set role='member'");
    assert.equal((await admin(notify(payload))).status,"unavailable");
    await db.exec("update public.league_memberships set role='commissioner'");
    const stored = await admin(notify(payload));
    assert.equal(stored.body,payload);
    assert.equal((await admin(notify(payload))).status,"unavailable");
    await age();
    const projection = await call("authenticated",`public.list_commissioner_invitations('${league}')->0`);
    assert.equal(projection.attempt_state,"unknown");
    assert.equal(projection.notification_body, undefined);
    const next = await resend();
    const secondLease = crypto.randomUUID();
    const retry = await admin(transition("start",next.attempt_id,actor,secondLease));
    assert.equal(retry.body,payload);
    assert.equal(retry.key,stored.key);
    assert.equal((await admin(transition("accepted"))).status,"unavailable");
    assert.equal((await admin(transition("accepted",next.attempt_id))).status,"unavailable");
    const finish = (step: string) => admin(transition(step,next.attempt_id,actor,secondLease));
    assert.equal((await finish("accepted")).status,"accepted");
    assert.equal((await finish("failed")).status,"accepted");
    await age();
    const third = await resend();
    const thirdLease = crypto.randomUUID();
    const thirdStart = await admin(transition("start",third.attempt_id,actor,thirdLease));
    assert.equal(thirdStart.body,null);
    assert.equal((await admin(transition("failed",third.attempt_id,actor,thirdLease))).status,"failed");
    assert.equal((await resend()).status,"cooldown");
    await age();
    const fourth = await resend();
    await call("authenticated",`public.revoke_invitation('${league}','${id}',gen_random_uuid())`);
    assert.equal((await admin(transition("start",fourth.attempt_id,actor,crypto.randomUUID()))).status,"unavailable");
    // An already-admitted network call may finish after revocation. Its
    // completion records the provider outcome without granting membership.
    const late = await call("authenticated", `public.issue_invitation('${league}',gen_random_uuid(),'C','fixture2@example.invalid')`);
    const lateLease = crypto.randomUUID();
    assert.equal((await admin(transition("start",late.attempt_id,actor,lateLease))).status,"admitted");
    await call("authenticated",`public.revoke_invitation('${league}','${late.invitation_id}',gen_random_uuid())`);
    assert.equal((await admin(transition("accepted",late.attempt_id,actor,lateLease))).status,"accepted");
    await db.exec(`set "request.jwt.claim.sub" = '${users[2]}'`);
    assert.equal((await call("authenticated",`public.claim_invitation('${league}','${late.invitation_id}',gen_random_uuid())`)).status,"unavailable");
  } finally { await db.close(); }
});
