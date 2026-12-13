// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthScreen from '../../src/AuthScreen.jsx';

vi.mock('../../src/AtlasMap.jsx', () => ({
  default: ({ countries, points, onCountry }) => <div data-testid="map" data-countries={countries.join(',')}
    data-visits={points.filter(point => point.visited).map(point => point.id).join(',')}>
    <button onClick={() => onCountry('RU')}>Открыть Россию</button>
  </div>,
}));

const accountA = { access_token: 'fixture-token-a', user: { id: 'account-a', email: 'a@example.test' } };
const accountB = { access_token: 'fixture-token-b', user: { id: 'account-b', email: 'b@example.test' } };
const fixturePassword = 'synthetic-password-for-test';
const networkError = { name: 'AuthRetryableFetchError' };

function mockAuth(initialSession = null) {
  let session = initialSession;
  const listeners = new Set();
  const unsubscribe = vi.fn();
  function emit(event, nextSession) {
    session = nextSession;
    for (const listener of listeners) listener(event, session);
  }

  return {
    emit,
    unsubscribe,
    getSession: vi.fn(async () => ({ data: { session }, error: null })),
    onAuthStateChange: vi.fn(listener => {
      listeners.add(listener);
      return { data: { subscription: { unsubscribe() { unsubscribe(); listeners.delete(listener); } } } };
    }),
    signInWithPassword: vi.fn(async ({ email }) => {
      emit('SIGNED_IN', email === accountA.user.email ? accountA : accountB);
      return { error: null };
    }),
    signOut: vi.fn(async () => {
      emit('SIGNED_OUT', null);
      return { error: null };
    }),
  };
}

const city = { id: 'geonames:551487', name: 'Kazan', nameRu: 'Казань', country: 'RU', lat: 55.79, lng: 49.12 };
const revisionA = '10000000-0000-4000-8000-000000000001';
const revisionB = '10000000-0000-4000-8000-000000000002';
const empty = { city_records: [], country_marks: [] };

function cityRow(patch = {}) {
  return {
    city_id: city.id, country_code: 'RU', name: 'Kazan', name_ru: 'Казань', name_en: null,
    lat: city.lat, lng: city.lng, region: '', aliases: [], visited: true, note: '',
    revision: revisionA, places: [], ...patch,
  };
}

function mockClient(auth, respond = () => ({ data: empty })) {
  const request = vi.fn(respond);
  return {
    auth, request,
    rpc(name, args) {
      return {
        setHeader(key, value) {
          expect(key).toBe('Authorization');
          return { abortSignal: signal => Promise.resolve(request(name, args, value, signal)) };
        },
      };
    },
  };
}

let root;
let container;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const geodata = {
    'cities.json': [city],
    'countries.json': [{ code: 'RU', name: 'Россия' }],
    'countries.geojson': { features: [{ properties: { code: 'RU' }, geometry: { type: 'Polygon', coordinates: [[[49, 55], [50, 55], [50, 56], [49, 55]]] } }] },
    'manifest.json': { cityCount: 1, russiaCityCount: 1, preparedAt: '2026-11-14' },
  };
  vi.stubGlobal('fetch', vi.fn(async url => ({
    ok: true, json: async () => geodata[url.split('/').at(-1)],
  })));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.restoreAllMocks();
});

async function render(auth, client = auth && mockClient(auth)) {
  await act(async () => { root.render(<AuthScreen client={client} />); });
}

function fill(email, password = fixturePassword) {
  container.querySelector('[name="email"]').value = email;
  container.querySelector('[name="password"]').value = password;
}

