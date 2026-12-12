export const MERCATOR_LATITUDE_LIMIT = 85.05112878;
export const mapLatitude = lat => Math.max(-MERCATOR_LATITUDE_LIMIT, Math.min(MERCATOR_LATITUDE_LIMIT, lat));

export function parseCoordinatePair(latitude, longitude) {
  const latText = latitude.trim().replaceAll('−', '-');
  const lngText = longitude.trim().replaceAll('−', '-');
  if (!latText && !lngText) return { point: null, error: '' };
  if (!latText || !lngText) return { point: null, error: 'Заполните оба поля: широту и долготу, или нажмите на карту.' };
  const decimal = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
  if (!decimal.test(latText) || !decimal.test(lngText)) return { point: null, error: 'Введите десятичные числа с точкой или запятой, например 55,79 и 49,12. Можно использовать отрицательные значения.' };
  const lat = Number(latText.replace(',', '.')), lng = Number(lngText.replace(',', '.'));
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { point: null, error: 'Широта должна быть от −90 до 90.' };
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return { point: null, error: 'Долгота должна быть от −180 до 180.' };
  return { point: { lat, lng }, error: '' };
}
