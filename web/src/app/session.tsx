import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Locale, MeDto, SettingsDto, Theme } from '../../../shared/contracts/settings';
import { ACCESS_LOGOUT_PATH, ApiFailure, apiJson } from '../lib/api';
import { I18nProvider } from '../lib/i18n';
import { applyTheme } from '../lib/theme';

export type SessionState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | {
      kind: 'ready';
      settings: SettingsDto;
      role: MeDto['role'];
      displayName: string;
      photoVersion: number | null;
    }
  | { kind: 'auth_required' }
  | { kind: 'forbidden' }
  | { kind: 'error'; code: string; requestId: string | null };

interface Session {
  state: SessionState;
  /** Report an API failure from any screen: 401/403 end the session view. */
  reportFailure: (failure: unknown) => void;
  setSettings: (settings: SettingsDto) => void;
  /** The person's own new name or photo (T149): the sidebar follows at once. */
  setProfile: (me: MeDto) => void;
  /** Called by private routes only; public routes never call the API. */
  start: () => void;
  retry: () => void;
  logout: () => void;
}

const SessionContext = createContext<Session | null>(null);

/** Default before an authenticated fetch: Bengali, system theme (docs/05_Schema.md settings). */
const DEFAULT_LOCALE: Locale = 'bn';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ kind: 'idle' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (attempt === 0) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const me = await apiJson<MeDto>('/api/v1/me');
        const settings = await apiJson<SettingsDto>('/api/v1/settings');
        // ADR11: older servers send no role; only an explicit 'member' changes wording.
        if (!cancelled)
          setState({
            kind: 'ready',
            settings,
            role: me.role === 'member' ? 'member' : 'owner',
            ...profileOf(me),
          });
      } catch (err) {
        if (!cancelled) setState(toState(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const theme: Theme = state.kind === 'ready' ? state.settings.theme : 'system';
  const locale: Locale = state.kind === 'ready' ? state.settings.locale : DEFAULT_LOCALE;

  useEffect(() => {
    applyTheme(document.documentElement, theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const reportFailure = useCallback((failure: unknown) => {
    if (failure instanceof ApiFailure && (failure.code === 'AUTH_REQUIRED' || failure.code === 'FORBIDDEN')) {
      setState(toState(failure));
    }
  }, []);

  const value = useMemo<Session>(
    () => ({
      state,
      reportFailure,
      setSettings: (settings) =>
        setState((current) => ({
          kind: 'ready',
          settings,
          role: current.kind === 'ready' ? current.role : 'owner',
          displayName: current.kind === 'ready' ? current.displayName : '',
          photoVersion: current.kind === 'ready' ? current.photoVersion : null,
        })),
      setProfile: (me) =>
        setState((current) => (current.kind === 'ready' ? { ...current, ...profileOf(me) } : current)),
      start: () => {
        setState((current) => (current.kind === 'idle' ? { kind: 'loading' } : current));
        setAttempt((n) => (n === 0 ? 1 : n));
      },
      retry: () => {
        setState({ kind: 'loading' });
        setAttempt((n) => n + 1);
      },
      logout: () => {
        // Drop private in-memory state first, then leave through the fixed Access logout path.
        setState({ kind: 'loading' });
        window.location.assign(ACCESS_LOGOUT_PATH);
      },
    }),
    [state, reportFailure],
  );

  return (
    <SessionContext.Provider value={value}>
      <I18nProvider locale={locale}>{children}</I18nProvider>
    </SessionContext.Provider>
  );
}

function profileOf(me: MeDto): { displayName: string; photoVersion: number | null } {
  return {
    displayName: typeof me.display_name === 'string' ? me.display_name : '',
    photoVersion: typeof me.photo_version === 'number' ? me.photo_version : null,
  };
}

function toState(err: unknown): SessionState {
  if (err instanceof ApiFailure) {
    if (err.code === 'AUTH_REQUIRED') return { kind: 'auth_required' };
    if (err.code === 'FORBIDDEN') return { kind: 'forbidden' };
    return { kind: 'error', code: err.code, requestId: err.requestId };
  }
  return { kind: 'error', code: 'UNKNOWN', requestId: null };
}

export function useSession(): Session {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
