import { useEffect, useRef, useState } from 'react';
import { applyAtlasMutation } from './atlasApi';

function mutationError(error) {
  if (error.status === 401 || error.code === '42501' || error.message === 'atlas_session_required' || error.code === 'PGRST301') {
    return 'Сессия недоступна. Войдите снова.';
  }
  if (/^(22|23)/.test(error.code ?? '')) {
    return 'Сервер отклонил данные. Проверьте поля и попробуйте снова.';
  }
  if (error.message === 'atlas_operation_mismatch') {
    return 'Сервер отклонил идентификатор операции. Повторите действие.';
  }
  return '';
}

export function useCloudAtlas(api) {
  const [atlas, setAtlas] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const lifetime = useRef(null);
  const running = useRef(false);
  const pending = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setLoadError('');
    api.load(controller.signal).then(result => {
      if (!controller.signal.aborted) setAtlas(result);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setLoadError('Не удалось загрузить личный атлас. Проверьте соединение и повторите попытку.');
      }
    });
    return () => controller.abort();
  }, [api, loadAttempt]);

  async function run(task) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    const { operation, onConfirmed, onConflict } = task;
    try {
      if (!task.refresh) {
        try {
          const result = await api.mutate(operation, signal);
          if (signal.aborted) return;
          pending.current = null;
          setAtlas(current => applyAtlasMutation(current, operation.target, result));
          onConfirmed?.(result);
          return;
        } catch (error) {
          if (signal.aborted) return;
          if (error.message !== 'atlas_revision_conflict') throw error;
          // The rejected mutation was rolled back. Retry only the refresh until it succeeds.
          task.refresh = true;
        }
      }
      const latest = await api.load(signal);
      if (signal.aborted) return;
      setAtlas(latest);
      pending.current = null;
      setProblem({ text: 'Запись изменилась в другой вкладке или на другом устройстве. Загружена актуальная версия. Проверьте её перед повтором действия.' });
      onConflict?.();
    } catch (error) {
      if (signal.aborted) return;
      const definitive = !task.refresh && mutationError(error);
      if (definitive) {
        pending.current = null;
        setProblem({ text: definitive });
      } else {
        setProblem(task.refresh
          ? { text: 'Запись изменилась. Не удалось загрузить актуальные данные.', retry: 'Обновить атлас' }
          : { text: 'Не удалось подтвердить изменение. Проверьте соединение и повторите операцию.', retry: 'Повторить операцию' });
      }
    } finally {
      if (!signal.aborted) {
        running.current = false;
        setBusy(false);
      }
    }
  }

  function mutate(operation, onConfirmed, onConflict) {
    if (!atlas || pending.current || running.current) return false;
    const task = { operation: { ...operation, id: crypto.randomUUID() }, onConfirmed, onConflict };
    pending.current = task;
    void run(task);
    return true;
  }

  return {
    atlas, loadError, retryLoad: () => setLoadAttempt(attempt => attempt + 1),
    busy, problem, mutate, retryMutation: () => { if (pending.current) void run(pending.current); },
  };
}
