import { describe, expect, it } from 'vitest';
import {
  constrainMapCenter, displayBounds, displayLongitude, displayWorld,
  geographicLongitude, overviewBounds, overviewPadding,
} from '../../src/mapCamera.js';

describe('Камера карты без повторов', () => {
  it.each([-180, -172.1, 0, 179.5, 180])('сохраняет географическую долготу %s при преобразовании координат', lng => {
    expect(geographicLongitude(displayLongitude(lng))).toBeCloseTo(lng === 180 ? -180 : lng, 8);
  });

  it('показывает Чукотку с обеих сторон 180-го меридиана в одном обзоре России', () => {
    const [[west], [east]] = overviewBounds('russia');
    const before = displayLongitude(179.32);
    const after = displayLongitude(-172.49);
    expect(before).toBeGreaterThan(west);
    expect(after).toBeLessThan(east);
    expect(after - before).toBeCloseTo(8.19);
  });

  it('передаёт в MapLibre кольца без разрыва и сохраняет исходные геоданные', () => {
    const ring = [[-180, 65], [-172.49, 64.43], [-180, 65]];
    const world = { features: [{ properties: { code: 'RU' }, geometry: { type: 'Polygon', coordinates: [ring] } }] };
    const [feature] = displayWorld(world).features;
    expect(feature.geometry.coordinates[0][1][0]).toBeCloseTo(-183.89);
    expect(feature.properties.code).toBe('RU');
    expect(world.features[0].geometry.coordinates[0]).toEqual(ring);
  });

  it('вписывает обе стороны страны у края отображаемого мира', () => {
    expect(displayBounds([[-170, 52], [-167, 57]])).toEqual([[-180, 52], [180, 57]]);
  });

  it.each([[1920, 700, 25], [1302, 540, 24], [358, 506, 16]])(
    'выбирает поля для контейнера %s × %s', (width, height, padding) => {
      expect(overviewPadding(width, height)).toBe(padding);
    },
  );

  it('центрирует один мир в широком окне, сохраняя запрошенный масштаб', () => {
    expect(constrainMapCenter({ lng: 140, lat: 10 }, 0, 1920)).toEqual([0, 10]);
  });

  it('останавливает движение у обоих краёв при приближении', () => {
    const [west] = constrainMapCenter({ lng: -900, lat: 55 }, 2, 512);
    const [east] = constrainMapCenter({ lng: 900, lat: 55 }, 2, 512);
    expect(west).toBeGreaterThan(-180);
    expect(west).toBeCloseTo(-180);
    expect(east).toBeLessThan(180);
    expect(east).toBeCloseTo(180);
  });
});
