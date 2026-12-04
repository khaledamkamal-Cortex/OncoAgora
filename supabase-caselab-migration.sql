-- ============================================================================
-- OncoAgora: Case Lab + Webinars (additive migration, safe to re-run)
-- ============================================================================

-- ---------- Roles: faculty (authors) and reviewers ----------
create table if not exists faculty (
  user_id uuid primary key references auth.users(id) on delete cascade,
  can_review boolean default false,
  added_at timestamptz default now()
);
alter table faculty enable row level security;
drop policy if exists "read own faculty" on faculty;
create policy "read own faculty" on faculty for select using (auth.uid() = user_id or is_admin());
drop policy if exists "admin manage faculty" on faculty;
create policy "admin manage faculty" on faculty for all using (is_admin()) with check (is_admin());

create or replace function public.is_faculty() returns boolean
  language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from faculty where user_id = auth.uid())
      or exists (select 1 from admins  where user_id = auth.uid());
$fn$;

create or replace function public.can_review() returns boolean
  language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from faculty where user_id = auth.uid() and can_review)
      or exists (select 1 from admins  where user_id = auth.uid());
$fn$;

-- ---------- Case Lab ----------
create table if not exists cases (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  cancer_type text,
  topic text,
  difficulty text default 'Intermediate',
  est_minutes int default 20,
  author_name text,
  created_by uuid references auth.users(id),
  status text not null default 'draft' check (status in ('draft','submitted','approved','published','archived')),
  fiction_confirmed boolean default false,
  reviewer_name text,
  last_reviewed date,
  current_version int default 0,
  is_demo boolean default false,
  created_at timestamptz default now()
);

create table if not exists case_drafts (
  case_id uuid primary key references cases(id) on delete cascade,
  content jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists case_versions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references cases(id) on delete cascade,
  version_no int not null,
  content jsonb not null,
  published_at timestamptz default now(),
  published_by uuid references auth.users(id),
  unique (case_id, version_no)
);

