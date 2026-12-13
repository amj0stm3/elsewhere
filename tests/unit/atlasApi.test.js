import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { atlasFromResponse, createAtlasApi } from '../../src/atlasApi.js';
import { atlasStats, emptyAtlas } from '../../src/model.js';

const first = '00000000-0000-4000-8000-000000000001';
const second = '00000000-0000-4000-8000-000000000002';
const city = {
  city_id: 'geonames:1', country_code: 'RU', name: 'Oryol', name_ru: 'Орёл', name_en: 'Oryol',
  lat: 52.96, lng: 36.06, region: 'Орловская область', aliases: ['Орёл'], visited: true,
  note: 'Заметка', revision: first,
  places: [{ id: second, name: 'Музей', comment: 'Сохранить адрес' }, { id: first, name: 'Парк', comment: '' }],
};

const snapshot = (city_records = [], country_marks = []) => ({ city_records, country_marks });

describe('Преобразование снимка Supabase', () => {
  it('преобразует пустой снимок в пустой атлас', () => {
    expect(atlasFromResponse(snapshot())).toEqual(emptyAtlas());
  });

  it('сохраняет порядок мест, снимок каталожного города, свои города и ревизии отрицательных отметок', () => {
    const customId = 'custom:' + first;
    const atlas = atlasFromResponse(snapshot([
      city,
      { ...city, city_id: customId, name_ru: null, name_en: null, lat: -90, lng: 180, visited: false },
    ], [
      { country_code: 'FR', visited: false, revision: first },
      { country_code: 'JP', visited: true, revision: second },
    ]));

    expect(atlas.records['geonames:1']).toEqual({
      city: { id: 'geonames:1', country: 'RU', name: 'Oryol', nameRu: 'Орёл', nameEn: 'Oryol',
        lat: 52.96, lng: 36.06, region: 'Орловская область', aliases: ['Орёл'] },
      visited: true, note: 'Заметка', revision: first, places: city.places,
    });
    expect(atlas.customCities).toEqual({ [customId]: atlas.records[customId].city });
    expect(atlas.countries).toEqual({ FR: false, JP: true });
    expect(atlas.countryRevisions).toEqual({ FR: first, JP: second });
    expect(atlasStats(atlas)).toMatchObject({ countries: ['JP', 'RU'], cityCount: 1, russiaCount: 1 });
  });

  it.each([
    ['нет снимка', null],
    ['нет массива городов', { country_marks: [] }],
    ['неверный ID', snapshot([{ ...city, city_id: 'wrong' }])],
    ['координата вне диапазона', snapshot([{ ...city, lng: 181 }])],
    ['комментарий другого типа', snapshot([{ ...city, places: [{ id: first, name: 'Парк', comment: 42 }] }])],
    ['повтор города', snapshot([city, city])],
    ['потеря ревизии', snapshot([], [{ country_code: 'RU', visited: false }])],
  ])('отклоняет ответ целиком: %s', (_case, data) => {
    expect(() => atlasFromResponse(data)).toThrow('atlas_invalid_response');
  });
});

it('отправляет RPC с токеном аккаунта, даже если SDK уже получил другой токен', async () => {
  const calls = [];
  const client = createClient('https://elsewhere.example.test', 'sb_publishable_test-fixture', {
    accessToken: async () => 'current-sdk-token',
    global: {
      fetch: async (url, init) => {
        calls.push({ url: String(url), authorization: new Headers(init.headers).get('authorization') });
        return Response.json(snapshot());
      },
    },
  });
  const api = createAtlasApi(client, () => 'workspace-token');
  await expect(api.load(new AbortController().signal)).resolves.toEqual(emptyAtlas());
  expect(calls).toEqual([{
    url: 'https://elsewhere.example.test/rest/v1/rpc/atlas_load',
    authorization: 'Bearer workspace-token',
  }]);
});
