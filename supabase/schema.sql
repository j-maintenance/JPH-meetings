-- JPH Meetings — database schema
-- Run in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Safe to re-run: uses IF NOT EXISTS / OR REPLACE, never deletes data, users or passwords.

create extension if not exists pgcrypto;

-- ───────────────────────── Tables ─────────────────────────

-- One row per login (auth.users). Global role: admin or user. Project roles live in project_members.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  full_name text not null default '',
  email text not null default '',                -- real address for minutes and reminders (optional)
  role text not null default 'user' check (role in ('admin','user')),
  language text not null default 'fr' check (language in ('en','fr')),
  reminders boolean not null default true,       -- daily action reminder e-mail on/off
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.projects (
  id serial primary key,
  code text unique not null check (code ~ '^[A-Z0-9][A-Z0-9-]{1,11}$'),  -- used in action references, e.g. PRJ1-0042
  name text not null,
  active boolean not null default true,
  next_action_no int not null default 0,
  created_at timestamptz not null default now()
);

-- Project role: chair (runs meetings), planner (SAP hand-off), member.
create table if not exists public.project_members (
  project_id int not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('chair','planner','member')),
  primary key (project_id, user_id)
);

create table if not exists public.meeting_series (
  id serial primary key,
  project_id int not null references public.projects(id) on delete cascade,
  name text not null,
  recurrence text not null default 'daily' check (recurrence in ('daily','weekly','monthly','adhoc')),
  default_time text not null default '08:30',
  default_location text not null default '',
  language text not null default 'fr' check (language in ('en','fr')),
  agenda_template jsonb not null default '[]'::jsonb,          -- [{"title":"Safety","duration_min":5}, …]
  default_attendees uuid[] not null default '{}',
  external_recipients jsonb not null default '[]'::jsonb,      -- [{"email":"…","name":"…"}] minutes without a login
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  series_id int references public.meeting_series(id) on delete set null,
  project_id int not null references public.projects(id) on delete cascade,
  title text not null,
  starts_at timestamptz not null,
  location text not null default '',
  chair_id uuid references public.profiles(id),
  status text not null default 'planned' check (status in ('planned','in_progress','closed')),
  notes text not null default '',
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  closed_at timestamptz,
  closed_by uuid references public.profiles(id)
);
create index if not exists meetings_project_start on public.meetings (project_id, starts_at desc);
create index if not exists meetings_series_start on public.meetings (series_id, starts_at desc);

create table if not exists public.agenda_items (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  position int not null default 0,
  title text not null,
  presenter_id uuid references public.profiles(id),
  duration_min int check (duration_min is null or duration_min between 0 and 600),
  notes text not null default '',
  is_followup boolean not null default false     -- the automatic "Follow-up of open actions" item
);
create index if not exists agenda_items_meeting on public.agenda_items (meeting_id, position);

create table if not exists public.attendance (
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'present' check (status in ('present','absent','excused')),
  primary key (meeting_id, user_id)
);

create table if not exists public.decisions (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  agenda_item_id uuid references public.agenda_items(id) on delete set null,
  text text not null,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.actions (
  id uuid primary key default gen_random_uuid(),
  project_id int not null references public.projects(id) on delete cascade,
  number int not null default 0,                 -- set by trigger, per project
  ref text not null default '',                  -- set by trigger, e.g. PRJ1-0042
  description text not null check (length(trim(description)) > 0),
  owner_id uuid references public.profiles(id),
  due_date date,
  priority text not null default 'medium' check (priority in ('low','medium','high','critical')),
  status text not null default 'open' check (status in ('open','in_progress','done','cancelled')),
  type text not null default 'internal' check (type in ('internal','sap')),
  equipment text not null default '',            -- equipment / functional location, free text
  meeting_id uuid references public.meetings(id) on delete set null,          -- raised in
  agenda_item_id uuid references public.agenda_items(id) on delete set null,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_meeting_id uuid references public.meetings(id) on delete set null,
  -- SAP hand-off (type = 'sap'), handled by the planner
  sap_object text check (sap_object is null or sap_object in ('notification','work_order')),
  sap_notif_type text not null default '',
  sap_priority text not null default '',
  sap_short_text text not null default '' check (length(sap_short_text) <= 40),
  sap_long_text text not null default '',
  sap_state text check (sap_state is null or sap_state in ('pending','exported','created','rejected')),
  sap_number text not null default '',
  unique (project_id, number)
);
create index if not exists actions_project_status on public.actions (project_id, status);
create index if not exists actions_owner_open on public.actions (owner_id) where status in ('open','in_progress');
create index if not exists actions_due_open on public.actions (due_date) where status in ('open','in_progress');

-- History of every change and comment on an action.
create table if not exists public.action_updates (
  id bigserial primary key,
  action_id uuid not null references public.actions(id) on delete cascade,
  user_id uuid default auth.uid() references public.profiles(id),
  meeting_id uuid references public.meetings(id) on delete set null,
  created_at timestamptz not null default now(),
  old_status text, new_status text,
  old_due date, new_due date,
  comment text not null default ''
);
create index if not exists action_updates_action on public.action_updates (action_id, created_at);

-- Single-row settings (Admin › Settings).
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  timezone text not null default 'Africa/Casablanca',
  sender_name text not null default 'JPH Meetings',
  email_minutes boolean not null default true,       -- minutes when a meeting is closed
  email_reminders boolean not null default true,     -- daily digest per person
  reminder_time text not null default '07:00' check (reminder_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  reminder_days_ahead int not null default 2 check (reminder_days_ahead between 0 and 14),
  email_weekly boolean not null default true,        -- weekly summary
  weekly_day int not null default 1 check (weekly_day between 1 and 7),   -- 1 = Monday
  weekly_time text not null default '08:00' check (weekly_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  weekly_recipients text[] not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict do nothing;

create table if not exists public.email_log (
  id bigserial primary key,
  kind text not null,                 -- minutes / reminder / weekly / agenda
  to_email text not null,
  subject text not null default '',
  related_id text,                    -- meeting id, etc.
  sent_at timestamptz not null default now(),
  status text not null default 'sent',
  error text
);

-- ───────────────────────── Helpers ─────────────────────────

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and active);
$$;

-- Projects the signed-in user can see (admins: all).
create or replace function public.my_project_ids() returns setof int
language sql stable security definer set search_path = public as $$
  select project_id from project_members where user_id = auth.uid()
  union
  select id from projects where public.is_admin();
$$;

-- Signed-in user's role in a project ('admin' for administrators, null if not a member).
create or replace function public.project_role(p_project int) returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then 'admin'
              else (select role from project_members where project_id = p_project and user_id = auth.uid()) end;
$$;

-- May organise meetings and manage all actions of the project.
create or replace function public.can_manage(p_project int) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.project_role(p_project) in ('admin','chair','planner'), false);
$$;

create or replace function public.meeting_project(p_meeting uuid) returns int
language sql stable security definer set search_path = public as $$
  select project_id from meetings where id = p_meeting;
$$;

-- Usernames map to internal addresses for Supabase Auth (no e-mail is sent to them).
create or replace function public.username_email(p_username text) returns text
language sql immutable set search_path = public as $$ select lower(trim(p_username)) || '@jph-meetings.local' $$;

-- ───────────────────────── User management (admin) ─────────────────────────

-- Create a login. Admin only (or anyone while no admin exists yet = first-time setup).
create or replace function public.admin_create_user(
  p_username text, p_full_name text, p_password text,
  p_role text default 'user', p_email text default '', p_language text default 'fr'
) returns uuid
language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  v_id uuid := gen_random_uuid();
  v_email text := public.username_email(p_username);
begin
  if not public.is_admin() and exists (select 1 from profiles where role = 'admin') then
    raise exception 'NOT_ALLOWED';
  end if;
  if p_username !~ '^[a-zA-Z0-9._-]{3,30}$' then raise exception 'BAD_USERNAME'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'SHORT_PASSWORD'; end if;
  if exists (select 1 from auth.users where email = v_email) then raise exception 'USERNAME_TAKEN'; end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    crypt(p_password, gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('username', lower(p_username), 'full_name', p_full_name),
    now(), now(), '', '', '', '', '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text,
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());

  insert into public.profiles (id, username, full_name, email, role, language)
  values (v_id, lower(p_username), trim(p_full_name), lower(trim(coalesce(p_email, ''))),
          case when p_role = 'admin' then 'admin' else 'user' end,
          case when p_language = 'en' then 'en' else 'fr' end);
  return v_id;
end $$;

create or replace function public.admin_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() and p_user <> auth.uid() then raise exception 'NOT_ALLOWED'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'SHORT_PASSWORD'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = p_user;
end $$;

create or replace function public.admin_update_user(
  p_user uuid, p_full_name text, p_role text, p_active boolean, p_email text, p_language text
) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then raise exception 'OWN_ADMIN'; end if;
  update public.profiles set
    full_name = trim(p_full_name),
    role = case when p_role = 'admin' then 'admin' else 'user' end,
    active = p_active,
    email = lower(trim(coalesce(p_email, ''))),
    language = case when p_language = 'en' then 'en' else 'fr' end
  where id = p_user;
  update auth.users set banned_until = case when p_active then null else 'infinity'::timestamptz end where id = p_user;
end $$;

-- Any user: own language, e-mail address and reminder preference.
create or replace function public.update_my_prefs(p_language text, p_email text, p_reminders boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set
    language = case when p_language = 'en' then 'en' else 'fr' end,
    email = lower(trim(coalesce(p_email, ''))),
    reminders = coalesce(p_reminders, true)
  where id = auth.uid();
end $$;

-- Keep at least one active administrator.
create or replace function public.protect_last_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and old.active
     and (tg_op = 'DELETE' or new.role <> 'admin' or not new.active)
     and not exists (select 1 from public.profiles where role = 'admin' and active and id <> old.id) then
    raise exception 'LAST_ADMIN';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists profiles_protect_last_admin on public.profiles;
create trigger profiles_protect_last_admin before update or delete on public.profiles
for each row execute function public.protect_last_admin();

-- ───────────────────────── Action rules ─────────────────────────

-- Reference numbers per project (PRJ1-0001, PRJ1-0002, …), dates and limits on what owners may change.
create or replace function public.actions_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text; v_no int;
begin
  if tg_op = 'INSERT' then
    update projects set next_action_no = next_action_no + 1 where id = new.project_id
      returning code, next_action_no into v_code, v_no;
    new.number := v_no;
    new.ref := v_code || '-' || lpad(v_no::text, 4, '0');
    if new.type = 'sap' and new.sap_state is null then new.sap_state := 'pending'; end if;
  else
    -- Fixed after creation
    new.id := old.id; new.project_id := old.project_id; new.number := old.number; new.ref := old.ref;
    new.created_by := old.created_by; new.created_at := old.created_at;
    -- Owners who do not manage the project may only change status (with a comment in action_updates).
    if not public.can_manage(old.project_id) and auth.uid() is not null then
      if old.owner_id is distinct from auth.uid() then raise exception 'NOT_ALLOWED'; end if;
      if (new.description, new.owner_id, new.due_date, new.priority, new.type, new.equipment,
          new.sap_object, new.sap_notif_type, new.sap_priority, new.sap_short_text, new.sap_long_text,
          new.sap_state, new.sap_number)
         is distinct from
         (old.description, old.owner_id, old.due_date, old.priority, old.type, old.equipment,
          old.sap_object, old.sap_notif_type, old.sap_priority, old.sap_short_text, old.sap_long_text,
          old.sap_state, old.sap_number) then
        raise exception 'OWNER_STATUS_ONLY';
      end if;
    end if;
    if new.type = 'sap' and new.sap_state is null then new.sap_state := 'pending'; end if;
    if new.type = 'internal' then new.sap_state := null; end if;
  end if;
  new.updated_at := now();
  if new.status in ('done','cancelled') and (tg_op = 'INSERT' or old.status not in ('done','cancelled')) then
    new.closed_at := now();
  elsif new.status in ('open','in_progress','waiting') then
    new.closed_at := null; new.closed_meeting_id := null;
  end if;
  return new;
end $$;
drop trigger if exists actions_before_write on public.actions;
create trigger actions_before_write before insert or update on public.actions
for each row execute function public.actions_before_write();

-- Every status or due-date change is written to the history automatically.
create or replace function public.actions_log_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status or new.due_date is distinct from old.due_date then
    insert into action_updates (action_id, user_id, meeting_id, old_status, new_status, old_due, new_due)
    values (new.id, auth.uid(), new.closed_meeting_id, old.status, new.status, old.due_date, new.due_date);
  end if;
  return new;
end $$;
drop trigger if exists actions_log_change on public.actions;
create trigger actions_log_change after update on public.actions
for each row execute function public.actions_log_change();

-- Open actions with computed overdue flag (used by dashboard and exports; respects row-level security).
-- (Rebuilt further down as columns are added; dropped first so re-running the file always works.)
drop view if exists public.actions_view;
create view public.actions_view with (security_invoker = true) as
  select a.*,
    p.code as project_code, p.name as project_name,
    o.full_name as owner_name,
    m.title as meeting_title, m.starts_at as meeting_date,
    (a.status in ('open','in_progress','waiting') and a.due_date is not null
       and a.due_date < (now() at time zone (select timezone from settings where id = 1))::date) as overdue
  from public.actions a
  join public.projects p on p.id = a.project_id
  left join public.profiles o on o.id = a.owner_id
  left join public.meetings m on m.id = a.meeting_id;

-- ───────────────────────── Row level security ─────────────────────────

alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.meeting_series enable row level security;
alter table public.meetings enable row level security;
alter table public.agenda_items enable row level security;
alter table public.attendance enable row level security;
alter table public.decisions enable row level security;
alter table public.actions enable row level security;
alter table public.action_updates enable row level security;
alter table public.settings enable row level security;
alter table public.email_log enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- People: everyone signed in can see names (needed to pick owners and attendees).
create policy profiles_read on public.profiles for select to authenticated using (true);

-- Projects and members
create policy projects_read on public.projects for select to authenticated using (id in (select public.my_project_ids()));
create policy projects_admin on public.projects for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy members_read on public.project_members for select to authenticated using (project_id in (select public.my_project_ids()));
create policy members_admin on public.project_members for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Meeting series and meetings: members read; admins, chairs and planners write.
create policy series_read on public.meeting_series for select to authenticated using (project_id in (select public.my_project_ids()));
create policy series_write on public.meeting_series for all to authenticated using (public.can_manage(project_id)) with check (public.can_manage(project_id));
create policy meetings_read on public.meetings for select to authenticated using (project_id in (select public.my_project_ids()));
create policy meetings_insert on public.meetings for insert to authenticated with check (public.can_manage(project_id));
create policy meetings_update on public.meetings for update to authenticated using (public.can_manage(project_id)) with check (public.can_manage(project_id));
create policy meetings_delete on public.meetings for delete to authenticated using (public.is_admin() or (public.can_manage(project_id) and status = 'planned'));

create policy agenda_read on public.agenda_items for select to authenticated using (public.meeting_project(meeting_id) in (select public.my_project_ids()));
create policy agenda_write on public.agenda_items for all to authenticated using (public.can_manage(public.meeting_project(meeting_id))) with check (public.can_manage(public.meeting_project(meeting_id)));
create policy attendance_read on public.attendance for select to authenticated using (public.meeting_project(meeting_id) in (select public.my_project_ids()));
create policy attendance_write on public.attendance for all to authenticated using (public.can_manage(public.meeting_project(meeting_id))) with check (public.can_manage(public.meeting_project(meeting_id)));
create policy decisions_read on public.decisions for select to authenticated using (public.meeting_project(meeting_id) in (select public.my_project_ids()));
create policy decisions_write on public.decisions for all to authenticated using (public.can_manage(public.meeting_project(meeting_id))) with check (public.can_manage(public.meeting_project(meeting_id)));

-- Actions: members read; managers create and edit; owners update status of their own (trigger limits columns).
create policy actions_read on public.actions for select to authenticated using (project_id in (select public.my_project_ids()));
create policy actions_insert on public.actions for insert to authenticated with check (public.can_manage(project_id));
create policy actions_update on public.actions for update to authenticated
  using (public.can_manage(project_id) or owner_id = auth.uid())
  with check (project_id in (select public.my_project_ids()));
create policy actions_delete on public.actions for delete to authenticated using (public.is_admin());

create policy updates_read on public.action_updates for select to authenticated
  using (exists (select 1 from public.actions a where a.id = action_id and a.project_id in (select public.my_project_ids())));
create policy updates_insert on public.action_updates for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.actions a where a.id = action_id
              and (public.can_manage(a.project_id) or a.owner_id = auth.uid())));

