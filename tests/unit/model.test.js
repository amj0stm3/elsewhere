import { describe, expect, it, vi } from 'vitest';
import {
  atlasStats,
  distanceKm,
  duplicateCity,
  loadAtlas,
  normalize,
  prepareCitySearch,
  searchCities,
} from '../../src/model.js';

describe('R1 — поиск и нормализация названий', () => {
  it('нормализует регистр, е/ё и пробельные символы', () => {
    expect(normalize('  СЁВЕРНЫЙ\t  ПОСЁЛОК\n')).toBe('северный поселок');
  });

  it('готовит основное, русское и английское имена и убирает повторяющиеся алиасы', () => {
    const city = {
      name: 'Kazan',
      nameRu: 'Казань',
      nameEn: 'Kazan’',
      aliases: [' KAZAN ', '  Казань ', 'City of Kazan'],
    };

    expect([...prepareCitySearch(city)].sort()).toEqual(['city of kazan', 'kazan', 'kazan’', 'казань']);
  });

  it.each([' КаЗаНь ', 'Kazan', 'Kazan’'])('возвращает один и тот же ID для запроса %j', (query) => {
    const city = { id: 'geonames:551487', name: 'Kazan', nameRu: 'Казань', nameEn: 'Kazan’' };
    const otherCity = { id: 'geonames:1', name: 'Другой город' };

    expect(searchCities([otherCity, city], query, 'world').map(result => result.id)).toEqual(['geonames:551487']);
  });

  it.each([
    ['ОРЕЛ', 'Орёл'],
    ['  СТАРЫЙ\t ОРЕЛ ', 'Старый Орёл'],
  ])('находит город по нормализованному алиасу %j', (query, alias) => {
    const city = { id: 'geonames:1', name: 'Тестовый город', aliases: [alias] };

    expect(searchCities([city], query, 'world')).toEqual([city]);
  });
});

describe('R2 — запросы без совпадений', () => {
  it.each(['', '   ', 'Несуществующий город'])('возвращает пустую выдачу для %j', (query) => {
    const city = { id: 'geonames:1', name: 'Тестовый город' };

    expect(searchCities([city], query, 'world')).toEqual([]);
  });
});

describe('R5 — расстояние и дубликаты городов', () => {
  const equatorialCity = {
    id: 'geonames:1', name: 'Test City', country: 'RU', lat: 0, lng: 0, aliases: ['Старый Орёл'],
  };
  // Along a meridian, the central angle is the distance divided by the spherical Earth radius.
  const latitudeAtDistance = km => (km / 6371) * (180 / Math.PI);

  it.each([
    [4.9, equatorialCity],
    [5, equatorialCity],
    [5.1, undefined],
  ])('применяет включительный порог дубликата к нормализованному алиасу на расстоянии %s км', (km, expected) => {
    const candidate = { name: '  СТАРЫЙ  ОРЕЛ ', country: 'RU', lat: latitudeAtDistance(km), lng: 0 };

    expect(distanceKm(equatorialCity, candidate)).toBeCloseTo(km, 8);
    expect(duplicateCity([equatorialCity], candidate)).toBe(expected);
  });

  it.each([
    ['страны', 'Test City', 'FR'],
    ['имени', 'Another City', 'RU'],
  ])('не считает совпадающие точки дубликатами при различии %s', (_field, name, country) => {
    const candidate = { name, country, lat: 0, lng: 0 };

    expect(distanceKm(equatorialCity, candidate)).toBe(0);
    expect(duplicateCity([equatorialCity], candidate)).toBeUndefined();
  });

  it('вычисляет короткое расстояние и находит дубликат через линию перемены дат', () => {
    const city = { ...equatorialCity, lng: 179.99 };
    const candidate = { name: 'Test City', country: 'RU', lat: 0, lng: -179.99 };

    expect(distanceKm(city, candidate)).toBeCloseTo(2.224, 3);
    expect(duplicateCity([city], candidate)).toBe(city);
  });
});

