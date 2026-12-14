/**
 * Instagram download plan for yt-dlp (Reels, /p/ posts, IGTV).
 * Public posts are requested without cookies. The user's cookies.txt is used
 * only after Instagram answers the anonymous request with a login wall, and
 * yt-dlp never gets the user's file: it rewrites the file passed to --cookies,
 * so it gets a temp copy holding only the instagram.com entries.
 * A carousel is a playlist whose indexes also count photo slides, so the post
 * is probed first and the first slide that has a video stream is downloaded.
 * Sources are often VP9 + HE-AAC 44.1 kHz in MKV, so every video output is
 * recoded here and never remuxed or stream-copied.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isInstagramUrl } = require('../renderer/format-state');

// Same stable desktop Chrome as the TikTok retry path.
const INSTAGRAM_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.8127.89 Safari/537.36';

const INSTAGRAM_BEST_VIDEO = 'bv*+ba/b';

// Marks the downloaded source so it never collides with the encoded output.
const INSTAGRAM_RAW_MARKER = '.ig-src';

// Instagram titles are "Video by <username>" for every post of an account;
// the id keeps two posts of the same account apart.
const INSTAGRAM_OUTPUT_NAME = '%(title)s [%(id)s]';

const INSTAGRAM_PHOTO_ONLY_MESSAGE =
  'Bu Instagram gönderisi yalnızca fotoğraf içeriyor (video akışı bulunamadı).';

const INSTAGRAM_WORKSPACE_PREFIX = 'mediapull-ig-';
const NETSCAPE_COOKIE_HEADER = '# Netscape HTTP Cookie File';
const MAX_COOKIES_FILE_BYTES = 32 * 1024 * 1024;
const STALE_WORKSPACE_MS = 60 * 60 * 1000;

const VIDEO_EXTS = /^(mp4|m4v|mov|webm|mkv)$/i;
const IMAGE_EXTS = /^(jpe?g|png|webp|heic|gif)$/i;

const LOGIN_WALL_CODES = new Set(['LOGIN_REQUIRED', 'RATE_LIMITED', 'HTTP_FORBIDDEN']);

const KNOWN_FORMATS = new Set([
  'bestaudio',
  'yt-wav',
  'yt-prores',
  'yt-4k-avc1',
  'yt-1080-avc1'
]);

function normalizeFormatKey(format) {
  return KNOWN_FORMATS.has(format) ? format : 'yt-1080-avc1';
}

// First video and first audio stream only, even dimensions for yuv420p, and a
// constant frame rate: Instagram sources are frequently VFR.
const NLE_STREAM_ARGS = [
  '-map', '0:v:0',
  '-map', '0:a:0?',
  '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
  '-fps_mode', 'cfr'
];

function buildInstagramTranscodePlan(format) {
  const key = normalizeFormatKey(format);
  if (key === 'bestaudio' || key === 'yt-wav') return null;
  if (key === 'yt-prores') {
    return {
      container: 'mov',
      ffmpegArgs: [
        ...NLE_STREAM_ARGS,
        '-c:v', 'prores_ks',
        '-profile:v', '3',
        '-vendor', 'apl0',
        '-pix_fmt', 'yuv422p10le',
        '-c:a', 'pcm_s16le',
        '-ar', '48000'
      ]
    };
  }
  return {
    container: 'mp4',
    ffmpegArgs: [
      ...NLE_STREAM_ARGS,
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-crf', '20',
      '-preset', 'fast',
      '-profile:v', 'high',
      '-tag:v', 'avc1',
      '-c:a', 'aac',
      '-ar', '48000',
      '-b:a', '192k',
      '-movflags', '+faststart'
    ]
  };
}

function buildInstagramRequestArgs({ cookieJar = null } = {}) {
  const args = [
    '--user-agent', INSTAGRAM_BROWSER_USER_AGENT,
    '--add-header', 'Accept-Language:en-US,en;q=0.9'
  ];
  if (cookieJar) {
    args.push('--cookies', cookieJar, '--sleep-requests', '1');
  }
  return args;
}

// --ignore-no-formats-error keeps photo slides as format-less entries. Without
// it yt-dlp exits 1 on a mixed carousel even though it also holds videos.
function buildInstagramProbeArgs(url, options) {
  return [
    ...buildInstagramRequestArgs(options),
    '--force-ipv4',
    '--no-check-certificates',
    '--no-cache-dir',
    '--encoding', 'utf-8',
    '--no-warnings',
    '--ignore-no-formats-error',
    '--dump-single-json',
    url
  ];
}

function buildInstagramDownloadArgs(format, {
  cookieJar = null,
  playlistIndex = null,
  infoJsonPath = null
} = {}) {
  const args = buildInstagramRequestArgs({ cookieJar });

  if (infoJsonPath) {
    // Replays the probed entry, so the post is not requested a second time.
    args.push('--load-info-json', infoJsonPath);
  } else {
    args.push('--playlist-items', String(playlistIndex || 1));
  }

  const key = normalizeFormatKey(format);
  if (key === 'bestaudio') {
    args.push('-f', 'bestaudio/best', '-S', 'br', '-x', '--audio-format', 'mp3', '--audio-quality', '0');
    args.push('--postprocessor-args', 'ExtractAudio:-b:a 256k');
    return args;
  }
  if (key === 'yt-wav') {
    args.push('-f', 'bestaudio/best', '-S', 'br', '-x', '--audio-format', 'wav');
    args.push('--postprocessor-args', 'ExtractAudio:-c:a pcm_s16le');
    return args;
  }

  // VP9 cannot be merged into MP4 by yt-dlp; those sources land in MKV.
  args.push('-f', INSTAGRAM_BEST_VIDEO, '--merge-output-format', 'mp4/mkv');
  return args;
}

function buildInstagramOutputTemplate(format) {
  return buildInstagramTranscodePlan(format)
    ? `${INSTAGRAM_OUTPUT_NAME}${INSTAGRAM_RAW_MARKER}.%(ext)s`
    : `${INSTAGRAM_OUTPUT_NAME}.%(ext)s`;
}

function planInstagramDownload(url, format, options) {
  if (!isInstagramUrl(url)) return null;
  return buildInstagramDownloadArgs(format, options);
}

/** Directory and file name prefix shared by every intermediate of one raw download. */
function instagramRawPrefix(filePath) {
  const base = path.basename(String(filePath || ''));
  const at = base.lastIndexOf(`${INSTAGRAM_RAW_MARKER}.`);
  if (at <= 0) return null;
  return {
    dir: path.dirname(filePath),
    prefix: base.slice(0, at + INSTAGRAM_RAW_MARKER.length + 1)
  };
}

