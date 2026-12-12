import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function MockLogin({ onLogin, error, returning }) {
  const heading = useRef(null);
  const [name, setName] = useState(''), [email, setEmail] = useState('');
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return <main className="mock-login">
    <Card className="mock-login-card">
      <div className="eyebrow">ELSEWHERE · ЛИЧНЫЙ АТЛАС</div>
      <h1 ref={heading} tabIndex={-1}>Вход в деморежим</h1>
      <p>Войдите в деморежим, чтобы открыть свой атлас путешествий.</p>
      <p className="helper">Это демонстрационный вход без проверки учётных данных и настоящей защиты данных. Атлас остаётся общим для этого браузера и адреса сайта.</p>
      <p className="helper">Имя и email сохраняются только в этой вкладке и не отправляются на сервер. Можно использовать вымышленные данные.</p>
      {returning && <p className="helper">Черновики сохранены в этой вкладке и будут доступны после повторного входа. При перезагрузке или закрытии страницы несохранённые изменения исчезнут.</p>}
      {error && <Alert aria-label="Ошибка демонстрационной сессии">{error}</Alert>}
      <form onSubmit={event => { event.preventDefault(); onLogin({ name, email }); }}>
        <Label className="field" htmlFor="mock-name">Имя<Input id="mock-name" name="name" autoComplete="name" required value={name} onChange={event => setName(event.target.value)} /></Label>
        <Label className="field" htmlFor="mock-email">Email<Input id="mock-email" name="email" type="email" autoComplete="email" required pattern={'[^\\s@]+@[^\\s@]+\\.[^\\s@]+'} value={email} onChange={event => setEmail(event.target.value)} /></Label>
        <Button className="primary full" type="submit">Войти в деморежим</Button>
      </form>
    </Card>
  </main>;
}
