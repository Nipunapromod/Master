-- A/L Mastermind: Row Level Security
--
-- Run in the Supabase SQL editor after schema.sql. Safe to run more than once: older
-- policy names are dropped and each policy is recreated.
--
-- Rule: a signed-in student can read and write only their own rows. The "anon" role
-- (the public key that ships in assets/js/config.js) gets no access at all.
-- (select auth.uid()) is evaluated once per query instead of once per row.

alter table public.profiles enable row level security;
alter table public.papers   enable row level security;
alter table public.tasks    enable row level security;

-- profiles: the row id is the auth user id -------------------------------------
drop policy if exists "Profiles can access own profile"           on public.profiles;
drop policy if exists "Allow profile insert for authenticated user" on public.profiles;
drop policy if exists "profiles_owner_all"                        on public.profiles;

create policy "profiles_owner_all" on public.profiles
  for all to authenticated
  using      ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- papers ---------------------------------------------------------------------
drop policy if exists "Papers are owned by user" on public.papers;
drop policy if exists "papers_owner_all"         on public.papers;

create policy "papers_owner_all" on public.papers
  for all to authenticated
  using      ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- tasks ----------------------------------------------------------------------
drop policy if exists "Tasks are owned by user" on public.tasks;
drop policy if exists "tasks_owner_all"         on public.tasks;

create policy "tasks_owner_all" on public.tasks
  for all to authenticated
  using      ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Retired tables --------------------------------------------------------------
-- Earlier versions of the app also used public.classes and public.recalls. The app no
-- longer reads them. If they still exist in your project they stay locked down:
do $$
declare
  legacy text;
begin
  foreach legacy in array array['classes', 'recalls'] loop
    if to_regclass(format('public.%I', legacy)) is not null then
      execute format('alter table public.%I enable row level security', legacy);
      execute format('drop policy if exists %I on public.%I', initcap(legacy) || ' are owned by user', legacy);
      execute format('drop policy if exists %I on public.%I', legacy || '_owner_all', legacy);
      execute format(
        'create policy %I on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)',
        legacy || '_owner_all', legacy
      );
    end if;
  end loop;
end $$;
