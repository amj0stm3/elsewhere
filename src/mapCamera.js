import { mapLatitude } from './coordinates';

// Place the edge of the displayed world in the Bering Sea, east of Chukotka.
const longitudeOffset = 11.4;
const tileSize = 512;

const wrapLongitude = lng => ((lng + 180) % 360 + 360) % 360 - 180;
export const displayLongitude = lng => wrapLongitude(lng - longitudeOffset);
export const geographicLongitude = lng => wrapLongitude(lng + longitudeOffset);

export function displayWorld(world) {
  function shift(coordinates) {
    // Shift entire rings. MapLibre's GeoJSON worker clips and wraps them at the new edge.
    if (typeof coordinates[0] === 'number') return [coordinates[0] - longitudeOffset, ...coordinates.slice(1)];
    return coordinates.map(shift);
  }
  return {
    ...world,
    features: world.features.map(feature => ({
      ...feature,
      geometry: { ...feature.geometry, coordinates: shift(feature.geometry.coordinates) },
    })),
  };
}

export function displayBounds([[west, south], [east, north]]) {
  const left = displayLongitude(west);
  const right = left + east - west;
  // A country with land on both sides of the displayed edge needs the full width.
  return right <= 180 ? [[left, south], [right, north]] : [[-180, south], [180, north]];
}

export function overviewBounds(mode) {
  return mode === 'russia' ? displayBounds([[19, 41], [191, 82]]) : [[-180, -80], [180, 84]];
}

export function overviewPadding(width, height) {
  return Math.min(25, Math.round(Math.min(width, height) * 0.045));
}

export function constrainMapCenter({ lng, lat }, zoom, width) {
  // Keep the full world centered when it fits. At higher zoom, allow the camera
  // to center on coastal features while keeping the center inside the displayed world.
  const limit = 180 - 1e-8;
  const longitude = width >= tileSize * 2 ** zoom ? 0 : Math.max(-limit, Math.min(limit, lng));
  return [longitude, mapLatitude(lat)];
}
