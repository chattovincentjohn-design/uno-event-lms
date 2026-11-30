-- =====================================================================================
-- Arduino Uno Event-Driven LMS · Supabase / PostgreSQL schema
-- Run in the Supabase SQL editor (or `supabase db push`), then run seed.sql.
-- RBAC is enforced server-side with Row Level Security + column privileges.
-- =====================================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- types
do $$ begin
  create type public.user_role as enum ('instructor', 'student');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.event_source as enum ('web_serial', 'simulator');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.submission_status as enum ('submitted', 'auto_graded', 'graded', 'returned');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  role        public.user_role not null default 'student',
  section     text,
  created_at  timestamptz not null default now()
);

create table if not exists public.modules (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  description  text not null default '',
  order_index  int  not null default 0,
  topic_tag    text not null default ''
);

create table if not exists public.lessons (
  id                         uuid primary key default gen_random_uuid(),
  module_id                  uuid not null references public.modules (id) on delete cascade,
  title                      text not null,
  kit_project_refs           text[] not null default '{}',
  objectives                 text[] not null default '{}',
  uno_pinout_notes           text not null default '',
  concept_notes              text not null default '',
  blocking_reference_sketch  text not null default '',
  event_driven_sketch        text not null default '',   -- reference refactor (hidden until released)
  starter_sketch             text not null default '',
  expected_events_json       jsonb not null default '{}'::jsonb,
  simulator_firmware         text not null default 'lab1a_serial',
  solution_visible           boolean not null default false,
  order_index                int not null default 0
);
create index if not exists lessons_module_idx on public.lessons (module_id, order_index);

create table if not exists public.submissions (
  id                   uuid primary key default gen_random_uuid(),
  lesson_id            uuid not null references public.lessons (id) on delete cascade,
  student_id           uuid not null references public.profiles (id) on delete cascade,
  sketch_code          text not null,
  event_trace_json     jsonb not null default '[]'::jsonb,
  static_audit_json    jsonb not null default '{}'::jsonb,
  trace_report_json    jsonb not null default '{}'::jsonb,
  validation_score     int  not null default 0 check (validation_score between 0 and 100),
  instructor_score     int  check (instructor_score between 0 and 100),
  instructor_feedback  text,
  status               public.submission_status not null default 'auto_graded',
  submitted_at         timestamptz not null default now(),
  graded_at            timestamptz,
  constraint trace_size check (pg_column_size(event_trace_json) < 2000000)
);
create index if not exists submissions_student_idx on public.submissions (student_id, lesson_id, submitted_at desc);
create index if not exists submissions_lesson_idx on public.submissions (lesson_id, submitted_at desc);

create table if not exists public.event_logs (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.profiles (id) on delete cascade,
  lesson_id     uuid not null references public.lessons (id) on delete cascade,
  source        public.event_source not null,
  event_name    text not null,
  payload_json  jsonb not null,
  occurred_at   timestamptz not null default now()
);
create index if not exists event_logs_recent_idx on public.event_logs (occurred_at desc);
create index if not exists event_logs_student_idx on public.event_logs (student_id, lesson_id, occurred_at desc);

-- ---------------------------------------------------------------- helpers
create or replace function public.is_instructor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'instructor');
$$;

-- New auth users always become students; instructors are promoted by an admin in SQL.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, section, role)
  values (new.id,
          coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
          nullif(new.raw_user_meta_data ->> 'section', ''),
          'student')
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Students may only insert their own auto-graded submissions; grading fields stay instructor-only.
create or replace function public.guard_submission_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_instructor() then
    new.student_id := auth.uid();
    new.instructor_score := null;
    new.instructor_feedback := null;
    new.graded_at := null;
    new.status := 'auto_graded';
    new.submitted_at := now();
  end if;
  return new;
end $$;
drop trigger if exists submissions_guard_insert on public.submissions;
create trigger submissions_guard_insert before insert on public.submissions
  for each row execute function public.guard_submission_insert();

-- Keep telemetry bounded: delete event logs older than 14 days on insert (cheap, index-backed).
create or replace function public.prune_event_logs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if random() < 0.01 then
    delete from public.event_logs where occurred_at < now() - interval '14 days';
  end if;
  return null;
