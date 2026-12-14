// SECURITY: Properly isolated preload script
// Uses contextBridge to safely expose specific APIs to renderer
const { ipcRenderer, shell, contextBridge } = require('electron');

// Sandboxed preload cannot require app modules. This gate must accept the same
// URLs as src/renderer/format-state.js; the parity test locks that.
function isSupportedMediaUrl(raw) {
  const twitterHosts = new Set([
    'twitter.com',
    'www.twitter.com',
    'mobile.twitter.com',
    'x.com',
    'www.x.com'
  ]);
  const youtubeHosts = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtu.be'
  ]);
  const tiktokStandard =
    /^https?:\/\/(?:(?:www|m)\.)?tiktok\.com\/@[^/?#\s]+\/video\/\d+\/?(?:[?#][^\s]*)?$/i;
  const tiktokShort =
    /^https?:\/\/(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9_-]+\/?(?:[?#][^\s]*)?$/i;
  const tiktokWebShort =
    /^https?:\/\/(?:(?:www|m)\.)?tiktok\.com\/t\/[A-Za-z0-9_-]+\/?(?:[?#][^\s]*)?$/i;
  const instagramPost =
    /^https?:\/\/(?:(?:www|m)\.)?instagram\.com\/(?:(?!(?:stories|highlights|explore|accounts)\/)[A-Za-z0-9._]+\/)?(reels?|p|tv)\/(?!audio(?:[/?#]|$))([A-Za-z0-9_-]{5,64})\/?(?:[?#][^\s]*)?$/i;

  const value = String(raw || '').trim();
  let host = '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      host = parsed.hostname.toLowerCase();
    }
  } catch {
    host = '';
  }

  const tiktok = tiktokStandard.test(value) || tiktokShort.test(value) || tiktokWebShort.test(value);
  const twitter = twitterHosts.has(host);
  const youtube = youtubeHosts.has(host) || host.endsWith('.youtube.com');
  const instagram = instagramPost.test(value);
  return twitter || youtube || tiktok || instagram;
}

function on(channel, handler) {
  const wrapped = (_event, ...args) => handler(...args);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

// SECURITY: All exposed APIs are explicitly defined and sandboxed
const mediaPullAPI = {
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  licenseCheck: () => ipcRenderer.invoke('license:check'),
  licenseActivate: (key) => ipcRenderer.invoke('license:activate', key),
  licenseLogout: () => ipcRenderer.invoke('license:logout'),
  onLicenseUpdated: (handler) => on('license:updated', handler),
  onLicenseRequired: (handler) => on('license:required', handler),

  startDownload: (url, format) => {
    const value = typeof url === 'string' ? url.trim() : '';
    if (!isSupportedMediaUrl(value)) return false;
    ipcRenderer.send('start-ytdlp', value, format);
    return true;
  },
  pauseDownload: () => ipcRenderer.send('pause-ytdlp'),
  resumeDownload: () => ipcRenderer.send('resume-ytdlp'),
  stopDownload: () => ipcRenderer.send('stop-ytdlp'),
  onDownloadProgress: (handler) => on('download-progress', handler),
  onDownloadLog: (handler) => on('download-log', handler),
  onDownloadPhase: (handler) => on('download-phase', handler),
  onDownloadStream: (handler) => on('download-stream', handler),
  onDownloadPaused: (handler) => on('download-paused', handler),
  onDownloadResumed: (handler) => on('download-resumed', handler),
  onDownloadCancelled: (handler) => on('download-cancelled', handler),
  onDownloadComplete: (handler) => on('download-complete', handler),
  onDownloadError: (handler) => on('download-error', handler),

  windowMinimize: () => ipcRenderer.send('window-minimize'),
  windowMaximize: () => ipcRenderer.send('window-maximize'),
  windowClose: () => ipcRenderer.send('window-close'),
  onWindowMaximized: (handler) => on('window-maximized', handler),

  // The cookies.txt path is chosen and stored by the main process only; the
  // renderer never supplies a file path.
  instagramCookiesStatus: () => ipcRenderer.invoke('instagram-cookies:status'),
  instagramCookiesChoose: () => ipcRenderer.invoke('instagram-cookies:choose'),
  instagramCookiesClear: () => ipcRenderer.invoke('instagram-cookies:clear'),

  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  notify: (payload) => ipcRenderer.send('app-notify', payload),
  openExternal: (url) => {
    // SECURITY: Validate URL before opening
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      return shell.openExternal(url);
    }
    return Promise.resolve(false);
  }
};

// SECURITY: Use contextBridge for proper isolation
contextBridge.exposeInMainWorld('mediaPullAPI', mediaPullAPI);
