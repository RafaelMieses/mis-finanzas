create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key,
  auth_user_id uuid unique references auth.users(id) on delete cascade,
  email varchar(320),
  full_name varchar(160),
  role varchar(16) not null default 'member',
  is_active boolean not null default true,
  consent_accepted_at timestamptz,
  privacy_policy_version varchar(40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists auth_user_id uuid references auth.users(id) on delete cascade;
create unique index if not exists profiles_auth_user_id_idx on public.profiles(auth_user_id);

create table if not exists public.admin_users (
  user_id uuid primary key,
  auth_user_id uuid unique references auth.users(id) on delete cascade,
  is_active boolean not null default true,
  mfa_required boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_users
  add column if not exists auth_user_id uuid references auth.users(id) on delete cascade;
alter table public.admin_users
  add column if not exists is_active boolean not null default true;
alter table public.admin_users
  add column if not exists mfa_required boolean not null default true;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.admin_users a
    where a.is_active
      and a.mfa_required
      and (
        (a.auth_user_id is not null and a.auth_user_id = auth.uid())
        or (a.user_id = auth.uid())
      )
      and coalesce(auth.jwt()->>'aal', '') = 'aal2'
  );
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid,
  actor_id uuid,
  action varchar(80) not null,
  entity varchar(80) not null,
  entity_id varchar(80),
  metadata jsonb,
  ip_address varchar(45),
  user_agent varchar(512),
  severity varchar(16) not null default 'info',
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs
  add column if not exists ip_address varchar(45),
  add column if not exists user_agent varchar(512),
  add column if not exists severity varchar(16) not null default 'info',
  add column if not exists before_data jsonb,
  add column if not exists after_data jsonb;

create table if not exists public.activity_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  event_type varchar(80) not null,
  severity varchar(16) not null default 'info',
  metadata jsonb,
  ip_address varchar(45),
  user_agent varchar(512),
  created_at timestamptz not null default now()
);

create table if not exists public.app_settings (
  key varchar(80) primary key,
  value jsonb not null,
  description varchar(255),
  updated_by_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.error_logs (
  id uuid primary key default gen_random_uuid(),
  level varchar(16) not null,
  message varchar(2000) not null,
  path varchar(500),
  metadata jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.webhook_logs (
  id uuid primary key default gen_random_uuid(),
  provider varchar(80) not null,
  status_code integer not null,
  success boolean not null,
  payload_hash varchar(64) not null,
  metadata jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  raise exception 'audit records are immutable';
end;
$$;

drop trigger if exists audit_logs_immutable_update on public.audit_logs;
create trigger audit_logs_immutable_update before update on public.audit_logs
for each row execute function public.prevent_audit_mutation();
drop trigger if exists audit_logs_immutable_delete on public.audit_logs;
create trigger audit_logs_immutable_delete before delete on public.audit_logs
for each row execute function public.prevent_audit_mutation();

drop trigger if exists activity_events_immutable_update on public.activity_events;
create trigger activity_events_immutable_update before update on public.activity_events
for each row execute function public.prevent_audit_mutation();
drop trigger if exists activity_events_immutable_delete on public.activity_events;
create trigger activity_events_immutable_delete before delete on public.activity_events
for each row execute function public.prevent_audit_mutation();

-- Every public application table is RLS-protected. Direct browser access is denied unless a policy below grants it.
do $$
declare r record;
begin
  for r in
    select tablename
    from pg_tables
    where schemaname = 'public'
      and tablename not in ('spatial_ref_sys')
  loop
    execute format('alter table public.%I enable row level security', r.tablename);
    execute format('alter table public.%I force row level security', r.tablename);
  end loop;
end $$;

revoke all on table public.profiles, public.admin_users, public.audit_logs, public.activity_events,
  public.app_settings, public.error_logs, public.webhook_logs from anon, authenticated;

drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles
for select to authenticated
using (auth_user_id = auth.uid() or public.is_admin());

drop policy if exists profiles_update_own_or_admin on public.profiles;
create policy profiles_update_own_or_admin on public.profiles
for update to authenticated
using (auth_user_id = auth.uid() or public.is_admin())
with check (auth_user_id = auth.uid() or public.is_admin());

drop policy if exists admin_users_admin_only on public.admin_users;
create policy admin_users_admin_only on public.admin_users
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists audit_admin_select on public.audit_logs;
create policy audit_admin_select on public.audit_logs
for select to authenticated
using (public.is_admin());

drop policy if exists audit_admin_insert on public.audit_logs;
create policy audit_admin_insert on public.audit_logs
for insert to authenticated
with check (public.is_admin());

drop policy if exists activity_admin_select on public.activity_events;
create policy activity_admin_select on public.activity_events
for select to authenticated
using (public.is_admin());

drop policy if exists activity_admin_insert on public.activity_events;
create policy activity_admin_insert on public.activity_events
for insert to authenticated
with check (public.is_admin());

drop policy if exists app_settings_admin_all on public.app_settings;
create policy app_settings_admin_all on public.app_settings
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists error_logs_admin_all on public.error_logs;
create policy error_logs_admin_all on public.error_logs
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists webhook_logs_admin_all on public.webhook_logs;
create policy webhook_logs_admin_all on public.webhook_logs
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

-- Admin-only platform view for known application tables. A normal authenticated Supabase user has no direct access.
do $$
declare
  r record;
  policy_name text;
begin
  for r in
    select tablename
    from pg_tables
    where schemaname = 'public'
      and tablename in (
        'users','organizations','organization_members','organization_invitations',
        'user_sessions','password_reset_tokens','financial_settings','movements',
        'financial_goals','goal_contributions','scheduled_payments','recurring_expenses','budgets'
      )
  loop
    policy_name := r.tablename || '_admin_all';
    execute format('drop policy if exists %I on public.%I', policy_name, r.tablename);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())',
      policy_name,
      r.tablename
    );
  end loop;
end $$;
