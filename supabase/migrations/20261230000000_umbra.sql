-- Umbra backend.
-- Players can read exactly one thing: their own row in player_feed.
-- Everything else goes through the g_* functions, which only the server may call.

create table app_config (
  id boolean primary key default true check (id),
  daily_secret text not null default (gen_random_uuid()::text || gen_random_uuid()::text)
);
insert into app_config default values;

create table profiles (
  user_id uuid primary key references auth.users on delete cascade,
  name text not null check (char_length(name) between 2 and 16),
  mask int not null default 0
);

create table rooms (
  code text primary key,
  host uuid not null references auth.users on delete cascade,
  match_id uuid,
  created_at timestamptz not null default now()
);

create table room_players (
  code text not null references rooms on delete cascade,
  user_id uuid not null unique references auth.users on delete cascade,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (code, user_id)
);

create table matches (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('room', 'daily')),
  room_code text,
  owner uuid references auth.users on delete cascade,
  day date,
  attempt int,
  seats uuid[] not null,          -- null seat = computer player
  state jsonb not null,           -- full truth, never sent to players
  version int not null default 1,
  deadline timestamptz,
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index one_daily_attempt on matches (owner, day, attempt) where mode = 'daily';
create index matches_created on matches (created_at);

create table daily_passes (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  extra int not null default 0,
  primary key (user_id, day)
);

create table scores (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  attempt int not null,
  score int not null,
  primary key (user_id, day, attempt)
);
create index scores_day on scores (day, score desc);

create table player_feed (
  user_id uuid primary key references auth.users on delete cascade,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table app_config enable row level security;
alter table profiles enable row level security;
alter table rooms enable row level security;
alter table room_players enable row level security;
alter table matches enable row level security;
alter table daily_passes enable row level security;
alter table scores enable row level security;
alter table player_feed enable row level security;

revoke all on app_config, profiles, rooms, room_players, matches, daily_passes, scores, player_feed from anon, authenticated;
grant select on player_feed to authenticated;
create policy "read own feed" on player_feed for select to authenticated using (user_id = (select auth.uid()));

alter publication supabase_realtime add table player_feed;

-- ---------- server-only functions ----------

create function g_profile(p_user uuid, p_name text, p_mask int) returns jsonb language sql set search_path = public as $$
  insert into profiles values (p_user, p_name, p_mask)
  on conflict (user_id) do update set name = excluded.name, mask = excluded.mask
  returning to_jsonb(profiles);
$$;

create function g_profile_get(p_user uuid) returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(p) from profiles p where user_id = p_user;
$$;

create function g_room(p_code text) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'code', r.code, 'host', r.host, 'match_id', r.match_id,
    'busy', exists (select 1 from matches m where m.id = r.match_id and not m.done),
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', p.user_id, 'name', f.name, 'mask', f.mask) order by p.joined_at)
      from room_players p join profiles f using (user_id) where p.code = r.code), '[]'::jsonb))
  from rooms r where r.code = p_code;
$$;

-- Leaves any room and hands an unfinished seat to the computer. Returns the room left, if any.
create function g_leave(p_user uuid) returns jsonb language plpgsql set search_path = public as $$
declare c text; heir uuid;
begin
  update matches set seats = array_replace(seats, p_user, null), version = version + 1
    where mode = 'room' and not done and p_user = any (seats);
  delete from room_players where user_id = p_user returning code into c;
  if c is null then return null; end if;
  select user_id into heir from room_players where code = c order by joined_at limit 1;
  if heir is null then delete from rooms where code = c; return null; end if;
  update rooms set host = heir where code = c and host = p_user;
  return g_room(c);
end $$;

create function g_room_create(p_user uuid, p_code text) returns jsonb language plpgsql set search_path = public as $$
begin
  delete from rooms where created_at < now() - interval '1 day';
  delete from matches where created_at < now() - interval '3 days';
  insert into rooms (code, host) values (p_code, p_user);
  insert into room_players (code, user_id) values (p_code, p_user);
  return g_room(p_code);
end $$;

create function g_room_join(p_user uuid, p_code text, p_max int) returns jsonb language plpgsql set search_path = public as $$
begin
  perform 1 from rooms where code = p_code for update;
  if not found then return jsonb_build_object('error', 'No room has that code.'); end if;
  if (select count(*) from room_players where code = p_code) >= p_max then
    return jsonb_build_object('error', 'That room is full.');
  end if;
  insert into room_players (code, user_id) values (p_code, p_user);
  return g_room(p_code);
