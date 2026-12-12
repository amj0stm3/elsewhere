begin;
set local search_path = pg_catalog, pg_temp;

create function elsewhere_private.require_user_id()
returns uuid
language plpgsql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := elsewhere_private.request_user_id();
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'atlas_session_required';
  end if;
  return v_user_id;
end;
$$;

create function elsewhere_private.claim_mutation(p_operation_id uuid, p_request jsonb)
returns boolean
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := elsewhere_private.require_user_id();
  v_hash bytea := sha256(convert_to(p_request::text, 'UTF8'));
  v_existing_hash bytea;
begin
  if p_operation_id is null then
    raise exception using errcode = '22023', message = 'atlas_operation_id_required';
  end if;

  insert into elsewhere_private.atlas_mutations (user_id, operation_id, request_hash)
  values (v_user_id, p_operation_id, v_hash)
  on conflict (user_id, operation_id) do nothing;
  if found then
    return true;
  end if;

  -- The unique key serializes requests with the same operation ID. Read the winner's receipt.
  select request_hash into v_existing_hash
  from elsewhere_private.atlas_mutations
  where user_id = v_user_id and operation_id = p_operation_id;

  if not found then
    raise exception using errcode = '40001', message = 'atlas_mutation_retry';
  end if;
  if v_existing_hash is distinct from v_hash then
    raise exception using errcode = 'PT409', message = 'atlas_operation_mismatch';
  end if;
  return false;
end;
$$;

create function elsewhere_private.city_payload(p_city public.atlas_city_records)
returns jsonb
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select (to_jsonb(p_city) - 'user_id') || jsonb_build_object('places', coalesce((
    select jsonb_agg(
      jsonb_build_object('id', p.place_id, 'name', p.name, 'comment', p.comment)
      order by p.position
    )
    from public.atlas_places as p
    where p.user_id = (p_city).user_id and p.city_id = (p_city).city_id
  ), '[]'::jsonb));
$$;

create function public.atlas_load()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := elsewhere_private.require_user_id();
begin
  return jsonb_build_object(
    'city_records', coalesce((
      select jsonb_agg(elsewhere_private.city_payload(c) order by c.city_id)
      from public.atlas_city_records as c where c.user_id = v_user_id
    ), '[]'::jsonb),
    'country_marks', coalesce((
      select jsonb_agg(to_jsonb(m) - 'user_id' order by m.country_code)
      from public.atlas_country_marks as m where m.user_id = v_user_id
    ), '[]'::jsonb)
  );
end;
$$;

-- p_city contains city_id, country_code, name, optional name_ru/name_en, region,
-- aliases, lat, lng, visited and note. p_places is an ordered array of {id, name, comment}.
-- A null expected revision means create only. Every edit must supply its current revision.
create function public.atlas_save_city(
  p_operation_id uuid, p_expected_revision uuid, p_city jsonb, p_places jsonb
)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := elsewhere_private.require_user_id();
  v_city_id text := p_city ->> 'city_id';
  v_new_operation boolean;
  v_city public.atlas_city_records;