function submit() {
  container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

function button() { return container.querySelector('button'); }

describe('Вход и сессия Supabase', () => {
  it('показывает ошибку конфигурации и скрывает форму без клиента', async () => {
    await render(undefined);
    expect(container.querySelector('[role="alert"]').textContent).toContain('Сервис входа не настроен');
    expect(container.querySelector('form')).toBeNull();
  });

  it('показывает загрузку, восстанавливает сессию и снимает подписку при размонтировании', async () => {
    const auth = mockAuth(accountA);
    const recovery = Promise.withResolvers();
    auth.getSession.mockReturnValueOnce(recovery.promise);
    await render(auth);
    expect(container.querySelector('[role="status"]').textContent).toContain('Восстанавливаем сессию');
    expect(container.querySelector('form')).toBeNull();

    await act(async () => { recovery.resolve({ data: { session: accountA }, error: null }); });
    expect(container.textContent).toContain(accountA.user.email);
    await act(async () => { root.unmount(); });
    expect(auth.unsubscribe).toHaveBeenCalledOnce();
    root = createRoot(container);
  });

  it('не применяет устаревший результат восстановления после события сессии', async () => {
    const auth = mockAuth();
    const recovery = Promise.withResolvers();
    auth.getSession.mockReturnValueOnce(recovery.promise);
    await render(auth);
    await act(async () => { auth.emit('SIGNED_IN', accountB); });
    await act(async () => { recovery.resolve({ data: { session: accountA }, error: null }); });
    expect(container.textContent).toContain(accountB.user.email);
    expect(container.textContent).not.toContain(accountA.user.email);
  });

  it('показывает ошибку восстановления и позволяет войти заново', async () => {
    const auth = mockAuth();
    auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: networkError });
    await render(auth);
    expect(container.querySelector('[role="alert"]').textContent).toContain('Не удалось восстановить сессию');
    fill(accountB.user.email);
    await act(async () => { submit(); });
    expect(container.textContent).toContain(accountB.user.email);
  });

  it('проверяет email и пустой пароль до вызова клиента', async () => {
    const auth = mockAuth();
    await render(auth);
    fill('invalid-email');
    await act(async () => { submit(); });
    expect(container.querySelector('[role="alert"]').textContent).toBe('Введите корректный email.');
    expect(document.activeElement.name).toBe('email');

    fill(accountA.user.email, '');
    await act(async () => { submit(); });
    expect(container.querySelector('[role="alert"]').textContent).toBe('Введите пароль.');
    expect(document.activeElement.name).toBe('password');
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: 'invalid_credentials' }, 'Неверный email или пароль.'],
    [networkError, 'Не удалось подключиться к сервису входа.'],
  ])('показывает ошибку входа и разблокирует повторную попытку', async (error, message) => {
    const auth = mockAuth();
    auth.signInWithPassword.mockResolvedValueOnce({ error });
    await render(auth);
    fill(accountA.user.email);
    await act(async () => { submit(); });
    expect(container.querySelector('[role="alert"]').textContent).toContain(message);
    expect(button().disabled).toBe(false);
    expect(container.querySelector('[name="password"]').value).toBe('');
    expect(container.querySelector('[name="email"]').value).toBe(accountA.user.email);
  });

  it('блокирует параллельную отправку и открывает экран аккаунта после входа', async () => {
    const auth = mockAuth();
    const request = Promise.withResolvers();
    auth.signInWithPassword.mockReturnValueOnce(request.promise);
    await render(auth);
    fill(accountA.user.email);
    await act(async () => { submit(); submit(); });
    expect(auth.signInWithPassword).toHaveBeenCalledExactlyOnceWith({
      email: accountA.user.email, password: fixturePassword,
    });
    expect(button().disabled).toBe(true);
    expect(container.querySelector('[role="status"]').textContent).toContain('Проверяем данные входа');

    await act(async () => {
      auth.emit('SIGNED_IN', accountA);
      request.resolve({ error: null });
    });
    expect(container.textContent).toContain(accountA.user.email);
    expect(container.querySelector('form')).toBeNull();
  });

  it('размонтирует экран аккаунта при смене ID и не обращается к старому атласу', async () => {
    const access = ['getItem', 'setItem', 'removeItem', 'clear'].map(method => vi.spyOn(Storage.prototype, method));
    const auth = mockAuth(accountA);
    await render(auth);
    const firstAccount = container.querySelector('main');
    await act(async () => { auth.emit('TOKEN_REFRESHED', { ...accountA }); });
    expect(container.querySelector('main')).toBe(firstAccount);

    await act(async () => { auth.emit('SIGNED_IN', accountB); });
    expect(container.querySelector('main')).not.toBe(firstAccount);
    expect(container.textContent).not.toContain(accountA.user.email);
    expect(container.textContent).toContain(accountB.user.email);
    expect(container.querySelector('[aria-label="Поиск города"]').value).toBe('');
    expect(container.querySelector('textarea')).toBeNull();
    expect(button().textContent).toBe('Выйти');

    await act(async () => { button().click(); });
    expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    expect(container.textContent).not.toContain(accountB.user.email);
    expect(container.querySelector('[name="email"]').value).toBe('');
    expect(container.querySelector('[name="password"]').value).toBe('');
    for (const method of access) expect(method).not.toHaveBeenCalled();
  });

  it('остаётся на форме после локального выхода при сетевой ошибке отзыва', async () => {
    const auth = mockAuth(accountA);
    const request = Promise.withResolvers();
    auth.signOut.mockImplementationOnce(() => {
      auth.emit('SIGNED_OUT', null);
      return request.promise;
    });

    await render(auth);
    await act(async () => { button().click(); });
    expect(container.textContent).not.toContain(accountA.user.email);
    expect(button().disabled).toBe(true);
    await act(async () => { request.resolve({ error: networkError }); });
    expect(container.querySelector('[role="alert"]').textContent).toContain('Вы вышли в этом браузере');
    expect(button().disabled).toBe(false);

    fill(accountA.user.email);
    await act(async () => { submit(); });
    expect(container.textContent).toContain(accountA.user.email);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('оставляет возможность повторить выход, если сессия не очищена', async () => {
    const auth = mockAuth(accountA);
    auth.signOut.mockRejectedValueOnce(new Error('storage unavailable'));
    await render(auth);
    await act(async () => { button().click(); });
    expect(container.querySelector('[role="alert"]').textContent).toContain('Не удалось выйти');
    expect(button().disabled).toBe(false);
    await act(async () => { button().click(); });
    expect(container.querySelector('form')).not.toBeNull();
  });
});

