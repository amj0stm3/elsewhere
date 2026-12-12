-- Paste the UUIDs of two existing test accounts from Authentication > Users.
-- Run the entire script in one SQL Editor query after applying both migrations.
begin;
set local search_path = pg_catalog, pg_temp;

select set_config('elsewhere_test.account_a', 'PASTE_ACCOUNT_A_UUID', true);
select set_config('elsewhere_test.account_b', 'PASTE_ACCOUNT_B_UUID', true);

do $$
declare
  account_a uuid := current_setting('elsewhere_test.account_a')::uuid;
  account_b uuid := current_setting('elsewhere_test.account_b')::uuid;
  country_code_for_test text;
  relation_name text;
  api_role text;
  privilege_name text;
  routine regprocedure;
  rpc_role oid := 'elsewhere_atlas_rpc'::regrole;
  city_id_for_test text := 'custom:' || gen_random_uuid()::text;
begin
  if account_a = account_b or (
    select count(*) from auth.users where id in (account_a, account_b)
  ) <> 2 then
    raise exception 'Choose two different existing Supabase test accounts';
  end if;

  if exists (
    select from pg_roles where oid = rpc_role
      and (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
  ) then
    raise exception 'The atlas execution role has elevated privileges';
  end if;

  foreach relation_name in array array['public.atlas_city_records', 'public.atlas_places',
    'public.atlas_country_marks', 'elsewhere_private.atlas_mutations'] loop
    if not exists (
      select from pg_class where oid = relation_name::regclass
        and relrowsecurity and relforcerowsecurity and relowner <> rpc_role
    ) then
      raise exception 'Unsafe ownership or RLS configuration for %', relation_name;
    end if;
    foreach api_role in array array['anon', 'authenticated', 'authenticator', 'service_role'] loop
      if pg_has_role(api_role, rpc_role, 'MEMBER') then
        raise exception 'Role % can assume the atlas execution role', api_role;
      end if;
      foreach privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        if has_table_privilege(api_role, relation_name, privilege_name) then
          raise exception 'Unexpected % for % on %', privilege_name, api_role, relation_name;
        end if;
      end loop;
      foreach privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] loop
        if has_any_column_privilege(api_role, relation_name, privilege_name) then
          raise exception 'Unexpected column % for % on %', privilege_name, api_role, relation_name;
        end if;
      end loop;
    end loop;
  end loop;

  foreach routine in array array[
    'public.atlas_load()'::regprocedure,
    'public.atlas_save_city(uuid,uuid,jsonb,jsonb)'::regprocedure,
    'public.atlas_delete_city(uuid,uuid,text)'::regprocedure,
    'public.atlas_set_country_mark(uuid,uuid,text,boolean)'::regprocedure
  ] loop
    if not exists (
      select from pg_proc where oid = routine and prosecdef and proowner = rpc_role
        and 'search_path=pg_catalog, pg_temp' = any(proconfig)
    ) or has_function_privilege('anon', routine, 'EXECUTE')
      or has_function_privilege('service_role', routine, 'EXECUTE')
      or not has_function_privilege('authenticated', routine, 'EXECUTE') then
      raise exception 'Unsafe execution privileges for %', routine;
    end if;
  end loop;

  select code into country_code_for_test
  from unnest(array['KAS', 'SOL', 'CYN', 'RU', 'FR', 'JP']) as candidate(code)
  where not exists (
    select from public.atlas_country_marks as m
    where m.user_id in (account_a, account_b) and m.country_code = candidate.code
  )
  limit 1;
  if country_code_for_test is null then
    raise exception 'Choose test accounts with an unused country mark';
  end if;

  perform set_config('elsewhere_test.country', country_code_for_test, true);
  perform set_config('elsewhere_test.city', jsonb_build_object(
    'city_id', city_id_for_test, 'country_code', country_code_for_test, 'name', 'Тестовый город',
    'region', '', 'aliases', jsonb_build_array('Тестовый город'),
    'lat', 55.8, 'lng', 49.1, 'visited', true, 'note', 'Заметка A'
  )::text, true);
  perform set_config('elsewhere_test.places', jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'name', 'Первое место', 'comment', 'Комментарий A'),
    jsonb_build_object('id', gen_random_uuid(), 'name', 'Второе место', 'comment', '')
  )::text, true);
  perform set_config('elsewhere_test.save_id', gen_random_uuid()::text, true);
end;
$$;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
begin
  begin
    perform public.atlas_load();
    raise exception 'Anonymous atlas access succeeded';
  exception when insufficient_privilege then
    if sqlerrm = 'atlas_session_required' then raise; end if;
  end;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);

