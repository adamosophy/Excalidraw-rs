import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserPreferencesPayload } from '../types';

export interface UseUserHeaderStateOptions {
  userIdentityKey?: string | null;
  sessionToken?: string | null;
  enabled?: boolean;
  defaultCollapsed?: Record<string, boolean>;
}

const PREF_PREFIX = 'header.';

function collapsedKey(panelId: string): string {
  return `${PREF_PREFIX}${panelId}.collapsed`;
}

function helpKey(panelId: string): string {
  return `${PREF_PREFIX}${panelId}.help`;
}

export function useUserHeaderState({
  userIdentityKey = null,
  sessionToken = null,
  enabled = true,
  defaultCollapsed = {},
}: UseUserHeaderStateOptions = {}) {
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [loadedForKey, setLoadedForKey] = useState<string | null>(null);
  const defaultCollapsedRef = useRef(defaultCollapsed);
  defaultCollapsedRef.current = defaultCollapsed;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const identityMarker = userIdentityKey || 'anonymous';
    const headers: Record<string, string> = {};
    if (sessionToken) headers['X-GitHub-Session'] = sessionToken;

    fetch('/api/user/preferences', {
      cache: 'no-store',
      headers: Object.keys(headers).length ? headers : undefined,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as UserPreferencesPayload;
      })
      .then((payload) => {
        if (cancelled || !payload || !payload.ok) return;
        const next: Record<string, boolean> = {};
        const raw = payload.preferences || {};
        for (const [k, v] of Object.entries(raw)) {
          if (k.startsWith(PREF_PREFIX) && typeof v === 'boolean') {
            next[k] = v;
          }
        }
        setPrefs(next);
        setLoadedForKey(identityMarker);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedForKey(identityMarker);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userIdentityKey, sessionToken, enabled]);

  const persistPreference = useCallback(
    async (prefKey: string, value: boolean) => {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (sessionToken) headers['X-GitHub-Session'] = sessionToken;
        await fetch('/api/user/preferences', {
          method: 'PUT',
          headers,
          body: JSON.stringify({ key: prefKey, value }),
        });
      } catch {
        // Ignore transient offline errors; UI state remains consistent in memory
      }
    },
    [sessionToken],
  );

  const isCollapsed = useCallback(
    (panelId: string, fallback?: boolean): boolean => {
      const k = collapsedKey(panelId);
      if (Object.prototype.hasOwnProperty.call(prefs, k)) {
        return Boolean(prefs[k]);
      }
      if (typeof fallback === 'boolean') return fallback;
      if (Object.prototype.hasOwnProperty.call(defaultCollapsedRef.current, panelId)) {
        return Boolean(defaultCollapsedRef.current[panelId]);
      }
      return false;
    },
    [prefs],
  );

  const setCollapsed = useCallback(
    (panelId: string, collapsed: boolean) => {
      const k = collapsedKey(panelId);
      setPrefs((prev) => ({ ...prev, [k]: collapsed }));
      void persistPreference(k, collapsed);
    },
    [persistPreference],
  );

  const toggleCollapsed = useCallback(
    (panelId: string, fallback?: boolean) => {
      const current = isCollapsed(panelId, fallback);
      setCollapsed(panelId, !current);
    },
    [isCollapsed, setCollapsed],
  );

  const isHelpOpen = useCallback(
    (panelId: string): boolean => {
      const k = helpKey(panelId);
      return Boolean(prefs[k]);
    },
    [prefs],
  );

  const setHelpOpen = useCallback(
    (panelId: string, open: boolean) => {
      const k = helpKey(panelId);
      setPrefs((prev) => ({ ...prev, [k]: open }));
      void persistPreference(k, open);
    },
    [persistPreference],
  );

  const toggleHelp = useCallback(
    (panelId: string) => {
      const current = isHelpOpen(panelId);
      setHelpOpen(panelId, !current);
    },
    [isHelpOpen, setHelpOpen],
  );

  return {
    loaded: loadedForKey !== null,
    isCollapsed,
    setCollapsed,
    toggleCollapsed,
    isHelpOpen,
    setHelpOpen,
    toggleHelp,
  };
}
