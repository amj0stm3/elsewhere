import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AtlasMap from './AtlasMap';
import { emptyAtlas, cityName, searchCities, duplicateCity, atlasStats, prepareCitySearch } from './model';
import { useCloudAtlas } from './useCloudAtlas';
import { countryFlags } from './flags';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Checkbox } from '@/components/ui/checkbox';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Card } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { boundsForCountry } from './mapBounds';
import { parseCoordinatePair, MERCATOR_LATITUDE_LIMIT } from './coordinates';

const newRecord = city => ({ city, visited: false, note: '', places: [] });
const uid = () => crypto.randomUUID();
const empty = emptyAtlas();

function matchesDraft(record, submitted) {
  return record && record.visited === submitted.visited && record.note === submitted.note
    && record.places.length === submitted.places.length
    && record.places.every((place, index) => {
      const expected = submitted.places[index];
      return place.id === expected.id && place.name === expected.name && place.comment === expected.comment;
    });
}
function CountryFlag({ code }) {
  const [failed, setFailed] = useState(null);
  const file = Object.hasOwn(countryFlags, code) ? countryFlags[code] : null;
  if (!file || failed === file) return null;
  return <img className="country-flag" src={import.meta.env.BASE_URL + 'flags/' + file} alt="" aria-hidden="true" decoding="async" onError={() => setFailed(file)} />;
}
export default function AtlasWorkspace({ api, email, onSignOut, signingOut, logoutError }) {
  const cloud = useCloudAtlas(api);
  const atlas = cloud.atlas ?? empty;
  const locked = cloud.busy || !!cloud.problem?.retry || signingOut;
  const [data, setData] = useState(null), [loadError, setLoadError] = useState(''), [retry, setRetry] = useState(0);
  const [mode, setMode] = useState('world'), [query, setQuery] = useState(''), [searchOpen, setSearchOpen] = useState(false);
  const [panel, setPanel] = useState(null), [drafts, setDrafts] = useState({}), [notice, setNotice] = useState('');
  const activePanel = useRef(panel);
  useLayoutEffect(() => { activePanel.current = panel; }, [panel]);
  const [custom, setCustom] = useState({ name: '', country: 'RU', point: null }), [duplicate, setDuplicate] = useState(null), [customError, setCustomError] = useState('');
  const [draftCities, setDraftCities] = useState({});
  const [deleteCityId, setDeleteCityId] = useState(null);
  const [coordinateInput, setCoordinateInput] = useState({ latitude: '', longitude: '' });
  const [coordinateFocus, setCoordinateFocus] = useState(null);
  // Ephemeral visual feedback; never stored with the atlas.
  const [visitPulse, setVisitPulse] = useState(null);
  const coordinates = parseCoordinatePair(coordinateInput.latitude, coordinateInput.longitude);
  const searchRef = useRef(null);
  useEffect(() => {
    let cancelled = false;
    setLoadError('');
    const dataUrl = import.meta.env.BASE_URL + 'data/';
    Promise.all(['cities.json', 'countries.json', 'countries.geojson', 'manifest.json'].map(async name => {
      const response = await fetch(dataUrl + name);
      if (!response.ok) throw new Error(name);
      return response.json();
    })).then(([cities, countries, world, manifest]) => {
      if (!Array.isArray(cities) || !Array.isArray(countries) || !world.features?.length) throw new Error('format');
      if (!cancelled) setData({ cities, countries, world, manifest });
    }).catch(() => { if (!cancelled) setLoadError('Не удалось загрузить геоданные. Проверьте соединение и повторите.'); });
    return () => { cancelled = true; };
  }, [retry]);
  const cities = useMemo(() => {
    const map = new Map((data?.cities || []).map(c => [c.id, c]));
    Object.values(atlas.records).forEach(r => { if (!map.has(r.city.id)) map.set(r.city.id, r.city); });
    Object.values(atlas.customCities).forEach(c => map.set(c.id, c));
    Object.values(draftCities).forEach(city => { if (!map.has(city.id)) map.set(city.id, city); });
    const all = [...map.values()];
    all.forEach(prepareCitySearch);
    return all;
  }, [data, atlas, draftCities]);
  const byId = useMemo(() => new Map(cities.map(c => [c.id, c])), [cities]);
  const countryByCode = useMemo(() => new Map((data?.countries || []).map(c => [c.code, c])), [data]);
  const stats = useMemo(() => atlasStats(atlas), [atlas]);
  const results = useMemo(() => searchCities(cities, query, mode), [cities, query, mode]);
  const selected = panel?.type === 'city' ? byId.get(panel.id) : null;
  const saved = selected ? atlas.records[selected.id] : null;
  const draft = selected ? drafts[selected.id] || saved || newRecord(selected) : null;
  const isDirty = selected && !!drafts[selected.id];
  const staleDraft = isDirty && (draft.revision ?? null) !== (saved?.revision ?? null);
  const ready = !!data && !!cloud.atlas;
  const failure = loadError || cloud.loadError;
  const addingCountryBounds = useMemo(() => panel?.type === 'add' && data ? boundsForCountry(data.world, data.cities, custom.country) : null, [panel?.type, data, custom.country]);
  const points = useMemo(() => {
    const visible = new Map(stats.visited.filter(r => mode === 'world' || r.city.country === 'RU').map(r => [r.city.id, { ...r.city, visited: true }]));
    if (selected && (mode === 'world' || selected.country === 'RU')) visible.set(selected.id, { ...selected, visited: !!atlas.records[selected.id]?.visited });
    if (panel?.type === 'add' && custom.point) visible.set('preview', { id: 'preview', ...custom.point, visited: false });
    return [...visible.values()];
  }, [stats, mode, selected, atlas, panel, custom.point]);
  function openCity(id) { setDeleteCityId(null); setPanel({ type: 'city', id }); setSearchOpen(false); setNotice(''); }
  function rememberDraftCity(city) {
    if (!data.cities.some(candidate => candidate.id === city.id)) {
      setDraftCities(prev => ({ ...prev, [city.id]: city }));
    }
  }
  function edit(patch) {
    if (locked) return;
    setDeleteCityId(null);
    const id = selected.id;
    if (!drafts[id]) rememberDraftCity(selected);
    setDrafts(prev => ({ ...prev, [id]: { ...(prev[id] || saved || newRecord(selected)), ...patch } }));
    setNotice('');
  }
  function forgetDraft(id) {
    setDrafts(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setDraftCities(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }
  function saveRecord(record, revision, message) {
    const id = record.city.id;
    return cloud.mutate({ type: 'save', target: id, revision, record }, result => {
      if (result.replayed && !matchesDraft(result.record, record)) {
        setNotice({ id, text: 'Операция подтверждена. На сервере уже другая версия. Черновик сохранён в карточке.' });
        return;
      }
      forgetDraft(id);
      setNotice({ id, text: message });
      if (result.record.visited) setVisitPulse({ id });
    }, () => setDeleteCityId(null));
  }
  function saveCity() {
    if (locked) return;
    setDeleteCityId(null);
    if (draft.places.some(p => !p.name.trim())) {
      setNotice({ id: selected.id, text: 'Укажите название каждого интересного места или удалите пустую строку.' });
      return;
    }
    if (selected.id.startsWith('custom:') && !saved) {
      const match = duplicateCity(cities.filter(city => city.id !== selected.id), selected);
      if (match) {
        setNotice({ id: selected.id, text: `Похожий город уже есть в атласе: ${cityName(match)}. Найдите его через поиск.` });
        return;
      }
    }
    setNotice('');
    const record = { ...draft, city: selected, places: draft.places.map(p => ({ id: p.id, name: p.name.trim(), comment: p.comment })) };
    if (!drafts[selected.id]) {
      rememberDraftCity(selected);
      setDrafts(prev => ({ ...prev, [selected.id]: record }));
    }
    saveRecord(record, saved?.revision ?? null, 'Сохранено');
  }
  function deleteSelectedCity() {
    if (locked || deleteCityId !== selected.id) return;
    const id = selected.id, ownCity = id.startsWith('custom:');
    setNotice('');
    if (!saved) {
      forgetDraft(id);
      setDeleteCityId(null);
      setPanel(null);
      setQuery('');
      return;
    }
    cloud.mutate({ type: 'delete', target: id, revision: saved.revision }, ({ record }) => {
      setDeleteCityId(null);
      if (record) {
        setNotice({ id, text: 'Удаление подтверждено. На сервере появилась новая запись этого города.' });
        return;
      }
      forgetDraft(id);
      if (activePanel.current?.type === 'city' && activePanel.current.id === id
        && (ownCity || !data.cities.some(city => city.id === id))) {
        setPanel(null);
        setQuery('');
        setSearchOpen(false);
      }
      setNotice({ id: ownCity ? null : id, text: ownCity ? 'Город удалён' : 'Личные данные удалены. Город остаётся в каталоге.' });
    }, () => setDeleteCityId(null));
  }
  function changeCountryMark(code, visited) {
    if (locked) return;
    setNotice('');
    cloud.mutate({ type: 'mark', target: code, revision: atlas.countryRevisions[code] ?? null, visited }, ({ mark }) => {
      setNotice({ id: code, text: mark.visited === visited ? 'Сохранено' : 'Операция подтверждена. Показана более новая отметка с сервера.' });
    });
  }
  function chooseMapPoint(point) {
    // Use the same decimal precision in the fields and stored point.
    const lat = Number(point.lat.toFixed(6)), lng = Number(point.lng.toFixed(6));
    setCoordinateInput({ latitude: String(lat), longitude: String(lng) });
    setCustom(c => ({ ...c, point: { lat, lng } }));
    setCoordinateFocus(null); setDuplicate(null); setCustomError('');
  }
  function editCoordinate(field, value) {
    const input = { ...coordinateInput, [field]: value };
    setCoordinateInput(input);
    const parsed = parseCoordinatePair(input.latitude, input.longitude);
    if (parsed.point) {
      setCustom(c => ({ ...c, point: parsed.point }));
      setCoordinateFocus(parsed.point);
    }
    setDuplicate(null); setCustomError('');
  }
  function changeCustomCountry(country) {
    setCustom(c => ({ ...c, country, point: null }));
    setCoordinateInput({ latitude: '', longitude: '' }); setCoordinateFocus(null);
    setDuplicate(null); setCustomError('');
  }
  function startAdd() {
    setCoordinateInput({ latitude: '', longitude: '' }); setCoordinateFocus(null);
    setDeleteCityId(null);
    setCustom({ name: query.trim(), country: 'RU', point: null }); setDuplicate(null); setCustomError(''); setPanel({ type: 'add' }); setSearchOpen(false); setNotice('');
  }
  function addCity(e) {
    e.preventDefault();
    if (locked) return;
    setDuplicate(null); setCustomError('');
    if (coordinates.error) { setCustomError(coordinates.error); return; }
    if (!coordinates.point) { setCustomError('Выберите точку на карте или введите корректные широту и долготу.'); return; }
    if (!custom.name.trim() || !countryByCode.has(custom.country)) { setCustomError('Укажите название и страну.'); return; }
    const candidate = { name: custom.name.trim(), country: custom.country, ...coordinates.point };
    const found = duplicateCity(cities, candidate);
    if (found) { setDuplicate(found); return; }
    const city = { ...candidate, id: 'custom:' + uid(), aliases: [candidate.name], region: '' };
    const record = { ...newRecord(city), visited: true };
    if (!saveRecord(record, null, 'Город добавлен и сохранён')) return;
    setDraftCities(prev => ({ ...prev, [city.id]: city }));
    setDrafts(prev => ({ ...prev, [city.id]: record }));
    setPanel({ type: 'city', id: city.id }); setQuery('');
  }
  function switchMode(next) { setMode(next); setPanel(null); setSearchOpen(false); setQuery(''); setNotice(''); }
  function changePlace(id, patch) { edit({ places: draft.places.map(p => p.id === id ? { ...p, ...patch } : p) }); }
  const country = panel?.type === 'country' ? countryByCode.get(panel.code) : null;
  const showPanel = ready && (selected || country || panel?.type === 'add');
  const currentNotice = notice?.id === (selected?.id ?? country?.code) ? notice?.text : '';
  return <div className="app">
    <header className="header">
      <a className="brand" href="./" aria-label="Elsewhere — главная"><span className="brand-icon">✳</span> elsewhere<span className="brand-dot">.</span></a>
      <span className="tagline">Личный атлас путешествий</span>
      <span className="account-email">{email}</span>
      <Button className="outline" type="button" disabled={signingOut} onClick={onSignOut}>{signingOut ? 'Выходим…' : 'Выйти'}</Button>
    </header>
    <main>
      <section className="intro"><div><div className="eyebrow">ВАШ МИР, ГОРОД ЗА ГОРОДОМ</div><h1>Здесь вы уже были.</h1><p>Отмечайте места. Сохраняйте то, что запомнилось.</p></div>
        {cloud.atlas && <div className="stats" aria-label="Статистика путешествий"><div><strong>{stats.countries.length}</strong><span>стран</span></div><div><strong>{stats.cityCount}</strong><span>городов мира</span></div><div><strong>{stats.russiaCount}</strong><span>городов России</span></div></div>}
      </section>
      {logoutError && <Alert className="alert">{logoutError}</Alert>}
      {cloud.problem && <Alert className="alert">{cloud.problem.text}
        {cloud.problem.retry && <Button className="outline" disabled={signingOut} onClick={cloud.retryMutation}>{cloud.problem.retry}</Button>}
      </Alert>}
      {notice?.id === null && <p className="helper" role="status">{notice.text}</p>}
      {cloud.busy && <p className="helper" role="status">Ждём подтверждения сервера…</p>}
      <section className="atlas" aria-label="Ваш атлас">
        <div className="toolbar"><ToggleGroup type="single" className="mode" aria-label="Режим карты" value={mode} onValueChange={value => { if (value && value !== mode) switchMode(value); }}><ToggleGroupItem value="world" className={mode === 'world' ? 'active' : ''}>◎ Мир</ToggleGroupItem><ToggleGroupItem value="russia" className={mode === 'russia' ? 'active' : ''}>Россия</ToggleGroupItem></ToggleGroup>
          <div className="search-wrap"><Label className="search"><span aria-hidden="true">⌕</span><Input ref={searchRef} aria-label="Поиск города" placeholder={mode === 'russia' ? 'Найти город России…' : 'Куда вас занесло? Найдите город…'} value={query} disabled={!ready} onChange={e => { setQuery(e.target.value); setSearchOpen(true); }} onFocus={() => setSearchOpen(true)} onKeyDown={e => { if (e.key === 'Escape') setSearchOpen(false); if (e.key === 'Enter' && results.length) openCity(results[0].id); }} />{query && <Button aria-label="Очистить поиск" onClick={() => { setQuery(''); setSearchOpen(false); }}>×</Button>}</Label>
            {searchOpen && query.trim() && ready && <div className="results"><div className="results-heading">{results.length ? 'ВЫБЕРИТЕ ГОРОД' : 'Город не найден'}</div>{results.map(c => <Button className="result" key={c.id} onClick={() => openCity(c.id)}><span>{cityName(c)}</span><small>{countryByCode.get(c.country)?.name || c.country}{c.region ? ' · ' + c.region : ''}</small></Button>)}<Button className="add-result" onClick={startAdd}>+ Добавить отсутствующий город</Button></div>}
          </div><Button className="add-button" disabled={!ready} onClick={startAdd}>+ Свой город</Button>
        </div>
        <div className={'workspace' + (showPanel ? ' with-panel' : '')}>
          <div className="map-area">
            {!ready ? <div className="loading" role={failure ? undefined : 'status'}>{failure ? <><h2>Атлас пока недоступен</h2><p role="alert">{failure}</p><Button className="primary" onClick={() => {
              if (loadError) setRetry(n => n + 1);
              if (cloud.loadError) cloud.retryLoad();
            }}>Повторить загрузку</Button></> : <><span className="spinner" /><h2>Разворачиваем карту…</h2><p>{cloud.atlas ? 'Загружаем границы стран и каталог городов' : 'Загружаем ваш атлас'}</p></>}</div> : <AtlasMap visitPulse={visitPulse} world={data.world} mode={mode} points={points} countries={stats.countries} selected={selected} adding={panel?.type === 'add'} addingCountryBounds={addingCountryBounds} coordinateFocus={coordinateFocus} onCity={openCity} onCountry={code => { setPanel({ type: 'country', code }); setNotice(''); setSearchOpen(false); }} onPoint={chooseMapPoint} />}
            {ready && <><div className="map-label" key={mode}>{mode === 'world' ? 'КАРТА МИРА' : 'РОССИЯ'}<span>{panel?.type === 'add' ? 'Нажмите на карту, чтобы выбрать точку' : 'Места, из которых складывается ваша история'}</span></div><div className="legend"><span><i className="visited"/>Посещённая страна</span><span><i className="city"/>Посещённый город</span><span><i className="chosen"/>Выбранный город</span></div></>}
            {ready && !showPanel && !Object.keys(atlas.records).length && !stats.countries.length && <div className="empty-hint"><strong>С какого города начнём?</strong><span>Найдите его в поиске или добавьте свою точку.</span><Button onClick={() => searchRef.current?.focus()}>Найти первый город ↗</Button></div>}
          </div>
          {showPanel && <Card as="aside" className="side-panel" aria-label="Карточка места"><Button className="close-panel" aria-label="Закрыть карточку" onClick={() => { setPanel(null); setNotice(''); }}>×</Button>
            {selected && draft && <><div className="eyebrow">ГОРОД В ВАШЕМ АТЛАСЕ</div><h2 key={selected.id}>{cityName(selected)}</h2><p className="location"><span className="country-line"><CountryFlag code={selected.country} /><span>{countryByCode.get(selected.country)?.name || selected.country}</span></span>{selected.region && <><br/>{selected.region}</>}</p><p className="coordinates">{selected.lat.toFixed(4)}, {selected.lng.toFixed(4)}</p>
              <Label className="visit-toggle"><Checkbox aria-label="Я здесь был(а)" checked={draft.visited} disabled={locked} onCheckedChange={checked => edit({ visited: checked === true })}/><span>Я здесь был(а)</span></Label>
              <p className="helper" aria-live="polite">{draft.visited ? 'Посещение отмечено.' : 'Посещение не отмечено.'} Чтобы применить изменение, нажмите «Сохранить». Заметка и интересные места сохранятся.</p>
              <Label className="field">Личная заметка<Textarea rows="4" placeholder="Что хочется запомнить об этом городе?" value={draft.note} disabled={locked} onChange={e => edit({ note: e.target.value })}/></Label>
              <div className="places-heading"><h3>Интересные места</h3><span>{draft.places.length}</span></div><p className="helper">Всё, что стоит сохранить для себя.</p>
              {draft.places.map((p, i) => <Card className="place" key={p.id}><div className="place-top"><span>МЕСТО {i + 1}</span><Button aria-label={'Удалить место ' + (i + 1)} disabled={locked} onClick={() => edit({ places: draft.places.filter(x => x.id !== p.id) })}>Удалить</Button></div><Label className="field compact">Название<Input value={p.name} disabled={locked} placeholder="Например, набережная" onChange={e => changePlace(p.id, { name: e.target.value })}/></Label><Label className="field compact">Комментарий<Textarea rows="2" value={p.comment} disabled={locked} placeholder="Чем запомнилось это место?" onChange={e => changePlace(p.id, { comment: e.target.value })}/></Label></Card>)}
              <Button className="outline full" disabled={locked} onClick={() => edit({ places: [...draft.places, { id: uid(), name: '', comment: '' }] })}>+ Добавить место</Button>
              <div className="save-area"><p className={isDirty ? 'draft-status' : 'helper'}>{isDirty ? 'Есть несохранённые изменения' : atlas.records[selected.id] ? 'Все изменения сохранены' : 'Сохраните город в свой атлас'}</p>{staleDraft && <Alert className="info-note">
                <strong>Черновик был открыт на другой версии записи.</strong>
                {saved ? <details><summary>Посмотреть данные сервера</summary>
                  <p>{saved.visited ? 'Посещение отмечено' : 'Посещение не отмечено'}</p>
                  <p>{saved.note || 'Заметки нет'}</p>
                  <ul>{saved.places.map(place => <li key={place.id}>{place.name}{place.comment && <p>{place.comment}</p>}</li>)}</ul>
                </details> : <p>На сервере сейчас нет записи этого города.</p>}
                <Button className="outline full" disabled={locked} onClick={() => {
                  forgetDraft(selected.id);
                  if (!saved && !data.cities.some(city => city.id === selected.id)) setPanel(null);
                  setNotice('');
                }}>{saved ? 'Использовать данные сервера' : 'Отказаться от черновика'}</Button>
              </Alert>}
              <Button className="primary full" disabled={locked} onClick={saveCity}>{staleDraft ? 'Сохранить мой черновик' : 'Сохранить'}</Button>
              <p className="save-notice" role="status">{currentNotice}</p></div>
              <div className="city-management">
                {(saved || selected.id.startsWith('custom:')) && (deleteCityId !== selected.id ? <Button className="outline full" disabled={locked} onClick={() => setDeleteCityId(selected.id)}>{selected.id.startsWith('custom:') ? 'Удалить мой город' : 'Удалить личные данные'}</Button> : <Alert className="info-note" role="group" aria-label="Подтверждение удаления">
                  <strong>{selected.id.startsWith('custom:') ? 'Удалить мой город?' : 'Удалить личные данные?'}</strong>
                  <p>{selected.id.startsWith('custom:') ? 'Город будет удалён из вашего атласа вместе с посещением, заметкой и всеми интересными местами.' : 'Будут удалены посещение, заметка и все интересные места. Сам город останется в каталоге и поиске.'} Несохранённые изменения этой карточки тоже будут удалены. Действие нельзя отменить.</p>
                  <div className="deletion-actions"><Button className="outline" disabled={locked} onClick={deleteSelectedCity}>Удалить</Button><Button className="outline" onClick={() => setDeleteCityId(null)}>Отмена</Button></div>
                </Alert>)}
              </div>
            </>}
            {country && <><div className="eyebrow">СТРАНА В ВАШЕМ АТЛАСЕ</div><h2 className="country-title" key={country.code}><CountryFlag code={country.code} /><span>{country.name}</span></h2><p className="helper">Можно отметить страну, даже если пока не добавили её города.</p><Label className="visit-toggle"><Checkbox aria-label="Отметить страну отдельно" checked={!!atlas.countries[country.code]} disabled={locked} onCheckedChange={value => changeCountryMark(country.code, value === true)}/><span>Отметить страну отдельно</span></Label><p className="helper">Посещённых городов: {stats.visited.filter(r => r.city.country === country.code).length}</p>{stats.visited.some(r => r.city.country === country.code) && <p className="info-note">Страна также учитывается автоматически по посещённым городам.</p>}<p role="status">{currentNotice}</p></>}
            {panel.type === 'add' && <form onSubmit={addCity}><div className="eyebrow">НОВАЯ ТОЧКА НА КАРТЕ</div><h2>Свой город</h2><p className="helper">Для мест, которых ещё нет в каталоге.</p><Label className="field">Название города<Input required value={custom.name} onChange={e => { setCustom(c => ({ ...c, name: e.target.value })); setDuplicate(null); }}/></Label><Label className="field">Страна<NativeSelect aria-label="Страна" value={custom.country} onChange={e => changeCustomCountry(e.target.value)}>{data.countries.filter(c => mode === 'world' || c.code === 'RU').map(c => <NativeSelectOption key={c.code} value={c.code}>{c.name}</NativeSelectOption>)}</NativeSelect></Label><div className="coordinate-inputs">
                <Label className="field">Широта (latitude)<Input type="text" inputMode="decimal" autoComplete="off" value={coordinateInput.latitude} placeholder="Например, 55,79" aria-describedby="coordinate-help coordinate-error" aria-invalid={!!coordinates.error} onChange={e => editCoordinate('latitude', e.target.value)} /></Label>
                <Label className="field">Долгота (longitude)<Input type="text" inputMode="decimal" autoComplete="off" value={coordinateInput.longitude} placeholder="Например, 49,12" aria-describedby="coordinate-help coordinate-error" aria-invalid={!!coordinates.error} onChange={e => editCoordinate('longitude', e.target.value)} /></Label>
              </div>
              <p id="coordinate-help" className="helper">Широта: −90…90. Долгота: −180…180. Допустимы точка, запятая и отрицательные значения. Поля заполняются автоматически при нажатии на карту.</p>
              <Alert as="p" id="coordinate-error" className="draft-status" role="status">{coordinates.error}</Alert>
              {custom.point && Math.abs(custom.point.lat) > MERCATOR_LATITUDE_LIMIT && <p className="helper">Полярная широта отображается у края карты. Сохраняются введённые координаты без изменения.</p>}
              <div className="point-instruction"><strong>Выберите точку на карте или введите координаты</strong><p>{custom.point ? coordinates.point ? 'Точка выбрана. Измените координаты или нажмите в другом месте карты, чтобы переместить её.' : 'Последняя корректная точка сохранена на карте. Исправьте оба поля или нажмите на карту, прежде чем создать город.' : 'Нажмите на карту, чтобы поставить точку. Повторное нажатие переместит её.'}</p><small>Координаты определяются автоматически. Страна задаётся вашим выбором выше.</small>{!addingCountryBounds && <p>Для этой страны нет геометрии и городов для приближения. Найдите нужное место на карте самостоятельно.</p>}</div>{duplicate && <Alert className="info-note" role="status">Похоже, этот город уже есть в атласе.<Button type="button" className="outline full" onClick={() => openCity(duplicate.id)}>Открыть {cityName(duplicate)}</Button></Alert>}{customError && <Alert as="p">{customError}</Alert>}<Button className="primary full" type="submit" disabled={locked}>Добавить и отметить посещение</Button></form>}
          </Card>}
        </div>
      </section>
      <footer><span>Каждая точка — часть вашей истории.</span><details><summary>О данных и хранении</summary><p>Сохранённые записи доступны в вашем аккаунте. Черновики хранятся до перезагрузки страницы или выхода.</p><p>Города: <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Выбраны города мира из cities5000 и дополнительные города России из cities500; отобраны поля и названия RU/EN. Малые населённые пункты и переводы могут отсутствовать.</p><p>Границы: <a href="https://www.naturalearthdata.com/about/terms-of-use/" target="_blank" rel="noreferrer">Natural Earth, public domain</a>, 1:50m, сокращены свойства и точность координат. Принадлежность городов определяется каталогом; границы отображаются по исходному набору.</p>{data && <p>Каталог: {data.manifest.cityCount.toLocaleString('ru')} мест, из них {data.manifest.russiaCityCount.toLocaleString('ru')} в России. Снимок {new Date(data.manifest.preparedAt).toLocaleDateString('ru')}.</p>}</details></footer>
    </main>
  </div>;
}