begin
  if jsonb_typeof(p_city) is distinct from 'object'
    or jsonb_typeof(p_places) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'atlas_invalid_city_payload';
  end if;

  if p_city - array[
    'city_id', 'country_code', 'name', 'name_ru', 'name_en', 'region',
    'aliases', 'lat', 'lng', 'visited', 'note'
  ] <> '{}'::jsonb or exists (
    select 1
    from (values
      ('city_id', 'string'), ('country_code', 'string'), ('name', 'string'),
      ('region', 'string'), ('aliases', 'array'), ('lat', 'number'), ('lng', 'number'),
      ('visited', 'boolean'), ('note', 'string')
    ) as field(key, expected_type)
    where jsonb_typeof(p_city -> field.key) is distinct from field.expected_type
  ) or coalesce(jsonb_typeof(p_city -> 'name_ru'), 'null') not in ('null', 'string')
    or coalesce(jsonb_typeof(p_city -> 'name_en'), 'null') not in ('null', 'string') then
    raise exception using errcode = '22023', message = 'atlas_invalid_city_payload';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_city -> 'aliases') as alias(value)
    where jsonb_typeof(alias.value) <> 'string'
  ) or exists (
    select 1 from jsonb_array_elements(p_places) as place(value)
    where jsonb_typeof(place.value) is distinct from 'object'
      or jsonb_typeof(place.value -> 'id') is distinct from 'string'
      or jsonb_typeof(place.value -> 'name') is distinct from 'string'
      or jsonb_typeof(place.value -> 'comment') is distinct from 'string'
  ) then
    raise exception using errcode = '22023', message = 'atlas_invalid_place_or_alias_payload';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_places) as place(value)
    where place.value - array['id', 'name', 'comment'] <> '{}'::jsonb
  ) then
    raise exception using errcode = '22023', message = 'atlas_invalid_place_or_alias_payload';
  end if;

  v_new_operation := elsewhere_private.claim_mutation(p_operation_id, jsonb_build_array(
    'save_city', p_expected_revision, p_city, p_places
  ));
  if v_new_operation then
    select * into v_city from jsonb_populate_record(null::public.atlas_city_records, p_city);
    if p_expected_revision is null then
      insert into public.atlas_city_records (
        user_id, city_id, country_code, name, name_ru, name_en, region, aliases, lat, lng, visited, note
      ) values (
        v_user_id, v_city_id, v_city.country_code, v_city.name, v_city.name_ru, v_city.name_en,
        v_city.region, v_city.aliases, v_city.lat, v_city.lng, v_city.visited, v_city.note
      )
      on conflict (user_id, city_id) do nothing;
    else
      update public.atlas_city_records set
        country_code = v_city.country_code, name = v_city.name, name_ru = v_city.name_ru,
        name_en = v_city.name_en, region = v_city.region, aliases = v_city.aliases,
        lat = v_city.lat, lng = v_city.lng, visited = v_city.visited, note = v_city.note,
        revision = gen_random_uuid(), updated_at = statement_timestamp()
      where user_id = v_user_id and city_id = v_city_id and revision = p_expected_revision;
    end if;
    if not found then
      raise exception using errcode = 'PT409', message = 'atlas_revision_conflict';
    end if;

    delete from public.atlas_places where user_id = v_user_id and city_id = v_city_id;
    insert into public.atlas_places (user_id, city_id, place_id, position, name, comment)
    select v_user_id, v_city_id, (place.value ->> 'id')::uuid, (place.ordinality - 1)::integer,
      regexp_replace(place.value ->> 'name', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
      place.value ->> 'comment'
    from jsonb_array_elements(p_places) with ordinality as place(value, ordinality);
  end if;

  return jsonb_build_object('replayed', not v_new_operation, 'record', (
    select elsewhere_private.city_payload(c) from public.atlas_city_records as c
    where c.user_id = v_user_id and c.city_id = v_city_id
  ));
end;
$$;

create function public.atlas_delete_city(
  p_operation_id uuid, p_expected_revision uuid, p_city_id text
)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := elsewhere_private.require_user_id();
  v_new_operation boolean;
begin
  if p_expected_revision is null or p_city_id is null then
    raise exception using errcode = '22023', message = 'atlas_delete_target_required';
  end if;

  v_new_operation := elsewhere_private.claim_mutation(p_operation_id, jsonb_build_array(
    'delete_city', p_expected_revision, p_city_id
  ));
  if v_new_operation then
    delete from public.atlas_city_records
    where user_id = v_user_id and city_id = p_city_id and revision = p_expected_revision;
    if not found then
      raise exception using errcode = 'PT409', message = 'atlas_revision_conflict';
    end if;
  end if;

  return jsonb_build_object('replayed', not v_new_operation, 'record', (
    select elsewhere_private.city_payload(c) from public.atlas_city_records as c
    where c.user_id = v_user_id and c.city_id = p_city_id
  ));
end;
$$;

create function public.atlas_set_country_mark(
  p_operation_id uuid, p_expected_revision uuid, p_country_code text, p_visited boolean
)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := elsewhere_private.require_user_id();
  v_new_operation boolean;
begin
  if p_country_code is null or p_country_code collate "C" !~ '^[A-Z]{2,3}$' or p_visited is null then
    raise exception using errcode = '22023', message = 'atlas_invalid_country_mark';
  end if;

  v_new_operation := elsewhere_private.claim_mutation(p_operation_id, jsonb_build_array(
    'set_country_mark', p_expected_revision, p_country_code, p_visited
  ));
  if v_new_operation then
    if p_expected_revision is null then
      insert into public.atlas_country_marks (user_id, country_code, visited)
      values (v_user_id, p_country_code, p_visited)
      on conflict (user_id, country_code) do nothing;
    else
      update public.atlas_country_marks
      set visited = p_visited, revision = gen_random_uuid(), updated_at = statement_timestamp()
      where user_id = v_user_id and country_code = p_country_code and revision = p_expected_revision;
    end if;
    if not found then
      raise exception using errcode = 'PT409', message = 'atlas_revision_conflict';
    end if;
  end if;

  return jsonb_build_object('replayed', not v_new_operation, 'mark', (
    select to_jsonb(m) - 'user_id' from public.atlas_country_marks as m
    where m.user_id = v_user_id and m.country_code = p_country_code
  ));
end;
$$;

revoke all on function elsewhere_private.require_user_id(),
  elsewhere_private.claim_mutation(uuid, jsonb), elsewhere_private.city_payload(public.atlas_city_records)
  from public, anon, authenticated, service_role;
grant execute on function elsewhere_private.require_user_id(),
  elsewhere_private.claim_mutation(uuid, jsonb), elsewhere_private.city_payload(public.atlas_city_records)
  to elsewhere_atlas_rpc;

revoke all on function public.atlas_load(), public.atlas_save_city(uuid, uuid, jsonb, jsonb),
  public.atlas_delete_city(uuid, uuid, text), public.atlas_set_country_mark(uuid, uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.atlas_load(), public.atlas_save_city(uuid, uuid, jsonb, jsonb),
  public.atlas_delete_city(uuid, uuid, text), public.atlas_set_country_mark(uuid, uuid, text, boolean)
  to authenticated;

-- PostgreSQL requires CREATE on the containing schema when transferring ownership.
grant create on schema public to elsewhere_atlas_rpc;
alter function public.atlas_load() owner to elsewhere_atlas_rpc;
alter function public.atlas_save_city(uuid, uuid, jsonb, jsonb) owner to elsewhere_atlas_rpc;
alter function public.atlas_delete_city(uuid, uuid, text) owner to elsewhere_atlas_rpc;
alter function public.atlas_set_country_mark(uuid, uuid, text, boolean) owner to elsewhere_atlas_rpc;
revoke create on schema public from elsewhere_atlas_rpc;

notify pgrst, 'reload schema';
commit;
