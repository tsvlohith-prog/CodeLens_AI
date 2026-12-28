import { useCallback, useEffect, useState } from 'react';
import type { ConnectionState } from '../components/StatusBadge';
import { fetchBackendHealth, type HealthResponse } from '../services/api';

export interface BackendHealthSnapshot {
  state: ConnectionState;
  health: HealthResponse | null;
  errorMessage: string | null;
  lastChecked: string | null;
  retry: () => void;
}

export function useBackendHealth(): BackendHealthSnapshot {
  const [state, setState] = useState<ConnectionState>('checking');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);

  const checkConnection = useCallback(async (signal?: AbortSignal) => {
    setState('checking');
    setErrorMessage(null);

    try {
      const result = await fetchBackendHealth(signal);
      if (signal?.aborted) {
        return;
      }
      setHealth(result);
      setState(result.status === 'ok' ? 'connected' : 'disconnected');
      setLastChecked(new Date().toLocaleTimeString());
    } catch (error) {
      if (signal?.aborted) {
        return;
      }
      setHealth(null);
      setState('disconnected');
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to reach the backend server.',
      );
      setLastChecked(new Date().toLocaleTimeString());
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkConnection(controller.signal);
    return () => controller.abort();
  }, [checkConnection]);

  const retry = useCallback(() => {
    void checkConnection();
  }, [checkConnection]);

  return { state, health, errorMessage, lastChecked, retry };
}
