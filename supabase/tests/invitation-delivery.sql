-- Development postgres only, after the four migrations and 2026 season setup.
-- Privately replace A/B with dedicated confirmed Auth fixture IDs. No provider calls.
-- Run the entire transaction. Require PASS and ROLLBACK. On error issue ROLLBACK.
begin;
set local statement_timeout='30s';
do $delivery$
declare
  actor uuid := 'REPLACE_WITH_CONFIRMED_A_UUID';
  recipient uuid := 'REPLACE_WITH_CONFIRMED_B_UUID';
  league uuid := gen_random_uuid();
  offer uuid;
  attempt uuid;
  next_attempt uuid;
  lease uuid := gen_random_uuid();
  next_lease uuid := gen_random_uuid();
  address text;
  payload text;
  response jsonb;
  fn regprocedure := 'public.invitation_dispatch(uuid,uuid,uuid,uuid,text,text)'::regprocedure;
begin
  if actor=recipient or (select count(*) from auth.users where id in (actor,recipient)
    and email_confirmed_at is not null and email is not null and deleted_at is null)<>2 then
    raise exception 'Two confirmed fixtures required';
  end if;
  select app_private.normalize_invitation_email(email) into strict address from auth.users where id=recipient;
  payload := jsonb_build_object('to',address,'from','sender@example.invalid',
    'subject','SYNTHETIC','text','No email is sent by this SQL test')::text;

  if has_function_privilege('authenticated',fn,'EXECUTE') or has_function_privilege('anon',fn,'EXECUTE')
    or not has_function_privilege('service_role',fn,'EXECUTE')
    or not exists(select 1 from pg_proc where oid=fn and prosecdef and proowner='postgres'::regrole
      and 'search_path=""'=any(proconfig)) then raise exception 'Unsafe dispatch ACL or function'; end if;

  insert into public.leagues(id,name,season_year,manager_count,draft_rounds)
    values(league,'SYNTHETIC delivery verification',2026,2,8);
  insert into public.league_memberships(league_id,user_id,display_name,role)
    values(league,actor,'SYNTHETIC A','commissioner');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  response := public.issue_invitation(league,gen_random_uuid(),'SYNTHETIC B',address);
  if response->>'status' is distinct from 'prepared' then raise exception 'Issue failed'; end if;
  offer := (response->>'invitation_id')::uuid;
  attempt := (response->>'attempt_id')::uuid;
  begin
    perform public.invitation_dispatch(league,attempt,actor,lease,'accepted');
    raise exception 'Authenticated user could invoke dispatch';
  exception when insufficient_privilege then null; end;
  execute 'reset role';

  -- Simulate already-frozen storage only, not a live draft-start race.
  insert into public.league_scoring_versions(league_id,version) values(league,1);
  insert into public.drafts(league_id,season_year,scoring_version,manager_count,rounds,status,
    order_finalized_at,pool_finalized_at,frozen_at,started_at,pick_cutoff_at)
    values(league,2026,1,2,8,'paused',now(),now(),now(),now(),now()+interval '1 day');
  execute 'set local role service_role';
  if public.invitation_dispatch(league,attempt,actor,lease,'start')->>'status' is distinct from 'unavailable'
    then raise exception 'Frozen draft admitted'; end if;
  execute 'reset role';
  delete from public.drafts where league_id=league;

  execute 'set local role service_role';
  if public.invitation_dispatch(league,attempt,recipient,lease,'start')->>'status' is distinct from 'unavailable'
    then raise exception 'Wrong actor admitted'; end if;
  response := public.invitation_dispatch(league,attempt,actor,lease,'start');
  if response->>'email' is distinct from address or response->>'status' is distinct from 'admitted'
    then raise exception 'Admission failed'; end if;
  if public.invitation_dispatch(league,attempt,actor,next_lease,'start') is distinct from '{"status":"sending"}'::jsonb
    then raise exception 'Duplicate admitted'; end if;
  if public.invitation_dispatch(league,attempt,actor,lease,'notify','{"to":"wrong@example.invalid"}')->>'status'
    is distinct from 'unavailable' then raise exception 'Changed recipient admitted'; end if;
  execute 'reset role';
  update public.league_memberships set role='member' where league_id=league;
  execute 'set local role service_role';
  if public.invitation_dispatch(league,attempt,actor,lease,'notify',payload)->>'status' is distinct from 'unavailable'
    then raise exception 'Demoted actor admitted'; end if;
  execute 'reset role';
  update public.league_memberships set role='commissioner' where league_id=league;
  execute 'set local role service_role';
  response := public.invitation_dispatch(league,attempt,actor,lease,'notify',payload);
  if response->>'body' is distinct from payload or response->>'key' is distinct from attempt::text
    then raise exception 'Notification admission failed'; end if;
  if public.invitation_dispatch(league,attempt,actor,lease,'notify',payload)->>'status' is distinct from 'unavailable'
    then raise exception 'Notification admitted twice'; end if;
  execute 'reset role';
  execute 'set local role authenticated';
  if public.prepare_invitation_resend(league,offer,gen_random_uuid())->>'status' is distinct from 'cooldown'
    then raise exception 'Missing cooldown'; end if;
  execute 'reset role';

  -- Age only the newly generated fixture.
  update app_private.league_invitations set created_at=created_at-interval '2 minutes',
    expires_at=expires_at-interval '2 minutes',last_prepared_at=last_prepared_at-interval '61 seconds' where id=offer;
  update app_private.invitation_delivery_attempts set deadline=now()-interval '1 second' where id=attempt;
  execute 'set local role authenticated';
  response := public.list_commissioner_invitations(league)->0;
  if response->>'attempt_state' is distinct from 'unknown' or
    response ?| array['notification_key','notification_body','dispatch_id','notification_started_at']
    then raise exception 'Projection or recovery failed'; end if;
  response := public.prepare_invitation_resend(league,offer,gen_random_uuid());
  next_attempt := (response->>'attempt_id')::uuid;
  execute 'reset role';
  execute 'set local role service_role';
  response := public.invitation_dispatch(league,next_attempt,actor,next_lease,'start');
  if response->>'body' is distinct from payload or response->>'key' is distinct from attempt::text
    then raise exception 'Recovery changed notification'; end if;
  if public.invitation_dispatch(league,attempt,actor,lease,'accepted')->>'status' is distinct from 'unavailable'
    or public.invitation_dispatch(league,next_attempt,actor,lease,'accepted')->>'status' is distinct from 'unavailable'
    then raise exception 'Stale completion allowed'; end if;
  if public.invitation_dispatch(league,next_attempt,actor,next_lease,'accepted')->>'status' is distinct from 'accepted'
    then raise exception 'Completion failed'; end if;
  if public.invitation_dispatch(league,next_attempt,actor,next_lease,'failed')->>'status' is distinct from 'accepted'
    then raise exception 'Completion replaced'; end if;
  execute 'reset role';

  update app_private.league_invitations set last_prepared_at=last_prepared_at-interval '61 seconds' where id=offer;
  execute 'set local role authenticated';
  response := public.prepare_invitation_resend(league,offer,gen_random_uuid());
  next_attempt := (response->>'attempt_id')::uuid;
  next_lease := gen_random_uuid();
  execute 'reset role';
  execute 'set local role service_role';
  response := public.invitation_dispatch(league,next_attempt,actor,next_lease,'start');
  if response->>'status' is distinct from 'admitted' or response->>'body' is not null then
    raise exception 'Fresh attempt improperly reused completed notification'; end if;
  execute 'reset role';
  execute 'set local role authenticated';
  perform public.revoke_invitation(league,offer,gen_random_uuid());
  execute 'reset role';
  execute 'set local role service_role';
  if public.invitation_dispatch(league,next_attempt,actor,next_lease,'failed')->>'status' is distinct from 'failed'
    then raise exception 'Failure bookkeeping failed'; end if;
  execute 'reset role';
  if not exists(select 1 from app_private.league_invitations where id=offer and state='revoked')
    or exists(select 1 from public.league_memberships where league_id=league and user_id=recipient)
    then raise exception 'Completion restored access'; end if;
end;
$delivery$;
select 'PASS' as invitation_delivery_verification;
rollback;