end $$;
drop trigger if exists event_logs_prune on public.event_logs;
create trigger event_logs_prune after insert on public.event_logs
  for each statement execute function public.prune_event_logs();

-- ---------------------------------------------------------------- RLS
alter table public.profiles    enable row level security;
alter table public.modules     enable row level security;
alter table public.lessons     enable row level security;
alter table public.submissions enable row level security;
alter table public.event_logs  enable row level security;

-- profiles
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_instructor());
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists profiles_instructor_all on public.profiles;
create policy profiles_instructor_all on public.profiles for update to authenticated
  using (public.is_instructor()) with check (true);
-- students can change their name/section but never their role
revoke update on public.profiles from authenticated;
grant update (full_name, section) on public.profiles to authenticated;

-- curriculum: everyone signed in reads; instructors write
drop policy if exists modules_read on public.modules;
create policy modules_read on public.modules for select to authenticated using (true);
drop policy if exists modules_write on public.modules;
create policy modules_write on public.modules for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

drop policy if exists lessons_read on public.lessons;
create policy lessons_read on public.lessons for select to authenticated using (true);
drop policy if exists lessons_write on public.lessons;
create policy lessons_write on public.lessons for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

-- Hide unreleased reference refactors from students at the column level via a view-free approach:
-- students read lessons through RLS above; the app only shows event_driven_sketch when
-- solution_visible = true. For strict secrecy, uncomment the next two lines (students then
-- read lessons without that column and instructors use the service role / is_instructor policy).
-- revoke select on public.lessons from authenticated;
-- grant select (id, module_id, title, kit_project_refs, objectives, uno_pinout_notes, concept_notes, blocking_reference_sketch, starter_sketch, expected_events_json, simulator_firmware, solution_visible, order_index) on public.lessons to authenticated;

-- submissions
drop policy if exists submissions_select on public.submissions;
create policy submissions_select on public.submissions for select to authenticated
  using (student_id = auth.uid() or public.is_instructor());
drop policy if exists submissions_insert on public.submissions;
create policy submissions_insert on public.submissions for insert to authenticated
  with check (student_id = auth.uid() or public.is_instructor());
drop policy if exists submissions_grade on public.submissions;
create policy submissions_grade on public.submissions for update to authenticated
  using (public.is_instructor()) with check (public.is_instructor());
drop policy if exists submissions_delete on public.submissions;
create policy submissions_delete on public.submissions for delete to authenticated
  using (public.is_instructor());

-- event logs (telemetry)
drop policy if exists event_logs_insert on public.event_logs;
create policy event_logs_insert on public.event_logs for insert to authenticated
  with check (student_id = auth.uid());
drop policy if exists event_logs_select on public.event_logs;
create policy event_logs_select on public.event_logs for select to authenticated
  using (student_id = auth.uid() or public.is_instructor());

-- ---------------------------------------------------------------- realtime
do $$ begin
  alter publication supabase_realtime add table public.event_logs;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.submissions;
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- function privileges
-- Trigger functions are not API endpoints (EXECUTE is only checked at CREATE TRIGGER time).
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.guard_submission_insert() from public, anon, authenticated;
revoke execute on function public.prune_event_logs() from public, anon, authenticated;
-- is_instructor() is used inside RLS policies, so signed-in users must be able to run it.
revoke execute on function public.is_instructor() from public, anon;
grant execute on function public.is_instructor() to authenticated;

-- ---------------------------------------------------------------- instructor allowlist
-- Emails listed here become instructors automatically when they sign up (everyone else is a student).
-- Manage it from the SQL editor:  insert into public.instructor_emails (email) values ('prof@yourschool.edu');
create table if not exists public.instructor_emails (
  email      text primary key check (email = lower(email)),
  added_at   timestamptz not null default now()
);
alter table public.instructor_emails enable row level security;
revoke all on public.instructor_emails from anon, authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, section, role)
  values (new.id,
          coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
          nullif(new.raw_user_meta_data ->> 'section', ''),
          case when exists (select 1 from public.instructor_emails where email = lower(new.email))
               then 'instructor'::public.user_role else 'student'::public.user_role end)
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Promote already-registered allowlisted accounts.
update public.profiles p set role = 'instructor'
from auth.users u
where u.id = p.id and lower(u.email) in (select email from public.instructor_emails);

