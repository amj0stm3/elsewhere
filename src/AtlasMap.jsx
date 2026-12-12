import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { mapLatitude } from './coordinates';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

// MapLibre's own rendering worker is bundled locally by Vite (no search worker).
maplibregl.setWorkerUrl(mapWorkerUrl);

const haloRadius = ['case', ['get', 'visited'], ['case', ['get', 'selected'], 10, 8.5], ['get', 'selected'], 9, 5.5];
const haloOpacity = ['case', ['get', 'visited'], ['case', ['get', 'selected'], 0.32, 0.24], ['get', 'selected'], 0.25, 0];

function paintHalo(map, id = null, strength = 0) {
  if (!map.getLayer('city-halo')) return;
  const target = ['all', ['get', 'visited'], ['==', ['get', 'id'], id || '']];
  map.setPaintProperty('city-halo', 'circle-radius', strength ? ['case', target, ['+', haloRadius, strength * 10], haloRadius] : haloRadius);
  map.setPaintProperty('city-halo', 'circle-opacity', strength ? ['case', target, ['+', haloOpacity, strength * 0.18], haloOpacity] : haloOpacity);
}

export default function AtlasMap({ visitPulse, world, mode, points, countries, selected, adding, addingCountryBounds, coordinateFocus, onCity, onCountry, onPoint }) {
  const lastPulse = useRef(null);
  const container = useRef(null), mapRef = useRef(null), callbacks = useRef({});
  const [mapError, setMapError] = useState(''), [attempt, setAttempt] = useState(0), [ready, setReady] = useState(0);
  callbacks.current = { onCity, onCountry, onPoint, adding };
  useEffect(() => {
    let map;
    setMapError('');
    try {
      map = new maplibregl.Map({ container: container.current, center: [25, 25], zoom: 1.5, minZoom: -1, maxZoom: 10, attributionControl: false, renderWorldCopies: true,
        locale: { 'NavigationControl.ZoomIn': 'Приблизить', 'NavigationControl.ZoomOut': 'Отдалить', 'AttributionControl.ToggleAttribution': 'Источники карты', 'Map.Title': 'Карта путешествий' },
        style: { version: 8, sources: {}, layers: [{ id: 'ocean', type: 'background', paint: { 'background-color': '#0B0B0B', 'background-opacity': 0 } }] } });
      mapRef.current = map;
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
      map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '<a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener">Natural Earth</a> · <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames CC BY 4.0</a>' }), 'bottom-left');
      map.on('load', () => {
        map.addSource('countries', { type: 'geojson', data: world });
        map.addLayer({ id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': '#292825', 'fill-opacity': 1 } });
        map.addLayer({ id: 'borders', type: 'line', source: 'countries', paint: { 'line-color': '#8A8173', 'line-width': 0.7 } });
        map.addSource('cities', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({ id: 'city-halo', type: 'circle', source: 'cities', paint: { 'circle-radius': haloRadius, 'circle-color': ['case', ['get', 'visited'], '#FF3C3C', '#F3F0EA'], 'circle-opacity': haloOpacity, 'circle-blur': ['case', ['get', 'visited'], 0.65, 0], 'circle-radius-transition': { duration: 0 }, 'circle-opacity-transition': { duration: 0 } } });
        map.addLayer({ id: 'city-points', type: 'circle', source: 'cities', paint: { 'circle-radius': ['case', ['get', 'selected'], 6, 4], 'circle-color': ['case', ['get', 'visited'], '#FF3C3C', '#111111'], 'circle-stroke-color': '#F3F0EA', 'circle-stroke-width': 1.5 } });
        setReady(n => n + 1);
      });
      map.on('click', e => {
        const cb = callbacks.current;
        if (cb.adding) { cb.onPoint({ lng: ((e.lngLat.lng + 180) % 360 + 360) % 360 - 180, lat: e.lngLat.lat }); return; }
        if (!map.getLayer('city-points')) return;
        const box = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
        const city = map.queryRenderedFeatures(box, { layers: ['city-points'] })[0];
        if (city) { cb.onCity(city.properties.id); return; }
        const country = map.queryRenderedFeatures(e.point, { layers: ['land'] })[0];
        if (country) cb.onCountry(country.properties.code);
      });
      map.on('mousemove', e => {
        if (!map.getLayer('land')) return;
        map.getCanvas().style.cursor = callbacks.current.adding ? 'crosshair' : map.queryRenderedFeatures(e.point, { layers: ['land', 'city-points'] }).length ? 'pointer' : '';
      });
      map.on('error', e => { if (!map.isStyleLoaded()) setMapError('Карта не загрузилась. Попробуйте повторить.'); console.error('MapLibre:', e.error?.message); });
    } catch { setMapError('Не удалось открыть интерактивную карту. Проверьте, включён ли WebGL в браузере.'); }
    const observer = new ResizeObserver(() => map?.resize());
    if (container.current) observer.observe(container.current);
    return () => { observer.disconnect(); map?.remove(); mapRef.current = null; };
  }, [world, attempt]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map?.getSource('cities')) return;
    map.getSource('cities').setData({ type: 'FeatureCollection', features: points.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, mapLatitude(p.lat)] }, properties: { id: p.id, visited: p.visited, selected: p.id === selected?.id } })) });
    map.setPaintProperty('land', 'fill-color', ['case', ['in', ['get', 'code'], ['literal', countries]], '#7B7465', '#292825']);
  }, [points, countries, selected, ready]);
  useEffect(() => {
    const map = mapRef.current;
    if (!visitPulse || lastPulse.current === visitPulse || !map?.getLayer('city-halo')) return;
    lastPulse.current = visitPulse;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches || document.hidden) return;
    let frame = 0, start, previous = -Infinity, stopped = false;
    function stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      paintHalo(map);
    }
    function tick(now) {
      if (stopped) return;
      start ??= now;
      const progress = Math.min((now - start) / 680, 1);
      if (progress === 1) { stop(); return; }
      // Only two paint properties, at most 30 updates/s, for one short pulse.
      if (now - previous >= 1000 / 30) {
        paintHalo(map, visitPulse.id, Math.sin(Math.PI * progress));
        previous = now;
      }
      frame = requestAnimationFrame(tick);
    }
    function onMotionChange() { if (motion.matches) stop(); }
    function onVisibilityChange() { if (document.hidden) stop(); }
    motion.addEventListener('change', onMotionChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    frame = requestAnimationFrame(tick);
    return () => {
      stop();
      motion.removeEventListener('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [visitPulse, ready]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (mode === 'russia') map.fitBounds([[19, 41], [191, 82]], { padding: 25, duration: 650 });
    else map.fitBounds([[-180, -80], [180, 84]], { padding: 25, duration: 650 });
  }, [mode, ready]);
  useEffect(() => {
    const map = mapRef.current;
    if (!adding || !addingCountryBounds || !map?.getSource('cities')) return;
    map.resize();
    map.fitBounds(addingCountryBounds, { padding: 25, maxZoom: 7, duration: 0 });
  }, [adding, addingCountryBounds, ready]);
  useEffect(() => {
    const map = mapRef.current;
    if (!adding || !coordinateFocus || !map?.getSource('cities')) return;
    const lng = mode === 'russia' && coordinateFocus.lng < 0 ? coordinateFocus.lng + 360 : coordinateFocus.lng;
    map.jumpTo({ center: [lng, mapLatitude(coordinateFocus.lat)], zoom: Math.max(map.getZoom(), 5) });
  }, [adding, coordinateFocus, ready]);
  useEffect(() => {
    if (selected && mapRef.current) mapRef.current.flyTo({ center: [mode === 'russia' && selected.lng < 0 ? selected.lng + 360 : selected.lng, mapLatitude(selected.lat)], zoom: 3, duration: 600 });
  }, [selected?.id, ready]);
  return <div className={'map-shell' + (adding ? ' choosing' : '')}>
    <div ref={container} className="map" role="region" aria-label="Интерактивная карта путешествий" />
    {mapError && <div className="map-error" role="alert">{mapError}<button onClick={() => setAttempt(n => n + 1)}>Повторить</button></div>}
  </div>;
}
