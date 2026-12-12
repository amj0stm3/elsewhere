// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthScreen from '../../src/AuthScreen.jsx';

const accountA = { user: { id: 'account-a', email: 'a@example.test' } };
const accountB = { user: { id: 'account-b', email: 'b@example.test' } };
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

let root;
let container;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.restoreAllMocks();
});

async function render(auth) {
  await act(async () => { root.render(<AuthScreen auth={auth} />); });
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
    expect(container.querySelector('input, textarea, canvas')).toBeNull();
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
