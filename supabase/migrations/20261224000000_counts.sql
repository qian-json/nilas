-- How many people use Nilas. One number for each day and each kind of use, and nothing about a person:
-- no address, no lake, no time of day. src/app/count.ts sends the counts.
--   first: a browser opens Nilas for the first time     visit: its first time that day
--   lake:  an answer shown                              save:  a lake saved

create table public.use_counts (
  day date not null,
  what text not null check (what in ('first', 'visit', 'lake', 'save')),
  n integer not null default 0,
  primary key (day, what)
);

-- The key in the web page is public, so with it a person can add one and can read nothing.
alter table public.use_counts enable row level security;
revoke all on table public.use_counts from anon, authenticated;

create function public.count_use(what text) returns void
language sql security definer set search_path = '' as $$
  insert into public.use_counts as c (day, what, n)
  values ((now() at time zone 'utc')::date, count_use.what, 1)
  on conflict (day, what) do update set n = c.n + 1 where c.n < 100000;
$$;
revoke execute on function public.count_use(text) from public, authenticated;
grant execute on function public.count_use(text) to anon;

-- For the owner, in the Supabase dashboard: one row for each day.
create view public.use_by_day with (security_invoker = on) as
  select day,
    coalesce(sum(n) filter (where what = 'visit'), 0) as people,
    coalesce(sum(n) filter (where what = 'first'), 0) as new_people,
    coalesce(sum(n) filter (where what = 'lake'), 0) as lakes_opened,
    coalesce(sum(n) filter (where what = 'save'), 0) as lakes_saved
  from public.use_counts group by day order by day desc;
revoke all on table public.use_by_day from anon, authenticated;
