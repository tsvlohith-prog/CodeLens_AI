import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_ROUTE,
  parseRouteFromHash,
  type RouteId,
} from '../types/navigation';

/**
 * Lightweight hash-based router supporting browser back/forward
 * with zero extra dependencies.
 */
export function useHashRoute(): [RouteId, (next: RouteId) => void] {
  const [route, setRoute] = useState<RouteId>(() =>
    parseRouteFromHash(window.location.hash),
  );

  useEffect(() => {
    const syncFromHash = () => {
      setRoute(parseRouteFromHash(window.location.hash));
    };

    if (!window.location.hash) {
      window.history.replaceState(null, '', `#${DEFAULT_ROUTE}`);
    }

    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('popstate', syncFromHash);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('popstate', syncFromHash);
    };
  }, []);

  const navigate = useCallback((next: RouteId) => {
    const targetHash = `#${next}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    } else {
      setRoute(next);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return [route, navigate];
}
