import { describe, expect, it } from 'vitest';
import { parseCoordinatePair } from '../../src/coordinates.js';

describe('R4 — проверка координат', () => {
  it.each([
    ['запятая, точка, знаки и пробелы', ' −33,86 ', '+151.2', -33.86, 151.2],
    ['нулевые координаты', '0', '0', 0, 0],
    ['верхние границы', '90', '180', 90, 180],
    ['нижние границы', '−90', '−180', -90, -180],
  ])('возвращает числовую пару: %s', (_case, latitude, longitude, lat, lng) => {
    expect(parseCoordinatePair(latitude, longitude)).toEqual({ point: { lat, lng }, error: '' });
  });

  it('оставляет два пустых поля без точки и без ошибки', () => {
    expect(parseCoordinatePair(' ', '\t')).toEqual({ point: null, error: '' });
  });

  it.each([
    ['широта', '', '0'],
    ['долгота', '0', ' '],
  ])('просит заполнить оба поля, если отсутствует %s', (_field, latitude, longitude) => {
    expect(parseCoordinatePair(latitude, longitude)).toEqual({
      point: null,
      error: expect.stringMatching(/заполните оба поля/i),
    });
  });

  it.each([
    ['текст', 'abc', '49'],
    ['экспоненциальная запись', '55', '1e2'],
    ['бесконечность', 'Infinity', '49'],
    ['смешанные десятичные разделители', '55', '49,1.2'],
  ])('отклоняет неверный формат: %s', (_case, latitude, longitude) => {
    expect(parseCoordinatePair(latitude, longitude)).toEqual({
      point: null,
      error: expect.stringMatching(/десятичные числа/i),
    });
  });

  it.each([
    ['широты', '90.01', '0', /широта/i],
    ['широты', '-90.01', '0', /широта/i],
    ['долготы', '0', '180.01', /долгота/i],
    ['долготы', '0', '-180.01', /долгота/i],
  ])('отклоняет выход за пределы %s при вводе (%s, %s)', (_field, latitude, longitude, error) => {
    expect(parseCoordinatePair(latitude, longitude)).toEqual({
      point: null,
      error: expect.stringMatching(error),
    });
  });
});