-- ================================================================== lab groups (all labs are group work)
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) > 0),
  section     text,
  created_at  timestamptz not null default now()
);
alter table public.profiles    add column if not exists group_id uuid references public.groups (id) on delete set null;
alter table public.submissions add column if not exists group_id uuid references public.groups (id) on delete set null;
create index if not exists profiles_group_idx on public.profiles (group_id);
create index if not exists submissions_group_idx on public.submissions (group_id, lesson_id, submitted_at desc);

-- The caller's group (security definer so RLS policies on profiles can use it without recursion).
create or replace function public.my_group_id() returns uuid
language sql stable security definer set search_path = public as $$
  select group_id from public.profiles where id = auth.uid();
$$;
revoke execute on function public.my_group_id() from public, anon;
grant execute on function public.my_group_id() to authenticated;

-- groups: instructors manage all; students read only their own group
alter table public.groups enable row level security;
revoke all on public.groups from anon;
drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups for select to authenticated
  using (public.is_instructor() or id = public.my_group_id());
drop policy if exists groups_write on public.groups;
create policy groups_write on public.groups for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

-- profiles: students also see their groupmates; only instructors may change group_id
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_instructor() or (group_id is not null and group_id = public.my_group_id()));
grant update (group_id) on public.profiles to authenticated;

create or replace function public.guard_profile_group() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.group_id is distinct from old.group_id and not public.is_instructor() then
    raise exception 'Only instructors can change lab groups' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.guard_profile_group() from public, anon, authenticated;
drop trigger if exists profiles_guard_group on public.profiles;
create trigger profiles_guard_group before update of group_id on public.profiles
  for each row execute function public.guard_profile_group();

-- submissions: owned by the submitter's group; every member can read them
create or replace function public.guard_submission_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_instructor() then
    new.student_id := auth.uid();
    new.group_id := public.my_group_id();
    if new.group_id is null then
      raise exception 'You are not in a lab group yet. Ask your instructor to add you to one.' using errcode = '42501';
    end if;
    new.instructor_score := null;
    new.instructor_feedback := null;
    new.graded_at := null;
    new.status := 'auto_graded';
    new.submitted_at := now();
  end if;
  return new;
end $$;
revoke execute on function public.guard_submission_insert() from public, anon, authenticated;

drop policy if exists submissions_select on public.submissions;
create policy submissions_select on public.submissions for select to authenticated
  using (student_id = auth.uid() or public.is_instructor() or (group_id is not null and group_id = public.my_group_id()));

-- ---------------------------------------------------------------- per-member grade adjustments
-- Optional instructor override of a group submission's grade for one member. Students read only their own.
create table if not exists public.member_scores (
  submission_id  uuid not null references public.submissions (id) on delete cascade,
  student_id     uuid not null references public.profiles (id) on delete cascade,
  score          int  not null check (score between 0 and 100),
  note           text,
  updated_at     timestamptz not null default now(),
  primary key (submission_id, student_id)
);
alter table public.member_scores enable row level security;
revoke all on public.member_scores from anon;
drop policy if exists member_scores_select on public.member_scores;
create policy member_scores_select on public.member_scores for select to authenticated
  using (student_id = auth.uid() or public.is_instructor());
drop policy if exists member_scores_write on public.member_scores;
create policy member_scores_write on public.member_scores for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

