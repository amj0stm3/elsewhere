import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://elsewhere.example.test');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test-fixture');
});

describe('Конфигурация Supabase', () => {
  it('создаёт клиент с сохранением сессии и отключённой обработкой ссылок', async () => {
    await import('../../src/supabase.js');
    expect(createClient).toHaveBeenCalledExactlyOnceWith(
      'https://elsewhere.example.test',
      'sb_publishable_test-fixture',
      { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } },
    );
  });

  it.each([
    ['VITE_SUPABASE_URL', undefined],
    ['VITE_SUPABASE_URL', 'invalid-url'],
    ['VITE_SUPABASE_URL', 'http://elsewhere.example.test'],
    ['VITE_SUPABASE_PUBLISHABLE_KEY', undefined],
    ['VITE_SUPABASE_PUBLISHABLE_KEY', 'non-publishable-test-key'],
  ])('оставляет вход отключённым при непригодной настройке %s', async (variable, value) => {
    vi.stubEnv(variable, value);
    const { supabase } = await import('../../src/supabase.js');
    expect(supabase).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });
});
