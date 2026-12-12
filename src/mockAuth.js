export const MOCK_SESSION_KEY = 'elsewhere:mock-session:v1';
const DEMO_USER = Object.freeze({ id: 'demo', name: 'Демонстрационный пользователь' });
const validProfile = user => typeof user?.name === 'string' && !!user.name.trim() && typeof user.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email);

export function loadMockSession() {
  try {
    const raw = sessionStorage.getItem(MOCK_SESSION_KEY);
    if (raw === null) return { user: null, error: '' };
    const session = JSON.parse(raw);
    // Keep existing one-button demo sessions readable without touching the atlas.
    const legacy = session?.user?.name === DEMO_USER.name && session.user.email === undefined;
    if (session?.version !== 1 || session.user?.id !== DEMO_USER.id || (!legacy && !validProfile(session.user))) {
      return { user: null, error: 'Демонстрационная сессия повреждена или имеет неподдерживаемый формат. Войдите в деморежим заново. Атлас не изменён.' };
    }
    return { user: legacy ? DEMO_USER : { id: 'demo', name: session.user.name.trim(), email: session.user.email.trim().toLowerCase() }, error: '' };
  } catch {
    return { user: null, error: 'Не удалось прочитать демонстрационную сессию. Попробуйте войти в деморежим заново. Атлас не изменён.' };
  }
}

export function startMockSession(profile) {
  const user = { id: 'demo', name: typeof profile?.name === 'string' ? profile.name.trim() : '', email: typeof profile?.email === 'string' ? profile.email.trim().toLowerCase() : '' };
  if (!validProfile(user)) return { user: null, error: 'Введите имя и корректный email, например name@example.com.' };
  try {
    sessionStorage.setItem(MOCK_SESSION_KEY, JSON.stringify({ version: 1, user }));
    return { user, error: '' };
  } catch {
    return { user: null, error: 'Не удалось сохранить демонстрационную сессию. Вход не выполнен. Проверьте доступ к хранилищу вкладки и повторите. Атлас не изменён.' };
  }
}

export function endMockSession() {
  try {
    sessionStorage.removeItem(MOCK_SESSION_KEY);
    return { error: '' };
  } catch {
    return { error: 'Не удалось завершить демонстрационную сессию. Выход не выполнен. Повторите попытку. Атлас и черновики не изменены.' };
  }
}