-- ---------------------------------------------------------------- class roster (expected group members)
-- The instructor imports a class list per group. When a student signs up, the matching entry
-- (all surname words + at least one given-name word, exactly one candidate) is claimed and the
-- student lands in that group. Only instructors can read the roster.
create table if not exists public.roster_entries (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.groups (id) on delete cascade,
  last_name    text not null check (length(btrim(last_name)) > 0),
  given_names  text not null default '',
  note         text,
  student_id   uuid unique references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists roster_entries_group_idx on public.roster_entries (group_id);
alter table public.roster_entries enable row level security;
revoke all on public.roster_entries from anon;
drop policy if exists roster_instructor_all on public.roster_entries;
create policy roster_instructor_all on public.roster_entries for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

-- Same normalisation as src/lib/roster.ts: lowercase, accents/ñ stripped, in-word punctuation removed.
create or replace function public.name_tokens(s text) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_remove(regexp_split_to_array(btrim(regexp_replace(regexp_replace(
           lower(translate(coalesce(s, ''), 'ñÑáéíóúÁÉÍÓÚàèìòùäëïöüÄËÏÖÜ', 'nNaeiouAEIOUaeiouaeiouAEIOU')),
           '[.''’-]', '', 'g'), '[^a-z0-9]+', ' ', 'g')), ' '), ''), '{}');
$$;

-- Surname words a student must type: generational suffixes (Jr, Sr, II, III, IV, V) are optional.
create or replace function public.surname_tokens(s text) returns text[]
language sql immutable set search_path = public as $$
  select case when cardinality(core) = 0 then public.name_tokens(s) else core end
  from (select array(select t from unnest(public.name_tokens(s)) t where t not in ('jr', 'sr', 'ii', 'iii', 'iv', 'v')) as core) q;
$$;

-- Places a student in their roster group when exactly one unclaimed entry matches their name.
create or replace function public.claim_roster_entry(p_student uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_typed text[];
  v_count int;
  v_entry uuid;
  v_group uuid;
begin
  select public.name_tokens(full_name) into v_typed from public.profiles where id = p_student and role = 'student' and group_id is null;
  if v_typed is null or cardinality(v_typed) = 0 then return null; end if;
  select count(*), (array_agg(r.id))[1], (array_agg(r.group_id))[1] into v_count, v_entry, v_group
  from public.roster_entries r
  where r.student_id is null
    and cardinality(public.surname_tokens(r.last_name)) > 0
    and cardinality(public.name_tokens(r.given_names)) > 0
    and (public.surname_tokens(r.last_name) <@ v_typed
         or (cardinality(public.surname_tokens(r.last_name)) > 1 and array_to_string(public.surname_tokens(r.last_name), '') = any (v_typed)))
    and public.name_tokens(r.given_names) && v_typed;
  if v_count <> 1 then return null; end if;
  update public.roster_entries set student_id = p_student where id = v_entry and student_id is null;
  perform set_config('app.roster_claim', 'on', true);
  update public.profiles set group_id = v_group where id = p_student;
  perform set_config('app.roster_claim', 'off', true);
  return v_group;
end $$;
revoke execute on function public.claim_roster_entry(uuid) from public, anon, authenticated;

-- Let the roster claim (and only it) place a not-yet-grouped student without instructor rights.
create or replace function public.guard_profile_group() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Direct database sessions (SQL editor, migrations, admin tools) carry no API JWT and are trusted.
  if coalesce(current_setting('request.jwt.claims', true), '') = '' then
    return new;
  end if;
  if new.group_id is distinct from old.group_id and not public.is_instructor()
     and not (current_setting('app.roster_claim', true) = 'on' and old.group_id is null
              and exists (select 1 from public.roster_entries r where r.student_id = new.id and r.group_id = new.group_id)) then
    raise exception 'Only instructors can change lab groups' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, section, role)
  values (new.id,
          coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
          nullif(new.raw_user_meta_data ->> 'section', ''),
          case when exists (select 1 from public.instructor_emails where email = lower(new.email))
               then 'instructor'::public.user_role else 'student'::public.user_role end)
  on conflict (id) do nothing;
  perform public.claim_roster_entry(new.id);
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Instructor action: run the roster match for every student who already signed up but has no group.
create or replace function public.link_roster_students() returns int
language plpgsql security definer set search_path = public as $$
declare
  n int := 0;
  r record;
begin
  if not public.is_instructor() then
    raise exception 'Only instructors can link roster students' using errcode = '42501';
  end if;
  for r in select id from public.profiles where role = 'student' and group_id is null order by created_at loop
    if public.claim_roster_entry(r.id) is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function public.link_roster_students() from public, anon;
