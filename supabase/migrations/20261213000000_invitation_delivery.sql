-- 3B2. Apply after review to development only. No network calls inside SQL.
begin;

alter table app_private.invitation_delivery_attempts
  drop constraint invitation_delivery_attempts_state_check,
  add constraint invitation_delivery_attempts_state_check check
    (state in ('prepared','cancelled','superseded','sending','accepted','failed','unknown')),
  add column dispatch_id uuid unique,
  add column deadline timestamptz,
  add column notification_key uuid,
  add column notification_body text,
  add column notification_started_at timestamptz,
  add constraint dispatch_lease check (
    (state in ('sending','accepted','failed','unknown')) = (dispatch_id is not null)
    and (dispatch_id is null) = (deadline is null)),
  add constraint notification_payload check (
    (notification_key is null) = (notification_body is null)
    and (notification_key is null) = (notification_started_at is null));

-- Server-only RPC. The server supplies its freshly verified getUser ID. Bind
-- the actor to the original request AND the current commissioner membership.
-- A random per-invocation-of-the-handler dispatch ID is never a browser input.
create function public.invitation_dispatch(
  p_league_id uuid, p_attempt_id uuid, p_actor uuid, p_dispatch_id uuid,
  p_step text, p_body text default null
) returns jsonb language plpgsql volatile security definer set search_path=''
as $$
declare
  i app_private.league_invitations%rowtype;
  a app_private.invitation_delivery_attempts%rowtype;
  prior app_private.invitation_delivery_attempts%rowtype;
  t timestamptz;
  started boolean := false;
  denied constant jsonb := '{"status":"unavailable"}';
begin
  if p_step is null or p_step not in ('start','notify','accepted','failed','unknown')
     or p_dispatch_id is null or p_actor is null then return denied; end if;
  perform 1 from public.leagues where id=p_league_id for update;
  if not found then return denied; end if;
  select started_at is not null or frozen_at is not null into started
    from public.drafts where league_id=p_league_id for update;
  select v.* into i from app_private.league_invitations v
    join app_private.invitation_delivery_attempts d on d.invitation_id=v.id
    where d.id=p_attempt_id and v.league_id=p_league_id for update of v;
  if not found then return denied; end if;
  select d.* into a from app_private.invitation_delivery_attempts d
    join app_private.invitation_requests r on r.id=d.request_id
    where d.id=p_attempt_id and d.league_id=p_league_id and r.actor_user_id=p_actor
      and r.operation in ('issue','resend') for update of d;
  if not found or a.generation<>i.generation then return denied; end if;

  -- Completion is bookkeeping even after revocation/demotion. It cannot mutate
  -- membership or reservation state, replace a newer generation or send mail.
  if p_step in ('accepted','failed','unknown') then
    if a.dispatch_id is distinct from p_dispatch_id then return denied; end if;
    t := clock_timestamp();
    if a.state='sending' then
      update app_private.invitation_delivery_attempts
        set state=case when deadline<=t then 'unknown' else p_step end,updated_at=t
        where id=a.id returning * into a;
    end if;
    return jsonb_build_object('status',a.state);
  end if;

  perform 1 from public.league_memberships where league_id=p_league_id
    and user_id=p_actor and departed_at is null and role='commissioner' for update;
  if not found or started is true or i.state<>'pending' then return denied; end if;
  t := clock_timestamp();
  if i.expires_at<=t then return denied; end if;

  if p_step='start' then
    -- Duplicate submissions, including replays of immutable prepared outcomes,
    -- never receive an additional send admission.
    if a.state<>'prepared' then return jsonb_build_object('status',
      case when a.state='sending' and a.deadline<=t then 'unknown' else a.state end); end if;
    -- A superseded preparation cannot send. A previous admitted attempt has
    -- at most 30s to finish, shorter than the 60s cooldown reset below.
    select * into prior from app_private.invitation_delivery_attempts
      where invitation_id=i.id and generation<a.generation and dispatch_id is not null
      order by generation desc limit 1 for update;
    if prior.state='sending' then
      if prior.deadline>t then return denied; end if;
      update app_private.invitation_delivery_attempts set state='unknown',updated_at=t
        where id=prior.id;
      prior.state := 'unknown';
    end if;
    -- Explicit resend after uncertain Resend delivery reuses the exact bytes
    -- and original idempotency key. Leave a safety margin before 24 hours.
    if prior.state='unknown' and prior.notification_started_at>t-interval '23 hours 59 minutes' then
      a.notification_body := prior.notification_body;
      a.notification_key := prior.notification_key;
      a.notification_started_at := prior.notification_started_at;
    end if;
    update app_private.invitation_delivery_attempts
      set state='sending',dispatch_id=p_dispatch_id,deadline=t+interval '30 seconds',
          notification_body=a.notification_body,notification_key=a.notification_key,
          notification_started_at=a.notification_started_at,updated_at=t
      where id=a.id returning * into a;
  else
    -- Only the server's structured email_exists branch may make this transition.
    if a.state<>'sending' or a.dispatch_id is distinct from p_dispatch_id or a.deadline<=t
       or a.notification_key is not null or p_body is null or length(p_body)>4096
       or (p_body::jsonb->'to') is distinct from to_jsonb(i.email_normalized)
       or (p_body::jsonb - array['from','to','subject','text']) <> '{}'::jsonb
       then return denied; end if;
    update app_private.invitation_delivery_attempts
      set notification_body=p_body, notification_key=a.id, notification_started_at=t,
          deadline=t+interval '30 seconds',updated_at=t
      where id=a.id returning * into a;
  end if;
  update app_private.league_invitations set last_prepared_at=t,updated_at=t where id=i.id;
  update public.leagues set updated_at=greatest(updated_at,t) where id=p_league_id;
  return jsonb_build_object('status','admitted','email',i.email_normalized,
    'body',a.notification_body,'key',a.notification_key);
end;
$$;
alter function public.invitation_dispatch(uuid,uuid,uuid,uuid,text,text) owner to postgres;
revoke all on function public.invitation_dispatch(uuid,uuid,uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.invitation_dispatch(uuid,uuid,uuid,uuid,text,text) to service_role;

-- Redact provider choice, retry body and dispatch identifiers. Recover a
-- crashed sender lazily on reads without issuing writes or calls from GET.
create or replace function public.list_commissioner_invitations(p_league_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare result jsonb;
begin
  if not exists(select 1 from public.league_memberships where league_id=p_league_id
    and user_id=auth.uid() and departed_at is null and role='commissioner') then
    raise exception using errcode='42501',message='Invitation unavailable';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'invitation_id',i.id,'display_name',i.display_name,'email',i.email_normalized,
    'state',case when i.state='pending' and i.expires_at<=statement_timestamp() then 'expired' else i.state end,
    'expires_at',i.expires_at,'resend_available_at',i.last_prepared_at+interval '60 seconds',
    'attempt_id',a.id,'attempt_state',case when a.state='sending' and a.deadline<=statement_timestamp()
       then 'unknown' else a.state end) order by i.created_at desc,i.id),'[]'::jsonb)
    into result from app_private.league_invitations i
    left join app_private.invitation_delivery_attempts a on a.invitation_id=i.id and a.generation=i.generation
    where i.league_id=p_league_id;
  return result;
end;
$$;
revoke all on function public.list_commissioner_invitations(uuid) from public,anon,service_role;
grant execute on function public.list_commissioner_invitations(uuid) to authenticated;
commit;