function makeRecord(id, country, visited) {
  return {
    city: { id, name: `Тестовый город ${id}`, country, lat: 10, lng: 20 },
    visited,
    note: '',
    places: [],
  };
}

describe('R6 — статистика атласа', () => {
  it('считает посещённые города и объединяет страны посещений с явными отметками без дублей', () => {
    const russianCity = makeRecord('geonames:1', 'RU', true);
    const otherRussianCity = makeRecord('geonames:2', 'RU', true);
    const frenchCity = makeRecord('geonames:3', 'FR', true);
    const unvisitedCity = makeRecord('geonames:4', 'DE', false);
    const atlas = {
      version: 1,
      countries: { RU: true, JP: true, DE: false },
      customCities: {},
      records: Object.fromEntries(
        [russianCity, otherRussianCity, frenchCity, unvisitedCity].map(record => [record.city.id, record]),
      ),
    };

    const stats = atlasStats(atlas);

    expect(stats.cityCount).toBe(3);
    expect(stats.russiaCount).toBe(2);
    expect(stats.visited).toHaveLength(3);
    expect(stats.visited).toEqual(expect.arrayContaining([russianCity, otherRussianCity, frenchCity]));
    expect([...stats.countries].sort()).toEqual(['FR', 'JP', 'RU']);
  });

  it('возвращает нулевую статистику для пустого атласа', () => {
    const atlas = { version: 1, countries: {}, customCities: {}, records: {} };

    expect(atlasStats(atlas)).toEqual({ visited: [], countries: [], cityCount: 0, russiaCount: 0 });
  });
});

describe('L2 — безопасное чтение повреждённого или недоступного атласа', () => {
  const atlasKey = 'elsewhere:v1';

  function stubStorage(raw) {
    const values = new Map([[atlasKey, raw]]);
    const storage = {
      getItem: vi.fn(key => values.get(key) ?? null),
      setItem: vi.fn((key, value) => values.set(key, value)),
      removeItem: vi.fn(key => values.delete(key)),
      clear: vi.fn(() => values.clear()),
    };
    vi.stubGlobal('localStorage', storage);
    return { storage, values };
  }

  function expectSafeReadFailure(storage) {
    expect(loadAtlas()).toEqual({
      atlas: { version: 1, countries: {}, customCities: {}, records: {} },
      error: expect.stringMatching(/не удалось прочитать сохранённый атлас/i),
    });
    expect(storage.getItem).toHaveBeenCalledExactlyOnceWith(atlasKey);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.clear).not.toHaveBeenCalled();
  }

  const recordId = 'geonames:1';
  const atlas = { version: 1, countries: {}, customCities: {}, records: {} };
  const record = makeRecord(recordId, 'RU', true);

  it.each([
    ['повреждённый JSON', '{"version":'],
    ['неподдерживаемая версия', JSON.stringify({ ...atlas, version: 2 })],
    ['массив вместо объекта записей', JSON.stringify({ ...atlas, records: [] })],
    ['ID города отличается от ключа записи', JSON.stringify({ ...atlas, records: { 'geonames:2': record } })],
    ['комментарий места имеет неверный тип', JSON.stringify({
      ...atlas,
      records: { [recordId]: { ...record, places: [{ id: 'place-1', name: 'Музей', comment: 42 }] } },
    })],
  ])('возвращает ошибку и сохраняет исходную строку: %s', (_case, raw) => {
    const { storage, values } = stubStorage(raw);

    expectSafeReadFailure(storage);
    expect(values.get(atlasKey)).toBe(raw);
  });

  it('возвращает ошибку без мутаций хранилища при SecurityError на чтении', () => {
    const raw = JSON.stringify(atlas);
    const { storage, values } = stubStorage(raw);
    storage.getItem.mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError');
    });

    expectSafeReadFailure(storage);
    expect(values.get(atlasKey)).toBe(raw);
  });
});