end $$;

create function g_feed(p_feeds jsonb) returns void language sql set search_path = public as $$
  insert into player_feed (user_id, payload)
  select (f->>'user_id')::uuid, f->'payload' from jsonb_array_elements(p_feeds) f
  on conflict (user_id) do update set payload = excluded.payload, updated_at = now();
$$;

-- p_match: { id, mode, room_code, owner, day, attempt, seats, state, deadline }
create function g_match_create(p_match jsonb, p_feeds jsonb) returns boolean language plpgsql set search_path = public as $$
begin
  if p_match->>'room_code' is not null then
    perform 1 from rooms where code = p_match->>'room_code' for update;
    if exists (select 1 from rooms r join matches m on m.id = r.match_id
               where r.code = p_match->>'room_code' and not m.done) then return false; end if;
  end if;
  insert into matches (id, mode, room_code, owner, day, attempt, seats, state, deadline)
  values ((p_match->>'id')::uuid, p_match->>'mode', p_match->>'room_code', (p_match->>'owner')::uuid,
    (p_match->>'day')::date, (p_match->>'attempt')::int,
    (select array_agg(x::uuid order by n) from jsonb_array_elements_text(p_match->'seats') with ordinality t(x, n)),
    p_match->'state', (p_match->>'deadline')::timestamptz);
  update rooms set match_id = (p_match->>'id')::uuid where code = p_match->>'room_code';
  perform g_feed(p_feeds);
  return true;
exception when unique_violation then return false;
end $$;

create function g_match_load(p_id uuid) returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(m) from matches m where id = p_id;
$$;

-- Saves only if nobody else changed the match first.
create function g_match_save(p_id uuid, p_version int, p_state jsonb, p_deadline timestamptz, p_done boolean, p_feeds jsonb, p_score int)
returns boolean language plpgsql set search_path = public as $$
declare m matches;
begin
  update matches set state = p_state, version = version + 1, deadline = p_deadline, done = p_done
    where id = p_id and version = p_version and not done returning * into m;
  if not found then return false; end if;
  perform g_feed(p_feeds);
  if m.mode = 'daily' and p_done then
    insert into scores values (m.owner, m.day, m.attempt, p_score) on conflict do nothing;
  end if;
  return true;
end $$;

create function g_daily_status(p_user uuid, p_day date) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'secret', (select daily_secret from app_config),
    'used', (select count(*) from matches where mode = 'daily' and owner = p_user and day = p_day),
    'extra', coalesce((select extra from daily_passes where user_id = p_user and day = p_day), 0),
    'active', (select id from matches where mode = 'daily' and owner = p_user and day = p_day and not done order by attempt desc limit 1),
    'best', (select max(score) from scores where user_id = p_user and day = p_day));
$$;

create function g_daily_extra(p_user uuid, p_day date, p_max int) returns boolean language plpgsql set search_path = public as $$
begin
  insert into daily_passes values (p_user, p_day, 0) on conflict do nothing;
  update daily_passes set extra = extra + 1 where user_id = p_user and day = p_day and extra < p_max;
  return found;
end $$;

-- 'day' = best score of the day. 'season' = sum of daily bests in the calendar month.
create function g_leaderboard(p_user uuid, p_kind text, p_day date) returns jsonb language sql stable set search_path = public as $$
  with best as (
    select user_id, day, max(score) as score from scores
    where case when p_kind = 'season' then day >= date_trunc('month', p_day) and day < date_trunc('month', p_day) + interval '1 month' else day = p_day end
    group by user_id, day
  ), total as (select user_id, sum(score)::int as score from best group by user_id),
  ranked as (select t.user_id, f.name, f.mask, t.score, rank() over (order by t.score desc)::int as place
             from total t join profiles f using (user_id)),
  top as (select * from ranked order by place, name limit 50)
  select jsonb_build_object(
    'top', coalesce((select jsonb_agg(jsonb_build_object('place', place, 'name', name, 'mask', mask, 'score', score, 'you', user_id = p_user) order by place, name) from top), '[]'::jsonb),
    'you', (select jsonb_build_object('place', place, 'score', score) from ranked where user_id = p_user));
$$;

-- Postgres lets everyone call new functions unless told otherwise.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'g\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
grant all on app_config, profiles, rooms, room_players, matches, daily_passes, scores, player_feed to service_role;
