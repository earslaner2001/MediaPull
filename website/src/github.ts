import { useEffect, useState } from 'react';

export const repo = 'https://github.com/earslaner2001/MediaPull';
export const releases = `${repo}/releases/latest`;
const api = 'https://api.github.com/repos/earslaner2001/MediaPull';

/** Unauthenticated GitHub REST is 60 req/hr/IP; avoid hammering on every visit. */
const CACHE_TTL_MS = 60 * 60 * 1000;
const keys = {
  stars: 'mediapull:stars',
  starsAt: 'mediapull:stars:at',
  installer: 'mediapull:installer',
  installerAt: 'mediapull:installer:at',
} as const;

function store(key: string, atKey: string, value: string) {
  try {
    localStorage.setItem(key, value);
    localStorage.setItem(atKey, String(Date.now()));
  } catch { /* Private mode / quota. */ }
}

function fresh<T>(key: string, atKey: string, parse: (raw: string) => T | null): T | null {
  try {
    const at = Number(localStorage.getItem(atKey));
    if (!Number.isFinite(at) || Date.now() - at > CACHE_TTL_MS) return null;
    const raw = localStorage.getItem(key);
    if (raw == null) return null;
    return parse(raw);
  } catch {
    return null;
  }
}

function staleStars(): number {
  try {
    const value = Number(localStorage.getItem(keys.stars));
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

async function request(path: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(api + path, { signal: controller.signal });
    if (!response.ok) throw new Error('GitHub unavailable');
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

let pending: Promise<string | null> | undefined;
export function getInstaller() {
  const cached = fresh(keys.installer, keys.installerAt, url =>
    url.startsWith(`${repo}/releases/download/`) ? url : null
  );
  if (cached) return Promise.resolve(cached);

  return pending ??= request('/releases/latest').then(data => {
    const files = (Array.isArray(data.assets) ? data.assets : []).filter(
      (a: { name?: string; browser_download_url?: string }) =>
        /\.exe$/i.test(a.name ?? '') &&
        a.browser_download_url?.startsWith(`${repo}/releases/download/`)
    );
    const asset = files.find((a: { name: string }) => /setup|installer/i.test(a.name)) ?? files[0];
    if (!asset) throw new Error('No installer');
    const url = asset.browser_download_url as string;
    store(keys.installer, keys.installerAt, url);
    return url;
  }).catch(() => {
    pending = undefined;
    try {
      const url = localStorage.getItem(keys.installer);
      if (url?.startsWith(`${repo}/releases/download/`)) return url;
    } catch { /* ignore */ }
    return null;
  });
}

export function useRepository() {
  const [stars, setStars] = useState(() =>
    fresh(keys.stars, keys.starsAt, raw => {
      const n = Number(raw);
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }) ?? staleStars()
  );
  const [installer, setInstaller] = useState<string | null>(() =>
    fresh(keys.installer, keys.installerAt, url =>
      url.startsWith(`${repo}/releases/download/`) ? url : null
    )
  );

  useEffect(() => {
    let active = true;
    getInstaller().then(url => { if (active && url) setInstaller(url); });

    const cachedCount = fresh(keys.stars, keys.starsAt, raw => {
      const n = Number(raw);
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    });
    if (cachedCount != null) {
      setStars(cachedCount);
      return () => { active = false; };
    }

    request('').then(({ stargazers_count: n }) => {
      if (!active || !Number.isSafeInteger(n) || n < 0) return;
      setStars(n);
      store(keys.stars, keys.starsAt, String(n));
    }).catch(() => {
      if (active) setStars(staleStars());
    });

    return () => { active = false; };
  }, []);

  return { stars, installer };
}