create table if not exists case_attempts (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references cases(id) on delete cascade,
  version_id uuid references case_versions(id) on delete cascade,
  member_id uuid references members(id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress','completed')),
  path jsonb not null default '[]'::jsonb,
  current_step text,
  started_at timestamptz default now(),
  completed_at timestamptz
);
create index if not exists idx_attempts_member on case_attempts(member_id);
create index if not exists idx_attempts_version on case_attempts(version_id);

create table if not exists case_comments (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references cases(id) on delete cascade,
  step_id text not null,
  member_id uuid references members(id) on delete cascade,
  author_name text,
  body text not null,
  is_faculty boolean default false,
  pinned boolean default false,
  hidden boolean default false,
  created_at timestamptz default now()
);
create index if not exists idx_comments_case on case_comments(case_id, step_id);

-- ---------- Webinars ----------
create table if not exists webinars (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  speakers text,
  moderator text,
  starts_at timestamptz not null,
  duration_min int default 60,
  timezone_label text default 'Africa/Cairo',
  zoom_webinar_id text,
  zoom_passcode text,
  registration_required boolean default false,
  status text not null default 'published' check (status in ('draft','published','cancelled')),
  recording_url text,
  resources jsonb default '[]'::jsonb,
  case_ids jsonb default '[]'::jsonb,
  is_demo boolean default false,
  created_at timestamptz default now()
);

create table if not exists webinar_registrations (
  id uuid primary key default gen_random_uuid(),
  webinar_id uuid references webinars(id) on delete cascade,
  member_id uuid references members(id) on delete cascade,
  zoom_registrant_id text,
  created_at timestamptz default now(),
  unique (webinar_id, member_id)
);

-- ---------- RLS ----------
alter table cases enable row level security;
alter table case_drafts enable row level security;
alter table case_versions enable row level security;
alter table case_attempts enable row level security;
alter table case_comments enable row level security;
alter table webinars enable row level security;
alter table webinar_registrations enable row level security;

-- cases: learners see published; faculty see all (library + review); authors edit theirs
drop policy if exists "read cases" on cases;
create policy "read cases" on cases for select using (status = 'published' or is_faculty());
drop policy if exists "faculty create cases" on cases;
create policy "faculty create cases" on cases for insert with check (is_faculty());
drop policy if exists "manage cases" on cases;
create policy "manage cases" on cases for update using (is_admin() or can_review() or created_by = auth.uid());
drop policy if exists "admin delete cases" on cases;
create policy "admin delete cases" on cases for delete using (is_admin());

-- drafts: authoring eyes only (never exposed to learners)
drop policy if exists "draft access" on case_drafts;
create policy "draft access" on case_drafts for all
  using (is_admin() or can_review() or exists (select 1 from cases c where c.id = case_id and c.created_by = auth.uid()))
  with check (is_admin() or can_review() or exists (select 1 from cases c where c.id = case_id and c.created_by = auth.uid()));

-- versions: immutable snapshots; learners read versions of published cases
drop policy if exists "read versions" on case_versions;
create policy "read versions" on case_versions for select
  using (is_faculty() or exists (select 1 from cases c where c.id = case_id and c.status = 'published'));
drop policy if exists "publish versions" on case_versions;
create policy "publish versions" on case_versions for insert with check (is_admin() or can_review());

-- attempts: strictly own (admin may read for reporting)
drop policy if exists "attempt select" on case_attempts;
create policy "attempt select" on case_attempts for select
  using (member_id in (select id from members where user_id = auth.uid()) or is_admin());
drop policy if exists "attempt insert" on case_attempts;
create policy "attempt insert" on case_attempts for insert
  with check (member_id in (select id from members where user_id = auth.uid()));
drop policy if exists "attempt update" on case_attempts;
create policy "attempt update" on case_attempts for update
  using (member_id in (select id from members where user_id = auth.uid()));

-- comments: visible unless hidden; members post as themselves; faculty moderate
drop policy if exists "read comments" on case_comments;
create policy "read comments" on case_comments for select
  using ((hidden = false) or is_faculty() or member_id in (select id from members where user_id = auth.uid()));
drop policy if exists "post comments" on case_comments;
create policy "post comments" on case_comments for insert
  with check (member_id in (select id from members where user_id = auth.uid()));
drop policy if exists "moderate comments" on case_comments;
create policy "moderate comments" on case_comments for update using (is_faculty());
drop policy if exists "delete comments" on case_comments;
create policy "delete comments" on case_comments for delete
  using (is_faculty() or member_id in (select id from members where user_id = auth.uid()));

-- webinars: public read of published; admin manage
drop policy if exists "read webinars" on webinars;
create policy "read webinars" on webinars for select using (status = 'published' or is_admin());
drop policy if exists "admin webinars" on webinars;
create policy "admin webinars" on webinars for all using (is_admin()) with check (is_admin());

-- registrations: own + admin
drop policy if exists "reg select" on webinar_registrations;
create policy "reg select" on webinar_registrations for select
  using (member_id in (select id from members where user_id = auth.uid()) or is_admin());
drop policy if exists "reg insert" on webinar_registrations;
create policy "reg insert" on webinar_registrations for insert
  with check (member_id in (select id from members where user_id = auth.uid()));
drop policy if exists "reg delete" on webinar_registrations;
create policy "reg delete" on webinar_registrations for delete
  using (member_id in (select id from members where user_id = auth.uid()) or is_admin());

-- ---------- Aggregates (counts only — no identities) ----------
create or replace function public.case_option_counts(p_version uuid, p_step text)
returns table(option_id text, n bigint)
language sql stable security definer set search_path = public as $fn$
  select elem->>'optionId' as option_id, count(*) as n
  from case_attempts a, jsonb_array_elements(a.path) elem
  where a.version_id = p_version and elem->>'stepId' = p_step and elem->>'optionId' is not null
  group by 1;
$fn$;

create or replace function public.case_stats(p_case uuid)
returns table(starts bigint, completions bigint, avg_confidence numeric)
language sql stable security definer set search_path = public as $fn$
  select count(*),
         count(*) filter (where status = 'completed'),
         round(avg((elem->>'confidence')::numeric), 1)
  from case_attempts a
  left join lateral jsonb_array_elements(a.path) elem on (elem->>'confidence') is not null
  where a.case_id = p_case;
$fn$;

-- ---------- 2026-12-04: anonymous (guest) attempt collection ----------
-- Visitors without an account may contribute identity-free attempts so peer
-- aggregates and reports reflect everyone. Rows have member_id NULL and a
-- client-held guest_key; the public can only INSERT (no select), and updates
-- go through a security-definer function that requires the matching key.
alter table case_attempts add column if not exists guest_key uuid;

drop policy if exists "guest attempt insert" on case_attempts;
create policy "guest attempt insert" on case_attempts for insert to anon, authenticated
  with check (member_id is null and guest_key is not null);

create or replace function public.guest_save_attempt(p_id uuid, p_key uuid, p_path jsonb, p_current text, p_status text)
returns void language sql volatile security definer set search_path = public as $fn$
  update case_attempts
     set path = p_path,
         current_step = p_current,
         status = p_status,
         completed_at = case when p_status = 'completed' then coalesce(completed_at, now()) else null end
   where id = p_id and guest_key = p_key and member_id is null
     and p_status in ('in_progress','completed');
$fn$;
revoke all on function public.guest_save_attempt(uuid,uuid,jsonb,text,text) from public;
grant execute on function public.guest_save_attempt(uuid,uuid,jsonb,text,text) to anon, authenticated;

-- Fix: case_stats counted one attempt once per confidence entry.
create or replace function public.case_stats(p_case uuid)
returns table(starts bigint, completions bigint, avg_confidence numeric)
language sql stable security definer set search_path = public as $fn$
  select count(distinct a.id),
         count(distinct a.id) filter (where a.status = 'completed'),
         round(avg((elem->>'confidence')::numeric), 1)
  from case_attempts a
  left join lateral jsonb_array_elements(a.path) elem on (elem->>'confidence') is not null
  where a.case_id = p_case;
$fn$;
