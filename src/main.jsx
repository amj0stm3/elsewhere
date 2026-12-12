import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import AtlasMap from './AtlasMap';
import MockLogin from './MockLogin';
import { loadMockSession, startMockSession, endMockSession } from './mockAuth';
import { STORAGE_KEY, loadAtlas, cityName, searchCities, duplicateCity, atlasStats, prepareCitySearch } from './model';
import './ui.css';
import './styles.css';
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
function CountryFlag({ code }) {
  const [failed, setFailed] = useState(null);
  const file = Object.hasOwn(countryFlags, code) ? countryFlags[code] : null;
  if (!file || failed === file) return null;
  return <img className="country-flag" src={import.meta.env.BASE_URL + 'flags/' + file} alt="" aria-hidden="true" decoding="async" onError={() => setFailed(file)} />;
}
function App() {
  const [initialSession] = useState(loadMockSession);
  const [user, setUser] = useState(initialSession.user), [sessionError, setSessionError] = useState(initialSession.error);
  const [returning, setReturning] = useState(false);
  const logoutRef = useRef(null);
  useEffect(() => { if (user) logoutRef.current?.focus({ preventScroll: true }); }, [user]);
  function login(profile) {
    const session = startMockSession(profile);
    setSessionError(session.error);
    if (!session.error) setUser(session.user);
  }
  function logout() {
    const result = endMockSession();
    setSessionError(result.error);
    if (!result.error) { setReturning(true); setUser(null); }
  }
  const [initial] = useState(loadAtlas);
  const [atlas, setAtlas] = useState(initial.atlas), [storageError, setStorageError] = useState(initial.error);
  const [data, setData] = useState(null), [loadError, setLoadError] = useState(''), [retry, setRetry] = useState(0);
  const [mode, setMode] = useState('world'), [query, setQuery] = useState(''), [searchOpen, setSearchOpen] = useState(false);
  const [panel, setPanel] = useState(null), [drafts, setDrafts] = useState({}), [notice, setNotice] = useState('');
  const [custom, setCustom] = useState({ name: '', country: 'RU', point: null }), [duplicate, setDuplicate] = useState(null), [customError, setCustomError] = useState('');
  const [localCities, setLocalCities] = useState({});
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
    const base = import.meta.env.BASE_URL;
    Promise.all(['cities.json', 'countries.json', 'countries.geojson', 'manifest.json'].map(async name => {
      const response = await fetch(base + 'data/' + name);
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
    Object.values({ ...atlas.customCities, ...localCities }).forEach(c => map.set(c.id, c));
    const all = [...map.values()];
    all.forEach(prepareCitySearch);
    return all;
  }, [data, atlas, localCities]);
  const byId = useMemo(() => new Map(cities.map(c => [c.id, c])), [cities]);
  const countryByCode = useMemo(() => new Map((data?.countries || []).map(c => [c.code, c])), [data]);
  const stats = useMemo(() => atlasStats(atlas), [atlas]);
  const results = useMemo(() => searchCities(cities, query, mode), [cities, query, mode]);
  const selected = panel?.type === 'city' ? byId.get(panel.id) : null;
  const draft = selected ? drafts[selected.id] || atlas.records[selected.id] || newRecord(selected) : null;
  const isDirty = selected && !!drafts[selected.id];
  const addingCountryBounds = useMemo(() => panel?.type === 'add' && data ? boundsForCountry(data.world, data.cities, custom.country) : null, [panel?.type, data, custom.country]);
  const points = useMemo(() => {
    const visible = new Map(stats.visited.filter(r => mode === 'world' || r.city.country === 'RU').map(r => [r.city.id, { ...r.city, visited: true }]));
    if (selected && (mode === 'world' || selected.country === 'RU')) visible.set(selected.id, { ...selected, visited: !!atlas.records[selected.id]?.visited });
    if (panel?.type === 'add' && custom.point) visible.set('preview', { id: 'preview', ...custom.point, visited: false });
    return [...visible.values()];
  }, [stats, mode, selected, atlas, panel, custom.point]);
  function openCity(id) { setDeleteCityId(null); setPanel({ type: 'city', id }); setSearchOpen(false); setNotice(''); }
  function edit(patch) {
    setDeleteCityId(null);
    setDrafts(prev => ({ ...prev, [selected.id]: { ...(prev[selected.id] || atlas.records[selected.id] || newRecord(selected)), ...patch } }));
    setNotice('');
  }
  function persist(next) {
    if (initial.error) { setStorageError(initial.error); return false; }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); setAtlas(next); setStorageError(''); return true; }
    catch { setStorageError('Не удалось сохранить данные. Возможно, хранилище заполнено или недоступно. Данные и черновики не удалены.'); return false; }
  }
  function saveCity() {
    setDeleteCityId(null);
    if (draft.places.some(p => !p.name.trim())) { setNotice('Укажите название каждого интересного места или удалите пустую строку.'); return; }
    const record = { ...draft, city: selected, places: draft.places.map(p => ({ ...p, name: p.name.trim() })) };
    const next = { ...atlas, records: { ...atlas.records, [selected.id]: record }, customCities: selected.id.startsWith('custom:') ? { ...atlas.customCities, [selected.id]: selected } : atlas.customCities };
    if (persist(next)) {
      setDrafts(prev => { const copy = { ...prev }; delete copy[selected.id]; return copy; });
      setNotice('Сохранено');
      if (record.visited) setVisitPulse({ id: selected.id });
    }
  }
  function deleteSelectedCity() {
    if (!selected || deleteCityId !== selected.id) return;
    const id = selected.id, ownCity = id.startsWith('custom:');
    const records = { ...atlas.records }, customCities = { ...atlas.customCities };
    delete records[id];
    if (ownCity) delete customCities[id];
    if (!persist({ ...atlas, records, customCities })) return;
    setDrafts(prev => { const copy = { ...prev }; delete copy[id]; return copy; });
    setLocalCities(prev => { const copy = { ...prev }; delete copy[id]; return copy; });
    setDeleteCityId(null);
    if (ownCity) { setPanel(null); setQuery(''); setSearchOpen(false); }
    setNotice(ownCity ? 'Город удалён' : 'Личные данные удалены. Город остаётся в каталоге.');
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
    e.preventDefault(); setDuplicate(null); setCustomError('');
    if (coordinates.error) { setCustomError(coordinates.error); return; }
    if (!coordinates.point) { setCustomError('Выберите точку на карте или введите корректные широту и долготу.'); return; }
    if (!custom.name.trim() || !countryByCode.has(custom.country)) { setCustomError('Укажите название и страну.'); return; }
    const candidate = { name: custom.name.trim(), country: custom.country, ...coordinates.point };
    const found = duplicateCity(cities, candidate);
    if (found) { setDuplicate(found); return; }
    const city = { ...candidate, id: 'custom:' + uid(), aliases: [candidate.name], region: '' };
    const record = { ...newRecord(city), visited: true };
    const next = { ...atlas, customCities: { ...atlas.customCities, [city.id]: city }, records: { ...atlas.records, [city.id]: record } };
    // Keep the complete draft available if writing fails.
    setLocalCities(prev => ({ ...prev, [city.id]: city }));
    if (!persist(next)) setDrafts(prev => ({ ...prev, [city.id]: record }));
    else { setNotice('Город добавлен и сохранён'); setVisitPulse({ id: city.id }); }
    setPanel({ type: 'city', id: city.id }); setQuery('');
  }
  function switchMode(next) { setMode(next); setPanel(null); setSearchOpen(false); setQuery(''); setNotice(''); }
  function changePlace(id, patch) { edit({ places: draft.places.map(p => p.id === id ? { ...p, ...patch } : p) }); }
  const country = panel?.type === 'country' ? countryByCode.get(panel.code) : null;
  return <>
    {!user && <MockLogin onLogin={login} error={sessionError} returning={returning} />}
    <div className="app" hidden={!user} inert={!user} aria-hidden={!user}>
    <header className="header"><a className="brand" href="./" aria-label="Elsewhere — главная"><span className="brand-icon">✳</span> elsewhere<span className="brand-dot">.</span></a><span className="tagline">Личный атлас путешествий</span><span className="local-badge"><span />Данные хранятся в браузере</span><div className="mock-account"><span>{user?.name || 'Демонстрационный пользователь'}<small>Деморежим · без защиты данных</small></span><Button ref={logoutRef} className="outline" onClick={logout}>Выйти</Button></div></header>
    <main>
      {sessionError && <Alert className="alert mock-session-error" aria-label="Ошибка демонстрационной сессии">{sessionError}</Alert>}
      <section className="intro"><div><div className="eyebrow">ВАШ МИР, ГОРОД ЗА ГОРОДОМ</div><h1>Здесь вы уже были.</h1><p>Отмечайте места. Сохраняйте то, что запомнилось.</p></div>
        <div className="stats" aria-label="Статистика путешествий"><div><strong>{stats.countries.length}</strong><span>стран</span></div><div><strong>{stats.cityCount}</strong><span>городов мира</span></div><div><strong>{stats.russiaCount}</strong><span>городов России</span></div></div>
      </section>
      {storageError && <Alert className="alert">{storageError}</Alert>}
      <section className="atlas" aria-label="Ваш атлас">
        <div className="toolbar"><ToggleGroup type="single" className="mode" aria-label="Режим карты" value={mode} onValueChange={value => { if (value && value !== mode) switchMode(value); }}><ToggleGroupItem value="world" className={mode === 'world' ? 'active' : ''}>◎ Мир</ToggleGroupItem><ToggleGroupItem value="russia" className={mode === 'russia' ? 'active' : ''}>Россия</ToggleGroupItem></ToggleGroup>
          <div className="search-wrap"><Label className="search"><span aria-hidden="true">⌕</span><Input ref={searchRef} aria-label="Поиск города" placeholder={mode === 'russia' ? 'Найти город России…' : 'Куда вас занесло? Найдите город…'} value={query} disabled={!data} onChange={e => { setQuery(e.target.value); setSearchOpen(true); }} onFocus={() => setSearchOpen(true)} onKeyDown={e => { if (e.key === 'Escape') setSearchOpen(false); if (e.key === 'Enter' && results.length) openCity(results[0].id); }} />{query && <Button aria-label="Очистить поиск" onClick={() => { setQuery(''); setSearchOpen(false); }}>×</Button>}</Label>
            {searchOpen && query.trim() && data && <div className="results"><div className="results-heading">{results.length ? 'ВЫБЕРИТЕ ГОРОД' : 'Город не найден'}</div>{results.map(c => <Button className="result" key={c.id} onClick={() => openCity(c.id)}><span>{cityName(c)}</span><small>{countryByCode.get(c.country)?.name || c.country}{c.region ? ' · ' + c.region : ''}</small></Button>)}<Button className="add-result" onClick={startAdd}>+ Добавить отсутствующий город</Button></div>}
          </div><Button className="add-button" disabled={!data} onClick={startAdd}>+ Свой город</Button>
        </div>
        <div className={'workspace' + (panel ? ' with-panel' : '')}>
          <div className="map-area">
            {!data ? <div className="loading" role="status">{loadError ? <><h2>Атлас пока недоступен</h2><p>{loadError}</p><Button className="primary" onClick={() => setRetry(n => n + 1)}>Повторить загрузку</Button></> : <><span className="spinner" /><h2>Разворачиваем карту…</h2><p>Загружаем границы стран и каталог городов</p></>}</div> : <AtlasMap visitPulse={visitPulse} world={data.world} mode={mode} points={points} countries={stats.countries} selected={selected} adding={panel?.type === 'add'} addingCountryBounds={addingCountryBounds} coordinateFocus={coordinateFocus} onCity={openCity} onCountry={code => { setPanel({ type: 'country', code }); setNotice(''); setSearchOpen(false); }} onPoint={chooseMapPoint} />}
            {data && <><div className="map-label" key={mode}>{mode === 'world' ? 'КАРТА МИРА' : 'РОССИЯ'}<span>{panel?.type === 'add' ? 'Нажмите на карту, чтобы выбрать точку' : 'Места, из которых складывается ваша история'}</span></div><div className="legend"><span><i className="visited"/>Посещённая страна</span><span><i className="city"/>Посещённый город</span><span><i className="chosen"/>Выбранный город</span></div></>}
            {data && !panel && !stats.cityCount && !stats.countries.length && <div className="empty-hint"><strong>С какого города начнём?</strong><span>Найдите его в поиске или добавьте свою точку.</span><Button onClick={() => searchRef.current?.focus()}>Найти первый город ↗</Button></div>}
          </div>
          {panel && data && <Card as="aside" className="side-panel" aria-label="Карточка места"><Button className="close-panel" aria-label="Закрыть карточку" onClick={() => { setPanel(null); setNotice(''); }}>×</Button>
            {selected && draft && <><div className="eyebrow">ГОРОД В ВАШЕМ АТЛАСЕ</div><h2 key={selected.id}>{cityName(selected)}</h2><p className="location"><span className="country-line"><CountryFlag code={selected.country} /><span>{countryByCode.get(selected.country)?.name || selected.country}</span></span>{selected.region && <><br/>{selected.region}</>}</p><p className="coordinates">{selected.lat.toFixed(4)}, {selected.lng.toFixed(4)}</p>
              <Label className="visit-toggle"><Checkbox aria-label="Я здесь был(а)" checked={draft.visited} onCheckedChange={checked => edit({ visited: checked === true })}/><span>Я здесь был(а)</span></Label>
              <p className="helper" aria-live="polite">{draft.visited ? 'Посещение отмечено.' : 'Посещение не отмечено.'} Чтобы применить изменение, нажмите «Сохранить». Заметка и интересные места сохранятся.</p>
              <Label className="field">Личная заметка<Textarea rows="4" placeholder="Что хочется запомнить об этом городе?" value={draft.note} onChange={e => edit({ note: e.target.value })}/></Label>
              <div className="places-heading"><h3>Интересные места</h3><span>{draft.places.length}</span></div><p className="helper">Всё, что стоит сохранить для себя.</p>
              {draft.places.map((p, i) => <Card className="place" key={p.id}><div className="place-top"><span>МЕСТО {i + 1}</span><Button aria-label={'Удалить место ' + (i + 1)} onClick={() => edit({ places: draft.places.filter(x => x.id !== p.id) })}>Удалить</Button></div><Label className="field compact">Название<Input value={p.name} placeholder="Например, набережная" onChange={e => changePlace(p.id, { name: e.target.value })}/></Label><Label className="field compact">Комментарий<Textarea rows="2" value={p.comment} placeholder="Чем запомнилось это место?" onChange={e => changePlace(p.id, { comment: e.target.value })}/></Label></Card>)}
              <Button className="outline full" onClick={() => edit({ places: [...draft.places, { id: uid(), name: '', comment: '' }] })}>+ Добавить место</Button>
              <div className="save-area"><p className={isDirty ? 'draft-status' : 'helper'}>{isDirty ? 'Есть несохранённые изменения' : atlas.records[selected.id] ? 'Все изменения сохранены' : 'Сохраните город в свой атлас'}</p><Button className="primary full" onClick={saveCity}>Сохранить</Button><p className="save-notice" role="status">{notice}</p></div>
              <div className="city-management">
                {deleteCityId !== selected.id ? <Button className="outline full" onClick={() => setDeleteCityId(selected.id)}>{selected.id.startsWith('custom:') ? 'Удалить мой город' : 'Удалить личные данные'}</Button> : <Alert className="info-note" role="group" aria-label="Подтверждение удаления">
                  <strong>{selected.id.startsWith('custom:') ? 'Удалить мой город?' : 'Удалить личные данные?'}</strong>
                  <p>{selected.id.startsWith('custom:') ? 'Город будет удалён из вашего атласа вместе с посещением, заметкой и всеми интересными местами.' : 'Будут удалены посещение, заметка и все интересные места. Сам город останется в каталоге и поиске.'} Несохранённые изменения этой карточки тоже будут удалены. Действие нельзя отменить.</p>
                  <div className="deletion-actions"><Button className="outline" onClick={deleteSelectedCity}>Удалить</Button><Button className="outline" onClick={() => setDeleteCityId(null)}>Отмена</Button></div>
                </Alert>}
              </div>
            </>}
            {country && <><div className="eyebrow">СТРАНА В ВАШЕМ АТЛАСЕ</div><h2 className="country-title" key={country.code}><CountryFlag code={country.code} /><span>{country.name}</span></h2><p className="helper">Можно отметить страну, даже если пока не добавили её города.</p><Label className="visit-toggle"><Checkbox aria-label="Отметить страну отдельно" checked={!!atlas.countries[country.code]} onCheckedChange={value => { const checked = value === true; if (persist({ ...atlas, countries: { ...atlas.countries, [country.code]: checked } })) setNotice('Сохранено'); }}/><span>Отметить страну отдельно</span></Label><p className="helper">Посещённых городов: {stats.visited.filter(r => r.city.country === country.code).length}</p>{stats.visited.some(r => r.city.country === country.code) && <p className="info-note">Страна также учитывается автоматически по посещённым городам.</p>}<p role="status">{notice}</p></>}
            {panel.type === 'add' && <form onSubmit={addCity}><div className="eyebrow">НОВАЯ ТОЧКА НА КАРТЕ</div><h2>Свой город</h2><p className="helper">Для мест, которых ещё нет в каталоге.</p><Label className="field">Название города<Input required value={custom.name} onChange={e => { setCustom(c => ({ ...c, name: e.target.value })); setDuplicate(null); }}/></Label><Label className="field">Страна<NativeSelect aria-label="Страна" value={custom.country} onChange={e => changeCustomCountry(e.target.value)}>{data.countries.filter(c => mode === 'world' || c.code === 'RU').map(c => <NativeSelectOption key={c.code} value={c.code}>{c.name}</NativeSelectOption>)}</NativeSelect></Label><div className="coordinate-inputs">
                <Label className="field">Широта (latitude)<Input type="text" inputMode="decimal" autoComplete="off" value={coordinateInput.latitude} placeholder="Например, 55,79" aria-describedby="coordinate-help coordinate-error" aria-invalid={!!coordinates.error} onChange={e => editCoordinate('latitude', e.target.value)} /></Label>
                <Label className="field">Долгота (longitude)<Input type="text" inputMode="decimal" autoComplete="off" value={coordinateInput.longitude} placeholder="Например, 49,12" aria-describedby="coordinate-help coordinate-error" aria-invalid={!!coordinates.error} onChange={e => editCoordinate('longitude', e.target.value)} /></Label>
              </div>
              <p id="coordinate-help" className="helper">Широта: −90…90. Долгота: −180…180. Допустимы точка, запятая и отрицательные значения. Поля заполняются автоматически при нажатии на карту.</p>
              <Alert as="p" id="coordinate-error" className="draft-status" role="status">{coordinates.error}</Alert>
              {custom.point && Math.abs(custom.point.lat) > MERCATOR_LATITUDE_LIMIT && <p className="helper">Полярная широта отображается у края карты. Сохраняются введённые координаты без изменения.</p>}
              <div className="point-instruction"><strong>Выберите точку на карте или введите координаты</strong><p>{custom.point ? coordinates.point ? 'Точка выбрана. Измените координаты или нажмите в другом месте карты, чтобы переместить её.' : 'Последняя корректная точка сохранена на карте. Исправьте оба поля или нажмите на карту, прежде чем создать город.' : 'Нажмите на карту, чтобы поставить точку. Повторное нажатие переместит её.'}</p><small>Координаты определяются автоматически. Страна задаётся вашим выбором выше.</small>{!addingCountryBounds && <p>Для этой страны нет геометрии и городов для приближения. Найдите нужное место на карте самостоятельно.</p>}</div>{duplicate && <Alert className="info-note" role="status">Похоже, этот город уже есть в атласе.<Button type="button" className="outline full" onClick={() => openCity(duplicate.id)}>Открыть {cityName(duplicate)}</Button></Alert>}{customError && <Alert as="p">{customError}</Alert>}<Button className="primary full" type="submit">Добавить и отметить посещение</Button></form>}
          </Card>}
        </div>
      </section>
      <footer><span>Каждая точка — часть вашей истории.</span><details><summary>О данных и хранении</summary><p>Атлас хранится только в этом браузере. Очистка данных сайта удалит записи. Несохранённые черновики исчезнут после перезагрузки.</p><p>Города: <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Выбраны города мира из cities5000 и дополнительные города России из cities500; отобраны поля и названия RU/EN. Малые населённые пункты и переводы могут отсутствовать.</p><p>Границы: <a href="https://www.naturalearthdata.com/about/terms-of-use/" target="_blank" rel="noreferrer">Natural Earth, public domain</a>, 1:50m, сокращены свойства и точность координат. Принадлежность городов определяется каталогом; границы отображаются по исходному набору.</p>{data && <p>Каталог: {data.manifest.cityCount.toLocaleString('ru')} мест, из них {data.manifest.russiaCityCount.toLocaleString('ru')} в России. Снимок {new Date(data.manifest.preparedAt).toLocaleDateString('ru')}.</p>}</details></footer>
    </main>
  </div>
  </>;
}
createRoot(document.getElementById('root')).render(<App/>);
