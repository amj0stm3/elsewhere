import { emptyAtlas } from './model';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const cityId = /^(?:geonames:[1-9][0-9]*|custom:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const countryCode = /^[A-Z]{2,3}$/;
const isString = value => typeof value === 'string';
const isId = (value, pattern) => isString(value) && pattern.test(value);
const inRange = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;

function requirePayload(valid) {
  if (!valid) throw new Error('atlas_invalid_response');
}

function readRecord(row) {
  requirePayload(row && isId(row.city_id, cityId) && isId(row.country_code, countryCode)
    && isId(row.revision, uuid) && isString(row.name) && isString(row.region)
    && (row.name_ru === null || isString(row.name_ru))
    && (row.name_en === null || isString(row.name_en))
    && inRange(row.lat, 90) && inRange(row.lng, 180)
    && Array.isArray(row.aliases) && row.aliases.every(isString)
    && typeof row.visited === 'boolean' && isString(row.note)
    && Array.isArray(row.places));
  const places = row.places.map(place => {
    requirePayload(place && isId(place.id, uuid) && isString(place.name) && isString(place.comment));
    return { id: place.id, name: place.name, comment: place.comment };
  });
  const city = {
    id: row.city_id, country: row.country_code, name: row.name,
    nameRu: row.name_ru ?? undefined, nameEn: row.name_en ?? undefined,
    region: row.region, aliases: row.aliases, lat: row.lat, lng: row.lng,
  };
  return { city, visited: row.visited, note: row.note, places, revision: row.revision };
}

function readMark(row) {
  requirePayload(row && isId(row.country_code, countryCode) && isId(row.revision, uuid)
    && typeof row.visited === 'boolean');
  return { code: row.country_code, visited: row.visited, revision: row.revision };
}

export function atlasFromResponse(data) {
  requirePayload(Array.isArray(data?.city_records) && Array.isArray(data?.country_marks));
  const atlas = emptyAtlas();
  for (const row of data.city_records) {
    const record = readRecord(row);
    const { id } = record.city;
    requirePayload(!Object.hasOwn(atlas.records, id));
    atlas.records[id] = record;
    if (id.startsWith('custom:')) atlas.customCities[id] = record.city;
  }
  for (const row of data.country_marks) {
    const mark = readMark(row);
    requirePayload(!Object.hasOwn(atlas.countries, mark.code));
    atlas.countries[mark.code] = mark.visited;
    atlas.countryRevisions[mark.code] = mark.revision;
  }
  return atlas;
}

export function createAtlasApi(client, getAccessToken) {
  async function rpc(name, args, signal) {
    const token = getAccessToken();
    if (!token || signal.aborted) throw new Error('atlas_session_required');
    const { data, error, status } = await client.rpc(name, args)
      .setHeader('Authorization', 'Bearer ' + token)
      .abortSignal(signal);
    if (error) throw Object.assign(new Error(error.message), { code: error.code, status });
    return data;
  }

  return {
    async load(signal) {
      return atlasFromResponse(await rpc('atlas_load', {}, signal));
    },
    async mutate(operation, signal) {
      const { id, revision, target, type } = operation;
      const args = { p_operation_id: id, p_expected_revision: revision };
      if (type === 'mark') {
        const result = await rpc('atlas_set_country_mark', {
          ...args, p_country_code: target, p_visited: operation.visited,
        }, signal);
        const mark = readMark(result?.mark);
        requirePayload(typeof result.replayed === 'boolean' && mark.code === target);
        return { mark, replayed: result.replayed };
      }

      let result;
      if (type === 'save') {
        const { city, visited, note, places } = operation.record;
        result = await rpc('atlas_save_city', {
          ...args,
          p_city: {
            city_id: city.id, country_code: city.country, name: city.name,
            name_ru: city.nameRu || null, name_en: city.nameEn || null,
            region: city.region || '', aliases: city.aliases || [], lat: city.lat, lng: city.lng,
            visited, note,
          },
          p_places: places,
        }, signal);
      } else {
        result = await rpc('atlas_delete_city', { ...args, p_city_id: target }, signal);
      }
      requirePayload(typeof result?.replayed === 'boolean');
      if (result.record === null) {
        requirePayload(type === 'delete' || result.replayed);
        return { record: null, replayed: result.replayed };
      }
      requirePayload(type === 'save' || result.replayed);
      const record = readRecord(result.record);
      requirePayload(record.city.id === target);
      return { record, replayed: result.replayed };
    },
  };
}

export function applyAtlasMutation(atlas, target, result) {
  if (result.mark) {
    const { code, visited, revision } = result.mark;
    return {
      ...atlas,
      countries: { ...atlas.countries, [code]: visited },
      countryRevisions: { ...atlas.countryRevisions, [code]: revision },
    };
  }
  const records = { ...atlas.records };
  const customCities = { ...atlas.customCities };
  if (result.record) {
    records[target] = result.record;
    if (target.startsWith('custom:')) customCities[target] = result.record.city;
  } else {
    delete records[target];
    delete customCities[target];
  }
  return { ...atlas, records, customCities };
}
