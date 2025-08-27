create or replace function sleep_60ms() returns trigger
  language plpgsql as
$$
begin
  perform pg_sleep(0.06);
  return NEW;
end
$$;

drop trigger if exists trg_sleep on tasks_main;
create trigger trg_sleep
  before insert
  on tasks_main
  for each row
execute function sleep_60ms();