function namedButton(name) {
  return [...container.querySelectorAll('button')].find(item => item.textContent.trim() === name);
}

async function click(name) {
  const item = namedButton(name);
  expect(item, name).toBeDefined();
  await act(async () => { item.click(); });
}

async function input(selector, value) {
  const field = container.querySelector(selector);
  const prototype = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openKazan() {
  await input('[aria-label="Поиск города"]', 'Казань');
  await act(async () => { container.querySelector('.result').click(); });
}

function stats() {
  return [...container.querySelectorAll('.stats strong')].map(item => Number(item.textContent));
}

const conflict = { error: { code: 'PT409', message: 'atlas_revision_conflict' }, status: 409 };
const network = { error: { message: 'TypeError: Failed to fetch' }, status: 0 };

describe('Облачный атлас в авторизованном интерфейсе', () => {
  it('показывает загрузку, ошибку и повтор, затем восстанавливает личные записи', async () => {
    const auth = mockAuth(accountA);
    const loading = Promise.withResolvers();
    const client = mockClient(auth, () => ({
      data: { ...empty, city_records: [cityRow({ note: 'Заметка A' })] },
    }));
    client.request.mockReturnValueOnce(loading.promise);
    await render(auth, client);
    expect(container.textContent).toContain('Загружаем ваш атлас');
    expect(container.querySelector('[aria-label="Поиск города"]').disabled).toBe(true);
    expect(stats()).toEqual([]);
    await act(async () => loading.resolve(network));
    expect(container.textContent).toContain('Не удалось загрузить личный атлас');
    await click('Повторить загрузку');
    expect(client.request).toHaveBeenLastCalledWith('atlas_load', {}, 'Bearer fixture-token-a', expect.any(AbortSignal));
    expect(stats()).toEqual([1, 1, 1]);
    expect(container.querySelector('[data-testid="map"]').dataset.visits).toBe(city.id);
    await openKazan();
    expect(container.querySelector('textarea').value).toBe('Заметка A');
  });

  it('блокирует повторное сохранение, держит черновик при сбое и повторяет тот же запрос', async () => {
    const auth = mockAuth(accountA);
    const pending = Promise.withResolvers();
    const client = mockClient(auth, (name, args) => name === 'atlas_load' ? { data: empty } : {
      data: { replayed: true, record: cityRow({ ...args.p_city, places: args.p_places }) },
    });
    await render(auth, client);
    expect(container.textContent).toContain('С какого города начнём?');
    await openKazan();
    await input('textarea', 'Набережная');
    await act(async () => { container.querySelector('[aria-label="Я здесь был(а)"]').click(); });
    await click('+ Добавить место');
    await input('input[placeholder="Например, набережная"]', '  Музей  ');
    await input('textarea[placeholder="Чем запомнилось это место?"]', 'Вернуться');
    client.request.mockReturnValueOnce(pending.promise);
    await act(async () => {
      const save = namedButton('Сохранить');
      save.click();
      save.click();
    });
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(namedButton('Сохранить').disabled).toBe(true);
    expect(stats()).toEqual([0, 0, 0]);
    expect(container.querySelector('.save-notice').textContent).toBe('');

    await act(async () => pending.resolve(network));
    expect(container.textContent).toContain('Не удалось подтвердить изменение');
    expect(container.querySelector('textarea').value).toBe('Набережная');
    expect(container.querySelector('input[placeholder="Например, набережная"]').value).toBe('  Музей  ');
    expect(stats()).toEqual([0, 0, 0]);
    const [, args] = client.request.mock.calls[1];

    await act(async () => auth.emit('TOKEN_REFRESHED', { ...accountA, access_token: 'new-token-a' }));
    await click('Повторить операцию');
    expect(client.request.mock.calls[2].slice(0, 3)).toEqual(['atlas_save_city', args, 'Bearer new-token-a']);
    expect(args).toMatchObject({
      p_expected_revision: null, p_operation_id: expect.any(String),
      p_city: { city_id: city.id, visited: true, note: 'Набережная' },
      p_places: [{ id: expect.any(String), name: 'Музей', comment: 'Вернуться' }],
    });
    expect(stats()).toEqual([1, 1, 1]);
    expect(container.querySelector('[data-testid="map"]').dataset.visits).toBe(city.id);
    expect(container.querySelector('.save-notice').textContent).toBe('Сохранено');
  });

  it('при конфликте обновляет серверную версию и применяет черновик только после явного выбора', async () => {
    const auth = mockAuth(accountA);
    const latest = cityRow({ visited: false, note: 'Из другой вкладки', revision: revisionB });
    const client = mockClient(auth, (name, args) => name === 'atlas_load'
      ? { data: { ...empty, city_records: [latest] } }
      : { data: { replayed: false, record: cityRow({ ...args.p_city }) } });
    client.request.mockReturnValueOnce({ data: { ...empty, city_records: [cityRow()] } });
    await render(auth, client);
    await openKazan();
    await input('textarea', 'Мой черновик');
    client.request.mockReturnValueOnce(conflict).mockReturnValueOnce(network);
    await click('Сохранить');
    expect(container.textContent).toContain('Не удалось загрузить актуальные данные');
    expect(namedButton('Сохранить').disabled).toBe(true);
    await click('Обновить атлас');
    expect(client.request.mock.calls.map(([name]) => name)).toEqual([
      'atlas_load', 'atlas_save_city', 'atlas_load', 'atlas_load',
    ]);
    expect(stats()).toEqual([0, 0, 0]);
    expect(container.querySelector('textarea').value).toBe('Мой черновик');
    expect(container.textContent).toContain('Из другой вкладки');
    await click('Сохранить мой черновик');
    const before = client.request.mock.calls[1][1];
    const after = client.request.mock.calls[4][1];
    expect(before.p_expected_revision).toBe(revisionA);
    expect(after.p_expected_revision).toBe(revisionB);
    expect(after.p_operation_id).not.toBe(before.p_operation_id);
    expect(after.p_city.note).toBe('Мой черновик');
    expect(stats()).toEqual([1, 1, 1]);
  });

  it('сохраняет черновик при отказе валидации и разрешает исправить поля', async () => {
    const auth = mockAuth(accountA);
    const client = mockClient(auth);
    await render(auth, client);
    await openKazan();
    await input('textarea', 'Черновик');
    client.request.mockReturnValueOnce({ error: { code: '22023', message: 'atlas_invalid_city_payload' }, status: 400 });
    await click('Сохранить');
    expect(container.textContent).toContain('Сервер отклонил данные');
    expect(container.querySelector('textarea').value).toBe('Черновик');
    expect(namedButton('Сохранить').disabled).toBe(false);
    expect(namedButton('Повторить операцию')).toBeUndefined();
    expect(container.querySelector('.save-notice').textContent).toBe('');
  });

  it('обновляет отметку страны независимо от города и удаляет только подтверждённую запись', async () => {
    const auth = mockAuth(accountA);
    const client = mockClient(auth);
    client.request.mockReturnValueOnce({ data: { ...empty, city_records: [cityRow()] } });
    await render(auth, client);
    await click('Открыть Россию');
    const mark = Promise.withResolvers();
    client.request.mockReturnValueOnce(mark.promise);
    const checkbox = container.querySelector('[aria-label="Отметить страну отдельно"]');
    await act(async () => checkbox.click());
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
    await act(async () => mark.resolve({ data: {
      replayed: false, mark: { country_code: 'RU', visited: true, revision: revisionB },
    } }));
    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    await openKazan();
    await click('Удалить личные данные');
    const deletion = Promise.withResolvers();
    client.request.mockReturnValueOnce(deletion.promise);
    await click('Удалить');
    expect(stats()).toEqual([1, 1, 1]);
    await act(async () => deletion.resolve({ data: { replayed: false, record: null } }));
    expect(stats()).toEqual([1, 0, 0]);
    expect(container.querySelector('aside h2').textContent).toBe('Казань');
    expect(client.request.mock.calls[2][1]).toMatchObject({
      p_expected_revision: revisionA, p_city_id: city.id,
    });
  });

  it('сохраняет свой город один раз при повторе и предлагает открыть совпадение', async () => {
    const auth = mockAuth(accountA);
    const client = mockClient(auth, (name, args) => name === 'atlas_load' ? { data: empty } : {
      data: { replayed: true, record: cityRow({ ...args.p_city, places: args.p_places }) },
    });
    await render(auth, client);
    async function fillCustom() {
      await click('+ Свой город');
      await input('.side-panel input[required]', 'Тестовая точка');
      await input('input[placeholder="Например, 55,79"]', '55.81');
      await input('input[placeholder="Например, 49,12"]', '49.01');
    }
    await fillCustom();
    client.request.mockReturnValueOnce(network);
    await act(async () => { submit(); submit(); });
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(stats()).toEqual([0, 0, 0]);
    expect(container.querySelector('aside h2').textContent).toBe('Тестовая точка');
    await click('Повторить операцию');
    expect(client.request.mock.calls[1][1]).toEqual(client.request.mock.calls[2][1]);
    expect(client.request.mock.calls[1][1].p_city.city_id).toMatch(/^custom:/);
    expect(stats()).toEqual([1, 1, 1]);
    await fillCustom();
    await click('Добавить и отметить посещение');
    expect(namedButton('Открыть Тестовая точка')).toBeDefined();
    expect(client.request).toHaveBeenCalledTimes(3);
  });

  it('при воспроизведении со свежей серверной версией не выдаёт её за сохранённый черновик', async () => {
    const auth = mockAuth(accountA);
    const client = mockClient(auth);
    await render(auth, client);
    await openKazan();
    await input('textarea', 'Мой черновик');
    client.request.mockReturnValueOnce(network).mockReturnValueOnce({
      data: { replayed: true, record: cityRow({ note: 'Более новая версия' }) },
    });
    await click('Сохранить');
    await click('Повторить операцию');
    expect(container.querySelector('.save-notice').textContent).toContain('На сервере уже другая версия');
    expect(container.querySelector('textarea').value).toBe('Мой черновик');
    expect(stats()).toEqual([1, 1, 1]);
    await click('Использовать данные сервера');
    expect(container.querySelector('textarea').value).toBe('Более новая версия');
  });

  it('сбрасывает черновик, поиск и карточку при смене аккаунта и игнорирует запоздалое сохранение', async () => {
    const storage = ['getItem', 'setItem', 'removeItem', 'clear'].map(method => vi.spyOn(Storage.prototype, method));
    const auth = mockAuth(accountA);
    const saving = Promise.withResolvers();
    const client = mockClient(auth, (name, _args, bearer) => {
      if (name === 'atlas_save_city') return saving.promise;
      return bearer === 'Bearer fixture-token-a'
        ? { data: { ...empty, city_records: [cityRow({ note: 'Запись A' })] } } : { data: empty };
    });
    await render(auth, client);
    await openKazan();
    await input('textarea', 'Черновик A');
    await click('Сохранить');
    const signal = client.request.mock.calls[1][3];

    await act(async () => auth.emit('SIGNED_IN', accountB));
    expect(signal.aborted).toBe(true);
    expect(stats()).toEqual([0, 0, 0]);
    expect(container.querySelector('aside')).toBeNull();
    expect(container.querySelector('[aria-label="Поиск города"]').value).toBe('');
    await act(async () => saving.resolve({ data: { replayed: false, record: cityRow({ note: 'Черновик A' }) } }));
    await openKazan();
    expect(container.querySelector('textarea').value).toBe('');
    expect(stats()).toEqual([0, 0, 0]);
    await click('Выйти');
    expect(container.querySelector('aside')).toBeNull();
    for (const method of storage) expect(method).not.toHaveBeenCalled();
  });

  it('игнорирует запоздалую первичную загрузку и пересоздаёт состояние даже при A → B → A', async () => {
    const auth = mockAuth(accountA);
    const loading = Promise.withResolvers();
    const client = mockClient(auth);
    client.request.mockReturnValueOnce(loading.promise);
    await render(auth, client);
    await act(async () => auth.emit('SIGNED_IN', accountB));
    await act(async () => loading.resolve({ data: { ...empty, city_records: [cityRow()] } }));
    expect(stats()).toEqual([0, 0, 0]);
    expect(client.request.mock.calls[0][3].aborted).toBe(true);
    await openKazan();
    await input('textarea', 'Черновик B');
    await act(async () => {
      auth.emit('SIGNED_IN', accountA);
      auth.emit('SIGNED_IN', accountB);
    });
    expect(container.querySelector('aside')).toBeNull();
    expect(client.request.mock.calls.map(call => call[2])).toEqual([
      'Bearer fixture-token-a', 'Bearer fixture-token-b', 'Bearer fixture-token-b',
    ]);
  });
});
