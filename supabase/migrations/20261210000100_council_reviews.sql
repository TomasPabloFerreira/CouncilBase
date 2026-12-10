begin;

create schema council_private;
revoke all on schema council_private from public, anon, authenticated;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 100),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  github_id text not null check (github_id ~ '^[1-9][0-9]{0,19}$'),
  github_login text not null check (github_login ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'),
  created_at timestamptz not null default now(),
  primary key (organization_id, github_id)
);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  repository text not null check (repository ~ '^[a-z0-9][a-z0-9-]{0,38}/[a-z0-9._-]{1,100}$'),
  pr_number integer not null check (pr_number > 0),
  head_sha text not null check (head_sha ~ '^[0-9a-f]{40}$'),
  min_rounds integer not null check (min_rounds between 1 and 20),
  max_rounds integer not null check (max_rounds between min_rounds and 20),
  fix_mode text not null check (fix_mode in ('review_only','same_pr','new_pr')),
  status text not null default 'queued' check (status in ('queued','running','publishing','completed','exhausted','failed')),
  round_count integer not null default 0 check (round_count between 0 and max_rounds),
  claimed_by uuid references auth.users(id) on delete set null,
  lease_expires_at timestamptz,
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index reviews_active_head on public.reviews (organization_id, repository, pr_number, head_sha)
  where status in ('queued','running','publishing');
create index reviews_queue on public.reviews (organization_id, created_at desc);

create table public.review_rounds (
  review_id uuid not null references public.reviews(id) on delete cascade,
  round_number integer not null,
  report jsonb not null check (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 65536),
  consensus boolean not null,
  created_at timestamptz not null default now(),
  primary key (review_id, round_number)
);

create table council_private.leases (
  review_id uuid primary key references public.reviews(id) on delete cascade,
  token uuid not null default gen_random_uuid()
);

create function council_private.github_id() returns text
language sql stable security definer set search_path = '' as $$
  select i.provider_id from auth.identities i where i.user_id = (select auth.uid()) and i.provider = 'github'
$$;

create function council_private.can_review(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.organizations o
    where o.id = org and (o.owner_id = (select auth.uid()) or exists (
      select 1 from public.organization_members m
      where m.organization_id = org and m.github_id = (select council_private.github_id())
    ))
  )
$$;

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.reviews enable row level security;
alter table public.review_rounds enable row level security;

create policy organizations_read on public.organizations for select to authenticated
  using (council_private.can_review(id));
create policy members_read on public.organization_members for select to authenticated
  using (exists (select 1 from public.organizations o where o.id = organization_id and o.owner_id = (select auth.uid())));
create policy reviews_read on public.reviews for select to authenticated
  using (council_private.can_review(organization_id));
create policy rounds_read on public.review_rounds for select to authenticated
  using (exists (select 1 from public.reviews r where r.id = review_id));

revoke all on public.organizations, public.organization_members, public.reviews, public.review_rounds from public, anon, authenticated;
grant select on public.organizations, public.organization_members, public.reviews, public.review_rounds to authenticated;

