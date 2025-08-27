create table if not exists public.tasks_ingest (
  id           text primary key,
  payload      jsonb not null,
  created_at   timestamptz not null default now(),
  leased_until timestamptz,
  lease_token  text,
  attempts     integer not null default 0,
  constraint tasks_ingest_attempts_nonneg check (attempts >= 0)
);

create index if not exists idx_tasks_ingest_lease       on public.tasks_ingest (leased_until);
create index if not exists idx_tasks_ingest_created     on public.tasks_ingest (created_at);
create index if not exists idx_tasks_ingest_lease_token on public.tasks_ingest (lease_token);
