import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, fetchDashboard } from '../lib/api';
import type { DashboardSnapshot } from '../lib/types';

type LoadMode = 'initial' | 'manual' | 'silent';

export function useDashboard(range: 30 | 90) {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  const seqRef = useRef(0);
  const busyRef = useRef(false);

  const load = useCallback(
    async (mode: LoadMode) => {
      if (mode === 'silent' && busyRef.current) return;
      const seq = ++seqRef.current;
      busyRef.current = true;
      if (mode === 'initial') {
        setInitialLoading(true);
        setError(null);
      }
      if (mode === 'manual') setSyncing(true);
      try {
        const data = await fetchDashboard(range);
        if (seq !== seqRef.current) return;
        setSnapshot(data);
        setLastSync(new Date());
        setError(null);
      } catch (err) {
        if (seq !== seqRef.current) return;
        const message =
          err instanceof ApiError ? err.message : '加载看板数据失败，请稍后重试';
        setError(message);
      } finally {
        if (seq === seqRef.current) {
          busyRef.current = false;
          setInitialLoading(false);
          setSyncing(false);
        }
      }
    },
    [range],
  );

  useEffect(() => {
    void load('initial');
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load('silent');
    }, 5000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void load('silent');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  const refresh = useCallback(() => load('manual'), [load]);
  const reload = useCallback(() => load('initial'), [load]);

  const mutate = useCallback(
    (updater: (current: DashboardSnapshot) => DashboardSnapshot) => {
      setSnapshot((current) => (current ? updater(current) : current));
    },
    [],
  );

  return { snapshot, initialLoading, syncing, error, lastSync, refresh, reload, mutate };
}