grant execute on function public.link_roster_students() to authenticated;

-- ---------------------------------------------------------------- class-list emails, order and group representatives
alter table public.roster_entries add column if not exists email text check (email is null or email = lower(btrim(email))) ;
alter table public.roster_entries add column if not exists position int not null default 0;
alter table public.roster_entries add column if not exists is_representative boolean not null default false;
create unique index if not exists roster_entries_email_uidx on public.roster_entries (email) where email is not null;
-- at most one representative per group
create unique index if not exists roster_entries_one_rep_uidx on public.roster_entries (group_id) where is_representative;

-- Sign-up placement: an exact email on the class list wins; otherwise fall back to the name rule.
create or replace function public.claim_roster_entry(p_student uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_typed text[];
  v_email text;
  v_count int;
  v_entry uuid;
  v_group uuid;
begin
  select public.name_tokens(p.full_name), lower(u.email) into v_typed, v_email
  from public.profiles p join auth.users u on u.id = p.id
  where p.id = p_student and p.role = 'student' and p.group_id is null;
  if not found then return null; end if;

  select r.id, r.group_id into v_entry, v_group
  from public.roster_entries r where r.student_id is null and r.email is not null and r.email = v_email;
  if v_entry is null then
    if v_typed is null or cardinality(v_typed) = 0 then return null; end if;
    select count(*), (array_agg(r.id))[1], (array_agg(r.group_id))[1] into v_count, v_entry, v_group
    from public.roster_entries r
    where r.student_id is null
      and cardinality(public.surname_tokens(r.last_name)) > 0
      and cardinality(public.name_tokens(r.given_names)) > 0
      and (public.surname_tokens(r.last_name) <@ v_typed
           or (cardinality(public.surname_tokens(r.last_name)) > 1 and array_to_string(public.surname_tokens(r.last_name), '') = any (v_typed)))
      and public.name_tokens(r.given_names) && v_typed;
    if v_count <> 1 then return null; end if;
  end if;
  update public.roster_entries set student_id = p_student where id = v_entry and student_id is null;
  perform set_config('app.roster_claim', 'on', true);
  update public.profiles set group_id = v_group where id = p_student;
  perform set_config('app.roster_claim', 'off', true);
  return v_group;
end $$;
revoke execute on function public.claim_roster_entry(uuid) from public, anon, authenticated;

-- The caller's group representative (name from the class list + account id once they signed up).
create or replace function public.my_group_representative()
returns table (display_name text, student_id uuid)
language sql stable security definer set search_path = public as $$
  select case when r.given_names <> '' then r.last_name || ', ' || r.given_names else r.last_name end, r.student_id
  from public.roster_entries r
  where r.is_representative and r.group_id = public.my_group_id();
$$;
revoke execute on function public.my_group_representative() from public, anon;
grant execute on function public.my_group_representative() to authenticated;

-- Submissions: students submit for their own group, and only the group representative may submit
-- (groups without a representative let any member submit).
create or replace function public.guard_submission_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_instructor() then
    new.student_id := auth.uid();
    new.group_id := public.my_group_id();
    if new.group_id is null then
      raise exception 'You are not in a lab group yet. Ask your instructor to add you to one.' using errcode = '42501';
    end if;
    if exists (select 1 from public.roster_entries r where r.group_id = new.group_id and r.is_representative)
       and not exists (select 1 from public.roster_entries r where r.group_id = new.group_id and r.is_representative and r.student_id = auth.uid()) then
      raise exception 'Only your group representative can submit for the group.' using errcode = '42501';
    end if;
    new.instructor_score := null;
    new.instructor_feedback := null;
    new.graded_at := null;
    new.status := 'auto_graded';
    new.submitted_at := now();
  end if;
  return new;
end $$;
revoke execute on function public.guard_submission_insert() from public, anon, authenticated;

-- ---------------------------------------------------------------- class activities (simple group grading)
-- The instructor records one score per group per activity; every member of the group gets that score.
create table if not exists public.activities (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(btrim(title)) > 0),
  max_score   numeric(6,2) not null default 100 check (max_score > 0),
  created_at  timestamptz not null default now()
);
create table if not exists public.activity_scores (
  activity_id uuid not null references public.activities (id) on delete cascade,
  group_id    uuid not null references public.groups (id) on delete cascade,
  score       numeric(6,2) not null check (score >= 0),
  remarks     text,
  updated_at  timestamptz not null default now(),
  primary key (activity_id, group_id)
);
create index if not exists activity_scores_group_idx on public.activity_scores (group_id);
alter table public.activities enable row level security;
alter table public.activity_scores enable row level security;
revoke all on public.activities from anon;
revoke all on public.activity_scores from anon;
drop policy if exists activities_select on public.activities;
create policy activities_select on public.activities for select to authenticated using (true);
drop policy if exists activities_write on public.activities;
create policy activities_write on public.activities for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());
-- Students can read their own group's scores; only instructors write.
drop policy if exists activity_scores_select on public.activity_scores;
create policy activity_scores_select on public.activity_scores for select to authenticated
  using (public.is_instructor() or group_id = public.my_group_id());
