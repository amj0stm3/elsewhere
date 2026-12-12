export const STORAGE_KEY = 'elsewhere:v1';
export const emptyAtlas = () => ({ version: 1, countries: {}, customCities: {}, records: {} });
export const normalize = (value = '') => value.toLowerCase().replaceAll('ё', 'е').trim().replace(/\s+/g, ' ');
export const cityName = (city) => city.nameRu || city.name;
export function loadAtlas() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { atlas: emptyAtlas(), error: '' };
    const atlas = JSON.parse(raw);
    const object = v => v && typeof v === 'object' && !Array.isArray(v);
    if (atlas.version !== 1 || !object(atlas.countries) || !object(atlas.customCities) || !object(atlas.records)) throw new Error('format');
    for (const [id, record] of Object.entries(atlas.records)) {
      if (!object(record.city) || record.city.id !== id || typeof record.city.country !== 'string' || !Number.isFinite(record.city.lat) || !Number.isFinite(record.city.lng) || typeof record.note !== 'string' || typeof record.visited !== 'boolean' || !Array.isArray(record.places) || record.places.some(p => !p || typeof p.id !== 'string' || typeof p.name !== 'string' || typeof p.comment !== 'string')) throw new Error('record');
    }
    for (const city of Object.values(atlas.customCities)) if (!city || typeof city.id !== 'string' || typeof city.name !== 'string' || !Number.isFinite(city.lat) || !Number.isFinite(city.lng)) throw new Error('city');
    return { atlas, error: '' };
  } catch { return { atlas: emptyAtlas(), error: 'Не удалось прочитать сохранённый атлас. Данные не перезаписаны. Проверьте доступ к хранилищу и перезагрузите страницу.' }; }
}
// Cache only normalized names; search remains a linear local scan.
const nameCache = new WeakMap();
const compareNames = new Intl.Collator('ru').compare;
export function prepareCitySearch(city) {
  if (!nameCache.has(city)) nameCache.set(city, [...new Set([city.name, city.nameRu, city.nameEn, ...(city.aliases || [])].filter(Boolean).map(normalize))]);
  return nameCache.get(city);
}
export function searchCities(cities, query, mode) {
  const q = normalize(query);
  if (!q) return [];
  const matches = [];
  for (const city of cities) {
    if (mode === 'russia' && city.country !== 'RU') continue;
    const names = prepareCitySearch(city);
    const rank = names.some(n => n === q) ? 0 : names.some(n => n.startsWith(q)) ? 1 : names.some(n => n.includes(q)) ? 2 : 3;
    if (rank < 3) matches.push({ city, rank });
  }
  return matches.sort((a, b) => a.rank - b.rank || compareNames(cityName(a.city), cityName(b.city))).slice(0, 20).map(x => x.city);
}
export function distanceKm(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function duplicateCity(cities, candidate) {
  const name = normalize(candidate.name);
  return cities.find(c => c.country === candidate.country && [c.name, c.nameRu, c.nameEn, ...(c.aliases || [])].filter(Boolean).some(n => normalize(n) === name) && distanceKm(c, candidate) <= 5);
}
export function atlasStats(atlas) {
  const visited = Object.values(atlas.records).filter(r => r.visited);
  const countries = new Set(Object.keys(atlas.countries).filter(c => atlas.countries[c]));
  visited.forEach(r => countries.add(r.city.country));
  return { visited, countries: [...countries], cityCount: visited.length, russiaCount: visited.filter(r => r.city.country === 'RU').length };
}
