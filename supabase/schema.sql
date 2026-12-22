-- A/L Mastermind: reference database schema
--
-- Run this in the Supabase SQL editor to create the tables the app uses, then run
-- rls.sql. Every statement uses "if not exists", so running it against a project that
-- already has these tables changes nothing.

create table if not exists public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  name           text,
  year           text,                      -- exam date stored as YYYY-MM-DD
  course         text,
  district       text,
  gemini_api_key text,                      -- the student's own Google AI Studio key
  created_at     timestamptz not null default now()
);

create table if not exists public.papers (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  subject    text not null,                 -- 'Combined Maths' | 'Chemistry' | 'Physics'
  type       text not null,                 -- 'Paper 1', 'Paper 2', ...
  marks      integer check (marks between 0 and 100),
  date       date not null,
  absent     boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null,
  date       date not null,
  time       text not null,                 -- e.g. '09:00 AM - 11:00 AM'
  done       boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists papers_user_id_idx on public.papers (user_id);
create index if not exists tasks_user_date_idx on public.tasks (user_id, date);