create function public.create_organization(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
begin
  if council_private.github_id() is null then
    raise exception 'GitHub identity required' using errcode = '42501';
  end if;
  insert into public.organizations (name,owner_id) values (trim(p_name), auth.uid()) returning id into org;
  return org;
end
$$;

create function council_private.require_owner(org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.organizations where id = org and owner_id = auth.uid() for update;
  if not found then
    raise exception 'Organization owner required' using errcode = '42501';
  end if;
end
$$;

create function public.grant_review_access(p_organization_id uuid, p_github_id text, p_github_login text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform council_private.require_owner(p_organization_id);
  insert into public.organization_members (organization_id,github_id,github_login)
    values (p_organization_id, p_github_id, trim(p_github_login))
    on conflict (organization_id,github_id) do update set github_login = excluded.github_login;
end
$$;

create function public.revoke_review_access(p_organization_id uuid, p_github_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform council_private.require_owner(p_organization_id);
  delete from public.organization_members where organization_id = p_organization_id and github_id = p_github_id;
  update public.reviews set lease_expires_at = now(), updated_at = now()
    where organization_id = p_organization_id and status in ('running','publishing') and claimed_by <> auth.uid()
    and claimed_by in (select user_id from auth.identities where provider = 'github' and provider_id = p_github_id);
end
$$;

create function public.enqueue_review(
  p_organization_id uuid, p_repository text, p_pr_number integer, p_head_sha text,
  p_min_rounds integer, p_max_rounds integer, p_fix_mode text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  review uuid;
begin
  if not council_private.can_review(p_organization_id) then
    raise exception 'Organization access required' using errcode = '42501';
  end if;
  insert into public.reviews (organization_id,created_by,repository,pr_number,head_sha,min_rounds,max_rounds,fix_mode)
    values (p_organization_id,auth.uid(),lower(p_repository),p_pr_number,lower(p_head_sha),p_min_rounds,p_max_rounds,p_fix_mode)
    returning id into review;
  return review;
end
$$;

create function public.claim_review(p_review_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  lease uuid;
begin
  update public.reviews set claimed_by = auth.uid(), updated_at = now(), lease_expires_at = now() + interval '15 minutes',
    status = case when status = 'queued' then 'running' else status end
    where id = p_review_id and council_private.can_review(organization_id)
    and (status = 'queued' or (status in ('running','publishing') and lease_expires_at <= now()));
  if not found then
    raise exception 'Review unavailable';
  end if;
  insert into council_private.leases (review_id) values (p_review_id)
    on conflict (review_id) do update set token = excluded.token returning token into lease;
  return lease;
end
$$;

create function council_private.lock_review(review uuid, lease uuid) returns public.reviews
language plpgsql security definer set search_path = '' as $$
declare
  r public.reviews;
begin
  select * into r from public.reviews where id = review and claimed_by = auth.uid()
    and lease_expires_at > now() and status in ('running','publishing')
    and council_private.can_review(organization_id) for update;
  if not found or not exists (select 1 from council_private.leases where review_id = review and token = lease) then
    raise exception 'Valid review lease required' using errcode = '42501';
  end if;
  return r;
end
$$;

create function public.renew_review_lease(p_review_id uuid, p_lease uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform council_private.lock_review(p_review_id, p_lease);
  update public.reviews set lease_expires_at = now() + interval '15 minutes', updated_at = now() where id = p_review_id;
end
$$;

create function public.record_review_round(
  p_review_id uuid, p_lease uuid, p_round_number integer, p_report jsonb, p_consensus boolean
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.reviews;
  next_status text;
begin
  r := council_private.lock_review(p_review_id, p_lease);
  if exists (select 1 from public.review_rounds where review_id = r.id and round_number = p_round_number
    and report = p_report and consensus = p_consensus) then
    return r.status;
  end if;
  if r.status <> 'running' or p_round_number is distinct from r.round_count + 1 then
    raise exception 'Unexpected round number or review state';
  end if;
  next_status := case
    when p_consensus and p_round_number >= r.min_rounds then 'publishing'
    when p_round_number = r.max_rounds then 'exhausted'
    else 'running' end;
  insert into public.review_rounds (review_id,round_number,report,consensus) values (r.id,p_round_number,p_report,p_consensus);
  update public.reviews set status = next_status, round_count = p_round_number, updated_at = now(),
    lease_expires_at = case when next_status <> 'exhausted' then now() + interval '15 minutes' end where id = r.id;
  return next_status;
end
$$;

create function public.finish_review(p_review_id uuid, p_lease uuid, p_result jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.reviews;
begin
  r := council_private.lock_review(p_review_id, p_lease);
  if r.status <> 'publishing' or jsonb_typeof(p_result) is distinct from 'object' or octet_length(p_result::text) > 65536 then
    raise exception 'Consensus and a result object are required';
  end if;
  update public.reviews set status = 'completed', result = p_result, updated_at = now(), lease_expires_at = null where id = r.id;
end
$$;

create function public.fail_review(p_review_id uuid, p_lease uuid, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform council_private.lock_review(p_review_id, p_lease);
  if coalesce(length(trim(p_error)),0) not between 1 and 2000 then
    raise exception 'Error must be between 1 and 2000 characters';
  end if;
  update public.reviews set status = 'failed', error = trim(p_error), updated_at = now(), lease_expires_at = null where id = p_review_id;
end
$$;

revoke all on all functions in schema council_private from public, anon, authenticated;
grant execute on function council_private.can_review(uuid) to authenticated;

revoke all on function public.create_organization(text),
  public.grant_review_access(uuid,text,text), public.revoke_review_access(uuid,text),
  public.enqueue_review(uuid,text,integer,text,integer,integer,text), public.claim_review(uuid),
  public.renew_review_lease(uuid,uuid), public.record_review_round(uuid,uuid,integer,jsonb,boolean),
  public.finish_review(uuid,uuid,jsonb), public.fail_review(uuid,uuid,text) from public, anon, authenticated;

grant execute on function public.create_organization(text),
  public.grant_review_access(uuid,text,text), public.revoke_review_access(uuid,text),
  public.enqueue_review(uuid,text,integer,text,integer,integer,text), public.claim_review(uuid),
  public.renew_review_lease(uuid,uuid), public.record_review_round(uuid,uuid,integer,jsonb,boolean),
  public.finish_review(uuid,uuid,jsonb), public.fail_review(uuid,uuid,text) to authenticated;

commit;