function resolveInstagramFinalPath(rawPath, container) {
  const parsed = path.parse(rawPath);
  const name = parsed.name.endsWith(INSTAGRAM_RAW_MARKER)
    ? parsed.name.slice(0, -INSTAGRAM_RAW_MARKER.length)
    : parsed.name;
  return path.join(parsed.dir, `${name}.${container}`);
}

function videoFormatsOf(entry) {
  if (!entry) return [];
  const formats = Array.isArray(entry.formats) && entry.formats.length
    ? entry.formats
    : (entry.url ? [entry] : []);
  return formats.filter((f) => {
    if (!f || f.vcodec === 'none') return false;
    if (IMAGE_EXTS.test(f.ext || '')) return false;
    return Boolean((f.vcodec && f.vcodec !== 'none') || f.width || f.height || VIDEO_EXTS.test(f.ext || ''));
  });
}

function pickInstagramVideoEntry(info) {
  if (info && info._type === 'playlist' && Array.isArray(info.entries)) {
    const index = info.entries.findIndex((entry) => videoFormatsOf(entry).length > 0);
    if (index === -1) return null;
    return { entry: info.entries[index], playlistIndex: index + 1, total: info.entries.length };
  }
  return videoFormatsOf(info).length ? { entry: info, playlistIndex: null, total: 1 } : null;
}

