import { useEffect, useState } from 'react';

export const repo = 'https://github.com/earslaner2001/MediaPull';
export const releases = `${repo}/releases/latest`;
const api = 'https://api.github.com/repos/earslaner2001/MediaPull';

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
  return pending ??= request('/releases/latest').then(data => {
    const files = (Array.isArray(data.assets) ? data.assets : []).filter(
      (a: {name?: string; browser_download_url?: string}) =>
        /\.exe$/i.test(a.name ?? '') &&
        a.browser_download_url?.startsWith(`${repo}/releases/download/`)
    );
    const asset = files.find((a: { name: string }) => /setup|installer/i.test(a.name)) ?? files[0];
    if (!asset) throw new Error('No installer');
    return asset.browser_download_url as string;
  }).catch(() => { pending = undefined; return null; });
}

function cachedStars() {
  try {
    const value = Number(localStorage.getItem('mediapull:stars'));
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  } catch { return 0; }
}

export function useRepository() {
  const [stars, setStars] = useState(cachedStars);
  const [installer, setInstaller] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    getInstaller().then(url => { if (active) setInstaller(url); });
    request('').then(({ stargazers_count: n }) => {
      if (!active || !Number.isSafeInteger(n) || n < 0) return;
      setStars(n);
      try { localStorage.setItem('mediapull:stars', String(n)); } catch { /* Optional cache. */ }
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return { stars, installer };
}
