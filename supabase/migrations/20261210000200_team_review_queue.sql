begin;

alter table public.organization_members add column role text not null default 'member'
  check (role in ('admin','member'));

create function council_private.github_login(user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(i.identity_data->>'user_name',''), nullif(i.identity_data->>'preferred_username',''),
    nullif(i.identity_data->>'login',''), i.provider_id)
  from auth.identities i where i.user_id = $1 and i.provider = 'github'
$$;

insert into public.organization_members (organization_id,github_id,github_login,role)
  select o.id,i.provider_id,council_private.github_login(o.owner_id),'admin'
  from public.organizations o join auth.identities i on i.user_id = o.owner_id and i.provider = 'github'
  on conflict (organization_id,github_id) do update set role = 'admin';

create function public.organization_role(p_organization_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when o.owner_id = auth.uid() then 'admin' else m.role end
  from public.organizations o join auth.identities i on i.user_id = auth.uid() and i.provider = 'github'
  left join public.organization_members m on m.organization_id = o.id and m.github_id = i.provider_id
  where o.id = p_organization_id
$$;

create or replace function council_private.can_review(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.organization_role(org) is not null
$$;

drop policy members_read on public.organization_members;
create policy members_read on public.organization_members for select to authenticated
  using (public.organization_role(organization_id) = 'admin');

create function council_private.require_admin(org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.organizations where id = org for update;
  if public.organization_role(org) is distinct from 'admin' then
    raise exception 'Organization admin required' using errcode = '42501';
  end if;
end
$$;

create or replace function public.create_organization(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
  github_id text := council_private.github_id();
begin
  if github_id is null then
    raise exception 'GitHub identity required' using errcode = '42501';
  end if;
  insert into public.organizations (name,owner_id) values (trim(p_name),auth.uid()) returning id into org;
  insert into public.organization_members (organization_id,github_id,github_login,role)
    values (org,github_id,council_private.github_login(auth.uid()),'admin');
  return org;
end
$$;

create function public.grant_review_access(p_organization_id uuid,p_github_id text,p_github_login text,p_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform council_private.require_admin(p_organization_id);
  if p_role is distinct from 'admin' and exists (
    select 1 from public.organizations o join auth.identities i on i.user_id = o.owner_id
    where o.id = p_organization_id and i.provider = 'github' and i.provider_id = p_github_id
  ) then
    raise exception 'The organization creator remains an admin';
  end if;
  insert into public.organization_members (organization_id,github_id,github_login,role)
    values (p_organization_id,p_github_id,trim(p_github_login),p_role)
    on conflict (organization_id,github_id) do update set github_login = excluded.github_login,role = excluded.role;
end
$$;

create or replace function public.grant_review_access(p_organization_id uuid,p_github_id text,p_github_login text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  existing_role text;
begin
  perform council_private.require_admin(p_organization_id);
  select role into existing_role from public.organization_members where organization_id = p_organization_id and github_id = p_github_id;
  perform public.grant_review_access(p_organization_id,p_github_id,p_github_login,coalesce(existing_role,'member'));
end
$$;

create or replace function public.revoke_review_access(p_organization_id uuid,p_github_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform council_private.require_admin(p_organization_id);
  if exists (select 1 from public.organizations o join auth.identities i on i.user_id = o.owner_id
    where o.id = p_organization_id and i.provider = 'github' and i.provider_id = p_github_id) then
    raise exception 'The organization creator remains an admin';
  end if;
  delete from public.organization_members where organization_id = p_organization_id and github_id = p_github_id;
  update public.reviews set lease_expires_at = now(),updated_at = now() where organization_id = p_organization_id
    and status in ('running','publishing') and claimed_by in (
      select i.user_id from auth.identities i where i.provider = 'github' and i.provider_id = p_github_id);
end
$$;

alter table public.reviews
  add column pr_state text not null default 'open' check (pr_state in ('open','closed','merged')),
  add column pr_title text check (length(pr_title) between 1 and 512),
  add column pr_url text,
  add column pr_author text check (pr_author ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}(\[bot\])?$'),
  add column created_by_login text,
  add column claimed_by_login text,
  add column models text[] not null default '{}'::text[] check (cardinality(models) between 0 and 3),
  add column effort text not null default 'medium' check (effort in ('medium','high')),
  add column tolerance text not null default 'medium' check (tolerance in ('low','medium','high')),
  alter column min_rounds set default 2,
  alter column max_rounds set default 10,
  drop constraint reviews_fix_mode_check;
update public.reviews set fix_mode = 'none' where fix_mode = 'review_only';
update public.reviews set pr_url = 'https://github.com/' || repository || '/pull/' || pr_number,
  created_by_login = council_private.github_login(created_by), claimed_by_login = council_private.github_login(claimed_by);
alter table public.reviews add constraint reviews_fix_mode_check check (fix_mode in ('none','same_pr','new_pr')),
  alter column fix_mode set default 'new_pr';

create index reviews_pr_history on public.reviews (organization_id,repository,pr_number,created_at desc);

create function public.propose_review(p_organization_id uuid,p_repository text,p_pr_number integer,p_head_sha text,
  p_pr_title text,p_pr_url text,p_pr_author text,p_pr_state text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  repo text := lower(trim(p_repository));
  sha text := lower(p_head_sha);
  link text := 'https://github.com/' || repo || '/pull/' || p_pr_number;
  target_id uuid;
begin
  if not council_private.can_review(p_organization_id) then
    raise exception 'Organization access required' using errcode = '42501';
  end if;
  if p_pr_state is null or p_pr_state not in ('open','closed','merged') or
    lower(p_pr_url) is distinct from link or coalesce(length(trim(p_pr_title)),0) not between 1 and 512 then
    raise exception 'Invalid PR metadata';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || '/' || repo || '/' || p_pr_number,0));
  update public.reviews set pr_state = case when pr_state = 'merged' then 'merged' else p_pr_state end,
    pr_title = trim(p_pr_title),pr_url = link,pr_author = p_pr_author
    where organization_id = p_organization_id and repository = repo and pr_number = p_pr_number
    and (pr_state,pr_title,pr_url,pr_author) is distinct from (p_pr_state,trim(p_pr_title),link,p_pr_author);
  select id into target_id from public.reviews where organization_id = p_organization_id and repository = repo
    and pr_number = p_pr_number and head_sha = sha order by created_at desc limit 1;
  if found then return target_id; end if;
  update public.reviews set head_sha = sha,updated_at = now()
    where id = (select id from public.reviews where organization_id = p_organization_id and repository = repo
      and pr_number = p_pr_number and status = 'queued' order by created_at desc limit 1)
    and status = 'queued' returning id into target_id;
  if found then return target_id; end if;
  insert into public.reviews (organization_id,created_by,created_by_login,repository,pr_number,head_sha,pr_state,pr_title,pr_url,pr_author)
    values (p_organization_id,auth.uid(),council_private.github_login(auth.uid()),repo,p_pr_number,sha,p_pr_state,trim(p_pr_title),link,p_pr_author)
    returning id into target_id;
  return target_id;
end
$$;

create or replace function public.enqueue_review(
  p_organization_id uuid,p_repository text,p_pr_number integer,p_head_sha text,p_min_rounds integer,p_max_rounds integer,p_fix_mode text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  review uuid;
begin
  if not council_private.can_review(p_organization_id) then
    raise exception 'Organization access required' using errcode = '42501';
  end if;
  insert into public.reviews (organization_id,created_by,created_by_login,repository,pr_number,head_sha,min_rounds,max_rounds,fix_mode,pr_url)
    values (p_organization_id,auth.uid(),council_private.github_login(auth.uid()),lower(p_repository),p_pr_number,lower(p_head_sha),
      p_min_rounds,p_max_rounds,case when p_fix_mode = 'review_only' then 'none' else p_fix_mode end,
      'https://github.com/' || lower(p_repository) || '/pull/' || p_pr_number) returning id into review;
  return review;
end
$$;

alter table council_private.leases add column token_hash bytea;
update council_private.leases set token_hash = sha256(convert_to(token::text,'UTF8'));
alter table council_private.leases alter column token_hash set not null, drop column token;

create or replace function council_private.lock_review(review uuid,lease uuid) returns public.reviews
language plpgsql security definer set search_path = '' as $$
declare
  r public.reviews;
begin
  select * into r from public.reviews where id = review and claimed_by = auth.uid() and lease_expires_at > now()
    and status in ('running','publishing') and council_private.can_review(organization_id) for update;
  if not found or not exists (select 1 from council_private.leases where review_id = review
    and token_hash = sha256(convert_to(lease::text,'UTF8'))) then
    raise exception 'Valid review lease required' using errcode = '42501';
  end if;
  return r;
end
$$;

create function public.claim_review(p_review_id uuid,p_config jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  r public.reviews;
  selected_models text[];
  lease uuid;
begin
  select * into r from public.reviews where id = p_review_id and council_private.can_review(organization_id) for update;
  if not found or not (r.status = 'queued' or (r.status in ('running','publishing') and r.lease_expires_at <= now())) then
    raise exception 'Review unavailable';
  end if;
  if r.status = 'queued' or cardinality(r.models) = 0 then
    if jsonb_typeof(p_config) is distinct from 'object' or
      (p_config - array['models','fix_mode','effort','tolerance','min_rounds','max_rounds']) <> '{}'::jsonb then
      raise exception 'Invalid council settings';
    end if;
    if jsonb_typeof(p_config->'models') is distinct from 'array' then
      raise exception 'Select subscription models before taking a review';
    end if;
    if exists (select 1 from jsonb_array_elements(p_config->'models') m where jsonb_typeof(m) <> 'string') then
      raise exception 'Expected model names';
    end if;
    selected_models := array(select trim(m) from jsonb_array_elements_text(p_config->'models') m);
    if cardinality(selected_models) not between 1 and 3 or
      (select count(distinct lower(m)) from unnest(selected_models) m) <> cardinality(selected_models) or
      exists (select 1 from unnest(selected_models) m where m !~ '^(codex|claude)/[a-zA-Z0-9][a-zA-Z0-9._-]{0,75}(\[(1m|200k)\])?$') then
      raise exception 'Expected one to three distinct Codex or Claude subscription models';
    end if;
    if r.status = 'queued' then
      r.fix_mode := coalesce(p_config->>'fix_mode',r.fix_mode);
      if r.pr_state <> 'open' and r.fix_mode = 'same_pr' then
        raise exception 'A closed or merged PR requires a separate fix PR or review only';
      end if;
      update public.reviews set models = selected_models,fix_mode = r.fix_mode,
        effort = coalesce(p_config->>'effort',r.effort),tolerance = coalesce(p_config->>'tolerance',r.tolerance),
        min_rounds = coalesce((p_config->>'min_rounds')::integer,r.min_rounds),
        max_rounds = coalesce((p_config->>'max_rounds')::integer,r.max_rounds) where id = r.id;
    else
      update public.reviews set models = selected_models where id = r.id;
    end if;
  end if;
  update public.reviews set claimed_by = auth.uid(),claimed_by_login = council_private.github_login(auth.uid()),
    status = case when status = 'queued' then 'running' else status end, updated_at = now(),
    lease_expires_at = now() + interval '15 minutes' where id = r.id;
  lease := gen_random_uuid();
  insert into council_private.leases (review_id,token_hash) values (r.id,sha256(convert_to(lease::text,'UTF8')))
    on conflict (review_id) do update set token_hash = excluded.token_hash;
  return lease;
end
$$;

create or replace function public.claim_review(p_review_id uuid) returns uuid
language sql security definer set search_path = '' as $$
  select public.claim_review(p_review_id,'{}'::jsonb)
$$;

drop function public.record_review_round(uuid,uuid,integer,jsonb,boolean);

alter table public.review_rounds
  drop column report,
  add column scores jsonb not null default '{}'::jsonb,
  add column agree boolean not null default false,
  add column request_id uuid not null default gen_random_uuid(),
  add column decision text not null default 'continue' check (decision in ('continue','consensus','draft')),
  add unique (review_id,request_id);
update public.review_rounds s set agree = s.consensus, decision = case
  when s.consensus and s.round_number >= r.min_rounds then 'consensus'
  when s.round_number = r.max_rounds then 'draft' else 'continue' end
  from public.reviews r where r.id = s.review_id;

create function public.log_round(p_review_id uuid,p_lease uuid,p_request_id uuid,p_scores jsonb,p_agree boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  r public.reviews;
  previous public.review_rounds;
  round_no integer;
  dispersion numeric;
  agreement boolean;
  decision text;
begin
  r := council_private.lock_review(p_review_id,p_lease);
  select * into previous from public.review_rounds where review_id = r.id and request_id = p_request_id;
  if found then
    if previous.scores is distinct from p_scores or previous.agree is distinct from p_agree then
      raise exception 'Round request ID already used for different scores';
    end if;
    return previous.decision;
  end if;
  if r.status <> 'running' or p_agree is null or p_request_id is null or jsonb_typeof(p_scores) is distinct from 'object'
    or p_scores = '{}'::jsonb or octet_length(p_scores::text) > 2048 then
    raise exception 'Invalid round or score data';
  end if;
  if exists (select 1 from jsonb_each(p_scores) e where not (e.key = any(r.models)) or
    jsonb_typeof(e.value) not in ('number','null')) then
    raise exception 'Scores must be numbers or null for participating models';
  end if;
  if exists (select 1 from jsonb_each_text(p_scores) e where e.value::numeric not between 0 and 10) then
    raise exception 'Scores must fall between zero and ten';
  end if;
  select max(e.value::numeric)-min(e.value::numeric) into dispersion from jsonb_each_text(p_scores) e;
  round_no := r.round_count + 1;
  agreement := p_agree and coalesce(dispersion,0) <= case r.tolerance when 'low' then 0.5 when 'high' then 2 else 1 end;
  decision := case when agreement and round_no >= r.min_rounds then 'consensus'
    when round_no = r.max_rounds then 'draft' else 'continue' end;
  insert into public.review_rounds (review_id,round_number,request_id,scores,agree,consensus,decision)
    values (r.id,round_no,p_request_id,p_scores,p_agree,agreement,decision);
  update public.reviews set status = case when decision = 'continue' then 'running' else 'publishing' end,
    round_count = round_no,updated_at = now(),lease_expires_at = now() + interval '15 minutes' where id = r.id;
  return decision;
end
$$;

create function council_private.publication_url(link text) returns boolean
language sql immutable set search_path = '' as $$
  select link ~ '^https://github[.]com/[A-Za-z0-9_-]{1,100}/[A-Za-z0-9_.-]{1,100}/(pull/[1-9][0-9]{0,10}(#(pullrequestreview-|issuecomment-)[0-9]+)?|commit/[0-9a-f]{40})$'
$$;

update public.reviews set result = case when council_private.publication_url(result->>'url')
  then jsonb_build_object('url',result->>'url','kind',case when result ? 'commit' then 'fix' else 'review' end,'draft',false)
  else null end where result is not null;
update public.reviews set error = 'worker_error' where error is not null;
alter table public.reviews add check (error in ('worker_error','cancelled','provider_unavailable','head_changed','publication_failed'));

create or replace function public.finish_review(p_review_id uuid,p_lease uuid,p_result jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.reviews;
  verdict text;
begin
  r := council_private.lock_review(p_review_id,p_lease);
  if r.status <> 'publishing' or jsonb_typeof(p_result) is distinct from 'object' then
    raise exception 'A final round and a publication result are required';
  end if;
  if p_result - array['kind','url','draft','commit'] <> '{}'::jsonb or coalesce(p_result->>'kind','') not in ('review','fix')
    or council_private.publication_url(p_result->>'url') is not true or
    (p_result ? 'draft' and jsonb_typeof(p_result->'draft') <> 'boolean') or
    (p_result ? 'commit' and coalesce(p_result->>'commit','') !~ '^[0-9a-f]{40}$') then
    raise exception 'Invalid publication metadata';
  end if;
  select decision into verdict from public.review_rounds where review_id = r.id and round_number = r.round_count;
  if p_result->>'kind' = 'fix' and (r.fix_mode = 'none' or (verdict = 'draft' and p_result->'draft' is distinct from 'true'::jsonb)) then
    raise exception 'Fix not allowed in this mode or a draft is required';
  end if;
  update public.reviews set status = 'completed',result = p_result,updated_at = now(),lease_expires_at = null where id = r.id;
end
$$;

create or replace function public.fail_review(p_review_id uuid,p_lease uuid,p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform council_private.lock_review(p_review_id,p_lease);
  update public.reviews set status = 'failed',
    error = case when p_error in ('cancelled','provider_unavailable','head_changed','publication_failed') then p_error else 'worker_error' end,
    updated_at = now(),lease_expires_at = null where id = p_review_id;
end
$$;

create table public.review_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  review_id uuid not null references public.reviews(id) on delete cascade,
  kind text not null check (kind in ('queued','claimed','round_finished','fix_opened','fix_applied','finished','failed')),
  actor_login text,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index review_events_feed on public.review_events (organization_id,id desc);
alter table public.review_events enable row level security;
revoke all on public.review_events from public, anon, authenticated;
grant select on public.review_events to authenticated;
create policy events_read on public.review_events for select to authenticated using (council_private.can_review(organization_id));

create function council_private.emit_review_events() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base jsonb := jsonb_build_object('repository',new.repository,'pr_number',new.pr_number);
  actor text := case when tg_op = 'INSERT' then new.created_by_login else new.claimed_by_login end;
  event text;
begin
  if tg_op = 'INSERT' then
    event := 'queued';
  elsif new.status in ('running','publishing') and
    (old.status = 'queued' or new.claimed_by is distinct from old.claimed_by or
      (old.lease_expires_at <= now() and new.lease_expires_at > now())) then
    event := 'claimed';
  elsif new.round_count > old.round_count then
    event := 'round_finished';
    base := base || jsonb_build_object('round_number',new.round_count);
  elsif new.status = 'completed' and old.status <> new.status then
    event := 'finished';
    if new.result->>'kind' = 'fix' then
      insert into public.review_events (organization_id,review_id,actor_login,kind,payload) values
        (new.organization_id,new.id,actor,case when new.fix_mode = 'same_pr' and new.result->'draft' is distinct from 'true'::jsonb
          then 'fix_applied' else 'fix_opened' end,base || jsonb_build_object('url',new.result->>'url'));
    end if;
  elsif new.status = 'failed' and old.status <> new.status then
    event := 'failed';
  end if;
  if event is not null then
    insert into public.review_events (organization_id,review_id,actor_login,kind,payload)
      values (new.organization_id,new.id,actor,event,base);
  end if;
  return new;
end
$$;

create trigger review_activity after insert or update on public.reviews
  for each row execute function council_private.emit_review_events();

create function public.queue_summary(p_organization_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with visible as materialized (select * from public.reviews where organization_id = p_organization_id),
    merged as (select repository,pr_number from visible group by repository,pr_number
      having bool_or(pr_state = 'merged') and not bool_or(status = 'completed')),
    people as (select claimed_by, max(claimed_by_login) as login,
      count(*) filter (where status in ('running','publishing')) as active,
      count(*) filter (where status = 'completed') as completed
      from visible where claimed_by is not null group by claimed_by)
  select jsonb_build_object(
    'pending',count(*) filter (where status = 'queued'),
    'active',count(*) filter (where status in ('running','publishing')),
    'fixes',count(*) filter (where status = 'completed' and result->>'kind' = 'fix'),
    'merged_unreviewed',(select count(*) from merged),
    'reviewers',coalesce((select jsonb_agg(jsonb_build_object('login',login,'active',active,'completed',completed)
      order by active desc,completed desc,login) from people),'[]'::jsonb))
  from visible
$$;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'review_events') then
    alter publication supabase_realtime add table public.review_events;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reviews') then
    alter publication supabase_realtime add table public.reviews;
  end if;
end
$$;

revoke all on function council_private.github_login(uuid),council_private.require_admin(uuid),
  council_private.emit_review_events(),council_private.publication_url(text) from public, anon, authenticated;

revoke all on function public.organization_role(uuid),public.grant_review_access(uuid,text,text,text),
  public.propose_review(uuid,text,integer,text,text,text,text,text),public.claim_review(uuid,jsonb),
  public.log_round(uuid,uuid,uuid,jsonb,boolean),public.queue_summary(uuid) from public, anon, authenticated;
grant execute on function public.organization_role(uuid),public.grant_review_access(uuid,text,text,text),
  public.propose_review(uuid,text,integer,text,text,text,text,text),public.claim_review(uuid,jsonb),
  public.log_round(uuid,uuid,uuid,jsonb,boolean),public.queue_summary(uuid) to authenticated;

commit;