create policy settings_read on public.settings for select to authenticated using (true);
create policy settings_admin on public.settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy email_log_admin on public.email_log for select to authenticated using (public.is_admin());

-- ───────────────────────── Grants ─────────────────────────
-- Needed on newer Supabase projects, where tables created in SQL are not exposed automatically.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

revoke execute on function public.admin_create_user(text,text,text,text,text,text) from public, anon;
revoke execute on function public.admin_set_password(uuid,text) from public, anon;
revoke execute on function public.admin_update_user(uuid,text,text,boolean,text,text) from public, anon;
revoke execute on function public.update_my_prefs(text,text,boolean) from public, anon;
grant execute on function public.admin_create_user(text,text,text,text,text,text) to authenticated;
grant execute on function public.admin_set_password(uuid,text) to authenticated;
grant execute on function public.admin_update_user(uuid,text,text,boolean,text,text) to authenticated;
grant execute on function public.update_my_prefs(text,text,boolean) to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.my_project_ids() to authenticated;
grant execute on function public.project_role(int) to authenticated;
grant execute on function public.can_manage(int) to authenticated;
grant execute on function public.meeting_project(uuid) to authenticated;

-- ───────────────────────── Build 2: follow-up in meetings ─────────────────────────

-- History rows can carry the meeting and a comment given with the change (see update_action_status).
create or replace function public.actions_log_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status or new.due_date is distinct from old.due_date then
    insert into action_updates (action_id, user_id, meeting_id, old_status, new_status, old_due, new_due, comment)
    values (new.id, auth.uid(),
            coalesce(nullif(current_setting('app.meeting_id', true), '')::uuid, new.closed_meeting_id),
            old.status, new.status, old.due_date, new.due_date,
            coalesce(current_setting('app.comment', true), ''));
  end if;
  return new;
end $$;

-- Review an action (in a meeting or not): new status and due date plus an optional comment,
-- written as ONE history row. With no change it still records the review (and comment).
-- Runs with the caller's rights: the normal access rules and owner limits apply.
create or replace function public.update_action_status(
  p_action uuid, p_status text, p_due date, p_comment text default '', p_meeting uuid default null
) returns void
language plpgsql security invoker set search_path = public as $$
declare a public.actions;
begin
  select * into a from public.actions where id = p_action;
  if not found then raise exception 'NOT_ALLOWED'; end if;
  if a.status is distinct from p_status or a.due_date is distinct from p_due then
    perform set_config('app.meeting_id', coalesce(p_meeting::text, ''), true);
    perform set_config('app.comment', coalesce(p_comment, ''), true);
    update public.actions set status = p_status, due_date = p_due,
      closed_meeting_id = case when p_status in ('done','cancelled') then p_meeting end
    where id = p_action;
    if not found then raise exception 'NOT_ALLOWED'; end if;
    perform set_config('app.meeting_id', '', true);
    perform set_config('app.comment', '', true);
  else
    insert into public.action_updates (action_id, meeting_id, comment) values (p_action, p_meeting, coalesce(p_comment, ''));
  end if;
end $$;
revoke execute on function public.update_action_status(uuid,text,date,text,uuid) from public, anon;
grant execute on function public.update_action_status(uuid,text,date,text,uuid) to authenticated;

-- History with the author's name (respects row-level security).
create or replace view public.action_updates_view with (security_invoker = true) as
  select u.*, p.full_name as user_name
  from public.action_updates u left join public.profiles p on p.id = u.user_id;
grant select on public.action_updates_view to authenticated;

-- ───────────────────────── Build 3: timekeeper ─────────────────────────
-- Time actually spent per agenda item, and which item is running since when (survives reloads and exits).
alter table public.agenda_items add column if not exists actual_seconds int not null default 0 check (actual_seconds >= 0);
alter table public.meetings add column if not exists current_item_id uuid references public.agenda_items(id) on delete set null;
alter table public.meetings add column if not exists current_item_since timestamptz;

-- ───────────────────────── Build 4: JESA MOM template ─────────────────────────
-- Meeting objective, who prepares the minutes, and the next meeting block.
alter table public.meetings add column if not exists objective text not null default '';
alter table public.meetings add column if not exists prepared_by uuid references public.profiles(id);
alter table public.meetings add column if not exists next_meeting_at timestamptz;
alter table public.meetings add column if not exists next_location text not null default '';
alter table public.meetings add column if not exists next_objective text not null default '';
alter table public.meeting_series add column if not exists default_objective text not null default '';
alter table public.meeting_series add column if not exists default_guests jsonb not null default '[]'::jsonb; -- [{name, company, email, phone}]

-- Company / position and phone for the attendance table.
alter table public.profiles add column if not exists company text not null default 'JESA';
alter table public.profiles add column if not exists phone text not null default '';

