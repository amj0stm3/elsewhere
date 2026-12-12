begin;
set local search_path = pg_catalog, pg_temp;

-- Keep schema ownership and the role executing atlas queries separate.
create role elsewhere_atlas_rpc
  nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant elsewhere_atlas_rpc to current_user;

create schema elsewhere_private;
revoke all on schema elsewhere_private from public, anon, authenticated, service_role;
grant usage on schema public, elsewhere_private to elsewhere_atlas_rpc;

-- PostgREST supplies these settings from the verified JWT. This role needs no Auth schema privileges.
create function elsewhere_private.request_user_id()
returns uuid
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid;
$$;

revoke all on function elsewhere_private.request_user_id() from public, anon, authenticated, service_role;
grant execute on function elsewhere_private.request_user_id() to elsewhere_atlas_rpc;

create table public.atlas_city_records (
  user_id uuid not null references auth.users (id) on delete cascade,
  city_id text not null,
  country_code text not null,
  name text not null,
  name_ru text,
  name_en text,
  region text not null default '',
  aliases text[] not null default '{}',
  lat double precision not null,
  lng double precision not null,
  visited boolean not null default false,
  note text not null default '',
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id, city_id),
  constraint atlas_city_id_format check (
    city_id collate "C" ~ '^(geonames:[1-9][0-9]*|custom:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$'
  ),
  constraint atlas_city_country_format check (country_code collate "C" ~ '^[A-Z]{2,3}$'),
  constraint atlas_city_name_nonblank check (name !~ '^[[:space:]]*$'),
  constraint atlas_city_aliases_valid check (
    case when coalesce(array_ndims(aliases), 1) = 1 then array_position(aliases, null) is null else false end
  ),
  constraint atlas_city_latitude check (lat between -90 and 90),
  constraint atlas_city_longitude check (lng between -180 and 180)
);

create table public.atlas_places (
  user_id uuid not null references auth.users (id) on delete cascade,
  city_id text not null,
  place_id uuid not null,
  position integer not null check (position >= 0),
  name text not null check (name !~ '^[[:space:]]*$'),
  comment text not null default '',
  primary key (user_id, city_id, place_id),
  unique (user_id, city_id, position),
  foreign key (user_id, city_id)
    references public.atlas_city_records (user_id, city_id) on delete cascade
);

create table public.atlas_country_marks (
  user_id uuid not null references auth.users (id) on delete cascade,
  country_code text not null check (country_code collate "C" ~ '^[A-Z]{2,3}$'),
  visited boolean not null,
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id, country_code)
);

create table elsewhere_private.atlas_mutations (
  user_id uuid not null references auth.users (id) on delete cascade,
  operation_id uuid not null,
  request_hash bytea not null check (octet_length(request_hash) = 32),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id, operation_id)
);

-- The primary and unique indexes cover owner lookups, foreign keys and place ordering.
alter table public.atlas_city_records enable row level security;
alter table public.atlas_places enable row level security;
alter table public.atlas_country_marks enable row level security;
alter table elsewhere_private.atlas_mutations enable row level security;
alter table public.atlas_city_records force row level security;
alter table public.atlas_places force row level security;
alter table public.atlas_country_marks force row level security;
alter table elsewhere_private.atlas_mutations force row level security;

revoke all on table public.atlas_city_records, public.atlas_places, public.atlas_country_marks,
  elsewhere_private.atlas_mutations from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.atlas_city_records to elsewhere_atlas_rpc;
grant select, insert, delete on public.atlas_places to elsewhere_atlas_rpc;
grant select, insert, update on public.atlas_country_marks to elsewhere_atlas_rpc;
grant select, insert on elsewhere_private.atlas_mutations to elsewhere_atlas_rpc;

create policy atlas_city_owner on public.atlas_city_records for all to elsewhere_atlas_rpc
  using (user_id = (select elsewhere_private.request_user_id()))
  with check (user_id = (select elsewhere_private.request_user_id()));
create policy atlas_place_owner on public.atlas_places for all to elsewhere_atlas_rpc
  using (user_id = (select elsewhere_private.request_user_id()))
  with check (user_id = (select elsewhere_private.request_user_id()));
create policy atlas_country_owner on public.atlas_country_marks for all to elsewhere_atlas_rpc
  using (user_id = (select elsewhere_private.request_user_id()))
  with check (user_id = (select elsewhere_private.request_user_id()));
create policy atlas_mutation_owner_select on elsewhere_private.atlas_mutations for select to elsewhere_atlas_rpc
  using (user_id = (select elsewhere_private.request_user_id()));
create policy atlas_mutation_owner_insert on elsewhere_private.atlas_mutations for insert to elsewhere_atlas_rpc
  with check (user_id = (select elsewhere_private.request_user_id()));

commit;
