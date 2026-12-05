import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

const STORAGE_KEY = 'mediapull.auth.user';
const NONCE_KEY = 'mediapull.auth.nonce';
const AUTH_ENDPOINT = '/api/auth/google';
const FALLBACK_CLIENT_ID = '692852964677-rtuf4dqbiee6855dkn5icmash15e34s7.apps.googleusercontent.com';

export type AuthUser = {
  name?: string;
  email: string;
  picture?: string;
  isPro: boolean;
};

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: Record<string, unknown>) => void;
          renderButton: (el: HTMLElement, options: Record<string, unknown>) => void;
          cancel: () => void;
          disableAutoSelect: () => void;
        };
      };
    };
  }
}

function readUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as AuthUser;
    return user?.email ? user : null;
  } catch {
    return null;
  }
}

function saveUser(user: AuthUser) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
}

function clearUser() {
  localStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(NONCE_KEY);
}

function randomNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function gsi() {
  return window.google?.accounts?.id ?? null;
}

function loadGsi() {
  if (gsi()) return Promise.resolve();
  const existing = document.querySelector<HTMLScriptElement>('script[data-gsi]');
  if (existing) {
    return new Promise<void>((resolve, reject) => {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('gsi_load')), { once: true });
    });
  }
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.dataset.gsi = '1';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('gsi_load'));
    document.head.appendChild(script);
  });
}

async function fetchClientId() {
  try {
    const res = await fetch(AUTH_ENDPOINT, { headers: { Accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json();
      if (data?.clientId) return data.clientId as string;
    }
  } catch { /* static preview */ }
  return FALLBACK_CLIENT_ID;
}

export function useAuth(buttonHost: RefObject<HTMLDivElement | null>) {
  const [user, setUser] = useState<AuthUser | null>(() => readUser());
  const [error, setError] = useState('');
  const generation = useRef(0);

  const renderButton = useCallback(async () => {
    const host = buttonHost.current;
    const id = gsi();
    if (!host || !id || readUser()) return;
    host.innerHTML = '';
    const clientId = await fetchClientId();
    const nonce = randomNonce();
    sessionStorage.setItem(NONCE_KEY, nonce);
    id.initialize({
      client_id: clientId,
      callback: (response: { credential?: string }) => {
        void (async () => {
          setError('');
          const credential = response?.credential;
          if (!credential) {
            setError('Could not read Google credential.');
            return;
          }
          try {
            const res = await fetch(AUTH_ENDPOINT, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ credential, nonce: sessionStorage.getItem(NONCE_KEY) || '' }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success || !data.user) {
              const map: Record<string, string> = {
                invalid_token: 'Google session could not be verified.',
                unverified_email: 'Email is not verified with Google.',
                missing_credential: 'Credential missing.',
                invalid_nonce: 'Session validation failed. Try again.',
              };
              throw new Error(map[data.error as string] || 'Sign-in failed.');
            }
            generation.current += 1;
            const next: AuthUser = {
              name: data.user.name,
              email: data.user.email,
              picture: data.user.picture,
              isPro: Boolean(data.user.isPro),
            };
            saveUser(next);
            setUser(next);
            id.cancel();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Sign-in failed.');
          }
        })();
      },
      nonce,
      auto_select: false,
      cancel_on_tap_outside: true,
      context: 'signin',
      ux_mode: 'popup',
      itp_support: true,
    });
    const width = Math.max(host.parentElement?.offsetWidth ?? 0, 200);
    id.renderButton(host, {
      theme: 'filled_black',
      size: 'large',
      type: 'standard',
      shape: 'rectangular',
      text: 'signin_with',
      locale: 'en',
      width,
    });
  }, [buttonHost]);

  useEffect(() => {
    let active = true;
    const gen = ++generation.current;

    (async () => {
      const stored = readUser();
      if (stored) {
        try {
          const res = await fetch('/api/auth/license', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ email: stored.email }),
          });
          const data = await res.json().catch(() => ({}));
          if (active && gen === generation.current && res.ok && data.success) {
            const next = { ...stored, isPro: Boolean(data.isPro) };
            saveUser(next);
            setUser(next);
            return;
          }
        } catch { /* keep cached user */ }
        if (active) setUser(stored);
        return;
      }
      try {
        await loadGsi();
        if (active) await renderButton();
      } catch {
        if (active) setError('Google sign-in is unavailable right now.');
      }
    })();

    return () => { active = false; };
  }, [renderButton]);

  const signOut = () => {
    generation.current += 1;
    clearUser();
    setUser(null);
    setError('');
    const id = gsi();
    if (id) {
      try { id.cancel(); } catch { /* noop */ }
      try { id.disableAutoSelect(); } catch { /* noop */ }
    }
    void renderButton();
  };

  return { user, error, signOut };
}