-- Attendees without a login (e.g. OCP), listed in the minutes.
create table if not exists public.meeting_guests (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  company text not null default '',
  email text not null default '',
  phone text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists meeting_guests_meeting on public.meeting_guests (meeting_id);
alter table public.meeting_guests enable row level security;
drop policy if exists guests_read on public.meeting_guests;
drop policy if exists guests_write on public.meeting_guests;
create policy guests_read on public.meeting_guests for select to authenticated using (public.meeting_project(meeting_id) in (select public.my_project_ids()));
create policy guests_write on public.meeting_guests for all to authenticated using (public.can_manage(public.meeting_project(meeting_id))) with check (public.can_manage(public.meeting_project(meeting_id)));
grant select, insert, update, delete on public.meeting_guests to authenticated;
grant all on public.meeting_guests to service_role;

-- Free-text owner for owners without a login or shared owners ("JESA/OCP", "Sossey/Bouhachmoud").
alter table public.actions add column if not exists owner_text text not null default '';

-- Owners who do not manage the project may still only change status (owner_text included in the check).
create or replace function public.actions_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text; v_no int;
begin
  if tg_op = 'INSERT' then
    update projects set next_action_no = next_action_no + 1 where id = new.project_id
      returning code, next_action_no into v_code, v_no;
    new.number := v_no;
    new.ref := v_code || '-' || lpad(v_no::text, 4, '0');
    if new.type = 'sap' and new.sap_state is null then new.sap_state := 'pending'; end if;
  else
    new.id := old.id; new.project_id := old.project_id; new.number := old.number; new.ref := old.ref;
    new.created_by := old.created_by; new.created_at := old.created_at;
    if not public.can_manage(old.project_id) and auth.uid() is not null then
      if old.owner_id is distinct from auth.uid() then raise exception 'NOT_ALLOWED'; end if;
      if (new.description, new.owner_id, new.owner_text, new.due_date, new.priority, new.type, new.equipment,
          new.sap_object, new.sap_notif_type, new.sap_priority, new.sap_short_text, new.sap_long_text,
          new.sap_state, new.sap_number)
         is distinct from
         (old.description, old.owner_id, old.owner_text, old.due_date, old.priority, old.type, old.equipment,
          old.sap_object, old.sap_notif_type, old.sap_priority, old.sap_short_text, old.sap_long_text,
          old.sap_state, old.sap_number) then
        raise exception 'OWNER_STATUS_ONLY';
      end if;
    end if;
    if new.type = 'sap' and new.sap_state is null then new.sap_state := 'pending'; end if;
    if new.type = 'internal' then new.sap_state := null; end if;
  end if;
  new.updated_at := now();
  if new.status in ('done','cancelled') and (tg_op = 'INSERT' or old.status not in ('done','cancelled')) then
    new.closed_at := now();
  elsif new.status in ('open','in_progress','waiting') then
    new.closed_at := null; new.closed_meeting_id := null;
  end if;
  return new;
end $$;

-- owner_name shows the user, else the free-text owner (view rebuilt because actions has a new column).
drop view if exists public.actions_view;
create view public.actions_view with (security_invoker = true) as
  select a.*,
    p.code as project_code, p.name as project_name,
    coalesce(o.full_name, nullif(a.owner_text, '')) as owner_name,
    m.title as meeting_title, m.starts_at as meeting_date,
    (a.status in ('open','in_progress','waiting') and a.due_date is not null
       and a.due_date < (now() at time zone (select timezone from settings where id = 1))::date) as overdue
  from public.actions a
  join public.projects p on p.id = a.project_id
  left join public.profiles o on o.id = a.owner_id
  left join public.meetings m on m.id = a.meeting_id;
grant select on public.actions_view to authenticated;
grant select on public.actions_view to service_role;

-- Admin: company / position and phone of a user (shown in the minutes' attendance table).
create or replace function public.admin_set_contact(p_user uuid, p_company text, p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() and p_user <> auth.uid() then raise exception 'NOT_ALLOWED'; end if;
  update public.profiles set company = trim(coalesce(p_company, '')), phone = trim(coalesce(p_phone, '')) where id = p_user;
end $$;
revoke execute on function public.admin_set_contact(uuid,text,text) from public, anon;
grant execute on function public.admin_set_contact(uuid,text,text) to authenticated;

-- ───────────────────────── Build 5: e-mails ─────────────────────────
alter table public.meetings add column if not exists minutes_sent_at timestamptz;
alter table public.settings add column if not exists weekly_language text not null default 'fr';
alter table public.settings add column if not exists app_url text not null default 'https://meetings.j-maintenance.com/';
do $$ begin
  alter table public.settings add constraint settings_weekly_language_chk check (weekly_language in ('en','fr'));
exception when duplicate_object then null; end $$;

-- E-mail requests handled by the e-mail job (jobs/run.mjs on GitHub Actions).
create table if not exists public.email_requests (
  id bigserial primary key,
  kind text not null default 'minutes' check (kind in ('minutes')),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued','sent','error','skipped')),
  sent_at timestamptz,
  recipients text[] not null default '{}',
  error text
);
create index if not exists email_requests_queued on public.email_requests (created_at) where status = 'queued';
alter table public.email_requests enable row level security;
drop policy if exists email_requests_read on public.email_requests;
drop policy if exists email_requests_insert on public.email_requests;
create policy email_requests_read on public.email_requests for select to authenticated using (public.meeting_project(meeting_id) in (select public.my_project_ids()));
create policy email_requests_insert on public.email_requests for insert to authenticated with check (public.can_manage(public.meeting_project(meeting_id)) and status = 'queued');
grant select, insert on public.email_requests to authenticated;
grant all on public.email_requests to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Closing a meeting queues its minutes e-mail (if minutes e-mails are on in Admin › Settings).
create or replace function public.queue_minutes_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and old.status is distinct from 'closed'
     and coalesce((select email_minutes from settings where id = 1), false) then
    insert into email_requests (kind, meeting_id, created_by) values ('minutes', new.id, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists meetings_queue_minutes on public.meetings;
create trigger meetings_queue_minutes after update of status on public.meetings
for each row execute function public.queue_minutes_email();


-- ───────────────────────── Build 6: daily KPIs + real-time ─────────────────────────
-- Up to 20 active KPIs per project, defined in the settings; one value per KPI per day.
create table if not exists public.project_kpis (
  id uuid primary key default gen_random_uuid(),
  project_id int not null references public.projects(id) on delete cascade,
  position int not null default 0,
  name text not null check (length(trim(name)) > 0),
  unit text not null default '',
  target numeric,
  direction text not null default 'higher' check (direction in ('higher','lower')),  -- which way is better
  warn numeric,                      -- amber up to here, red beyond (optional)
  decimals int not null default 1 check (decimals between 0 and 4),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists project_kpis_project on public.project_kpis (project_id, position);

create table if not exists public.kpi_values (
  kpi_id uuid not null references public.project_kpis(id) on delete cascade,
  day date not null,
  value numeric,
  comment text not null default '',
  meeting_id uuid references public.meetings(id) on delete set null,
  entered_by uuid default auth.uid() references public.profiles(id),
  entered_at timestamptz not null default now(),
  primary key (kpi_id, day)
);
create index if not exists kpi_values_day on public.kpi_values (day);

create or replace function public.kpi_project(p_kpi uuid) returns int
language sql stable security definer set search_path = public as $$
  select project_id from project_kpis where id = p_kpi;
$$;
grant execute on function public.kpi_project(uuid) to authenticated;

-- At most 20 active KPIs per project.
create or replace function public.kpis_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active and (select count(*) from project_kpis where project_id = new.project_id and active and id <> new.id) >= 20 then
    raise exception 'KPI_LIMIT';
  end if;
  return new;
end $$;
drop trigger if exists project_kpis_limit on public.project_kpis;
create trigger project_kpis_limit before insert or update on public.project_kpis
for each row execute function public.kpis_limit();

-- Who entered a value, and when (kept up to date on corrections).
create or replace function public.kpi_values_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.entered_by := coalesce(auth.uid(), new.entered_by); new.entered_at := now();
  return new;
end $$;
drop trigger if exists kpi_values_stamp on public.kpi_values;
create trigger kpi_values_stamp before insert or update on public.kpi_values
for each row execute function public.kpi_values_stamp();

alter table public.project_kpis enable row level security;
alter table public.kpi_values enable row level security;
drop policy if exists kpis_read on public.project_kpis;
drop policy if exists kpis_write on public.project_kpis;
drop policy if exists kpi_values_read on public.kpi_values;
drop policy if exists kpi_values_write on public.kpi_values;
create policy kpis_read on public.project_kpis for select to authenticated using (project_id in (select public.my_project_ids()));
create policy kpis_write on public.project_kpis for all to authenticated using (public.can_manage(project_id)) with check (public.can_manage(project_id));
create policy kpi_values_read on public.kpi_values for select to authenticated using (public.kpi_project(kpi_id) in (select public.my_project_ids()));
create policy kpi_values_write on public.kpi_values for all to authenticated using (public.can_manage(public.kpi_project(kpi_id))) with check (public.can_manage(public.kpi_project(kpi_id)));
grant select, insert, update, delete on public.project_kpis, public.kpi_values to authenticated;
grant all on public.project_kpis, public.kpi_values to service_role;

-- "KPIs of the day" agenda item, added to new meetings of series that track KPIs.
alter table public.agenda_items add column if not exists is_kpi boolean not null default false;
alter table public.meeting_series add column if not exists include_kpis boolean not null default true;

-- Real-time: the app listens to changes on these tables (Supabase Realtime; access rules still apply).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['actions','action_updates','meetings','agenda_items','attendance','decisions',
                             'meeting_guests','kpi_values','project_kpis','email_requests'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;



-- ───────────────────────── Build 7: Waiting / blocked status ─────────────────────────
alter table public.actions drop constraint if exists actions_status_check;
alter table public.actions add constraint actions_status_check check (status in ('open','in_progress','waiting','done','cancelled'));

-- ───────────────────────── Build 8: blocs and JPH-level actions ─────────────────────────
-- A project has one or more blocs (e.g. BLOC7&8 → Bloc 7, Bloc 8). Meetings pick blocs; every action belongs to
-- one or more blocs of its project, or to the JPH-level project (shown in every project and meeting).
alter table public.projects add column if not exists is_global boolean not null default false;

create table if not exists public.blocs (
  id serial primary key,
  project_id int not null references public.projects(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  position int not null default 0,
  active boolean not null default true,
  sap_entity text not null default '',          -- row name of this bloc in the daily SAP KPI file
  created_at timestamptz not null default now()
);
create index if not exists blocs_project on public.blocs (project_id, position);

-- The JPH-level "project": its actions are numbered JPH-0001… and shown everywhere.
insert into public.projects (code, name, is_global)
  select 'JPH', 'JPH', true where not exists (select 1 from public.projects where is_global)
  on conflict (code) do nothing;

-- Every other project gets one bloc to start with (renamed / split by the admin).
insert into public.blocs (project_id, name)
  select p.id, p.name from public.projects p
  where not p.is_global and not exists (select 1 from public.blocs b where b.project_id = p.id);
create or replace function public.projects_default_bloc() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.is_global then insert into blocs (project_id, name) values (new.id, new.name); end if;
  return new;
end $$;
drop trigger if exists projects_default_bloc on public.projects;
create trigger projects_default_bloc after insert on public.projects
for each row execute function public.projects_default_bloc();

-- Everyone signed in sees the JPH-level project (and its actions).
create or replace function public.my_project_ids() returns setof int
language sql stable security definer set search_path = public as $$
  select project_id from project_members where user_id = auth.uid()
  union
  select id from projects where public.is_admin()
  union
  select id from projects where is_global and auth.uid() is not null;
$$;

alter table public.actions add column if not exists bloc_ids int[] not null default '{}';
alter table public.meetings add column if not exists bloc_ids int[] not null default '{}';        -- empty = all blocs
alter table public.meeting_series add column if not exists bloc_ids int[] not null default '{}';
create index if not exists actions_blocs on public.actions using gin (bloc_ids);

-- Existing actions go to the first bloc of their project.
update public.actions a set bloc_ids = array[(select b.id from public.blocs b where b.project_id = a.project_id order by b.position, b.id limit 1)]
  where cardinality(a.bloc_ids) = 0 and exists (select 1 from public.blocs b where b.project_id = a.project_id);

-- Owners who do not manage the project may still only change status (blocs included in the check).
create or replace function public.actions_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text; v_no int;
begin
  if tg_op = 'INSERT' then
    update projects set next_action_no = next_action_no + 1 where id = new.project_id
      returning code, next_action_no into v_code, v_no;
    new.number := v_no;
    new.ref := v_code || '-' || lpad(v_no::text, 4, '0');
  else
    new.id := old.id; new.project_id := old.project_id; new.number := old.number; new.ref := old.ref;
    new.created_by := old.created_by; new.created_at := old.created_at;
    if not public.can_manage(old.project_id) and auth.uid() is not null then
      if old.owner_id is distinct from auth.uid() then raise exception 'NOT_ALLOWED'; end if;
      if (new.description, new.owner_id, new.owner_text, new.due_date, new.priority, new.type, new.equipment, new.bloc_ids)
         is distinct from
         (old.description, old.owner_id, old.owner_text, old.due_date, old.priority, old.type, old.equipment, old.bloc_ids) then
        raise exception 'OWNER_STATUS_ONLY';
      end if;
    end if;
  end if;
  new.updated_at := now();
  if new.status in ('done','cancelled') and (tg_op = 'INSERT' or old.status not in ('done','cancelled')) then
    new.closed_at := now();
  elsif new.status in ('open','in_progress','waiting') then
    new.closed_at := null; new.closed_meeting_id := null;
  end if;
  return new;
end $$;

-- Blocs of an action: must belong to its project; at least one (filled in when the project has a single bloc).
-- JPH-level actions have no bloc.
create or replace function public.actions_check_blocs() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_global boolean; v_n int; v_one int;
begin
  if tg_op = 'UPDATE' and new.bloc_ids is not distinct from old.bloc_ids and cardinality(new.bloc_ids) > 0 then return new; end if;
  select is_global into v_global from projects where id = new.project_id;
  if v_global then new.bloc_ids := '{}'; return new; end if;
  new.bloc_ids := coalesce(array(select distinct x from unnest(new.bloc_ids) x where x is not null order by x), '{}');
  if exists (select 1 from unnest(new.bloc_ids) x where not exists (select 1 from blocs b where b.id = x and b.project_id = new.project_id)) then
    raise exception 'BAD_BLOC';
  end if;
  if cardinality(new.bloc_ids) = 0 then
    select count(*), min(id) into v_n, v_one from blocs where project_id = new.project_id and active;
    if v_n = 1 then new.bloc_ids := array[v_one]; else raise exception 'BLOC_REQUIRED'; end if;
  end if;
  return new;
end $$;
drop trigger if exists actions_check_blocs on public.actions;
create trigger actions_check_blocs before insert or update on public.actions
for each row execute function public.actions_check_blocs();

-- actions_view: + JPH flag and bloc names.
drop view if exists public.actions_view;
create view public.actions_view with (security_invoker = true) as
  select a.*,
    p.code as project_code, p.name as project_name, p.is_global,
    (select string_agg(b.name, ', ' order by b.position, b.id) from public.blocs b where b.id = any(a.bloc_ids)) as bloc_names,
    coalesce(o.full_name, nullif(a.owner_text, '')) as owner_name,
    m.title as meeting_title, m.starts_at as meeting_date,
    (a.status in ('open','in_progress','waiting') and a.due_date is not null
       and a.due_date < (now() at time zone (select timezone from settings where id = 1))::date) as overdue
  from public.actions a
  join public.projects p on p.id = a.project_id
  left join public.profiles o on o.id = a.owner_id
  left join public.meetings m on m.id = a.meeting_id;
grant select on public.actions_view to authenticated, service_role;

alter table public.blocs enable row level security;
drop policy if exists blocs_read on public.blocs;
drop policy if exists blocs_admin on public.blocs;
create policy blocs_read on public.blocs for select to authenticated using (project_id in (select public.my_project_ids()));
create policy blocs_admin on public.blocs for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.blocs to authenticated;
grant all on public.blocs to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ───────────────────────── Build 9: daily KPI values per bloc ─────────────────────────
alter table public.kpi_values add column if not exists bloc_id int references public.blocs(id) on delete cascade;
update public.kpi_values v set bloc_id = (select b.id from public.blocs b join public.project_kpis k on k.project_id = b.project_id
  where k.id = v.kpi_id order by b.position, b.id limit 1) where bloc_id is null;
delete from public.kpi_values where bloc_id is null;
alter table public.kpi_values alter column bloc_id set not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.kpi_values'::regclass and contype = 'p' and cardinality(conkey) = 3) then
    alter table public.kpi_values drop constraint if exists kpi_values_pkey;
    alter table public.kpi_values add constraint kpi_values_pkey primary key (kpi_id, bloc_id, day);
  end if;
end $$;
create or replace function public.kpi_values_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bloc_id is null then  -- older screens / scripts: a project with a single bloc
    select min(b.id) into new.bloc_id from blocs b join project_kpis k on k.project_id = b.project_id where k.id = new.kpi_id
      having count(*) = 1;
  end if;
  if not exists (select 1 from blocs b join project_kpis k on k.project_id = b.project_id where k.id = new.kpi_id and b.id = new.bloc_id) then
    raise exception 'BAD_BLOC';
  end if;
  new.entered_by := coalesce(auth.uid(), new.entered_by); new.entered_at := now();
  return new;
end $$;

-- ───────────────────────── Build 10: SAP PM KPIs (daily Excel upload) ─────────────────────────
-- Per project: the KPI list (Performance / Quality), targets, direction and yellow limit. Values per bloc and day.
-- Global figure per group = KPIs on target ÷ KPIs that count and have a value and a target (computed in the app).
alter table public.projects add column if not exists sap_target_perf numeric not null default 90;
alter table public.projects add column if not exists sap_target_qual numeric not null default 90;

create table if not exists public.sap_kpis (
  id uuid primary key default gen_random_uuid(),
  project_id int not null references public.projects(id) on delete cascade,
  position int not null default 0,
  grp text not null check (grp in ('performance','quality')),
  code text not null check (code ~ '^[A-Z0-9]{1,8}$'),       -- column key in the upload file (P01, Q01, …)
  name_en text not null default '',
  name_fr text not null default '',
  unit text not null default '%',
  target numeric,
  direction text not null default 'higher' check (direction in ('higher','lower')),
  warn numeric,
  decimals int not null default 0 check (decimals between 0 and 4),
  counts boolean not null default true,                         -- counted in the global figure
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (project_id, code)
);
create table if not exists public.sap_values (
  sap_kpi_id uuid not null references public.sap_kpis(id) on delete cascade,
  bloc_id int not null references public.blocs(id) on delete cascade,
  day date not null,
  value numeric,
  uploaded_by uuid default auth.uid() references public.profiles(id),
  uploaded_at timestamptz not null default now(),
  primary key (sap_kpi_id, bloc_id, day)
);
create index if not exists sap_values_day on public.sap_values (day);

create or replace function public.sap_kpi_project(p_kpi uuid) returns int
language sql stable security definer set search_path = public as $$ select project_id from sap_kpis where id = p_kpi $$;
grant execute on function public.sap_kpi_project(uuid) to authenticated, service_role;

create or replace function public.sap_values_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from blocs b join sap_kpis k on k.project_id = b.project_id where k.id = new.sap_kpi_id and b.id = new.bloc_id) then
    raise exception 'BAD_BLOC';
  end if;
  new.uploaded_by := coalesce(auth.uid(), new.uploaded_by); new.uploaded_at := now();
  return new;
end $$;
drop trigger if exists sap_values_stamp on public.sap_values;
create trigger sap_values_stamp before insert or update on public.sap_values
for each row execute function public.sap_values_stamp();

-- The standard list from "Indicateurs de performance et de qualité SAP PM" (targets editable per project).
create or replace function public.sap_kpis_seed(p_project int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from sap_kpis where project_id = p_project) or exists (select 1 from projects where id = p_project and is_global) then return; end if;
  insert into sap_kpis (project_id, position, grp, code, name_fr, name_en, unit, target, direction, decimals) values
    (p_project, 1, 'performance', 'P01', 'Taux de réalisation du correctif', 'Corrective completion rate', '%', 85, 'higher', 0),
    (p_project, 2, 'performance', 'P02', 'Taux de génération des OT préventifs', 'Preventive work-order generation rate', '%', 100, 'higher', 0),
    (p_project, 3, 'performance', 'P03', 'Réalisation préventif – Graissage & lubrification', 'Preventive completion – Greasing & lubrication', '%', 95, 'higher', 0),
    (p_project, 4, 'performance', 'P04', 'Réalisation préventif – Inspection', 'Preventive completion – Inspection', '%', 95, 'higher', 0),
    (p_project, 5, 'performance', 'P05', 'Réalisation préventif – Systématique', 'Preventive completion – Systematic', '%', 85, 'higher', 0),
    (p_project, 6, 'performance', 'P06', 'Âge backlog préparation < 1 mois', 'Preparation backlog age < 1 month', '%', 80, 'higher', 0),
    (p_project, 7, 'performance', 'P07', 'Âge backlog préparation 1 à 3 mois', 'Preparation backlog age 1–3 months', '%', 15, 'lower', 0),
    (p_project, 8, 'performance', 'P08', 'Âge backlog préparation > 3 mois', 'Preparation backlog age > 3 months', '%', 5, 'lower', 0),
    (p_project, 9, 'performance', 'P09', 'Âge backlog planification < 1 mois', 'Planning backlog age < 1 month', '%', 80, 'higher', 0),
    (p_project, 10, 'performance', 'P10', 'Âge backlog planification 1 à 3 mois', 'Planning backlog age 1–3 months', '%', 15, 'lower', 0),
    (p_project, 11, 'performance', 'P11', 'Âge backlog planification > 3 mois', 'Planning backlog age > 3 months', '%', 5, 'lower', 0),
    (p_project, 12, 'performance', 'P12', 'Âge backlog exécution < 1 mois', 'Execution backlog age < 1 month', '%', 80, 'higher', 0),
    (p_project, 13, 'performance', 'P13', 'Âge backlog exécution 1 à 3 mois', 'Execution backlog age 1–3 months', '%', 15, 'lower', 0),
    (p_project, 14, 'performance', 'P14', 'Âge backlog exécution > 3 mois', 'Execution backlog age > 3 months', '%', 5, 'lower', 0),
    (p_project, 15, 'quality', 'Q01', 'Taux d''approbation des avis', 'Notification approval rate', '%', 95, 'higher', 0),
    (p_project, 16, 'quality', 'Q02', 'Taux d''estimation du travail (OT lancés)', 'Work estimation rate (released orders)', '%', 100, 'higher', 0),
    (p_project, 17, 'quality', 'Q03', 'Caractérisation backlog préparation', 'Preparation backlog characterisation', '%', 100, 'higher', 0),
    (p_project, 18, 'quality', 'Q04', 'Caractérisation backlog planification', 'Planning backlog characterisation', '%', 100, 'higher', 0),
    (p_project, 19, 'quality', 'Q05', 'Taux de confirmation des OT clôturés', 'Confirmation rate of closed orders', '%', 100, 'higher', 0),
    (p_project, 20, 'quality', 'Q06', 'OT correctifs avec travail estimé # travail réel', 'Corrective orders with estimated # actual work', '%', null, 'higher', 0),
    (p_project, 21, 'quality', 'Q07', 'Nombre d''avis panne', 'Breakdown notifications', 'nb', null, 'higher', 0),
    (p_project, 22, 'quality', 'Q08', 'OT travail fiabilité', 'Reliability work orders', 'nb', null, 'higher', 0);
end $$;
revoke execute on function public.sap_kpis_seed(int) from public, anon;
grant execute on function public.sap_kpis_seed(int) to service_role;
do $$ declare r record; begin
  for r in select id from public.projects where not is_global loop perform public.sap_kpis_seed(r.id); end loop;
end $$;
create or replace function public.projects_default_bloc() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.is_global then
    insert into blocs (project_id, name) values (new.id, new.name);
    perform public.sap_kpis_seed(new.id);
  end if;
  return new;
end $$;

-- Global targets (90 % by default) can be changed by whoever manages the project.
create or replace function public.set_sap_targets(p_project int, p_perf numeric, p_qual numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_manage(p_project) then raise exception 'NOT_ALLOWED'; end if;
  update projects set sap_target_perf = coalesce(p_perf, 90), sap_target_qual = coalesce(p_qual, 90) where id = p_project;
end $$;
revoke execute on function public.set_sap_targets(int,numeric,numeric) from public, anon;
grant execute on function public.set_sap_targets(int,numeric,numeric) to authenticated;

alter table public.sap_kpis enable row level security;
alter table public.sap_values enable row level security;
drop policy if exists sap_kpis_read on public.sap_kpis;
drop policy if exists sap_kpis_write on public.sap_kpis;
drop policy if exists sap_values_read on public.sap_values;
drop policy if exists sap_values_write on public.sap_values;
create policy sap_kpis_read on public.sap_kpis for select to authenticated using (project_id in (select public.my_project_ids()));
create policy sap_kpis_write on public.sap_kpis for all to authenticated using (public.can_manage(project_id)) with check (public.can_manage(project_id));
create policy sap_values_read on public.sap_values for select to authenticated using (public.sap_kpi_project(sap_kpi_id) in (select public.my_project_ids()));
create policy sap_values_write on public.sap_values for all to authenticated using (public.can_manage(public.sap_kpi_project(sap_kpi_id))) with check (public.can_manage(public.sap_kpi_project(sap_kpi_id)));
grant select, insert, update, delete on public.sap_kpis, public.sap_values to authenticated;
grant all on public.sap_kpis, public.sap_values to service_role;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['blocs','sap_kpis','sap_values'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ───────────────────────── Build 11: welcome e-mail, temporary passwords, forgotten password ─────────────────────────
-- A password set by an administrator is temporary: the user must choose their own at the next sign-in.
alter table public.profiles add column if not exists must_change_password boolean not null default false;

-- (Every kind is listed each time this constraint is set in this file: a shorter list fails on re-run when newer rows exist.)
-- E-mail requests now also carry account e-mails (welcome / new temporary password / reset link).
alter table public.email_requests drop constraint if exists email_requests_kind_check;
alter table public.email_requests add constraint email_requests_kind_check check (kind in ('minutes','welcome','temp_password','reset','sap_import','action_reminder','guide'));
alter table public.email_requests alter column meeting_id drop not null;
alter table public.email_requests add column if not exists user_id uuid references public.profiles(id) on delete cascade;

-- What the e-mail job must send but nobody may read: a temporary password or a reset link token.
-- Only the e-mail job (service role) reads it; it is deleted once sent.
create table if not exists public.account_secrets (
  request_id bigint primary key references public.email_requests(id) on delete cascade,
  secret text not null,
  created_at timestamptz not null default now()
);
alter table public.account_secrets enable row level security;           -- no policy: closed to app users
revoke all on public.account_secrets from anon, authenticated;
grant all on public.account_secrets to service_role;

create table if not exists public.password_resets (
  token_hash text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
alter table public.password_resets enable row level security;
revoke all on public.password_resets from anon, authenticated;
grant all on public.password_resets to service_role;

-- Passwords: set by an admin for someone else → temporary; set by the user → final.
create or replace function public.admin_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() and p_user <> auth.uid() then raise exception 'NOT_ALLOWED'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'SHORT_PASSWORD'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = p_user;
  update public.profiles set must_change_password = (p_user <> auth.uid()) where id = p_user;
end $$;

-- Admin: e-mail the login details (welcome) or a new temporary password to a user with an e-mail address.
create or replace function public.admin_send_login(p_user uuid, p_password text, p_kind text default 'welcome') returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  if p_kind not in ('welcome','temp_password') then raise exception 'NOT_ALLOWED'; end if;
  if coalesce((select email from profiles where id = p_user), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'NO_EMAIL'; end if;
  update public.profiles set must_change_password = true where id = p_user;
  insert into email_requests (kind, user_id) values (p_kind, p_user) returning id into v_id;
  insert into account_secrets (request_id, secret) values (v_id, p_password);
  return v_id;
end $$;
revoke execute on function public.admin_send_login(uuid,text,text) from public, anon;
grant execute on function public.admin_send_login(uuid,text,text) to authenticated;

-- Forgotten password (login page, not signed in): e-mails a link valid one hour.
-- Says nothing about whether the username exists; at most 3 requests per user per hour.
create or replace function public.request_password_reset(p_username text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_user uuid; v_token text; v_id bigint;
begin
  select id into v_user from profiles
    where username = lower(trim(coalesce(p_username, ''))) and active and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  if v_user is null then return; end if;
  if (select count(*) from password_resets where user_id = v_user and created_at > now() - interval '1 hour') >= 3 then return; end if;
  v_token := encode(gen_random_bytes(24), 'hex');
  insert into password_resets (token_hash, user_id, expires_at) values (encode(digest(v_token, 'sha256'), 'hex'), v_user, now() + interval '1 hour');
  insert into email_requests (kind, user_id) values ('reset', v_user) returning id into v_id;
  insert into account_secrets (request_id, secret) values (v_id, v_token);
end $$;
revoke execute on function public.request_password_reset(text) from public;
grant execute on function public.request_password_reset(text) to anon, authenticated;

-- The link from that e-mail: choose a new password (once, within the hour).
create or replace function public.reset_password(p_token text, p_password text) returns text
language plpgsql security definer set search_path = public, auth, extensions as $$
declare r password_resets; v_name text;
begin
  select * into r from password_resets where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found or r.used_at is not null or r.expires_at < now() then raise exception 'BAD_TOKEN'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'SHORT_PASSWORD'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = r.user_id;
  update password_resets set used_at = now() where user_id = r.user_id and used_at is null;
  update profiles set must_change_password = false where id = r.user_id returning username into v_name;
  return v_name;
end $$;
revoke execute on function public.reset_password(text,text) from public;
grant execute on function public.reset_password(text,text) to anon, authenticated;

-- Admin › E-mails also lists account requests (meeting requests stay visible to their project).
drop policy if exists email_requests_read on public.email_requests;
create policy email_requests_read on public.email_requests for select to authenticated
  using (public.is_admin() or (meeting_id is not null and public.meeting_project(meeting_id) in (select public.my_project_ids())));
drop policy if exists email_requests_insert on public.email_requests;
create policy email_requests_insert on public.email_requests for insert to authenticated
  with check (kind = 'minutes' and meeting_id is not null and public.can_manage(public.meeting_project(meeting_id)) and status = 'queued');

-- ───────────────────────── Build 12: look (visual template) ─────────────────────────
-- Organisation default chosen in Admin › Settings; each person can pick another one on their device (My account).
alter table public.settings add column if not exists look text not null default 'classic';
alter table public.settings drop constraint if exists settings_look_chk;
alter table public.settings add constraint settings_look_chk check (look in ('classic','executive','engineering','corporate','soft'));

-- ───────────────────────── Build 13: delete unused users and projects ─────────────────────────
-- Only what was never used can be deleted; anything with history must be deactivated instead (kept for minutes and actions).
create or replace function public.admin_delete_user(p_user uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  if p_user = auth.uid() then raise exception 'DELETE_SELF'; end if;
  if exists (select 1 from actions where owner_id = p_user or created_by = p_user)
     or exists (select 1 from action_updates where user_id = p_user)
     or exists (select 1 from meetings where p_user in (chair_id, created_by, closed_by, prepared_by))
     or exists (select 1 from attendance where user_id = p_user)
     or exists (select 1 from decisions where created_by = p_user)
     or exists (select 1 from agenda_items where presenter_id = p_user)
     or exists (select 1 from kpi_values where entered_by = p_user)
     or exists (select 1 from sap_values where uploaded_by = p_user)
     or exists (select 1 from client_comms where p_user in (created_by, updated_by, owner_id))
     or exists (select 1 from email_requests where created_by = p_user) then
    raise exception 'USER_IN_USE';
  end if;
  update meeting_series set default_attendees = array_remove(default_attendees, p_user) where p_user = any(default_attendees);
  delete from auth.identities where user_id = p_user;
  delete from auth.users where id = p_user;          -- profile, memberships and pending e-mails follow (cascade)
  delete from public.profiles where id = p_user;     -- in case the login was already gone
end $$;
revoke execute on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;

create or replace function public.admin_delete_project(p_project int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  if exists (select 1 from projects where id = p_project and is_global) then raise exception 'NOT_ALLOWED'; end if;
  if exists (select 1 from actions where project_id = p_project)
     or exists (select 1 from meetings where project_id = p_project)
     or exists (select 1 from kpi_values v join project_kpis k on k.id = v.kpi_id where k.project_id = p_project)
     or exists (select 1 from client_comms where project_id = p_project)
     or exists (select 1 from sap_values v join sap_kpis k on k.id = v.sap_kpi_id where k.project_id = p_project) then
    raise exception 'PROJECT_IN_USE';
  end if;
  delete from projects where id = p_project;          -- blocs, members, series and KPI definitions follow (cascade)
end $$;
revoke execute on function public.admin_delete_project(int) from public, anon;
grant execute on function public.admin_delete_project(int) to authenticated;

-- ───────────────────────── Build 14: SAP KPI file read daily from Google Drive ─────────────────────────
-- The e-mail job reads the SAP file from Google Drive at the chosen time (service account, read-only) and saves
-- the figures for the previous day (or the same day). Each attempt is logged in sap_imports.
alter table public.settings add column if not exists sap_drive_enabled boolean not null default false;
alter table public.settings add column if not exists sap_drive_file text not null default '';      -- link or file id
alter table public.settings add column if not exists sap_import_time text not null default '07:00';
alter table public.settings add column if not exists sap_day_offset int not null default 1;
alter table public.settings drop constraint if exists settings_sap_time_chk;
alter table public.settings add constraint settings_sap_time_chk check (sap_import_time ~ '^[0-2][0-9]:[0-5][0-9]$' and sap_day_offset between 0 and 1);

create table if not exists public.sap_imports (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  source text not null default 'drive',
  file_name text not null default '',
  file_modified timestamptz,
  day date,
  status text not null check (status in ('ok','partial','unchanged','error')),
  blocs int not null default 0,
  values_saved int not null default 0,
  message text not null default ''
);
create index if not exists sap_imports_created on public.sap_imports (created_at desc);
alter table public.sap_imports enable row level security;
drop policy if exists sap_imports_read on public.sap_imports;
create policy sap_imports_read on public.sap_imports for select to authenticated using (true);
grant select on public.sap_imports to authenticated;
grant all on public.sap_imports to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- "Import now" (administrators, chairs and planners): queues a request the e-mail job picks up at once.
alter table public.email_requests drop constraint if exists email_requests_kind_check;
alter table public.email_requests add constraint email_requests_kind_check check (kind in ('minutes','welcome','temp_password','reset','sap_import','action_reminder','guide'));
create or replace function public.request_sap_import() returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not (public.is_admin() or exists (select 1 from project_members where user_id = auth.uid() and role in ('chair','planner'))) then
    raise exception 'NOT_ALLOWED';
  end if;
  insert into email_requests (kind, created_by) values ('sap_import', auth.uid()) returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.request_sap_import() from public, anon;
grant execute on function public.request_sap_import() to authenticated;

-- ───────────────────────── Build 15: meeting owners ─────────────────────────
-- Each meeting has owners (any project member; the chair and the creator always). Only owners and administrators edit,
-- invite, start, run and close the meeting. Owners and the project's chairs take notes, decisions and actions in it.
-- New meetings and series: chairs and administrators.
alter table public.meetings add column if not exists owner_ids uuid[] not null default '{}';
alter table public.meeting_series add column if not exists owner_ids uuid[] not null default '{}';
update public.meetings set owner_ids = array(select distinct x from unnest(array[chair_id, created_by]) x where x is not null)
  where owner_ids = '{}';

create or replace function public.meetings_owners() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.owner_ids := array(select distinct x from unnest(coalesce(new.owner_ids, '{}') || array[new.chair_id]
    || case when tg_op = 'INSERT' then array[coalesce(new.created_by, auth.uid())] else '{}'::uuid[] end) x where x is not null);
  return new;
end $$;
drop trigger if exists meetings_owners on public.meetings;
create trigger meetings_owners before insert or update of owner_ids, chair_id on public.meetings
  for each row execute function public.meetings_owners();

create or replace function public.is_meeting_owner(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (select 1 from meetings where id = p_meeting and auth.uid() = any(owner_ids));
$$;
create or replace function public.can_note_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_meeting_owner(p_meeting) or coalesce(public.project_role(public.meeting_project(p_meeting)) = 'chair', false);
$$;
create or replace function public.can_create_meeting(p_project int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or coalesce(public.project_role(p_project) in ('manager','chair','planner'), false);
$$;
grant execute on function public.is_meeting_owner(uuid), public.can_note_meeting(uuid), public.can_create_meeting(int) to authenticated;

drop policy if exists series_write on public.meeting_series;
create policy series_write on public.meeting_series for all to authenticated
  using (public.can_create_meeting(project_id)) with check (public.can_create_meeting(project_id));
drop policy if exists meetings_insert on public.meetings;
create policy meetings_insert on public.meetings for insert to authenticated with check (public.can_create_meeting(project_id));
drop policy if exists meetings_update on public.meetings;
create policy meetings_update on public.meetings for update to authenticated using (public.is_meeting_owner(id));
drop policy if exists meetings_delete on public.meetings;
create policy meetings_delete on public.meetings for delete to authenticated
  using (public.is_admin() or (public.is_meeting_owner(id) and status = 'planned'));

drop policy if exists agenda_write on public.agenda_items;
drop policy if exists agenda_insert on public.agenda_items;
drop policy if exists agenda_update on public.agenda_items;
drop policy if exists agenda_delete on public.agenda_items;
create policy agenda_insert on public.agenda_items for insert to authenticated with check (public.is_meeting_owner(meeting_id));
create policy agenda_update on public.agenda_items for update to authenticated using (public.can_note_meeting(meeting_id));
create policy agenda_delete on public.agenda_items for delete to authenticated using (public.is_meeting_owner(meeting_id));
-- Chairs who are not owners only write the notes of an item.
create or replace function public.agenda_notes_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_meeting_owner(old.meeting_id)
     and (new.meeting_id, new.position, new.title, new.presenter_id, new.duration_min, new.is_followup, new.is_kpi, new.actual_seconds)
         is distinct from (old.meeting_id, old.position, old.title, old.presenter_id, old.duration_min, old.is_followup, old.is_kpi, old.actual_seconds) then
    raise exception 'NOT_OWNER';
  end if;
  return new;
end $$;
drop trigger if exists agenda_notes_only on public.agenda_items;
create trigger agenda_notes_only before update on public.agenda_items for each row execute function public.agenda_notes_only();

drop policy if exists attendance_write on public.attendance;
create policy attendance_write on public.attendance for all to authenticated
  using (public.is_meeting_owner(meeting_id)) with check (public.is_meeting_owner(meeting_id));
drop policy if exists guests_write on public.meeting_guests;
create policy guests_write on public.meeting_guests for all to authenticated
  using (public.is_meeting_owner(meeting_id)) with check (public.is_meeting_owner(meeting_id));
drop policy if exists decisions_write on public.decisions;
create policy decisions_write on public.decisions for all to authenticated
  using (public.can_note_meeting(meeting_id)) with check (public.can_note_meeting(meeting_id));

-- Actions raised in a meeting by its owners (owners need not manage the project).
drop policy if exists actions_insert on public.actions;
create policy actions_insert on public.actions for insert to authenticated
  with check (public.can_manage(project_id) or (meeting_id is not null and public.is_meeting_owner(meeting_id)));
-- Daily KPIs entered in the meeting by its owners.
drop policy if exists kpi_values_write on public.kpi_values;
create policy kpi_values_write on public.kpi_values for all to authenticated
  using (public.can_manage(public.kpi_project(kpi_id)) or (meeting_id is not null and public.is_meeting_owner(meeting_id)))
  with check (public.can_manage(public.kpi_project(kpi_id)) or (meeting_id is not null and public.is_meeting_owner(meeting_id)
    and public.meeting_project(meeting_id) = public.kpi_project(kpi_id)));
drop policy if exists email_requests_insert on public.email_requests;
create policy email_requests_insert on public.email_requests for insert to authenticated
  with check (kind = 'minutes' and meeting_id is not null and status = 'queued'
    and (public.can_manage(public.meeting_project(meeting_id)) or public.is_meeting_owner(meeting_id)));

-- Follow-up in the meeting: its owners may set the status / due date of any action followed up there.
create or replace function public.actions_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text; v_no int;
begin
  if tg_op = 'INSERT' then
    update projects set next_action_no = next_action_no + 1 where id = new.project_id
      returning code, next_action_no into v_code, v_no;
    new.number := v_no;
    new.ref := v_code || '-' || lpad(v_no::text, 4, '0');
  else
    new.id := old.id; new.project_id := old.project_id; new.number := old.number; new.ref := old.ref;
    new.created_by := old.created_by; new.created_at := old.created_at;
    if not public.can_manage(old.project_id) and auth.uid() is not null
       and coalesce(current_setting('app.meeting_owner', true), '') <> '1' then
      if old.owner_id is distinct from auth.uid() then raise exception 'NOT_ALLOWED'; end if;
      if (new.description, new.owner_id, new.owner_text, new.due_date, new.priority, new.type, new.equipment, new.bloc_ids)
         is distinct from
         (old.description, old.owner_id, old.owner_text, old.due_date, old.priority, old.type, old.equipment, old.bloc_ids) then
        raise exception 'OWNER_STATUS_ONLY';
      end if;
    end if;
  end if;
  new.updated_at := now();
  if new.status in ('done','cancelled') and (tg_op = 'INSERT' or old.status not in ('done','cancelled')) then
    new.closed_at := now();
  elsif new.status in ('open','in_progress','waiting') then
    new.closed_at := null; new.closed_meeting_id := null;
  end if;
  return new;
end $$;

create or replace function public.update_action_status(
  p_action uuid, p_status text, p_due date, p_comment text default '', p_meeting uuid default null
) returns void
language plpgsql security definer set search_path = public as $$
declare a public.actions; v_owner boolean;
begin
  select * into a from public.actions where id = p_action;
  if not found or a.project_id not in (select public.my_project_ids()) then raise exception 'NOT_ALLOWED'; end if;
  -- Meeting owners: only actions the meeting follows up (its project, JPH level, or a JPH meeting's ticked blocs).
  v_owner := p_meeting is not null and public.is_meeting_owner(p_meeting) and exists (
    select 1 from meetings m join projects mp on mp.id = m.project_id join projects ap on ap.id = a.project_id
    where m.id = p_meeting and (a.project_id = m.project_id or ap.is_global or (mp.is_global and a.bloc_ids && m.bloc_ids)));
  if not (public.can_manage(a.project_id) or a.owner_id = auth.uid() or v_owner) then raise exception 'NOT_ALLOWED'; end if;
  if a.status is distinct from p_status or a.due_date is distinct from p_due then
    perform set_config('app.meeting_id', coalesce(p_meeting::text, ''), true);
    perform set_config('app.comment', coalesce(p_comment, ''), true);
    perform set_config('app.meeting_owner', case when v_owner then '1' else '' end, true);
    update public.actions set status = p_status, due_date = p_due,
      closed_meeting_id = case when p_status in ('done','cancelled') then p_meeting end
    where id = p_action;
    perform set_config('app.meeting_id', '', true);
    perform set_config('app.comment', '', true);
    perform set_config('app.meeting_owner', '', true);
  else
    insert into public.action_updates (action_id, meeting_id, comment) values (p_action, p_meeting, coalesce(p_comment, ''));
  end if;
end $$;
revoke execute on function public.update_action_status(uuid,text,date,text,uuid) from public, anon;
grant execute on function public.update_action_status(uuid,text,date,text,uuid) to authenticated;

-- ───────────────────────── Build 16: KPI access and KPIs per meeting ─────────────────────────
-- "Can see KPIs" (Admin › Users): the KPI page and the KPI sections of the dashboard. Everyone sees KPIs in meetings.
alter table public.profiles add column if not exists can_see_kpis boolean not null default false;
create or replace function public.admin_set_kpi_access(p_user uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  update public.profiles set can_see_kpis = coalesce(p_on, false) where id = p_user;
end $$;
revoke execute on function public.admin_set_kpi_access(uuid, boolean) from public, anon;
grant execute on function public.admin_set_kpi_access(uuid, boolean) to authenticated;
-- KPIs shown in a meeting: kpi_ids = daily KPIs (null = all of the project), show_sap = SAP Performance & Quality.
alter table public.meeting_series add column if not exists kpi_ids uuid[];
alter table public.meeting_series add column if not exists show_sap boolean not null default true;
alter table public.meetings add column if not exists kpi_ids uuid[];
alter table public.meetings add column if not exists show_sap boolean not null default true;

-- ───────────────────────── Build 17: JPH role = the same role in every project ─────────────────────────
-- A membership of the JPH project (Admin › Users › "JPH (all projects)") gives that role in every project, present and
-- future, and the JPH level. A role set for a specific project takes priority there.
create or replace function public.my_project_ids() returns setof int
language sql stable security definer set search_path = public as $$
  select project_id from project_members where user_id = auth.uid()
  union
  select id from projects where public.is_admin()
  union
  select id from projects where is_global and auth.uid() is not null
  union
  select p.id from projects p where exists (select 1 from project_members pm join projects g on g.id = pm.project_id and g.is_global
                                            where pm.user_id = auth.uid());
$$;
create or replace function public.project_role(p_project int) returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then 'admin'
              else coalesce((select role from project_members where project_id = p_project and user_id = auth.uid()),
                            (select pm.role from project_members pm join projects g on g.id = pm.project_id and g.is_global
                              where pm.user_id = auth.uid() limit 1)) end;
$$;

-- ───────────────────────── Build 18: user groups ─────────────────────────
-- Teams (Planning, HSE, …) to organise people: Admin › Users grouping, "add a group" to attendees / owners, import column.
-- Groups give no rights; roles stay per project / JPH.
create table if not exists public.user_groups (
  id serial primary key,
  name text not null unique check (length(trim(name)) between 1 and 60),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.user_group_members (
  group_id int not null references public.user_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (group_id, user_id)
);
alter table public.user_groups enable row level security;
alter table public.user_group_members enable row level security;
drop policy if exists groups_read on public.user_groups;
drop policy if exists groups_admin on public.user_groups;
drop policy if exists group_members_read on public.user_group_members;
drop policy if exists group_members_admin on public.user_group_members;
create policy groups_read on public.user_groups for select to authenticated using (true);
create policy groups_admin on public.user_groups for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy group_members_read on public.user_group_members for select to authenticated using (true);
create policy group_members_admin on public.user_group_members for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.user_groups, public.user_group_members to authenticated;
grant all on public.user_groups, public.user_group_members to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ───────────────────────── Build 19: action import (history) ─────────────────────────
-- Imported actions keep their closing date (Actions › Import actions); everything else unchanged.
create or replace function public.actions_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text; v_no int;
begin
  if tg_op = 'INSERT' then
    update projects set next_action_no = next_action_no + 1 where id = new.project_id
      returning code, next_action_no into v_code, v_no;
    new.number := v_no;
    new.ref := v_code || '-' || lpad(v_no::text, 4, '0');
  else
    new.id := old.id; new.project_id := old.project_id; new.number := old.number; new.ref := old.ref;
    new.created_by := old.created_by; new.created_at := old.created_at;
    if not public.can_manage(old.project_id) and auth.uid() is not null
       and coalesce(current_setting('app.meeting_owner', true), '') <> '1' then
      if old.owner_id is distinct from auth.uid() then raise exception 'NOT_ALLOWED'; end if;
      if (new.description, new.owner_id, new.owner_text, new.due_date, new.priority, new.type, new.equipment, new.bloc_ids)
         is distinct from
         (old.description, old.owner_id, old.owner_text, old.due_date, old.priority, old.type, old.equipment, old.bloc_ids) then
        raise exception 'OWNER_STATUS_ONLY';
      end if;
    end if;
  end if;
  new.updated_at := now();
  if new.status in ('done','cancelled') and tg_op = 'INSERT' then
    new.closed_at := coalesce(new.closed_at, now());          -- imported history keeps its closing date
  elsif new.status in ('done','cancelled') and old.status not in ('done','cancelled') then
    new.closed_at := now();
  elsif new.status in ('open','in_progress','waiting') then
    new.closed_at := null; new.closed_meeting_id := null;
  end if;
  return new;
end $$;

-- ───────────────────────── Build 20: actions belong to a meeting series ─────────────────────────
-- A meeting follows up the open actions of its own series (plus actions without a series, by project / bloc as before).
alter table public.actions add column if not exists series_id int references public.meeting_series(id) on delete set null;
create index if not exists actions_series on public.actions (series_id);
update public.actions a set series_id = m.series_id from public.meetings m
  where a.meeting_id = m.id and a.series_id is null and m.series_id is not null;
-- Raised in a meeting without a series given: the meeting's series.
create or replace function public.actions_series_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.series_id is null and new.meeting_id is not null then
    select series_id into new.series_id from meetings where id = new.meeting_id;
  end if;
  return new;
end $$;
drop trigger if exists actions_series_default on public.actions;
create trigger actions_series_default before insert on public.actions for each row execute function public.actions_series_default();

drop view if exists public.actions_view;
create view public.actions_view with (security_invoker = true) as
  select a.*,
    p.code as project_code, p.name as project_name, p.is_global,
    (select string_agg(b.name, ', ' order by b.position, b.id) from public.blocs b where b.id = any(a.bloc_ids)) as bloc_names,
    coalesce(o.full_name, nullif(a.owner_text, '')) as owner_name,
    m.title as meeting_title, m.starts_at as meeting_date,
    s.name as series_name,
    (a.status in ('open','in_progress','waiting') and a.due_date is not null
       and a.due_date < (now() at time zone (select timezone from settings where id = 1))::date) as overdue
  from public.actions a
  join public.projects p on p.id = a.project_id
  left join public.profiles o on o.id = a.owner_id
  left join public.meetings m on m.id = a.meeting_id
  left join public.meeting_series s on s.id = a.series_id;
grant select on public.actions_view to authenticated, service_role;

-- Meeting owners may review the actions their meeting follows up: also those of its series.
create or replace function public.update_action_status(
  p_action uuid, p_status text, p_due date, p_comment text default '', p_meeting uuid default null
) returns void
language plpgsql security definer set search_path = public as $$
declare a public.actions; v_owner boolean;
begin
  select * into a from public.actions where id = p_action;
  if not found or a.project_id not in (select public.my_project_ids()) then raise exception 'NOT_ALLOWED'; end if;
  v_owner := p_meeting is not null and public.is_meeting_owner(p_meeting) and exists (
    select 1 from meetings m join projects mp on mp.id = m.project_id join projects ap on ap.id = a.project_id
    where m.id = p_meeting and ((m.series_id is not null and a.series_id = m.series_id)
      or a.project_id = m.project_id or ap.is_global or (mp.is_global and a.bloc_ids && m.bloc_ids)));
  if not (public.can_manage(a.project_id) or a.owner_id = auth.uid() or v_owner) then raise exception 'NOT_ALLOWED'; end if;
  if a.status is distinct from p_status or a.due_date is distinct from p_due then
    perform set_config('app.meeting_id', coalesce(p_meeting::text, ''), true);
    perform set_config('app.comment', coalesce(p_comment, ''), true);
    perform set_config('app.meeting_owner', case when v_owner then '1' else '' end, true);
    update public.actions set status = p_status, due_date = p_due,
      closed_meeting_id = case when p_status in ('done','cancelled') then p_meeting end
    where id = p_action;
    perform set_config('app.meeting_id', '', true);
    perform set_config('app.comment', '', true);
    perform set_config('app.meeting_owner', '', true);
  else
    insert into public.action_updates (action_id, meeting_id, comment) values (p_action, p_meeting, coalesce(p_comment, ''));
  end if;
end $$;
revoke execute on function public.update_action_status(uuid,text,date,text,uuid) from public, anon;
grant execute on function public.update_action_status(uuid,text,date,text,uuid) to authenticated;

-- ───────────────────────── Build 21: Manager role, "relevant to me" visibility, series visibility list ─────────────────────────
-- Admins and Managers (of a project; a JPH Manager = every project) see everything of their project. Everyone else sees
-- what is relevant to them: their own actions and the ones they created, every meeting of the series they are part of
-- (owner, usual attendee, attendee, chair, or on the series' visibility list, directly or through a group), and the
-- actions those series follow up. Roles still decide what each person may change.
alter table public.project_members drop constraint if exists project_members_role_check;
alter table public.project_members add constraint project_members_role_check check (role in ('manager','chair','planner','member'));
alter table public.meeting_series add column if not exists viewer_ids uuid[] not null default '{}';
alter table public.meeting_series add column if not exists viewer_group_ids int[] not null default '{}';
alter table public.meeting_series add column if not exists created_by uuid default auth.uid() references public.profiles(id) on delete set null;

create or replace function public.can_manage(p_project int) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.project_role(p_project) in ('admin','manager','chair','planner'), false);
$$;
create or replace function public.can_create_meeting(p_project int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or coalesce(public.project_role(p_project) in ('manager','chair','planner'), false);
$$;
-- Sees everything of the project: administrators and the project's Managers.
create or replace function public.can_see_all(p_project int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or coalesce(public.project_role(p_project) = 'manager', false);
$$;
-- The series this person is part of.
create or replace function public.my_series_ids() returns setof int
language sql stable security definer set search_path = public as $$
  select s.id from meeting_series s
   where auth.uid() = any(s.owner_ids) or auth.uid() = any(s.default_attendees) or auth.uid() = any(s.viewer_ids)
      or s.created_by = auth.uid()
      or exists (select 1 from user_group_members g where g.user_id = auth.uid() and g.group_id = any(s.viewer_group_ids))
  union
  select m.series_id from meetings m
   where m.series_id is not null and (auth.uid() = any(m.owner_ids) or m.chair_id = auth.uid() or m.created_by = auth.uid()
      or exists (select 1 from attendance a where a.meeting_id = m.id and a.user_id = auth.uid()));
$$;
create or replace function public.can_see_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meetings m where m.id = p_meeting and (public.can_see_all(m.project_id)
    or m.series_id in (select public.my_series_ids()) or auth.uid() = any(m.owner_ids) or m.chair_id = auth.uid() or m.created_by = auth.uid()
    or exists (select 1 from attendance a where a.meeting_id = m.id and a.user_id = auth.uid())));
$$;
-- An action: everything for Managers; otherwise own / created, its series, its meeting, or (no series) a series of mine
-- that follows it up by project / bloc (JPH-level actions without a series are followed up by every series).
create or replace function public.can_see_action(p_project int, p_owner uuid, p_created_by uuid, p_series int, p_blocs int[], p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_all(p_project) or p_owner = auth.uid() or p_created_by = auth.uid()
    or (p_series is not null and p_series in (select public.my_series_ids()))
    or (p_meeting is not null and public.can_see_meeting(p_meeting))
    or (p_series is null and exists (select 1 from meeting_series s join projects sp on sp.id = s.project_id
          where s.id in (select public.my_series_ids())
            and ((select is_global from projects where id = p_project)
                 or (s.project_id = p_project and (cardinality(s.bloc_ids) = 0 or s.bloc_ids && p_blocs))
                 or (sp.is_global and s.bloc_ids && p_blocs))));
$$;
grant execute on function public.can_see_all(int), public.my_series_ids(), public.can_see_meeting(uuid),
  public.can_see_action(int, uuid, uuid, int, int[], uuid) to authenticated;

drop policy if exists series_read on public.meeting_series;
create policy series_read on public.meeting_series for select to authenticated using (project_id in (select public.my_project_ids()) and (
  public.can_see_all(project_id) or created_by = auth.uid() or auth.uid() = any(owner_ids) or auth.uid() = any(default_attendees)
  or auth.uid() = any(viewer_ids) or id in (select public.my_series_ids())));
drop policy if exists meetings_read on public.meetings;
create policy meetings_read on public.meetings for select to authenticated using (project_id in (select public.my_project_ids()) and (
  public.can_see_all(project_id) or created_by = auth.uid() or chair_id = auth.uid() or auth.uid() = any(owner_ids)
  or series_id in (select public.my_series_ids())
  or exists (select 1 from public.attendance a where a.meeting_id = meetings.id and a.user_id = auth.uid())));
drop policy if exists agenda_read on public.agenda_items;
create policy agenda_read on public.agenda_items for select to authenticated using (public.can_see_meeting(meeting_id));
drop policy if exists attendance_read on public.attendance;
create policy attendance_read on public.attendance for select to authenticated using (public.can_see_meeting(meeting_id));
drop policy if exists decisions_read on public.decisions;
create policy decisions_read on public.decisions for select to authenticated using (public.can_see_meeting(meeting_id));
drop policy if exists guests_read on public.meeting_guests;
create policy guests_read on public.meeting_guests for select to authenticated using (public.can_see_meeting(meeting_id));
drop policy if exists actions_read on public.actions;
create policy actions_read on public.actions for select to authenticated using (project_id in (select public.my_project_ids())
  and public.can_see_action(project_id, owner_id, created_by, series_id, bloc_ids, meeting_id));
drop policy if exists updates_read on public.action_updates;
create policy updates_read on public.action_updates for select to authenticated
  using (exists (select 1 from public.actions a where a.id = action_id)); -- the action's own visibility applies
drop policy if exists email_requests_read on public.email_requests;
create policy email_requests_read on public.email_requests for select to authenticated
  using (public.is_admin() or (meeting_id is not null and public.can_see_meeting(meeting_id)));

-- "Import now" (SAP): Managers too.
create or replace function public.request_sap_import() returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not (public.is_admin() or exists (select 1 from project_members where user_id = auth.uid() and role in ('manager','chair','planner'))) then
    raise exception 'NOT_ALLOWED';
  end if;
  insert into email_requests (kind, created_by) values ('sap_import', auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- ───────────────────────── Build 22: KPI access per project ─────────────────────────
-- Admin › Users: a "KPIs" tick beside each project (the JPH row = every project). It opens the KPIs page and the KPI
-- sections of the dashboard for those projects (everyone still sees the KPIs of their own meetings).
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'project_members' and column_name = 'can_see_kpis') then
    alter table public.project_members add column can_see_kpis boolean not null default false;
    -- First run only: Managers, and everyone who had the former "Can see KPIs" tick, get it on their projects.
    update public.project_members pm set can_see_kpis = true
     where pm.role = 'manager' or exists (select 1 from public.profiles p where p.id = pm.user_id and p.can_see_kpis);
  end if;
end $$;

-- ───────────────────────── Build 23: only Admins and Managers define KPIs and targets ─────────────────────────
-- Daily KPI values and the SAP file upload stay with Managers, Chairs, Planners (and meeting owners for daily values).
create or replace function public.can_define_kpis(p_project int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or coalesce(public.project_role(p_project) = 'manager', false);
$$;
grant execute on function public.can_define_kpis(int) to authenticated;
drop policy if exists kpis_write on public.project_kpis;
create policy kpis_write on public.project_kpis for all to authenticated using (public.can_define_kpis(project_id)) with check (public.can_define_kpis(project_id));
drop policy if exists sap_kpis_write on public.sap_kpis;
create policy sap_kpis_write on public.sap_kpis for all to authenticated using (public.can_define_kpis(project_id)) with check (public.can_define_kpis(project_id));
create or replace function public.set_sap_targets(p_project int, p_perf numeric, p_qual numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_define_kpis(p_project) then raise exception 'NOT_ALLOWED'; end if;
  update projects set sap_target_perf = coalesce(p_perf, 90), sap_target_qual = coalesce(p_qual, 90) where id = p_project;
end $$;

-- ───────────────────────── Build 24: send a reminder for an action ─────────────────────────
-- From the action dialog: the project's Managers / Chairs / Planners (and admins), the owners of the meeting the
-- action was raised in, and the usual owners of its series e-mail the action to its owner or anyone picked,
-- with an optional message. The e-mail job sends it; a line is kept in the action's history.
alter table public.email_requests add column if not exists action_id uuid references public.actions(id) on delete cascade;
alter table public.email_requests add column if not exists message text;
alter table public.email_requests add column if not exists to_users uuid[];
alter table public.email_requests drop constraint if exists email_requests_kind_check;
alter table public.email_requests add constraint email_requests_kind_check check (kind in ('minutes','welcome','temp_password','reset','sap_import','action_reminder','guide'));

create or replace function public.can_remind_action(p_action uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from actions a where a.id = p_action and (
    public.can_manage(a.project_id)
    or (a.meeting_id is not null and public.is_meeting_owner(a.meeting_id))
    or exists (select 1 from meeting_series s where s.id = a.series_id and auth.uid() = any(s.owner_ids))));
$$;
grant execute on function public.can_remind_action(uuid) to authenticated;

create or replace function public.send_action_reminder(p_action uuid, p_users uuid[], p_emails text[], p_message text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_users uuid[]; v_emails text[]; v_id bigint; v_names text;
begin
  if not public.can_remind_action(p_action) then raise exception 'NOT_ALLOWED'; end if;
  v_users := array(select distinct u from unnest(coalesce(p_users, '{}')) u join profiles p on p.id = u where p.active);
  v_emails := array(select distinct lower(trim(e)) from unnest(coalesce(p_emails, '{}')) e
                    where trim(e) ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' limit 10);
  if coalesce(array_length(v_users, 1), 0) + coalesce(array_length(v_emails, 1), 0) = 0 then raise exception 'NO_RECIPIENT'; end if;
  if (select count(*) from email_requests where kind = 'action_reminder' and action_id = p_action and created_at > now() - interval '1 day') >= 5 then
    raise exception 'TOO_MANY_REMINDERS';
  end if;
  insert into email_requests (kind, created_by, action_id, message, to_users, recipients)
  values ('action_reminder', auth.uid(), p_action, nullif(left(trim(coalesce(p_message, '')), 1000), ''), v_users, v_emails)
  returning id into v_id;
  select string_agg(x, ', ') into v_names from (
    select coalesce(nullif(p.full_name, ''), p.username) x from profiles p where p.id = any(v_users)
    union all select e from unnest(v_emails) e) n;
  insert into action_updates (action_id, user_id, comment)
  values (p_action, auth.uid(), 'Reminder: ' || v_names || coalesce(' — ' || nullif(left(trim(coalesce(p_message, '')), 300), ''), ''));
  return v_id;
end $$;
revoke execute on function public.send_action_reminder(uuid, uuid[], text[], text) from public, anon;
grant execute on function public.send_action_reminder(uuid, uuid[], text[], text) to authenticated;

-- ───────────────────────── Build 25: review the minutes before they are sent ─────────────────────────
-- With "Review minutes before sending" on (Admin › Settings, default on), closing a meeting no longer sends the minutes:
-- the meeting's owners review them (preview, correct notes / decisions / attendance / actions) and click "Approve & send".
alter table public.settings add column if not exists minutes_review boolean not null default true;
create or replace function public.queue_minutes_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' and old.status is distinct from 'closed'
     and coalesce((select email_minutes and not minutes_review from settings where id = 1), false) then
    insert into email_requests (kind, meeting_id, created_by) values ('minutes', new.id, auth.uid());
  end if;
  return new;
end $$;

-- ───────────────────────── Build 26: finish the minutes review without sending ─────────────────────────
-- "Finish without sending" records a minutes request marked skipped (nothing is e-mailed; they can still be sent later).
drop policy if exists email_requests_insert on public.email_requests;
create policy email_requests_insert on public.email_requests for insert to authenticated
  with check (kind = 'minutes' and meeting_id is not null
    and (status = 'queued' or (status = 'skipped' and error = 'NOT_SENT_BY_CHOICE'))
    and (public.can_manage(public.meeting_project(meeting_id)) or public.is_meeting_owner(meeting_id)));

-- ───────────────────────── Build 27: upload the final minutes (edited in Word) ─────────────────────────
-- One final file per meeting (PDF or Word, up to 10 MB), uploaded by a meeting owner during the review.
-- "Approve & send" then attaches it instead of the generated PDF; everyone who sees the meeting can download it.
create table if not exists public.meeting_minutes_files (
  meeting_id uuid primary key references public.meetings(id) on delete cascade,
  filename text not null check (length(filename) between 1 and 200),
  mime text not null check (mime in ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  size_bytes int not null check (size_bytes between 1 and 10485760),
  content text not null,               -- base64
  uploaded_by uuid default auth.uid() references public.profiles(id),
  uploaded_at timestamptz not null default now()
);
alter table public.meeting_minutes_files enable row level security;
drop policy if exists minutes_files_read on public.meeting_minutes_files;
create policy minutes_files_read on public.meeting_minutes_files for select to authenticated using (public.can_see_meeting(meeting_id));
drop policy if exists minutes_files_write on public.meeting_minutes_files;
create policy minutes_files_write on public.meeting_minutes_files for all to authenticated
  using (public.is_meeting_owner(meeting_id)) with check (public.is_meeting_owner(meeting_id));
grant select, insert, update, delete on public.meeting_minutes_files to authenticated;

-- Build 28: JPH-level actions without a series are followed up in JPH-level meetings, and in a project series only
-- when that series ticks "Also follow up JPH-level actions" (off by default).
alter table public.meeting_series add column if not exists include_jph boolean not null default false;

-- Build 29: follow-up meetings. An action without a series is followed up only in a follow-up meeting created from the
-- meeting it was raised in (meetings.followup_of), and in that one's follow-ups down the chain. Nowhere else.
alter table public.meetings add column if not exists followup_of uuid references public.meetings(id) on delete set null;
create index if not exists meetings_followup_of on public.meetings(followup_of);
-- The meetings a meeting follows on from: its parent, the parent's parent, … (not itself).
create or replace function public.meeting_chain(p_meeting uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive c(id, depth) as (
    select followup_of, 1 from meetings where id = p_meeting and followup_of is not null
    union all
    select m.followup_of, c.depth + 1 from meetings m join c on m.id = c.id where m.followup_of is not null and c.depth < 50)
  select id from c;
$$;
revoke execute on function public.meeting_chain(uuid) from public, anon;
grant execute on function public.meeting_chain(uuid) to authenticated, service_role;

-- Does meeting p_meeting follow up action a? Its series; no series: raised in a meeting of its chain; JPH-level without a
-- series: also series that tick include_jph (JPH-level meetings follow the same rules as the others).
create or replace function public.meeting_follows(p_meeting uuid, p_action uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meetings m join projects mp on mp.id = m.project_id, actions a join projects ap on ap.id = a.project_id
    where m.id = p_meeting and a.id = p_action and (
      (a.series_id is not null and a.series_id = m.series_id)
      or (a.series_id is null and a.meeting_id in (select public.meeting_chain(p_meeting)))
      or (a.series_id is null and ap.is_global
           and exists (select 1 from meeting_series ms where ms.id = m.series_id and ms.include_jph))));
$$;

create or replace function public.update_action_status(
  p_action uuid, p_status text, p_due date, p_comment text default '', p_meeting uuid default null
) returns void
language plpgsql security definer set search_path = public as $$
declare a public.actions; v_owner boolean;
begin
  select * into a from public.actions where id = p_action;
  if not found or a.project_id not in (select public.my_project_ids()) then raise exception 'NOT_ALLOWED'; end if;
  v_owner := p_meeting is not null and public.is_meeting_owner(p_meeting) and public.meeting_follows(p_meeting, p_action);
  if not (public.can_manage(a.project_id) or a.owner_id = auth.uid() or v_owner) then raise exception 'NOT_ALLOWED'; end if;
  if a.status is distinct from p_status or a.due_date is distinct from p_due then
    perform set_config('app.meeting_id', coalesce(p_meeting::text, ''), true);
    perform set_config('app.comment', coalesce(p_comment, ''), true);
    perform set_config('app.meeting_owner', case when v_owner then '1' else '' end, true);
    update public.actions set status = p_status, due_date = p_due,
      closed_meeting_id = case when p_status in ('done','cancelled') then p_meeting end
    where id = p_action;
    perform set_config('app.meeting_id', '', true);
    perform set_config('app.comment', '', true);
    perform set_config('app.meeting_owner', '', true);
  else
    insert into public.action_updates (action_id, meeting_id, comment) values (p_action, p_meeting, coalesce(p_comment, ''));
  end if;
end $$;
revoke execute on function public.update_action_status(uuid,text,date,text,uuid) from public, anon;
grant execute on function public.update_action_status(uuid,text,date,text,uuid) to authenticated;

-- An action: everything for Managers; otherwise own / created, its series, its meeting, a follow-up meeting of its
-- meeting that I can see, or (JPH-level, no series) any series of mine.
create or replace function public.can_see_action(p_project int, p_owner uuid, p_created_by uuid, p_series int, p_blocs int[], p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_all(p_project) or p_owner = auth.uid() or p_created_by = auth.uid()
    or (p_series is not null and p_series in (select public.my_series_ids()))
    or (p_meeting is not null and public.can_see_meeting(p_meeting))
    or (p_series is null and p_meeting is not null and exists (select 1 from meetings f
          where f.followup_of is not null and p_meeting in (select public.meeting_chain(f.id)) and public.can_see_meeting(f.id)))
    or (p_series is null and (select is_global from projects where id = p_project) and exists (select 1 from public.my_series_ids()));
$$;

-- Build 32: action categories (Maintenance, Safety, …), managed by administrators; each action may have one.
create table if not exists public.action_categories (
  id serial primary key,
  name text not null unique check (length(trim(name)) between 1 and 60),
  position int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.action_categories enable row level security;
drop policy if exists categories_read on public.action_categories;
drop policy if exists categories_admin on public.action_categories;
create policy categories_read on public.action_categories for select to authenticated using (true);
create policy categories_admin on public.action_categories for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.action_categories to authenticated;
grant usage, select on sequence public.action_categories_id_seq to authenticated;
grant all on public.action_categories to service_role;
alter table public.actions add column if not exists category_id int references public.action_categories(id) on delete set null;
create index if not exists actions_category_idx on public.actions(category_id);

drop view if exists public.actions_view;
create view public.actions_view with (security_invoker = true) as
  select a.*,
    p.code as project_code, p.name as project_name, p.is_global,
    (select string_agg(b.name, ', ' order by b.position, b.id) from public.blocs b where b.id = any(a.bloc_ids)) as bloc_names,
    coalesce(o.full_name, nullif(a.owner_text, '')) as owner_name,
    m.title as meeting_title, m.starts_at as meeting_date,
    s.name as series_name,
    c.name as category_name,
    (a.status in ('open','in_progress','waiting') and a.due_date is not null
       and a.due_date < (now() at time zone (select timezone from settings where id = 1))::date) as overdue
  from public.actions a
  join public.projects p on p.id = a.project_id
  left join public.profiles o on o.id = a.owner_id
  left join public.meetings m on m.id = a.meeting_id
  left join public.meeting_series s on s.id = a.series_id
  left join public.action_categories c on c.id = a.category_id;
grant select on public.actions_view to authenticated, service_role;

-- Build 33a: idea box. Anyone (no login) can send an idea from the hub page j-maintenance.com through submit_idea();
-- only administrators read and manage them (Admin › Ideas). No direct insert: the function checks lengths and a rate limit.
create table if not exists public.ideas (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  name text not null default '' check (length(name) <= 80),
  email text not null default '' check (length(email) <= 120),
  category text not null default '' check (length(category) <= 40),
  title text not null check (length(trim(title)) between 3 and 120),
  details text not null default '' check (length(details) <= 2000),
  lang text not null default 'en' check (lang in ('en','fr')),
  status text not null default 'new' check (status in ('new','reviewing','planned','done','declined')),
  admin_note text not null default '' check (length(admin_note) <= 1000)
);
alter table public.ideas enable row level security;
drop policy if exists ideas_admin on public.ideas;
create policy ideas_admin on public.ideas for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, update, delete on public.ideas to authenticated;
grant all on public.ideas to service_role;

create or replace function public.submit_idea(p_title text, p_details text default '', p_category text default '',
  p_name text default '', p_email text default '', p_lang text default 'en') returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_title, ''))) < 3 then raise exception 'IDEA_TOO_SHORT'; end if;
  if coalesce(p_email, '') <> '' and p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'BAD_EMAIL'; end if;
  -- Spam brake: at most 30 ideas an hour in total.
  if (select count(*) from ideas where created_at > now() - interval '1 hour') >= 30 then raise exception 'TOO_MANY_IDEAS'; end if;
  insert into ideas (title, details, category, name, email, lang)
  values (left(trim(p_title), 120), left(trim(coalesce(p_details, '')), 2000), left(trim(coalesce(p_category, '')), 40),
          left(trim(coalesce(p_name, '')), 80), left(lower(trim(coalesce(p_email, ''))), 120),
          case when p_lang = 'fr' then 'fr' else 'en' end);
end $$;
revoke all on function public.submit_idea(text, text, text, text, text, text) from public;
grant execute on function public.submit_idea(text, text, text, text, text, text) to anon, authenticated;

-- Build 34: monthly meeting series. monthly_rule = 'w<1-4|L>-<1-7>' (1st…4th or last weekday, 1 = Monday)
-- or 'd<1-28|L>' (a date, or the last day of the month).
alter table public.meeting_series drop constraint if exists meeting_series_recurrence_check;
alter table public.meeting_series add constraint meeting_series_recurrence_check check (recurrence in ('daily','weekly','monthly','adhoc'));
alter table public.meeting_series add column if not exists monthly_rule text;
do $$ begin
  alter table public.meeting_series add constraint meeting_series_monthly_rule_chk
    check (monthly_rule is null or monthly_rule ~ '^(w[1-4L]-[1-7]|d([1-9]|1[0-9]|2[0-8]|L))$');
exception when duplicate_object then null; end $$;

-- ───────────────────────── Build 35: client communications ─────────────────────────
-- Log of what was exchanged with the client (e-mail, letter, call, …) and the replies still due, per project.
-- Access: administrators, the project's Managers, and people ticked "Client" beside the project in Admin › Users
-- (JPH row = every project). They read, log and edit; deleting: the person who logged it, Managers, administrators.
alter table public.project_members add column if not exists can_see_comms boolean not null default false;
alter table public.projects add column if not exists next_comm_no int not null default 0;

create or replace function public.can_see_comms(p_project int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_all(p_project) or exists (
    select 1 from project_members m join projects p on p.id = m.project_id
     where m.user_id = auth.uid() and m.can_see_comms and (m.project_id = p_project or p.is_global));
$$;

create table if not exists public.client_comms (
  id uuid primary key default gen_random_uuid(),
  project_id int not null references public.projects(id) on delete cascade,
  number int not null default 0,
  ref text not null default '',                 -- <PROJECT CODE>-C0001, set by the trigger
  comm_date date not null default current_date,
  direction text not null check (direction in ('in','out')),            -- in = received from the client, out = sent
  channel text not null check (channel in ('email','letter','call','meeting','chat','other')),
  contact text not null default '' check (length(contact) <= 160),      -- who at the client
  subject text not null check (length(trim(subject)) between 1 and 200),
  summary text not null default '' check (length(summary) <= 5000),
  doc_ref text not null default '' check (length(doc_ref) <= 120),      -- letter / transmittal number
  reply_from text not null default 'none' check (reply_from in ('none','us','client')),
  reply_due date,
  replied_on date,
  owner_id uuid references public.profiles(id) on delete set null,      -- who follows the reply on our side
  reply_to uuid references public.client_comms(id) on delete set null,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint client_comms_due_chk check (reply_from = 'none' or reply_due is not null),
  unique (project_id, number)
);
create index if not exists client_comms_date on public.client_comms (project_id, comm_date desc);
create index if not exists client_comms_open on public.client_comms (reply_due) where reply_from <> 'none' and replied_on is null;
create index if not exists client_comms_reply_to on public.client_comms (reply_to);

-- Reference number, fixed fields, and no leftover reply details when no reply is needed.
create or replace function public.client_comms_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text; v_no int;
begin
  if tg_op = 'INSERT' then
    -- This runs before the access rule is checked: refuse here, before touching the project's counter.
    if auth.uid() is not null then
      if not public.can_see_comms(new.project_id) then raise exception 'NOT_ALLOWED'; end if;
      new.created_by := auth.uid();
    end if;
    if new.reply_to is not null and not exists (select 1 from client_comms where id = new.reply_to and project_id = new.project_id) then
      raise exception 'NOT_ALLOWED';
    end if;
    update projects set next_comm_no = next_comm_no + 1 where id = new.project_id returning code, next_comm_no into v_code, v_no;
    new.number := v_no;
    new.ref := v_code || '-C' || lpad(v_no::text, 4, '0');
    new.created_at := now();
  else
    new.id := old.id; new.project_id := old.project_id; new.number := old.number; new.ref := old.ref;
    new.created_at := old.created_at;
    -- Only the "on delete set null" of a removed person / entry may clear these.
    if new.created_by is not null then new.created_by := old.created_by; end if;
    if new.reply_to is not null then new.reply_to := old.reply_to; end if;
    new.updated_by := coalesce(auth.uid(), new.updated_by);
  end if;
  if new.reply_from = 'none' then new.reply_due := null; new.replied_on := null; new.owner_id := null; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists client_comms_before_write on public.client_comms;
create trigger client_comms_before_write before insert or update on public.client_comms
for each row execute function public.client_comms_before_write();

-- Logging the awaited reply closes the original (ours is sent, the client's is received).
create or replace function public.client_comms_reply() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reply_to is not null then
    update client_comms set replied_on = new.comm_date
     where id = new.reply_to and replied_on is null
       and reply_from = case new.direction when 'out' then 'us' else 'client' end;
  end if;
  return new;
end $$;
drop trigger if exists client_comms_reply on public.client_comms;
create trigger client_comms_reply after insert on public.client_comms
for each row execute function public.client_comms_reply();

alter table public.client_comms enable row level security;
drop policy if exists comms_read on public.client_comms;
create policy comms_read on public.client_comms for select to authenticated using (public.can_see_comms(project_id));
drop policy if exists comms_insert on public.client_comms;
create policy comms_insert on public.client_comms for insert to authenticated with check (public.can_see_comms(project_id));
drop policy if exists comms_update on public.client_comms;
create policy comms_update on public.client_comms for update to authenticated using (public.can_see_comms(project_id)) with check (public.can_see_comms(project_id));
drop policy if exists comms_delete on public.client_comms;
create policy comms_delete on public.client_comms for delete to authenticated
  using (public.can_see_comms(project_id) and (created_by = auth.uid() or public.can_see_all(project_id)));
revoke all on public.client_comms from anon;
grant select, insert, update, delete on public.client_comms to authenticated;
grant all on public.client_comms to service_role;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'client_comms') then
    alter publication supabase_realtime add table public.client_comms;
  end if;
end $$;

-- The e-mail job (secret / service_role key) reads every table and view, including ones added above.
grant select on all tables in schema public to service_role;

-- Security clean-up (2026-12-21): who may call the database functions. Kept last so it also covers
-- functions added above. Postgres lets everyone (PUBLIC, so also the anon key) run a new function;
-- here: nobody calls trigger functions directly (triggers still fire), signed-in users call the rest,
-- and only the three login-page / hub-page functions stay open without a login.
do $$ declare r record; begin
  for r in
    select p.oid::regprocedure as sig, p.proname, p.prorettype = 'trigger'::regtype as trg
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    if r.proname in ('dispatch_email_job') then
      continue;  -- only the database itself (trigger email_request_dispatch)
    end if;
    execute format('grant execute on function %s to service_role', r.sig);
    if r.trg then
      execute format('revoke execute on function %s from authenticated', r.sig);
    elsif r.proname not in ('sap_kpis_seed', 'username_email') then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end $$;
grant execute on function public.request_password_reset(text) to anon;
grant execute on function public.reset_password(text, text) to anon;
grant execute on function public.submit_idea(text, text, text, text, text, text) to anon;

-- Make the API (PostgREST) see new tables and columns right away.
notify pgrst, 'reload schema';

-- ───────── Files used by the e-mail job (user guide PDFs) ─────────
-- Service role only: RLS on and no policy, so the app (anon / authenticated) can neither read nor write them.
create table if not exists public.app_files (
  name text primary key,
  mime text not null default 'application/pdf',
  content text not null,               -- base64
  updated_at timestamptz not null default now()
);
alter table public.app_files enable row level security;
revoke all on public.app_files from anon, authenticated;
-- User guide e-mails: email_requests kind 'guide' (to_users empty = everyone once; set = only them, e.g. a test).
-- Inserted by an administrator in the SQL Editor; the e-mail job sends them.
alter table public.email_requests drop constraint if exists email_requests_kind_check;
alter table public.email_requests add constraint email_requests_kind_check check (kind in ('minutes','welcome','temp_password','reset','sap_import','action_reminder','guide'));
-- User guide PDFs (private Storage bucket "guides", uploaded in the dashboard): signed-in users may read them
-- (User guide in the account menu). Nobody but the service role writes there.
drop policy if exists guides_read on storage.objects;
create policy guides_read on storage.objects for select to authenticated using (bucket_id = 'guides');