do $$
begin
  begin
    perform public.atlas_load();
    raise exception 'A missing subject was accepted';
  exception when insufficient_privilege then
    if sqlerrm <> 'atlas_session_required' then raise; end if;
  end;
end;
$$;

select set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', current_setting('elsewhere_test.account_a')
)::text, true);

do $$
declare
  city jsonb := current_setting('elsewhere_test.city')::jsonb;
  places jsonb := current_setting('elsewhere_test.places')::jsonb;
  save_id uuid := current_setting('elsewhere_test.save_id')::uuid;
  corrupt_id uuid := gen_random_uuid();
  country_code_for_test text := current_setting('elsewhere_test.country');
  result jsonb;
  revision_a uuid;
  country_revision uuid;
begin
  result := public.atlas_save_city(save_id, null, city, places);
  revision_a := (result #>> '{record,revision}')::uuid;
  if revision_a is null or result -> 'replayed' is distinct from 'false'::jsonb
    or result #> '{record,places}' is distinct from places then
    raise exception 'Account A did not receive the saved card and ordered places';
  end if;
  perform set_config('elsewhere_test.revision_a', revision_a::text, true);

  begin
    update public.atlas_city_records set note = 'Изменение в обход RPC'
    where city_id = city ->> 'city_id';
    raise exception 'Direct table mutation succeeded';
  exception when insufficient_privilege then null;
  end;

  result := public.atlas_save_city(save_id, null, city, places);
  if result -> 'replayed' is distinct from 'true'::jsonb
    or (result #>> '{record,revision}')::uuid is distinct from revision_a
    or result #> '{record,places}' is distinct from places then
    raise exception 'The replay changed the card or its places';
  end if;

  begin
    perform public.atlas_save_city(save_id, null, city || '{"note":"Другая заметка"}', places);
    raise exception 'One operation ID accepted two payloads';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'atlas_operation_mismatch' then raise; end if;
  end;

  begin
    perform public.atlas_save_city(gen_random_uuid(), gen_random_uuid(), city, places);
    raise exception 'A stale city revision was accepted';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'atlas_revision_conflict' then raise; end if;
  end;

  begin
    perform public.atlas_save_city(corrupt_id, revision_a, city || '{"note":"Частичная запись"}',
      jsonb_build_array(places -> 0, places -> 0));
    raise exception 'Duplicate place IDs were accepted';
  exception when unique_violation then null;
  end;

  select item into result from jsonb_array_elements(public.atlas_load() -> 'city_records') as items(item)
  where item ->> 'city_id' = city ->> 'city_id';
  if result ->> 'note' is distinct from 'Заметка A'
    or (result ->> 'revision')::uuid is distinct from revision_a
    or result -> 'places' is distinct from places then
    raise exception 'A failed place insert did not roll back the entire card';
  end if;

  result := public.atlas_save_city(corrupt_id, revision_a, city, places);
  revision_a := (result #>> '{record,revision}')::uuid;
  if revision_a is null or result -> 'replayed' is distinct from 'false'::jsonb then
    raise exception 'A failed transaction left an operation receipt';
  end if;
  perform set_config('elsewhere_test.revision_a', revision_a::text, true);

  result := public.atlas_set_country_mark(gen_random_uuid(), null, country_code_for_test, true);
  country_revision := (result #>> '{mark,revision}')::uuid;
  result := public.atlas_set_country_mark(gen_random_uuid(), country_revision, country_code_for_test, false);
  if country_revision is null or result #> '{mark,visited}' is distinct from 'false'::jsonb
    or (result #>> '{mark,revision}')::uuid is not distinct from country_revision then
    raise exception 'The country mark was not updated with a new revision';
  end if;
  perform set_config('elsewhere_test.country_revision_a', result #>> '{mark,revision}', true);

  begin
    perform public.atlas_set_country_mark(gen_random_uuid(), country_revision, country_code_for_test, true);
    raise exception 'A stale country revision was accepted';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'atlas_revision_conflict' then raise; end if;
  end;
end;
$$;

select set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', current_setting('elsewhere_test.account_b')
)::text, true);

do $$
declare
  city jsonb := current_setting('elsewhere_test.city')::jsonb;
  revision_a uuid := current_setting('elsewhere_test.revision_a')::uuid;
  mark_revision_a uuid := current_setting('elsewhere_test.country_revision_a')::uuid;
  country_code_for_test text := current_setting('elsewhere_test.country');
  snapshot jsonb := public.atlas_load();
  result jsonb;
begin
  if exists (
    select from jsonb_array_elements(snapshot -> 'city_records') item
    where item ->> 'city_id' = city ->> 'city_id'
  ) or exists (
    select from jsonb_array_elements(snapshot -> 'country_marks') item
    where item ->> 'country_code' = country_code_for_test
  ) then
    raise exception 'Account B can see account A data';
  end if;

  begin
    perform public.atlas_save_city(gen_random_uuid(), revision_a, city, '[]'::jsonb);
    raise exception 'Account B edited account A city';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'atlas_revision_conflict' then raise; end if;
  end;
  begin
    perform public.atlas_delete_city(gen_random_uuid(), revision_a, city ->> 'city_id');
    raise exception 'Account B deleted account A city';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'atlas_revision_conflict' then raise; end if;
  end;
  begin
    perform public.atlas_set_country_mark(gen_random_uuid(), mark_revision_a, country_code_for_test, true);
    raise exception 'Account B edited account A country mark';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'atlas_revision_conflict' then raise; end if;
  end;

  result := public.atlas_save_city(current_setting('elsewhere_test.save_id')::uuid, null,
    city || '{"note":"Заметка B"}', '[]'::jsonb);
  if result -> 'replayed' is distinct from 'false'::jsonb
    or result #>> '{record,note}' is distinct from 'Заметка B'
    or result #> '{record,places}' is distinct from '[]'::jsonb then
    raise exception 'Account B could not use the same city and operation IDs independently';
  end if;
  perform public.atlas_set_country_mark(gen_random_uuid(), null, country_code_for_test, true);
end;
$$;

reset role;
set local role elsewhere_atlas_rpc;

do $$
declare
  owner_a uuid := current_setting('elsewhere_test.account_a')::uuid;
  city_id_for_test text := current_setting('elsewhere_test.city')::jsonb ->> 'city_id';
begin
  if exists (select from public.atlas_city_records where user_id = owner_a and city_id = city_id_for_test)
    or exists (select from public.atlas_places where user_id = owner_a and city_id = city_id_for_test)
    or exists (select from public.atlas_country_marks where user_id = owner_a)
    or exists (select from elsewhere_private.atlas_mutations where user_id = owner_a) then
    raise exception 'RLS did not hide account A rows from the RPC role with account B claims';
  end if;

  begin
    insert into public.atlas_places (user_id, city_id, place_id, position, name)
    values (owner_a, city_id_for_test, gen_random_uuid(), 10, 'Чужое место');
    raise exception 'RLS accepted a forged owner for a place';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', current_setting('elsewhere_test.account_a')
)::text, true);

do $$
declare
  city jsonb := current_setting('elsewhere_test.city')::jsonb;
  city_id_for_test text := city ->> 'city_id';
  places jsonb := current_setting('elsewhere_test.places')::jsonb;
  revision_a uuid := current_setting('elsewhere_test.revision_a')::uuid;
  delete_id uuid := gen_random_uuid();
  saved jsonb;
  result jsonb;
begin
  select item into saved from jsonb_array_elements(public.atlas_load() -> 'city_records') as items(item)
  where item ->> 'city_id' = city_id_for_test;
  if saved ->> 'note' is distinct from 'Заметка A' or saved -> 'places' is distinct from places
    or (saved ->> 'revision')::uuid is distinct from revision_a then
    raise exception 'Account B actions changed account A card';
  end if;

  result := public.atlas_delete_city(delete_id, revision_a, city_id_for_test);
  if result -> 'record' is distinct from 'null'::jsonb then
    raise exception 'The deleted card is still present';
  end if;
  result := public.atlas_delete_city(delete_id, revision_a, city_id_for_test);
  if result -> 'replayed' is distinct from 'true'::jsonb then
    raise exception 'The delete retry did not reuse the original operation';
  end if;
  result := public.atlas_save_city(current_setting('elsewhere_test.save_id')::uuid, null, city, places);
  if result -> 'replayed' is distinct from 'true'::jsonb
    or result -> 'record' is distinct from 'null'::jsonb then
    raise exception 'A delayed save retry recreated a deleted card';
  end if;
end;
$$;

reset role;
do $$
begin
  if exists (
    select from public.atlas_places
    where user_id = current_setting('elsewhere_test.account_a')::uuid
      and city_id = current_setting('elsewhere_test.city')::jsonb ->> 'city_id'
  ) then
    raise exception 'Deleting the card left orphaned places';
  end if;
end;
$$;

select 'Atlas access and mutation checks passed' as result;
rollback;
