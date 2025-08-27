create schema if not exists public;

create table if not exists public.tasks_main (
  id         text primary key,
  payload    jsonb       not null,
  created_at timestamptz not null
);

create index if not exists idx_tasks_main_created on public.tasks_main (created_at);