drop policy if exists activity_scores_write on public.activity_scores;
create policy activity_scores_write on public.activity_scores for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

-- ---------------------------------------------------------------- activity ranking (finish order → score)
-- The instructor clicks "Done" when a group shows a working output. Groups are ranked by that time
-- within their section; 1st gets the full score, each later rank loses rank_step_pct % of the maximum,
-- never going below rank_floor_pct %. A score typed by hand (manual) is kept as typed.
alter table public.activities add column if not exists rank_step_pct numeric(5,2) not null default 2 check (rank_step_pct >= 0 and rank_step_pct <= 100);
alter table public.activities add column if not exists rank_floor_pct numeric(5,2) not null default 75 check (rank_floor_pct >= 0 and rank_floor_pct <= 100);
alter table public.activity_scores add column if not exists finished_at timestamptz;
alter table public.activity_scores add column if not exists rank int;
alter table public.activity_scores add column if not exists manual boolean not null default true;

create or replace function public.recompute_activity_ranks(p_activity uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.activity_scores s set rank = null where s.activity_id = p_activity and s.finished_at is null and s.rank is not null;
  with ranked as (
    select s.group_id,
           row_number() over (partition by coalesce(g.section, '') order by s.finished_at, s.group_id)::int as rk
    from public.activity_scores s join public.groups g on g.id = s.group_id
    where s.activity_id = p_activity and s.finished_at is not null
  )
  update public.activity_scores s
     set rank = r.rk,
         score = case when s.manual then s.score
                      else round(a.max_score * greatest(a.rank_floor_pct, 100 - a.rank_step_pct * (r.rk - 1)) / 100, 2) end,
         updated_at = now()
    from ranked r, public.activities a
   where s.activity_id = p_activity and s.group_id = r.group_id and a.id = p_activity;
end $$;
revoke execute on function public.recompute_activity_ranks(uuid) from public, anon, authenticated;

-- Instructor: mark a group done (now) or undo it.
create or replace function public.mark_activity_done(p_activity uuid, p_group uuid, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_instructor() then raise exception 'Only instructors can record finish order.' using errcode = '42501'; end if;
  if p_done then
    insert into public.activity_scores (activity_id, group_id, score, finished_at, manual)
    values (p_activity, p_group, 0, clock_timestamp(), false)
    on conflict (activity_id, group_id) do update set finished_at = coalesce(activity_scores.finished_at, clock_timestamp()), manual = false;
  else
    delete from public.activity_scores where activity_id = p_activity and group_id = p_group and not manual;
    update public.activity_scores set finished_at = null, rank = null where activity_id = p_activity and group_id = p_group;
  end if;
  perform public.recompute_activity_ranks(p_activity);
end $$;
revoke execute on function public.mark_activity_done(uuid, uuid, boolean) from public, anon;
grant execute on function public.mark_activity_done(uuid, uuid, boolean) to authenticated;

-- Instructor: type a score by hand (it then stays as typed), or clear it (null): a finished group goes
-- back to its rank score, an unfinished group's row is removed.
create or replace function public.set_activity_score(p_activity uuid, p_group uuid, p_score numeric, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
declare v_row public.activity_scores;
begin
  if not public.is_instructor() then raise exception 'Only instructors can enter scores.' using errcode = '42501'; end if;
  if p_score is not null and (p_score < 0 or p_score > (select max_score from public.activities where id = p_activity)) then
    raise exception 'Score must be between 0 and the activity maximum.' using errcode = '22023';
  end if;
  select * into v_row from public.activity_scores where activity_id = p_activity and group_id = p_group;
  if p_score is null then
    if v_row.finished_at is not null then
      update public.activity_scores set manual = false, remarks = nullif(btrim(p_remarks), '') where activity_id = p_activity and group_id = p_group;
    else
      delete from public.activity_scores where activity_id = p_activity and group_id = p_group;
    end if;
  elsif v_row.activity_id is null then
    insert into public.activity_scores (activity_id, group_id, score, remarks, manual) values (p_activity, p_group, p_score, nullif(btrim(p_remarks), ''), true);
  else
    update public.activity_scores
       set score = p_score, remarks = nullif(btrim(p_remarks), ''), updated_at = now(),
           manual = v_row.manual or p_score is distinct from v_row.score
     where activity_id = p_activity and group_id = p_group;
  end if;
  perform public.recompute_activity_ranks(p_activity);
end $$;
revoke execute on function public.set_activity_score(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.set_activity_score(uuid, uuid, numeric, text) to authenticated;

-- Changing an activity's maximum or ranking rule re-scores its finished groups.
create or replace function public.activities_rescore() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.recompute_activity_ranks(new.id);
  return null;
end $$;
revoke execute on function public.activities_rescore() from public, anon, authenticated;
drop trigger if exists activities_rescore on public.activities;
create trigger activities_rescore after update of max_score, rank_step_pct, rank_floor_pct on public.activities
  for each row execute function public.activities_rescore();

-- ---------------------------------------------------------------- activity trivia (bonus points for groups)
-- Multiple-choice questions per activity. The instructor opens the trivia; the group representative
-- answers each question once in the app; a correct answer adds the question's points (default 2) on
-- top of the group's activity score. Students never read the answer key directly: they get questions
-- through trivia_for_me(), and the correct choice only after their group has answered.
alter table public.activities add column if not exists trivia_open boolean not null default false;

create table if not exists public.trivia_questions (
  id            uuid primary key default gen_random_uuid(),
  activity_id   uuid not null references public.activities (id) on delete cascade,
  position      int  not null default 0,
  question      text not null check (length(btrim(question)) > 0),
  choices       text[] not null check (cardinality(choices) between 2 and 6),
  correct_index int  not null check (correct_index >= 0),
  points        numeric(5,2) not null default 2 check (points >= 0),
  created_at    timestamptz not null default now(),
  check (correct_index < cardinality(choices))
);
create index if not exists trivia_questions_activity_idx on public.trivia_questions (activity_id, position);
alter table public.trivia_questions enable row level security;
revoke all on public.trivia_questions from anon;
drop policy if exists trivia_questions_instructor on public.trivia_questions;
create policy trivia_questions_instructor on public.trivia_questions for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

create table if not exists public.trivia_answers (
  question_id  uuid not null references public.trivia_questions (id) on delete cascade,
  group_id     uuid not null references public.groups (id) on delete cascade,
  activity_id  uuid not null references public.activities (id) on delete cascade,
  choice       int  not null,
  correct      boolean not null,
  points       numeric(5,2) not null default 0,
  answered_by  uuid references public.profiles (id) on delete set null,
  answered_at  timestamptz not null default now(),
  primary key (question_id, group_id)
);
create index if not exists trivia_answers_group_idx on public.trivia_answers (group_id, activity_id);
alter table public.trivia_answers enable row level security;
revoke all on public.trivia_answers from anon;
drop policy if exists trivia_answers_select on public.trivia_answers;
create policy trivia_answers_select on public.trivia_answers for select to authenticated
  using (public.is_instructor() or group_id = public.my_group_id());
drop policy if exists trivia_answers_instructor on public.trivia_answers;
create policy trivia_answers_instructor on public.trivia_answers for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

-- Questions for the caller's group: shown while the trivia is open (and afterwards for questions the
-- group answered). correct_index is revealed only once the group has answered that question.
create or replace function public.trivia_for_me(p_activity uuid)
returns table (question_id uuid, "position" int, question text, choices text[], points numeric,
               my_choice int, correct boolean, correct_index int, is_open boolean)
language sql stable security definer set search_path = public as $$
  select q.id, q.position, q.question, q.choices, q.points,
         a.choice, a.correct, case when a.question_id is not null then q.correct_index end, act.trivia_open
  from public.trivia_questions q
  join public.activities act on act.id = q.activity_id
  left join public.trivia_answers a on a.question_id = q.id and a.group_id = public.my_group_id()
  where q.activity_id = p_activity and public.my_group_id() is not null
    and (act.trivia_open or a.question_id is not null)
  order by q.position, q.created_at;
$$;
revoke execute on function public.trivia_for_me(uuid) from public, anon;
grant execute on function public.trivia_for_me(uuid) to authenticated;

-- One answer per question per group, by the representative (any member if the group has none).
create or replace function public.answer_trivia(p_question uuid, p_choice int)
returns table (correct boolean, correct_index int, points numeric)
language plpgsql security definer set search_path = public as $$
declare
  v_group uuid := public.my_group_id();
  v_q public.trivia_questions;
  v_open boolean;
  v_ok boolean;
begin
  if v_group is null then raise exception 'You are not in a lab group yet.' using errcode = '42501'; end if;
  select * into v_q from public.trivia_questions where id = p_question;
  if v_q.id is null then raise exception 'Question not found.' using errcode = 'P0002'; end if;
  select trivia_open into v_open from public.activities where id = v_q.activity_id;
  if not v_open then raise exception 'This trivia is closed.' using errcode = '42501'; end if;
  if exists (select 1 from public.roster_entries r where r.group_id = v_group and r.is_representative)
     and not exists (select 1 from public.roster_entries r where r.group_id = v_group and r.is_representative and r.student_id = auth.uid()) then
    raise exception 'Only your group representative can answer.' using errcode = '42501';
  end if;
  if p_choice is null or p_choice < 0 or p_choice >= cardinality(v_q.choices) then
    raise exception 'Pick one of the choices.' using errcode = '22023';
  end if;
  if exists (select 1 from public.trivia_answers a where a.question_id = p_question and a.group_id = v_group) then
    raise exception 'Your group already answered this question.' using errcode = '23505';
  end if;
  v_ok := p_choice = v_q.correct_index;
  insert into public.trivia_answers (question_id, group_id, activity_id, choice, correct, points, answered_by)
  values (p_question, v_group, v_q.activity_id, p_choice, v_ok, case when v_ok then v_q.points else 0 end, auth.uid());
  return query select v_ok, v_q.correct_index, case when v_ok then v_q.points else 0::numeric end;
end $$;
revoke execute on function public.answer_trivia(uuid, int) from public, anon;
grant execute on function public.answer_trivia(uuid, int) to authenticated;

-- ---------------------------------------------------------------- temporary passwords (instructor view)
-- Temporary passwords the instructor handed out, so they can be looked up on the Groups page.
-- Only instructors can read them; a row is deleted as soon as that student sets their own password.
create table if not exists public.temp_passwords (
  student_id  uuid primary key references public.profiles (id) on delete cascade,
  password    text not null,
  created_at  timestamptz not null default now()
);
alter table public.temp_passwords enable row level security;
revoke all on public.temp_passwords from anon;
drop policy if exists temp_passwords_instructor on public.temp_passwords;
create policy temp_passwords_instructor on public.temp_passwords for all to authenticated
  using (public.is_instructor()) with check (public.is_instructor());

create or replace function public.forget_temp_password() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    delete from public.temp_passwords where student_id = new.id;
  end if;
  return new;
end $$;
revoke execute on function public.forget_temp_password() from public, anon, authenticated;
drop trigger if exists on_auth_password_changed on auth.users;
create trigger on_auth_password_changed after update of encrypted_password on auth.users
  for each row execute function public.forget_temp_password();
