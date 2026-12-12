// Smallest longitude arc avoids cutting Russia and island countries at ±180°.
export function boundsForCountry(world, cities, code) {
  const positions = [];
  const collect = coordinates => {
    if (typeof coordinates[0] === 'number') positions.push(coordinates);
    else coordinates.forEach(collect);
  };
  world.features.filter(f => f.properties.code === code).forEach(f => collect(f.geometry.coordinates));
  if (!positions.length) cities.filter(c => c.country === code).forEach(c => positions.push([c.lng, c.lat]));
  if (!positions.length) return null;
  const longitudes = [...new Set(positions.map(([lng]) => ((lng % 360) + 360) % 360))].sort((a, b) => a - b);
  let gap = -1, gapIndex = 0;
  longitudes.forEach((lng, i) => {
    const next = i === longitudes.length - 1 ? longitudes[0] + 360 : longitudes[i + 1];
    if (next - lng > gap) { gap = next - lng; gapIndex = i; }
  });
  let west = longitudes[(gapIndex + 1) % longitudes.length], east = longitudes[gapIndex];
  if (east < west) east += 360;
  if (west > 180) { west -= 360; east -= 360; }
  let south = 85, north = -85;
  for (const [, lat] of positions) { south = Math.min(south, Math.max(-85, lat)); north = Math.max(north, Math.min(85, lat)); }
  return [[west, south], [east, north]];
}