function classifyInstagramFailure(log, { withCookies = false } = {}) {
  const text = String(log || '');
  const errors = text.split(/\r?\n/).filter((line) => /^\s*ERROR:/i.test(line));
  const t = errors.length ? errors.join('\n') : text;

  if (withCookies) {
    if (/does not look like a Netscape format cookies file|Cookies file must be Netscape formatted/i.test(t)) {
      return 'COOKIE_FILE_INVALID';
    }
    // With a valid session a post that does not exist answers HTTP 400.
    // Anonymously it only gives the same empty response as a login wall.
    if (/HTTP Error 400/i.test(t)) return 'POST_UNAVAILABLE';
    // A session Instagram does not accept is answered with the HTML login
    // page where yt-dlp expects JSON.
    if (/Failed to parse JSON[^\n]*<!DOCTYPE/i.test(t)) return 'SESSION_REJECTED';
  }
  if (/no video formats found|there is no video in this post|no video in this post|does not contain (a )?video/i.test(t)) {
    return 'NO_VIDEO_STREAM';
  }
  if (/login required|log ?in|logged.?in|--cookies|cookies-from-browser|login page|not granting access|checkpoint|restricted video|age.?restricted|private|HTTP Error 401/i.test(t)) {
    return 'LOGIN_REQUIRED';
  }
  if (/HTTP Error 429|too many requests|rate.?limit/i.test(t)) return 'RATE_LIMITED';
  if (/HTTP Error 403|\b403\b.*forbidden/i.test(t)) return 'HTTP_FORBIDDEN';
  if (/getaddrinfo|timed out|connection (reset|refused|aborted)|network is unreachable|SSL|certificate|Temporary failure/i.test(t)) {
    return 'NETWORK';
  }
  if (/unable to extract|unable to download (webpage|json)|unexpected response|KeyError|JSONDecodeError/i.test(t)) {
    return 'EXTRACTOR_ERROR';
  }
  return 'UNKNOWN';
}

/** The JSON is trusted over the exit code: usable formats win over a non-zero exit. */
function readInstagramProbe(stdout, stderr, { exitCode = 0, withCookies = false } = {}) {
  let info = null;
  try {
    info = JSON.parse(stdout);
  } catch {
    info = null;
  }
  const pick = info ? pickInstagramVideoEntry(info) : null;
  if (pick) {
    return {
      ok: true,
      playlistIndex: pick.playlistIndex,
      total: pick.total,
      // yt-dlp cannot replay a whole playlist from --load-info-json, only an entry.
      infoJson: JSON.stringify(pick.entry)
    };
  }
  if (exitCode !== 0) return { ok: false, code: classifyInstagramFailure(stderr, { withCookies }) };
  if (!info) return { ok: false, code: 'EXTRACTOR_ERROR' };
  return { ok: false, code: 'NO_VIDEO_STREAM' };
}

/** A confirmed photo-only post is never in this set, so it never reaches the cookies. */
function isInstagramLoginWall(code) {
  return LOGIN_WALL_CODES.has(code);
}

function instagramErrorMessage(code, { withCookies = false } = {}) {
  switch (code) {
    case 'NO_VIDEO_STREAM':
      return INSTAGRAM_PHOTO_ONLY_MESSAGE;
    case 'LOGIN_REQUIRED':
    case 'HTTP_FORBIDDEN':
      return withCookies
        ? 'Instagram çerez oturumuyla da erişim vermedi. Oturum süresi dolmuş olabilir; cookies.txt dosyasını yeniden dışa aktarıp Ayarlar bölümünden tekrar seç.'
        : 'Instagram bu gönderiyi giriş yapmadan vermiyor (gizli, kısıtlı ya da kaldırılmış olabilir). Ayarlar > Instagram Çerez Dosyası bölümünden cookies.txt seçip yeniden dene.';
    case 'RATE_LIMITED':
      return 'Instagram istek sınırı uyguladı. Birkaç dakika bekleyip yeniden dene.';
    case 'SESSION_REJECTED':
      return 'Instagram çerez dosyasındaki oturumu kabul etmedi (süresi dolmuş ya da geçersiz). cookies.txt dosyasını yeniden dışa aktarıp Ayarlar bölümünden tekrar seç.';
    case 'POST_UNAVAILABLE':
      return 'Instagram gönderisi bulunamadı: silinmiş ya da seçili hesap bu gönderiyi göremiyor.';
    case 'COOKIE_FILE_INVALID':
      return 'Instagram çerez dosyası okunamadı. Netscape biçiminde (cookies.txt) yeniden dışa aktar.';
    case 'TIMEOUT':
      return 'Instagram yanıt vermedi (zaman aşımı). Bağlantını kontrol edip yeniden dene.';
    default:
      return '';
  }
}

/**
 * Validates Netscape cookies.txt content. `lines` holds the raw instagram.com
 * entries, session value included: it is only for the temp jar and must never
 * be logged or sent to the renderer.
 */
