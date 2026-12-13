import AtlasWorkspace from './AtlasWorkspace';
import { createAtlasApi } from './atlasApi';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function isNetworkError(error) {
  return error?.name === 'AuthRetryableFetchError' || error?.code === 'request_timeout' || error instanceof TypeError;
}

function AuthCard({ title, children }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return <main className="auth-screen" aria-labelledby="auth-title">
    <Card className="auth-card">
      <div className="eyebrow">ELSEWHERE · ЛИЧНЫЙ АТЛАС</div>
      <h1 id="auth-title" ref={heading} tabIndex={-1}>{title}</h1>
      {children}
    </Card>
  </main>;
}

function SignIn({ auth, sessionError, signingOut, logoutError }) {
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || signingOut) return;
    const emailField = event.currentTarget.elements.namedItem('email');
    const passwordField = event.currentTarget.elements.namedItem('password');
    const email = emailField.value.trim();
    const password = passwordField.value;

    if (!email || emailField.validity.typeMismatch) {
      setFailure({ field: 'email', text: 'Введите корректный email.' });
      emailField.focus();
      return;
    }
    if (!password) {
      setFailure({ field: 'password', text: 'Введите пароль.' });
      passwordField.focus();
      return;
    }

    submitting.current = true;
    setPending(true);
    setFailure(null);
    passwordField.value = '';
    try {
      const { error } = await auth.signInWithPassword({ email, password });
      if (error) throw error;
    } catch (error) {
      let text = 'Не удалось войти. Повторите попытку.';
      if (error?.code === 'invalid_credentials') text = 'Неверный email или пароль.';
      else if (error?.code === 'email_address_invalid') text = 'Введите корректный email.';
      else if (isNetworkError(error)) text = 'Не удалось подключиться к сервису входа. Проверьте интернет и повторите попытку.';
      setFailure({ text });
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  const disabled = pending || signingOut;
  const error = failure?.text || (!disabled && (logoutError || sessionError));
  return <AuthCard title="Вход">
    {error && <Alert id="sign-in-error">{error}</Alert>}
    <form noValidate onSubmit={submit} aria-busy={pending}>
      <Label className="field" htmlFor="auth-email">Email
        <Input id="auth-email" name="email" type="email" autoComplete="username" required disabled={disabled}
          aria-invalid={failure?.field === 'email'} aria-describedby={failure?.field === 'email' ? 'sign-in-error' : undefined} />
      </Label>
      <Label className="field" htmlFor="auth-password">Пароль
        <Input id="auth-password" name="password" type="password" autoComplete="current-password" required disabled={disabled}
          aria-invalid={failure?.field === 'password'} aria-describedby={failure?.field === 'password' ? 'sign-in-error' : undefined} />
      </Label>
      <Button className="primary full" type="submit" disabled={disabled}>{pending ? 'Входим…' : 'Войти'}</Button>
    </form>
    {disabled && <p className="helper" role="status">{pending ? 'Проверяем данные входа…' : 'Завершаем выход…'}</p>}
  </AuthCard>;
}

export default function AuthScreen({ client }) {
  const auth = client?.auth;
  const [account, setAccount] = useState(null);
  const currentSession = useRef(null);
  const generation = useRef(0);
  const { user, scope } = account ?? {};
  const atlasApi = useMemo(() => scope && createAtlasApi(client, () => {
    const current = currentSession.current;
    return current?.scope === scope ? current.accessToken : null;
  }), [client, scope]);
  const [restoring, setRestoring] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [logoutFailure, setLogoutFailure] = useState(null);
  const logoutPending = useRef(false);

  useEffect(() => {
    if (!auth) return;
    let active = true;
    let sessionChanged = false;

    function applySession(session) {
      const previous = currentSession.current;
      const nextScope = session && previous?.userId === session.user.id
        ? previous.scope : ++generation.current;
      currentSession.current = session && {
        userId: session.user.id, scope: nextScope, accessToken: session.access_token,
      };
      setAccount(session && { user: session.user, scope: nextScope });
    }

    const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
      if (!active || event === 'INITIAL_SESSION') return;
      sessionChanged = true;
      applySession(session);
      setSessionError('');
      if (event === 'SIGNED_IN') setLogoutFailure(null);
      setRestoring(false);
    });

    async function restore() {
      try {
        const { data, error } = await auth.getSession();
        if (error) throw error;
        if (active && !sessionChanged) applySession(data.session ?? null);
      } catch (error) {
        if (active && !sessionChanged) setSessionError(isNetworkError(error)
          ? 'Не удалось восстановить сессию. Проверьте интернет и войдите снова.'
          : 'Не удалось восстановить сессию. Войдите снова.');
      } finally {
        if (active && !sessionChanged) setRestoring(false);
      }
    }

    restore();
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [auth]);

  async function signOut() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    setSigningOut(true);
    setLogoutFailure(null);
    try {
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch (error) {
      setLogoutFailure({ userId: user.id, network: isNetworkError(error) });
    } finally {
      logoutPending.current = false;
      setSigningOut(false);
    }
  }

  if (!auth) return <AuthCard title="Вход">
    <Alert>Сервис входа не настроен. Проверьте настройки Supabase.</Alert>
  </AuthCard>;
  if (restoring) return <AuthCard title="Вход">
    <p role="status">Восстанавливаем сессию…</p>
  </AuthCard>;
  if (!user) return <SignIn auth={auth} sessionError={sessionError} signingOut={signingOut}
    logoutError={logoutFailure ? 'Вы вышли в этом браузере. Сервис входа не подтвердил завершение сессии.' : ''} />;

  return <AtlasWorkspace key={scope} api={atlasApi} email={user.email}
    onSignOut={signOut} signingOut={signingOut}
    logoutError={logoutFailure?.userId === user.id ? (logoutFailure.network
      ? 'Не удалось выйти. Проверьте интернет и повторите попытку.'
      : 'Не удалось выйти. Повторите попытку.') : ''} />;
}