function parseInstagramCookies(text) {
  const content = String(text || '').replace(/^\uFEFF/, '');
  if (/^\s*[[{]/.test(content)) {
    return { ok: false, error: 'Dosya JSON biçiminde. Çerezler Netscape biçiminde (cookies.txt) dışa aktarılmalı.' };
  }

  const lines = [];
  let total = 0;
  let session = null;
  for (const raw of content.split(/\r?\n/)) {
    let line = raw;
    if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
    else if (!line.trim() || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (fields.length !== 7) continue;
    total++;
    const domain = fields[0].toLowerCase().replace(/^\./, '');
    if (domain !== 'instagram.com' && !domain.endsWith('.instagram.com')) continue;
    lines.push(raw);
    if (fields[5] === 'sessionid' && fields[6]) session = { expires: Number(fields[4]) || 0 };
  }

  if (!total) {
    return { ok: false, error: 'Dosyada Netscape biçiminde çerez satırı yok.' };
  }
  if (!lines.length) {
    return { ok: false, error: 'Dosyada instagram.com çerezi yok.' };
  }
  return {
    ok: true,
    total,
    instagramCount: lines.length,
    hasSession: Boolean(session),
    sessionExpiresAt: session && session.expires ? new Date(session.expires * 1000).toISOString() : null,
    sessionExpired: Boolean(session && session.expires && session.expires * 1000 < Date.now()),
    lines
  };
}

function inspectInstagramCookiesFile(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return { ok: false, error: 'Çerez dosyası bulunamadı.' };
  }
  if (!stat.isFile()) return { ok: false, error: 'Seçilen yol bir dosya değil.' };
  if (stat.size > MAX_COOKIES_FILE_BYTES) return { ok: false, error: 'Çerez dosyası çok büyük.' };
  try {
    return parseInstagramCookies(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, error: 'Çerez dosyası okunamadı.' };
  }
}

function createInstagramWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), INSTAGRAM_WORKSPACE_PREFIX));
}

function writeInstagramCookieJar(workspace, lines) {
  const jar = path.join(workspace, 'cookies.txt');
  fs.writeFileSync(jar, `${NETSCAPE_COOKIE_HEADER}\n\n${lines.join('\n')}\n`, { mode: 0o600 });
  return jar;
}

/**
 * Returns false while a killed yt-dlp still holds a file; the caller retries
 * later. The retries block the main process, so they stay short unless the
 * app is quitting (`patient`).
 */
function disposeInstagramWorkspace(workspace, { patient = false } = {}) {
  if (!workspace) return true;
  try {
    fs.rmSync(workspace, {
      recursive: true,
      force: true,
      maxRetries: patient ? 8 : 3,
      retryDelay: patient ? 100 : 50
    });
  } catch {
    return false;
  }
  return !fs.existsSync(workspace);
}

/** Removes workspaces a crashed run left behind; fresh ones may belong to a live run. */
function purgeStaleInstagramWorkspaces(now = Date.now()) {
  let names = [];
  try {
    names = fs.readdirSync(os.tmpdir());
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(INSTAGRAM_WORKSPACE_PREFIX)) continue;
    const dir = path.join(os.tmpdir(), name);
    try {
      if (now - fs.statSync(dir).mtimeMs < STALE_WORKSPACE_MS) continue;
    } catch {
      continue;
    }
    disposeInstagramWorkspace(dir);
  }
}

module.exports = {
  INSTAGRAM_BROWSER_USER_AGENT,
  INSTAGRAM_BEST_VIDEO,
  INSTAGRAM_RAW_MARKER,
  INSTAGRAM_PHOTO_ONLY_MESSAGE,
  buildInstagramProbeArgs,
  buildInstagramDownloadArgs,
  buildInstagramOutputTemplate,
  buildInstagramTranscodePlan,
  planInstagramDownload,
  instagramRawPrefix,
  resolveInstagramFinalPath,
  pickInstagramVideoEntry,
  classifyInstagramFailure,
  readInstagramProbe,
  isInstagramLoginWall,
  instagramErrorMessage,
  parseInstagramCookies,
  inspectInstagramCookiesFile,
  createInstagramWorkspace,
  writeInstagramCookieJar,
  disposeInstagramWorkspace,
  purgeStaleInstagramWorkspaces
};
