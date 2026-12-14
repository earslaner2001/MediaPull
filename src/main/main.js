const { app, BrowserWindow, ipcMain, dialog, nativeImage, Notification, clipboard } = require('electron');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const BinariesManager = require('./binaries-manager');
const { checkForAppUpdate } = require('./app-updater');
const {
  isTwitterOrXUrl,
  isYoutubeUrl,
  isTikTokUrl,
  isInstagramUrl,
  normalizeInstagramUrl,
  isSupportedUrl,
  unsupportedUrlMessage
} = require('../renderer/format-state');
const {
  buildTikTokDownloadArgs,
  buildTikTokTranscodePlan,
  isTikTokRetryableFailure
} = require('./tiktok-download');
const {
  buildInstagramProbeArgs,
  buildInstagramDownloadArgs,
  buildInstagramOutputTemplate,
  buildInstagramTranscodePlan,
  instagramRawPrefix,
  resolveInstagramFinalPath,
  classifyInstagramFailure,
  readInstagramProbe,
  isInstagramLoginWall,
  instagramErrorMessage,
  inspectInstagramCookiesFile,
  createInstagramWorkspace,
  writeInstagramCookieJar,
  disposeInstagramWorkspace,
  purgeStaleInstagramWorkspaces
} = require('./instagram-download');

const PROJECT_ROOT = path.join(__dirname, '..', '..');

if (process.env.MEDIAPULL_DEV === '1') {
  require('electron-reload')(PROJECT_ROOT, {
    electron: path.join(PROJECT_ROOT, 'node_modules', '.bin', 'electron'),
    awaitWriteFinish: true,
    ignored: /node_modules|dist|binaries|\.git/
  });
}

let mainWindow;
let activeDownload = null;
const binariesManager = new BinariesManager();

// SECURITY: Use HTTPS for license server communication
// TODO: Replace with your actual HTTPS domain after Nginx setup
// Example: const LICENSE_API = 'https://license.mediapull.com';
const LICENSE_API = process.env.LICENSE_SERVER_URL || 'http://179.61.147.59:50000';
const LICENSE_STORE_URL = 'https://earslaner2001.gumroad.com/l/mediapull-pro';

// Warn if HTTP is being used in production
if (!LICENSE_API.startsWith('https://') && !app.isPackaged) {
  console.warn('⚠️  SECURITY WARNING: License server is using HTTP (not HTTPS).');
  console.warn('   This is insecure and should only be used in development.');
  console.warn('   Please configure HTTPS using the nginx-license-server.conf file.');
}
const PRO_FORMATS = new Set(['yt-4k-avc1', 'yt-prores', 'yt-wav']);
let isProUser = false;
let licenseMasked = '';
let licenseToken = '';
let machineId = '';

function licenseFilePath() {
  return path.join(app.getPath('userData'), 'license.json');
}

function createMachineId() {
  const seed = [
    os.hostname(),
    os.userInfo().username,
    os.arch(),
    os.platform()
  ].join('|');
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 32);
}

function loadLicenseState() {
  try {
    const raw = JSON.parse(fs.readFileSync(licenseFilePath(), 'utf8'));
    machineId = typeof raw.machineId === 'string' && raw.machineId
      ? raw.machineId
      : createMachineId();
    licenseToken = typeof raw.token === 'string' ? raw.token : '';
    licenseMasked = typeof raw.masked === 'string' ? raw.masked : '';
    isProUser = !!licenseToken;
  } catch {
    machineId = createMachineId();
    licenseToken = '';
    licenseMasked = '';
    isProUser = false;
  }
  if (!fs.existsSync(licenseFilePath())) saveLicenseState();
}

function saveLicenseState() {
  fs.writeFileSync(licenseFilePath(), JSON.stringify({
    isPro: isProUser,
    token: licenseToken,
    machineId,
    masked: licenseMasked,
    activatedAt: new Date().toISOString()
  }, null, 2), 'utf8');
}

function maskLicenseKey(key) {
  const k = String(key || '').replace(/\s+/g, '');
  if (k.length < 8) return '••••';
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

async function parseLicenseResponse(res, fallbackMessage) {
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!data) {
    throw new Error(
      res.ok
        ? 'Lisans sunucusu geçersiz yanıt verdi.'
        : `Lisans sunucusuna ulaşılamadı (HTTP ${res.status}).`
    );
  }
  if (!data.success) throw new Error(data.message || fallbackMessage);
  return data;
}

async function activateLicenseOnServer(licenseKey) {
  let res;
  try {
    res = await fetch(`${LICENSE_API}/api/v1/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey,
        machineId,
        product: 'mediapull'
      }),
      signal: AbortSignal.timeout(12000)
    });
  } catch {
    throw new Error('Lisans sunucusuna ulaşılamadı. VDS ve 50000 portunu kontrol et.');
  }
  const data = await parseLicenseResponse(res, 'Lisans etkinleştirilemedi.');
  if (!data.token) throw new Error('Sunucu token döndürmedi.');
  return data.token;
}

// SECURITY: Verify license token with server before allowing Pro features
async function verifyLicenseWithServer(token) {
  if (!token) return false;
  try {
    const res = await fetch(`${LICENSE_API}/api/v1/license/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        machineId,
        product: 'mediapull'
      }),
      signal: AbortSignal.timeout(8000)
    });
    const data = await parseLicenseResponse(res, 'Lisans doğrulanamadı.');
    return data.valid === true;
  } catch (err) {
    console.error('Lisans doğrulama hatası:', err.message);
    return false;
  }
}

async function deactivateLicenseOnServer() {
  if (!licenseToken) return;
  let res;
  try {
    res = await fetch(`${LICENSE_API}/api/v1/license/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: licenseToken,
        machineId,
        product: 'mediapull'
      }),
      signal: AbortSignal.timeout(12000)
    });
  } catch {
    throw new Error('Lisans sunucusuna ulaşılamadı. VDS ve 50000 portunu kontrol et.');
  }
  await parseLicenseResponse(res, 'Sunucudan çıkış yapılamadı.');
}

function clearLocalLicense() {
  licenseToken = '';
  licenseMasked = '';
  isProUser = false;
  saveLicenseState();
}

function getLicenseSnapshot() {
  return {
    isPro: isProUser,
    masked: licenseMasked,
    storeUrl: LICENSE_STORE_URL
  };
}

// Path of the user's Instagram cookies.txt. Only the path is stored; the file
// is read when a download needs it and its values never leave the main process.
let instagramCookiesFile = '';

function settingsFilePath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFilePath(), 'utf8'));
    instagramCookiesFile = typeof raw.instagramCookiesFile === 'string' ? raw.instagramCookiesFile : '';
  } catch {
    instagramCookiesFile = '';
  }
}

function saveSettings() {
  fs.writeFileSync(settingsFilePath(), JSON.stringify({
    instagramCookiesFile
  }, null, 2), 'utf8');
}

function getInstagramCookiesSnapshot() {
  if (!instagramCookiesFile) {
    return { configured: false, path: '', fileName: '', valid: false, error: '' };
  }
  const cookies = inspectInstagramCookiesFile(instagramCookiesFile);
  return {
    configured: true,
    path: instagramCookiesFile,
    fileName: path.basename(instagramCookiesFile),
    valid: cookies.ok,
    error: cookies.ok ? '' : cookies.error,
    cookieCount: cookies.ok ? cookies.instagramCount : 0,
    hasSession: cookies.ok ? cookies.hasSession : false,
    sessionExpired: cookies.ok ? cookies.sessionExpired : false,
    sessionExpiresAt: cookies.ok ? cookies.sessionExpiresAt : null
  };
}

function readClipboardText() {
  const text = String(clipboard.readText() || '').trim();
  if (text) return text;
  try {
    const bookmark = clipboard.readBookmark();
    if (bookmark && bookmark.url) return String(bookmark.url).trim();
  } catch { /* ignore */ }
  const html = String(clipboard.readHTML() || '');
  const href = html.match(/https?:\/\/[^\s"'<>]+/i);
  return href ? href[0].trim() : '';
}

function resolveAppIcon() {
  const iconsDir = path.join(PROJECT_ROOT, 'assets', 'icons');
  const candidates = process.platform === 'win32'
    ? ['icon.ico', 'icon.png']
    : ['icon.png', 'icon.ico'];
  for (const name of candidates) {
    const iconPath = path.join(iconsDir, name);
    if (!fs.existsSync(iconPath)) continue;
    const image = nativeImage.createFromPath(iconPath);
    if (!image.isEmpty()) return image;
  }
  return null;
}

const APP_ICON = resolveAppIcon();

// SECURITY: Kill process tree safely without command injection
function killProcessTree(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === 'win32') {
    // SECURITY: Use spawn instead of exec to prevent command injection
    // PID is validated as a number before use
    const pid = parseInt(proc.pid, 10);
    if (isNaN(pid) || pid <= 0) {
      console.error('Invalid PID for process termination');
      return;
    }
    spawn('taskkill', ['/PID', pid.toString(), '/T', '/F'], { 
      windowsHide: true,
      shell: false  // SECURITY: Disable shell to prevent injection
    });
  } else {
    proc.kill('SIGTERM');
  }
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (err) {
    console.warn('Ara dosya silinemedi:', filePath, err.message);
  }
}

function cleanupPartFiles(logText) {
  for (const m of logText.matchAll(/\[download\]\s+Destination:\s*(.+)/g)) {
    safeUnlink(`${m[1].trim()}.part`);
    safeUnlink(`${m[1].trim()}.ytdl`);
  }
}

function resolveFinalOutputPath(log) {
  const convertor = log.match(/\[VideoConvertor\][^\n]*Destination:\s*(.+)/);
  if (convertor) return path.normalize(convertor[1].trim());
  const ffmpeg = log.match(/\[ffmpeg\] Destination:\s*(.+)/);
  if (ffmpeg) return path.normalize(ffmpeg[1].trim());
  const merger = log.match(/\[Merger\] Merging formats into "(.+?)"/);
  if (merger) return path.normalize(merger[1].trim());
  const destLines = [...log.matchAll(/\[download\]\s+Destination:\s*(.+)/g)];
  if (destLines.length) return path.normalize(destLines[destLines.length - 1][1].trim());
  return null;
}

/** Remove yt-dlp intermediates (e.g. .f270.mp4, .m4a, merge .mkv) after successful job. */
function cleanupDownloadArtifacts(logText) {
  cleanupPartFiles(logText);
  const finalPath = resolveFinalOutputPath(logText);
  if (!finalPath) return;

  const finalNorm = path.normalize(finalPath);
  const pathsToDrop = new Set();

  for (const m of logText.matchAll(/\[download\]\s+Destination:\s*(.+)/g)) {
    pathsToDrop.add(path.normalize(m[1].trim()));
  }
  const merger = logText.match(/\[Merger\] Merging formats into "(.+?)"/);
  if (merger) pathsToDrop.add(path.normalize(merger[1].trim()));

  for (const p of pathsToDrop) {
    if (p !== finalNorm) safeUnlink(p);
  }

  const dir = path.dirname(finalNorm);
  const finalBase = path.basename(finalNorm);
  const stem = finalBase.replace(/\.[^.]+$/, '');
  if (!fs.existsSync(dir) || !stem) return;

  for (const name of fs.readdirSync(dir)) {
    if (name === finalBase) continue;
    if (!name.startsWith(stem)) continue;
    const isYtFragment = /\.f\d+\./i.test(name);
    const isAudioSidecar = /\.m4a$/i.test(name) || /\.webm$/i.test(name);
    const isMergeMkv = name.endsWith('.mkv') && finalBase.toLowerCase().endsWith('.mp4');
    const isPart = name.endsWith('.part') || name.endsWith('.ytdl');
    if (isYtFragment || isAudioSidecar || isMergeMkv || isPart) {
      safeUnlink(path.join(dir, name));
    }
  }
}
const APP_SIZE = { width: 1024, height: 640, minWidth: 900, minHeight: 550 };

const TW_NLE_FORMAT =
  'best[protocol=https][ext=mp4]/best[ext=mp4]/bestvideo+bestaudio/best';

/** 1080p: prefer native H.264/AAC when available (fast remux path). */
function videoPlusOriginalAudio1080() {
  const cap = '[height<=1080]';
  const avcCap = '[height<=1080][vcodec^=avc1]';
  return [
    `bv*${avcCap}+ba[acodec^=mp4a][format_note*=original]`,
    `bv*${avcCap}+ba[acodec^=mp4a][language=original]`,
    `bv*${avcCap}+ba[acodec^=mp4a]`,
    `bv*${avcCap}+ba[format_note*=original]`,
    `bv*${avcCap}+ba[language=original]`,
    `bv*${avcCap}+ba`,
    `bv*${cap}+ba[format_note*=original]`,
    `bv*${cap}+ba[language=original]`,
    `bv*${cap}+ba`,
    `b${cap}`,
    'bv*+ba',
    'b'
  ].join('/');
}

/** 4K: pick highest res up to 2160 first (VP9/AV1), then H.264 — not 1080p avc1. */
function videoPlusOriginalAudio4K() {
  const cap = '[height<=2160]';
  return [
    `bv*${cap}+ba[format_note*=original]`,
    `bv*${cap}+ba[language=original]`,
    `bv*${cap}+ba`,
    `bv*${cap}[vcodec^=avc1]+ba[acodec^=mp4a]`,
    `bv*${cap}[vcodec^=avc1]+ba`,
    `b${cap}`,
    'bv*+ba',
    'b'
  ].join('/');
}

/** ProRes: maximum quality; never prefer low-res avc1 over 4K sources. */
function videoPlusOriginalAudioMax() {
  return [
    'bv*+ba[format_note*=original]',
    'bv*+ba[language=original]',
    'bv*+ba',
    'bv*[vcodec^=avc1]+ba',
    'b'
  ].join('/');
}

const FMT_1080 = videoPlusOriginalAudio1080();
const FMT_4K = videoPlusOriginalAudio4K();
const FMT_PRORES = videoPlusOriginalAudioMax();
const FMT_AUDIO =
  'bestaudio[format_note*=original]/bestaudio[language=original]/bestaudio/best';

// VideoConvertor args are a single ffmpeg argv string; keep a space after each flag/value
// (e.g. "-c:v libx264 -pix_fmt yuv420p") so libx264 and pix_fmt never concatenate.
const PPA_PRORES =
  'VideoConvertor:-c:v prores_ks -profile:v 3 -vendor apl0 -bits_per_mb 8000 -pix_fmt yuv422p10le -c:a pcm_s16le -ar 48000';
const PPA_MP3 = 'ExtractAudio:-b:a 256k';
const PPA_WAV = 'ExtractAudio:-c:a pcm_s16le';

const SOFTWARE_H264_ENCODER = {
  id: 'libx264',
  nvencFamily: null,
  label: 'CPU (libx264 superfast)'
};

// Premiere / VLC: CFR + short GOP on encode; faststart on every MP4.
const NLE_MUX_ENCODE = '-movflags +faststart -fps_mode cfr -brand mp42 -tag:v avc1';
const NLE_MUX_REMUX = '-movflags +faststart -brand mp42 -tag:v avc1';

function h264GopArgs(encoder, { fourK = false } = {}) {
  const gop = fourK ? '72' : '60';
  const kind = encoder?.id || 'libx264';
  if (kind === 'nvenc') {
    // -forced-idr breaks on several ffmpeg/NVENC builds and fails the whole convert step.
    return `-g ${gop} -no-scenecut 1`;
  }
  if (kind === 'amf' || kind === 'qsv') {
    return `-g ${gop}`;
  }
  return `-g ${gop} -keyint_min ${gop} -sc_threshold 0`;
}

function h264RateCapArgs(fourK) {
  if (fourK) return '-maxrate 120M -bufsize 240M';
  return '-maxrate 35M -bufsize 70M';
}

// NLE-safe H.264 (yuv420p, high profile) with faster encode defaults.
function h264VideoArgs(encoder, { fourK = false } = {}) {
  const kind = encoder?.id || 'libx264';
  if (kind === 'nvenc') {
    if (encoder.nvencFamily === 'p') {
      const preset = fourK ? 'p5' : 'p7';
      const cq = fourK ? '21' : '22';
      return `-c:v h264_nvenc -preset ${preset} -tune ll -rc vbr -cq ${cq} -b:v 0 -multipass 0 ${h264RateCapArgs(fourK)}`;
    }
    return `-c:v h264_nvenc -preset fast -rc vbr -cq 21 -b:v 0 ${h264RateCapArgs(fourK)}`;
  }
  if (kind === 'amf') {
    return '-c:v h264_amf -quality speed -rc cqp -qp_i 20 -qp_p 22';
  }
  if (kind === 'qsv') {
    const preset = fourK ? 'faster' : 'veryfast';
    return `-c:v h264_qsv -preset ${preset} -global_quality 22`;
  }
  const crf = fourK ? '20' : '21';
  return `-c:v libx264 -preset superfast -crf ${crf} -threads 0 ${h264RateCapArgs(fourK)}`;
}

function buildH264ConvertorPpa(encoder, { level, audioBitrate, fourK = false } = {}) {
  const video = h264VideoArgs(encoder, { fourK });
  const gop = h264GopArgs(encoder, { fourK });
  const audio = `-c:a aac -aac_coder fast -ac 2 -b:a ${audioBitrate} -ar 48000`;
  return `VideoConvertor:${video} ${gop} -pix_fmt yuv420p -profile:v high -level ${level} ${audio} ${NLE_MUX_ENCODE}`;
}

function appendVideoPostprocessorArgs(args, videoConvertorPpa) {
  args.push('--postprocessor-args', videoConvertorPpa);
}

const H264_OUTPUT_RECODE = 'recode';
const H264_OUTPUT_REMUX = 'remux';
const H264_OUTPUT_COPY_VIDEO = 'copyVideo';

function h264OutputPlanForFormat(format) {
  const key = normalizeFormatKey(format);
  if (key === 'yt-4k-avc1') {
    return { maxHeight: 2160, audioBitrate: '320k', fourK: true };
  }
  return { maxHeight: 1080, audioBitrate: '192k', fourK: false };
}

function videoStreamFromSimulateInfo(info) {
  const streams = streamsFromSimulateJson(info);
  return streams.find((s) => s.vcodec && s.vcodec !== 'none') || null;
}

function parseStreamFps(stream) {
  if (!stream) return 30;
  if (typeof stream.fps === 'number' && stream.fps > 0) return stream.fps;
  const rate = stream.frame_rate ?? stream.avg_frame_rate;
  if (typeof rate === 'number' && rate > 0) return rate;
  if (typeof rate === 'string') {
    const frac = rate.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (frac) {
      const num = parseFloat(frac[1]);
      const den = parseFloat(frac[2]);
      if (den > 0) return num / den;
    }
    const m = rate.match(/(\d+(?:\.\d+)?)/);
    if (m) return parseFloat(m[1]);
  }
  return 30;
}

function resolveH264Level({ fourK, height, fps }) {
  if (fourK || (height || 0) > 1080) return '5.2';
  const f = fps || 30;
  const h = height || 1080;
  if (h > 720 && f > 48) return '5.1';
  if (h > 720 && f > 31) return '5.0';
  return '4.2';
}

function isAvc1VideoCodec(vcodec) {
  const codec = String(vcodec || '');
  // YouTube 1080p H.264 is often avc1.64002A — do not treat "avc1.6…" as non-H.264.
  return /^avc1/i.test(codec);
}

function isMp4aAudioCodec(acodec) {
  return /^mp4a/i.test(String(acodec || ''));
}

function streamsFromSimulateJson(info) {
  if (info?.requested_formats?.length) return info.requested_formats;
  if (info?.format_id) return [info];
  return [];
}

function planYoutubeH264OutputMode(info, format) {
  const { maxHeight } = h264OutputPlanForFormat(format);
  const streams = streamsFromSimulateJson(info);
  const video = streams.find((s) => s.vcodec && s.vcodec !== 'none');
  const audio = streams.find((s) => s.acodec && s.acodec !== 'none');
  if (!video || !audio) return H264_OUTPUT_RECODE;
  if (!isAvc1VideoCodec(video.vcodec)) return H264_OUTPUT_RECODE;
  if (maxHeight && (video.height || 0) > maxHeight) return H264_OUTPUT_RECODE;
  if (isMp4aAudioCodec(audio.acodec)) return H264_OUTPUT_REMUX;
  return H264_OUTPUT_COPY_VIDEO;
}

function applyH264Mp4Output(args, format, encoder, outputMode, videoMeta = {}) {
  const plan = h264OutputPlanForFormat(format);
  const { audioBitrate, fourK } = plan;
  const level = resolveH264Level({
    fourK,
    height: videoMeta.height,
    fps: videoMeta.fps
  });

  if (outputMode === H264_OUTPUT_REMUX) {
    args.push('--merge-output-format', 'mp4');
    appendVideoPostprocessorArgs(args, `FFmpegMerger:-c copy ${NLE_MUX_REMUX}`);
    return;
  }

  // MKV merge often fails on YouTube DASH (unknown timestamps); MP4 mux is reliable.
  args.push('--merge-output-format', 'mp4');
  args.push('--recode-video', 'mp4');

  if (outputMode === H264_OUTPUT_COPY_VIDEO) {
    appendVideoPostprocessorArgs(
      args,
      `VideoConvertor:-c:v copy -c:a aac -aac_coder fast -ac 2 -b:a ${audioBitrate} -ar 48000 ${NLE_MUX_REMUX}`
    );
    return;
  }

  appendVideoPostprocessorArgs(args, buildH264ConvertorPpa(encoder, {
    level,
    audioBitrate,
    fourK
  }));
}

async function probeYoutubeH264Plan(url, format, youtubePlayerClients) {
  const probeCmd = buildDownloadCommand(url, format, SOFTWARE_H264_ENCODER, {
    youtubePlayerClients,
    h264OutputMode: H264_OUTPUT_RECODE
  });
  const simArgs = [...probeCmd.args, '--simulate', '-j'];
  const { stdout } = await execFileAsync(probeCmd.ytDlpPath, simArgs, {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120000
  });
  const info = JSON.parse(stdout);
  const video = videoStreamFromSimulateInfo(info);
  const plan = h264OutputPlanForFormat(format);
  return {
    mode: planYoutubeH264OutputMode(info, format),
    height: video?.height || plan.maxHeight || 1080,
    fps: parseStreamFps(video)
  };
}

function logLineForH264OutputMode(mode) {
  switch (mode) {
    case H264_OUTPUT_REMUX:
      return 'Kaynak H.264 + AAC — doğrudan MP4 birleştirme (yeniden kodlama yok).';
    case H264_OUTPUT_COPY_VIDEO:
      return 'Kaynak H.264 — video kopyalanıyor, ses AAC\'e dönüştürülüyor.';
    default:
      return 'H.264 NLE uyumu için yeniden kodlama uygulanacak.';
  }
}

function normalizeFormatKey(format) {
  if (
    format === 'bestaudio' ||
    format === 'yt-wav' ||
    format === 'yt-prores' ||
    format === 'yt-4k-avc1' ||
    format === 'yt-1080-avc1'
  ) {
    return format;
  }
  return 'yt-1080-avc1';
}

function applyFormatArgs(args, format, {
  isTwitter = false,
  encoder = SOFTWARE_H264_ENCODER,
  h264OutputMode = H264_OUTPUT_RECODE,
  h264VideoMeta = {}
} = {}) {
  switch (normalizeFormatKey(format)) {
    case 'bestaudio':
      args.push('-f', FMT_AUDIO);
      args.push('-S', 'lang,br');
      args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
      args.push('--postprocessor-args', PPA_MP3);
      break;
    case 'yt-wav':
      args.push('-f', FMT_AUDIO);
      args.push('-S', 'lang,br');
      args.push('-x', '--audio-format', 'wav');
      args.push('--postprocessor-args', PPA_WAV);
      break;
    case 'yt-prores':
      args.push('-f', FMT_PRORES);
      args.push('-S', 'lang,res,fps,br');
      args.push('--merge-output-format', 'mkv');
      args.push('--recode-video', 'mov');
      appendVideoPostprocessorArgs(args, PPA_PRORES);
      break;
    case 'yt-4k-avc1':
      args.push('-f', FMT_4K);
      args.push('-S', 'lang,res:2160,fps,br');
      applyH264Mp4Output(args, format, encoder, h264OutputMode, h264VideoMeta);
      break;
    case 'yt-1080-avc1':
    default:
      args.push('-f', isTwitter ? TW_NLE_FORMAT : FMT_1080);
      if (!isTwitter) args.push('-S', 'lang,res:1080,fps,br');
      if (isTwitter) {
        args.push('--merge-output-format', 'mkv');
        args.push('--recode-video', 'mp4');
        appendVideoPostprocessorArgs(args, buildH264ConvertorPpa(encoder, {
          level: resolveH264Level({ fourK: false, height: h264VideoMeta.height, fps: h264VideoMeta.fps }),
          audioBitrate: '192k',
          fourK: false
        }));
      } else {
        applyH264Mp4Output(args, format, encoder, h264OutputMode, h264VideoMeta);
      }
      break;
  }
}

function resolveDenoPath() {
  const localDeno = binariesManager.getDenoPath();
  if (localDeno && fs.existsSync(localDeno)) return localDeno;

  const denoName = process.platform === 'win32' ? 'deno.exe' : 'deno';
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir, denoName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// default: full DASH/m3u8 formats (true 1080p/4K). mweb alone often falls back to progressive 360p (format 18).
const YOUTUBE_PLAYER_CLIENT_CHAIN = [
  'default',
  'web_creator,web_embedded,android_vr',
  'mweb,web'
];

function youtubePlayerClientAt(chainIndex) {
  const idx = Number.isFinite(chainIndex) ? chainIndex : 0;
  return YOUTUBE_PLAYER_CLIENT_CHAIN[idx] ?? YOUTUBE_PLAYER_CLIENT_CHAIN[0];
}

function buildYtDlpArgs(ffmpegPath, outputTemplate, {
  youtube = false,
  twitter = false,
  youtubePlayerClients = youtubePlayerClientAt(0)
} = {}) {
  const args = [
    '--ffmpeg-location', ffmpegPath
  ];

  if (youtube) {
    const denoPath = resolveDenoPath();
    if (denoPath) {
      args.push('--js-runtimes', `deno:${denoPath}`);
    }
    args.push('--remote-components', 'ejs:github');
    args.push('--extractor-args', `youtube:player_client=${youtubePlayerClients}`);
  }

  args.push(
    '--force-ipv4',
    '--no-check-certificates',
    '--rm-cache-dir',
    '--no-cache-dir',
    '--windows-filenames',
    '--no-keep-video',
    '--continue',
    '--retries', '10',
    '--fragment-retries', '10',
    '--encoding', 'utf-8',
    '-o', outputTemplate
  );

  if (twitter) {
    args.push('--extractor-args', 'twitter:api=syndication');
  }

  return args;
}

function extractErrorMessage(log) {
  const errors = log.split('\n').filter((line) => /^\s*ERROR:/i.test(line));
  if (errors.length) {
    return errors
      .map((line) => line.replace(/^\s*ERROR:\s*/i, '').replace(/\[info\]\s*/gi, '').trim())
      .filter(Boolean)
      .join(' ');
  }
  return log
    .trim()
    .split('\n')
    .map((line) => line.replace(/\[info\]\s*/gi, '').trim())
    .filter((line) => line && !/^\[(debug|youtube|twitter|x|tiktok|vm\.tiktok|instagram|generic)\]/i.test(line))
    .slice(-3)
    .join(' ');
}

function isYoutubeForbidden(log) {
  return /unable to download video data:\s*HTTP Error 403|HTTP Error 403:\s*Forbidden|ERROR:.*\b403\b/i.test(log);
}

function cleanLogLine(line) {
  return String(line || '')
    .replace(/^\s*ERROR:\s*/i, '')
    .replace(/\[info\]\s*/gi, '')
    .trim();
}

function shouldSendLogLine(line) {
  if (!line) return false;
  if (isYoutubeForbidden(line)) return false;
  if (/^\[(info|debug)\]/i.test(line)) return false;
  if (/^\[(youtube|twitter|x|tiktok|vm\.tiktok|instagram|generic)\]/i.test(line) && !/^ERROR:/i.test(line)) return false;
  if (/Deleting original file/i.test(line)) return false;
  if (/^ERROR:/i.test(line)) return true;
  if (/^WARNING:/i.test(line) && /unable|nsig|signature/i.test(line)) return true;
  if (/\[download\]\s+Destination:/.test(line)) return true;
  if (/\[Merger\]/.test(line) || /\[ExtractAudio\]/.test(line)) return true;
  if (/\[VideoConvertor\]/.test(line)) return true;
  if (/\[ffmpeg\] Destination:/.test(line)) return true;
  return false;
}

function userFacingError(log, url) {
  if (/Postprocessing:\s*Conversion failed/i.test(log)) {
    const detail = log
      .split('\n')
      .map(cleanLogLine)
      .reverse()
      .find((line) => line && /ffmpeg|encoder|nvenc|invalid|could not|error/i.test(line));
    if (detail) {
      const short = detail.length > 220 ? `${detail.slice(0, 217)}…` : detail;
      return `Video işleme başarısız: ${short}`;
    }
    return 'Video birleştirme veya H.264 dönüşümü başarısız. İndirmeyi tekrar dene; sorun sürerse Konsol Logları sekmesine bak.';
  }
  if (url && isTikTokUrl(url) && isTikTokRetryableFailure(log)) {
    return 'TikTok bu isteği engelledi. Herkese açık bir video bağlantısını yeniden dene.';
  }
  if (isYoutubeForbidden(log)) {
    return 'YouTube video akışı reddedildi (403). Bağlantıyı tekrar dene; motor güncel değilse arka planda yenilenir.';
  }
  return extractErrorMessage(log);
}

function isH264ConversionFailed(log) {
  return /Postprocessing:\s*Conversion failed/i.test(log);
}

function extractSavedLabel(log) {
  const convertor = log.match(/\[VideoConvertor\].*Destination:\s*(.+)/);
  if (convertor) return path.basename(convertor[1].trim());
  const ffmpeg = log.match(/\[ffmpeg\] Destination:\s*(.+)/);
  if (ffmpeg) return path.basename(ffmpeg[1].trim());
  const merger = log.match(/\[Merger\] Merging formats into "(.+?)"/);
  if (merger) return path.basename(merger[1]);
  const destLines = [...log.matchAll(/\[download\] Destination:\s*(.+)/g)];
  if (destLines.length) return path.basename(destLines[destLines.length - 1][1].trim());
  return null;
}

function isH264VideoFormat(format) {
  const key = normalizeFormatKey(format);
  return key === 'yt-1080-avc1' || key === 'yt-4k-avc1';
}

function ensureDownloadsDir() {
  const downloadsDir = path.join(os.homedir(), 'Downloads', 'MediaPullDownloads');
  if (!fs.existsSync(downloadsDir)) {
    fs.mkdirSync(downloadsDir, { recursive: true });
  }
  return downloadsDir;
}

function buildDownloadCommand(url, format, encoder = SOFTWARE_H264_ENCODER, {
  youtubePlayerClients = youtubePlayerClientAt(0),
  h264OutputMode = H264_OUTPUT_RECODE,
  h264VideoMeta = {},
  tiktokUserAgent = false,
  tiktokDeviceId = null
} = {}) {
  const downloadsDir = ensureDownloadsDir();
  const outputTemplate = path.join(downloadsDir, '%(title)s.%(ext)s');
  const ytDlpPath = binariesManager.getYtDlpPath();
  const ffmpegPath = binariesManager.getFfmpegPath();
  const urlTrimmed = url.trim();
  const isTwitter = isTwitterOrXUrl(urlTrimmed);
  const isTikTok = isTikTokUrl(urlTrimmed);
  const isYoutube = isYoutubeUrl(urlTrimmed);
  const args = buildYtDlpArgs(ffmpegPath, outputTemplate, {
    youtube: isYoutube,
    twitter: isTwitter,
    youtubePlayerClients: isYoutube ? youtubePlayerClients : undefined
  });

  if (isTikTok) {
    // Download the clean stream only. yt-dlp 2026 skips --recode-video when the
    // file is already mp4, which would leave HEVC in place, so main transcodes after.
    args.push(...buildTikTokDownloadArgs(format, {
      userAgent: tiktokUserAgent,
      deviceId: tiktokDeviceId
    }));
  } else {
    applyFormatArgs(args, format, { isTwitter, encoder, h264OutputMode, h264VideoMeta });
  }
  args.push(urlTrimmed);

  return { ytDlpPath, args, encoder };
}

function finishDownload(session, label) {
  activeDownload = null;
  cleanupDownloadArtifacts(session.logAcc);
  session.sender.send('download-complete', label || 'Dosya');
}

function startTikTokTranscode(session, inputPath) {
  const plan = buildTikTokTranscodePlan(session.format);
  if (!plan || !inputPath || !fs.existsSync(inputPath)) {
    finishDownload(session, extractSavedLabel(session.logAcc));
    return;
  }

  const parsed = path.parse(inputPath);
  const tempPath = path.join(parsed.dir, `${parsed.name}.nle-tmp.${plan.container}`);
  const finalPath = path.join(parsed.dir, `${parsed.name}.${plan.container}`);
  const ffmpegPath = binariesManager.getFfmpegPath();
  const args = ['-y', '-i', inputPath, ...plan.ffmpegArgs, tempPath];
  const ff = spawn(ffmpegPath, args, { windowsHide: true });
  session.proc = ff;
  session.sender.send('download-phase', 'converting');
  session.sender.send('download-log', plan.container === 'mov'
    ? 'TikTok kaynağı Apple ProRes 422 HQ olarak kodlanıyor.'
    : 'HEVC kaynak Premiere / After Effects için H.264 kodlanıyor.');

  let errTail = '';
  ff.stderr.on('data', (data) => {
    const text = data.toString('utf-8');
    errTail = `${errTail}${text}`.slice(-2000);
    if (/frame=\s*\d+/i.test(text)) session.sender.send('download-phase', 'converting');
  });

  ff.on('close', (code) => {
    if (session.pausing) {
      session.pausing = false;
      session.paused = true;
      session.proc = null;
      safeUnlink(tempPath);
      session.sender.send('download-paused');
      return;
    }
    if (session.cancelled) {
      safeUnlink(tempPath);
      activeDownload = null;
      cleanupPartFiles(session.logAcc);
      session.sender.send('download-cancelled');
      return;
    }
    if (code !== 0 || !fs.existsSync(tempPath)) {
      safeUnlink(tempPath);
      activeDownload = null;
      const detail = errTail.trim().split('\n').filter(Boolean).pop();
      session.sender.send('download-error', detail
        ? `TikTok videosu yeniden kodlanamadı: ${detail.slice(0, 220)}`
        : 'TikTok videosu H.264 veya ProRes olarak kodlanamadı.');
      return;
    }

    try {
      if (path.normalize(inputPath) === path.normalize(finalPath)) {
        const backup = `${inputPath}.src`;
        fs.renameSync(inputPath, backup);
        fs.renameSync(tempPath, finalPath);
        safeUnlink(backup);
      } else {
        if (fs.existsSync(finalPath)) safeUnlink(finalPath);
        fs.renameSync(tempPath, finalPath);
        safeUnlink(inputPath);
      }
    } catch (err) {
      safeUnlink(tempPath);
      activeDownload = null;
      session.sender.send('download-error', err.message || 'Kodlanan dosya yerine konamadı.');
      return;
    }

    finishDownload(session, path.basename(finalPath));
  });
}

const RE_PROGRESS = /(\d{1,3}\.\d+)%\s+of\s+~?\s*([\d.]+\s*\S+)\s+at\s+([\d.]+\s*\S+)(?:\s+ETA\s+(\d{2}:\d{2}))?/;
const RE_PROGRESS_DONE = /100%\s+of\s+~?\s*([\d.]+\s*\S+)/;

/** Progress, phase and log events of one yt-dlp download process. */
function parseDownloadOutput(session, chunk) {
  const { sender } = session;
  session.logAcc += chunk;
  const lines = chunk.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const m = trimmed.match(RE_PROGRESS);
    if (m) {
      const pct = parseFloat(m[1]);
      if (pct < session.lastPercent - 2) {
        session.streamIndex++;
        sender.send('download-stream', session.streamIndex);
      }
      session.lastPercent = pct;
      sender.send('download-progress', {
        percent: pct,
        size: m[2].trim(),
        speed: m[3].trim(),
        eta: m[4] ? m[4].trim() : null,
        stream: session.streamIndex
      });
      continue;
    }
    if (RE_PROGRESS_DONE.test(trimmed)) {
      session.lastPercent = 100;
      sender.send('download-progress', { percent: 100, size: null, speed: null, eta: null, stream: session.streamIndex });
      continue;
    }
    if (
      /\[VideoConvertor\]/.test(trimmed) ||
      /\[ffmpeg\]/i.test(trimmed) ||
      (/frame=\s*\d+/i.test(trimmed) && session.h264OutputMode !== H264_OUTPUT_REMUX)
    ) {
      sender.send('download-phase', 'converting');
    } else if (/\[Merger\]/.test(trimmed)) {
      sender.send(
        'download-phase',
        session.h264OutputMode === H264_OUTPUT_REMUX ? 'merging' : 'converting'
      );
    } else if (/\[download\]\s+Destination:/.test(trimmed)) {
      sender.send('download-phase', 'downloading');
    } else if (/\[youtube\]|\[twitter\]|\[x\]|\[tiktok\]|\[vm\.tiktok\]|\[instagram\]|\[info\]|\[generic\]/i.test(trimmed)) {
      sender.send('download-phase', 'analyzing');
    }

    if (
      !RE_PROGRESS.test(trimmed) &&
      !RE_PROGRESS_DONE.test(trimmed) &&
      trimmed !== session.lastLogLine &&
      shouldSendLogLine(trimmed)
    ) {
      const display = cleanLogLine(trimmed);
      if (!display) continue;
      session.lastLogLine = trimmed;
      sender.send('download-log', display);
    }
  }
}

const INSTAGRAM_PROBE_TIMEOUT_MS = 90000;

// Temp dirs holding the cookie jar copy and the probed info JSON. Both can
// carry the session cookie, so every dir is tracked until it is really gone.
const instagramWorkspaces = new Set();

function ensureInstagramWorkspace(state) {
  if (!state.workspace) {
    state.workspace = createInstagramWorkspace();
    instagramWorkspaces.add(state.workspace);
  }
  return state.workspace;
}

function releaseInstagramWorkspace(state) {
  if (!state?.workspace) return;
  if (disposeInstagramWorkspace(state.workspace)) instagramWorkspaces.delete(state.workspace);
  state.workspace = null;
  state.cookieJar = null;
  state.infoJsonPath = null;
}

function sweepInstagramWorkspaces(options) {
  for (const workspace of instagramWorkspaces) {
    if (disposeInstagramWorkspace(workspace, options)) instagramWorkspaces.delete(workspace);
  }
}

/** Remove the downloaded source and its yt-dlp fragments (*.ig-src.*). */
function cleanupInstagramRawFiles(session) {
  const candidates = [session.instagram?.rawPath];
  for (const m of session.logAcc.matchAll(/\[download\]\s+Destination:\s*(.+)/g)) {
    candidates.push(m[1].trim());
  }
  const merger = session.logAcc.match(/\[Merger\] Merging formats into "(.+?)"/);
  if (merger) candidates.push(merger[1].trim());

  const seen = new Set();
  for (const candidate of candidates) {
    const raw = candidate ? instagramRawPrefix(path.normalize(candidate)) : null;
    if (!raw) continue;
    const key = path.join(raw.dir, raw.prefix);
    if (seen.has(key) || !fs.existsSync(raw.dir)) continue;
    seen.add(key);
    for (const name of fs.readdirSync(raw.dir)) {
      if (name.startsWith(raw.prefix)) safeUnlink(path.join(raw.dir, name));
    }
  }
}

function discardInstagramSession(session) {
  if (!session?.instagram) return;
  releaseInstagramWorkspace(session.instagram);
  cleanupInstagramRawFiles(session);
}

function resolveInstagramDownloadPath(log) {
  const resolved = resolveFinalOutputPath(log);
  if (resolved) return resolved;
  const existing = log.match(/\[download\]\s+(.+?) has already been downloaded/);
  return existing ? path.normalize(existing[1].trim()) : null;
}

function extractInstagramSavedLabel(log) {
  const audio = log.match(/\[ExtractAudio\] Destination:\s*(.+)/);
  if (audio) return path.basename(audio[1].trim());
  return extractSavedLabel(log);
}

function createInstagramSession(sender, url, format, state, proc) {
  const session = {
    proc,
    sender,
    url,
    format,
    encoder: SOFTWARE_H264_ENCODER,
    h264Plan: null,
    // yt-dlp only merges here; the recode runs in startInstagramTranscode.
    h264OutputMode: H264_OUTPUT_REMUX,
    paused: false,
    pausing: false,
    cancelled: false,
    retriedAfterUpdate: false,
    retriedH264Software: false,
    retriedTikTokUserAgent: false,
    tiktokDeviceId: null,
    clientChainIndex: 0,
    instagram: state,
    logAcc: '',
    lastLogLine: '',
    lastPercent: -1,
    streamIndex: 0
  };
  activeDownload = session;
  return session;
}

/** Pause, stop and replacement by a newer download. True when the stage must not go on. */
function settleInstagramInterrupt(session) {
  if (activeDownload !== session) {
    cleanupPartFiles(session.logAcc);
    discardInstagramSession(session);
    return true;
  }
  if (session.pausing) {
    session.pausing = false;
    session.paused = true;
    session.proc = null;
    // The jar copy does not sit in temp while paused; resume writes a new one.
    releaseInstagramWorkspace(session.instagram);
    session.sender.send('download-paused');
    return true;
  }
  if (session.cancelled) {
    activeDownload = null;
    cleanupPartFiles(session.logAcc);
    discardInstagramSession(session);
    session.sender.send('download-cancelled');
    return true;
  }
  return false;
}

function failInstagramDownload(session, code) {
  const { sender, url, format, instagram: state } = session;
  session.proc = null;
  releaseInstagramWorkspace(state);

  // Cookies only after a login wall. A photo-only post is not a login wall.
  if (!state.useCookies && isInstagramLoginWall(code) && instagramCookiesFile) {
    const cookies = inspectInstagramCookiesFile(instagramCookiesFile);
    if (cookies.ok) {
      sender.send('download-log', 'Instagram giriş duvarı algılandı. cookies.txt oturumu ile yeniden deneniyor.');
      sender.send('download-phase', 'analyzing');
      spawnDownload(sender, url, format, { instagramResume: { useCookies: true } });
      return;
    }
    sender.send('download-log', `Instagram çerez dosyası kullanılamadı: ${cookies.error}`);
  }

  activeDownload = null;
  cleanupPartFiles(session.logAcc);
  cleanupInstagramRawFiles(session);
  sender.send(
    'download-error',
    instagramErrorMessage(code, { withCookies: state.useCookies }) ||
      userFacingError(session.logAcc, url) ||
      'Instagram videosu indirilemedi.'
  );
}

function startInstagramTranscode(session, inputPath) {
  const plan = buildInstagramTranscodePlan(session.format);
  if (!plan || !inputPath || !fs.existsSync(inputPath)) {
    finishDownload(session, extractInstagramSavedLabel(session.logAcc));
    return;
  }

  // Kept for resume: a paused encode restarts from the source, not from Instagram.
  session.instagram.rawPath = inputPath;
  const finalPath = resolveInstagramFinalPath(inputPath, plan.container);
  const parsed = path.parse(finalPath);
  const tempPath = path.join(parsed.dir, `${parsed.name}.nle-tmp.${plan.container}`);
  const ffmpegPath = binariesManager.getFfmpegPath();
  const args = ['-y', '-i', inputPath, ...plan.ffmpegArgs, tempPath];
  const ff = spawn(ffmpegPath, args, { windowsHide: true });
  session.proc = ff;
  session.sender.send('download-phase', 'converting');
  session.sender.send('download-log', plan.container === 'mov'
    ? 'Instagram kaynağı Apple ProRes 422 HQ olarak kodlanıyor.'
    : 'Instagram kaynağı Premiere / After Effects için H.264 kodlanıyor.');

  let errTail = '';
  ff.stderr.on('data', (data) => {
    const text = data.toString('utf-8');
    errTail = `${errTail}${text}`.slice(-2000);
    if (/frame=\s*\d+/i.test(text)) session.sender.send('download-phase', 'converting');
  });

  ff.on('error', (err) => {
    if (activeDownload !== session || session.pausing || session.cancelled) return;
    activeDownload = null;
    cleanupInstagramRawFiles(session);
    session.sender.send('download-error', err.message);
  });

  ff.on('close', (code) => {
    if (activeDownload !== session) {
      safeUnlink(tempPath);
      cleanupInstagramRawFiles(session);
      return;
    }
    if (session.pausing) {
      session.pausing = false;
      session.paused = true;
      session.proc = null;
      safeUnlink(tempPath);
      session.sender.send('download-paused');
      return;
    }
    if (session.cancelled) {
      safeUnlink(tempPath);
      activeDownload = null;
      cleanupPartFiles(session.logAcc);
      cleanupInstagramRawFiles(session);
      session.sender.send('download-cancelled');
      return;
    }
    if (code !== 0 || !fs.existsSync(tempPath)) {
      safeUnlink(tempPath);
      activeDownload = null;
      cleanupInstagramRawFiles(session);
      const detail = errTail.trim().split('\n').filter(Boolean).pop();
      session.sender.send('download-error', detail
        ? `Instagram videosu yeniden kodlanamadı: ${detail.slice(0, 220)}`
        : 'Instagram videosu H.264 veya ProRes olarak kodlanamadı.');
      return;
    }

    try {
      if (fs.existsSync(finalPath)) safeUnlink(finalPath);
      fs.renameSync(tempPath, finalPath);
    } catch (err) {
      safeUnlink(tempPath);
      activeDownload = null;
      cleanupInstagramRawFiles(session);
      session.sender.send('download-error', err.message || 'Kodlanan dosya yerine konamadı.');
      return;
    }

    cleanupInstagramRawFiles(session);
    finishDownload(session, path.basename(finalPath));
  });
}

function startInstagramDownload(sender, url, format, state) {
  const ytDlpPath = binariesManager.getYtDlpPath();
  const outputTemplate = path.join(ensureDownloadsDir(), buildInstagramOutputTemplate(format));
  const args = buildYtDlpArgs(binariesManager.getFfmpegPath(), outputTemplate);
  args.push(...buildInstagramDownloadArgs(format, {
    cookieJar: state.cookieJar,
    playlistIndex: state.playlistIndex,
    infoJsonPath: state.infoJsonPath
  }));
  // --load-info-json replays the probed entry; a URL would request the post again.
  if (!state.infoJsonPath) args.push(url);
  console.log('YT-DLP:', ytDlpPath, args.join(' '));

  const proc = spawn(ytDlpPath, args, {
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  });
  const session = createInstagramSession(sender, url, format, state, proc);

  const plan = buildInstagramTranscodePlan(format);
  if (plan) {
    sender.send('download-log', plan.container === 'mov'
      ? 'Instagram: en iyi video + ses akışı seçildi. Çıktı Apple ProRes 422 HQ olarak yeniden kodlanacak.'
      : 'Instagram: en iyi video + ses akışı seçildi. Çıktı kurgu için H.264 yeniden kodlanacak.');
  }

  proc.stdout.on('data', (data) => { parseDownloadOutput(session, data.toString('utf-8')); });

  proc.stderr.on('data', (data) => {
    const text = data.toString('utf-8');
    console.error('yt-dlp stderr:', text);
    parseDownloadOutput(session, text);
  });

  proc.on('error', (err) => {
    if (activeDownload !== session) return;
    if (session.pausing || session.cancelled) return;
    activeDownload = null;
    releaseInstagramWorkspace(state);
    sender.send('download-error', err.message);
  });

  proc.on('close', (code) => {
    if (settleInstagramInterrupt(session)) return;

    if (code === 0) {
      releaseInstagramWorkspace(state);
      const downloaded = resolveInstagramDownloadPath(session.logAcc);
      if (plan && downloaded) {
        startInstagramTranscode(session, downloaded);
      } else {
        finishDownload(session, extractInstagramSavedLabel(session.logAcc));
      }
      return;
    }

    if (state.infoJsonPath && !state.retriedByUrl) {
      state.retriedByUrl = true;
      state.infoJsonPath = null;
      session.proc = null;
      sender.send('download-log', 'Instagram: kayıtlı akış bilgisi kullanılamadı, bağlantıdan yeniden deneniyor.');
      sender.send('download-phase', 'analyzing');
      startInstagramDownload(sender, url, format, state);
      return;
    }

    failInstagramDownload(session, classifyInstagramFailure(session.logAcc, { withCookies: state.useCookies }));
  });

  return session;
}

function startInstagramProbe(sender, url, format, state) {
  const ytDlpPath = binariesManager.getYtDlpPath();
  const args = buildInstagramProbeArgs(url, { cookieJar: state.cookieJar });
  console.log('YT-DLP:', ytDlpPath, args.join(' '));

  const proc = spawn(ytDlpPath, args, {
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  });
  const session = createInstagramSession(sender, url, format, state, proc);

  sender.send('download-phase', 'analyzing');
  sender.send('download-log', state.useCookies
    ? 'Instagram: gönderi cookies.txt oturumu ile analiz ediliyor.'
    : 'Instagram: gönderi çerezsiz analiz ediliyor.');

  const stdoutChunks = [];
  let stderrText = '';
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killProcessTree(proc);
  }, INSTAGRAM_PROBE_TIMEOUT_MS);

  proc.stdout.on('data', (data) => { stdoutChunks.push(data); });

  proc.stderr.on('data', (data) => {
    const text = data.toString('utf-8');
    console.error('yt-dlp stderr:', text);
    stderrText += text;
  });

  proc.on('error', (err) => {
    clearTimeout(timer);
    if (activeDownload !== session) return;
    if (session.pausing || session.cancelled) return;
    activeDownload = null;
    releaseInstagramWorkspace(state);
    sender.send('download-error', err.message);
  });

  proc.on('close', (code) => {
    clearTimeout(timer);
    if (settleInstagramInterrupt(session)) return;

    session.logAcc = stderrText;
    if (timedOut) {
      failInstagramDownload(session, 'TIMEOUT');
      return;
    }
    const probe = readInstagramProbe(Buffer.concat(stdoutChunks).toString('utf-8'), stderrText, {
      exitCode: code,
      withCookies: state.useCookies
    });
    if (!probe.ok) {
      failInstagramDownload(session, probe.code);
      return;
    }

    state.probed = true;
    state.playlistIndex = probe.playlistIndex;
    try {
      const infoJsonPath = path.join(ensureInstagramWorkspace(state), 'entry.info.json');
      fs.writeFileSync(infoJsonPath, probe.infoJson, { mode: 0o600 });
      state.infoJsonPath = infoJsonPath;
    } catch (err) {
      console.warn('Instagram akış bilgisi yazılamadı:', err.message);
      state.infoJsonPath = null;
    }
    if (probe.total > 1) {
      sender.send('download-log', `Instagram karuseli: ${probe.total} öğe var, ilk video (${probe.playlistIndex}. öğe) indirilecek.`);
    }

    session.proc = null;
    startInstagramDownload(sender, url, format, state);
  });

  return session;
}

/**
 * Probe, download, then transcode. `resume` carries what a paused session
 * already settled, so a resumed download does not start over from the probe.
 */
function spawnInstagramDownload(sender, url, format, resume = {}) {
  const state = {
    useCookies: !!resume.useCookies,
    probed: !!resume.probed,
    playlistIndex: resume.playlistIndex || null,
    rawPath: resume.rawPath || null,
    retriedByUrl: false,
    workspace: null,
    cookieJar: null,
    infoJsonPath: null
  };
  sweepInstagramWorkspaces();

  if (state.rawPath && fs.existsSync(state.rawPath) && buildInstagramTranscodePlan(format)) {
    const session = createInstagramSession(sender, url, format, state, null);
    startInstagramTranscode(session, state.rawPath);
    return session;
  }
  state.rawPath = null;

  if (state.useCookies) {
    const cookies = inspectInstagramCookiesFile(instagramCookiesFile);
    if (!cookies.ok) {
      activeDownload = null;
      sender.send('download-error', `Instagram çerez dosyası kullanılamadı: ${cookies.error}`);
      return null;
    }
    state.cookieJar = writeInstagramCookieJar(ensureInstagramWorkspace(state), cookies.lines);
  }

  return state.probed
    ? startInstagramDownload(sender, url, format, state)
    : startInstagramProbe(sender, url, format, state);
}

async function spawnDownload(sender, url, format, {
  retriedAfterUpdate = false,
  clientChainIndex = 0,
  retriedH264Software = false,
  h264PlanCached = null,
  retriedTikTokUserAgent = false,
  tiktokDeviceId = null,
  instagramResume = null
} = {}) {
  try {
    if (isInstagramUrl(url)) {
      return spawnInstagramDownload(sender, url, format, instagramResume || {});
    }

    const tiktok = isTikTokUrl(url);
    const youtube = isYoutubeUrl(url);
    if (youtube) {
      await binariesManager.ensureDeno();
    }
    const youtubePlayerClients = youtubePlayerClientAt(clientChainIndex);
    const encoder = (!tiktok && isH264VideoFormat(format))
      ? (retriedH264Software ? SOFTWARE_H264_ENCODER : await binariesManager.detectH264Encoder())
      : SOFTWARE_H264_ENCODER;
    const deviceId = tiktokDeviceId || null;

    let h264Plan = h264PlanCached;
    if (tiktok && isH264VideoFormat(format)) {
      h264Plan = { mode: H264_OUTPUT_RECODE, height: 1080, fps: 30 };
    } else if (!h264Plan && youtube && isH264VideoFormat(format)) {
      try {
        h264Plan = await probeYoutubeH264Plan(url, format, youtubePlayerClients);
      } catch (err) {
        console.warn('YouTube çıktı planı önizlemesi başarısız:', err.message);
      }
    }
    const h264OutputMode = h264Plan?.mode ?? H264_OUTPUT_RECODE;
    const h264VideoMeta = h264Plan
      ? { height: h264Plan.height, fps: h264Plan.fps }
      : {};

    const { ytDlpPath, args } = buildDownloadCommand(url, format, encoder, {
      youtubePlayerClients,
      h264OutputMode,
      h264VideoMeta,
      tiktokUserAgent: retriedTikTokUserAgent,
      tiktokDeviceId: deviceId
    });
    console.log('YT-DLP:', ytDlpPath, args.join(' '));

    const proc = spawn(ytDlpPath, args, {
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    });

  const session = {
    proc,
    sender,
    url,
    format,
    encoder,
    h264Plan,
    h264OutputMode,
    paused: false,
    pausing: false,
    cancelled: false,
    retriedAfterUpdate,
    retriedH264Software,
    retriedTikTokUserAgent,
    tiktokDeviceId: deviceId,
    clientChainIndex,
    logAcc: '',
    lastLogLine: '',
    lastPercent: -1,
    streamIndex: 0
  };
  activeDownload = session;

  function parseAndSend(chunk) {
    parseDownloadOutput(session, chunk);
  }

  sender.send('download-phase', 'analyzing');
  if (tiktok) {
    sender.send('download-log', retriedTikTokUserAgent
      ? 'TikTok bot engeli algılandı. Güncel User-Agent ile yeniden deneniyor.'
      : 'TikTok: filigransız kaynak seçildi. Çıktı kurgu için yeniden kodlanacak.');
    if (normalizeFormatKey(format) === 'yt-prores') {
      sender.send('download-log', 'TikTok kaynağı Apple ProRes 422 HQ olarak yeniden kodlanacak.');
    }
  }
  if (isH264VideoFormat(format) && encoder?.label) {
    if (h264OutputMode === H264_OUTPUT_RECODE) {
      sender.send('download-log', `H.264 kodlayıcı: ${encoder.label}`);
    }
    sender.send('download-log', logLineForH264OutputMode(h264OutputMode));
  }

  proc.stdout.on('data', (data) => { parseAndSend(data.toString('utf-8')); });

  proc.stderr.on('data', (data) => {
    const text = data.toString('utf-8');
    console.error('yt-dlp stderr:', text);
    parseAndSend(text);
  });

  proc.on('error', (err) => {
    if (activeDownload !== session) return;
    if (session.pausing || session.cancelled) return;
    activeDownload = null;
    sender.send('download-error', err.message);
  });

  proc.on('close', (code) => {
    if (activeDownload !== session) return;

    if (session.pausing) {
      session.pausing = false;
      session.paused = true;
      session.proc = null;
      sender.send('download-paused');
      return;
    }

    if (session.cancelled) {
      activeDownload = null;
      cleanupPartFiles(session.logAcc);
      sender.send('download-cancelled');
      return;
    }

    if (code === 0) {
      const downloaded = resolveFinalOutputPath(session.logAcc);
      if (isTikTokUrl(url) && buildTikTokTranscodePlan(format) && downloaded) {
        startTikTokTranscode(session, downloaded);
      } else {
        finishDownload(session, extractSavedLabel(session.logAcc));
      }
    } else if (
      isTikTokUrl(url) &&
      !session.retriedTikTokUserAgent &&
      isTikTokRetryableFailure(session.logAcc)
    ) {
      session.proc = null;
      spawnDownload(sender, url, format, {
        retriedAfterUpdate: session.retriedAfterUpdate,
        clientChainIndex: session.clientChainIndex,
        retriedH264Software: session.retriedH264Software,
        h264PlanCached: session.h264Plan,
        retriedTikTokUserAgent: true,
        tiktokDeviceId: session.tiktokDeviceId
      });
    } else if (
      isYoutubeForbidden(session.logAcc) &&
      isYoutubeUrl(url) &&
      session.clientChainIndex + 1 < YOUTUBE_PLAYER_CLIENT_CHAIN.length
    ) {
      session.proc = null;
      const nextIndex = session.clientChainIndex + 1;
      sender.send('download-log', `YouTube 403: alternatif istemci deneniyor (${nextIndex + 1}/${YOUTUBE_PLAYER_CLIENT_CHAIN.length})…`);
      sender.send('download-phase', 'analyzing');
      spawnDownload(sender, url, format, {
        retriedAfterUpdate: session.retriedAfterUpdate,
        clientChainIndex: nextIndex,
        retriedTikTokUserAgent: session.retriedTikTokUserAgent,
        tiktokDeviceId: session.tiktokDeviceId
      });
    } else if (
      isYoutubeForbidden(session.logAcc) &&
      !isTikTokUrl(url) &&
      !session.retriedAfterUpdate
    ) {
      session.proc = null;
      sender.send('download-log', 'YouTube kısıtlaması algılandı. İndirme motoru güncellenip yeniden denenecek.');
      sender.send('download-phase', 'analyzing');
      binariesManager.selfUpdateYtDlp({ forceDownload: true })
        .catch(() => false)
        .then(() => {
          if (session.cancelled) {
            if (activeDownload === session) activeDownload = null;
            cleanupPartFiles(session.logAcc);
            sender.send('download-cancelled');
            return;
          }
          if (activeDownload !== session) return;
          spawnDownload(sender, url, format, {
            retriedAfterUpdate: true,
            clientChainIndex: 0,
            retriedTikTokUserAgent: session.retriedTikTokUserAgent,
            tiktokDeviceId: session.tiktokDeviceId
          });
        });
    } else if (
      isH264ConversionFailed(session.logAcc) &&
      isH264VideoFormat(format) &&
      !session.retriedH264Software &&
      session.encoder?.id !== 'libx264'
    ) {
      session.proc = null;
      sender.send('download-log', 'GPU H.264 dönüşümü başarısız; CPU (libx264) ile yeniden deneniyor…');
      sender.send('download-phase', 'analyzing');
      spawnDownload(sender, url, format, {
        retriedAfterUpdate: session.retriedAfterUpdate,
        clientChainIndex: session.clientChainIndex,
        retriedH264Software: true,
        h264PlanCached: session.h264Plan,
        retriedTikTokUserAgent: session.retriedTikTokUserAgent,
        tiktokDeviceId: session.tiktokDeviceId
      });
    } else {
      activeDownload = null;
      sender.send('download-error', userFacingError(session.logAcc, url) || `yt-dlp çıkış kodu: ${code}`);
    }
  });

    return session;
  } catch (err) {
    activeDownload = null;
    sender.send('download-error', err.message || 'İndirme başlatılamadı.');
    return null;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: APP_SIZE.width,
    height: APP_SIZE.height,
    minWidth: APP_SIZE.minWidth,
    minHeight: APP_SIZE.minHeight,
    frame: false,
    backgroundColor: '#0d0e12',
    autoHideMenuBar: true,
    icon: APP_ICON || undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      nodeIntegration: false,        // SECURITY: Disable Node.js in renderer
      contextIsolation: true,         // SECURITY: Isolate renderer context
      sandbox: true,                  // SECURITY: Enable sandbox for renderer
      webSecurity: true,              // SECURITY: Enable web security
      allowRunningInsecureContent: false  // SECURITY: Block mixed content
    }
  });

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window-maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window-maximized', false);
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function createLoadingWindow() {
  const loadingWin = new BrowserWindow({
    width: 400,
    height: 250,
    frame: false,
    transparent: true,
    icon: APP_ICON || undefined,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  loadingWin.loadFile(path.join(__dirname, '..', 'renderer', 'loading.html'));
  return loadingWin;
}

async function checkAndDownloadBinaries() {
  const status = await binariesManager.ensureBinariesExist();
  const updateInfo = status.needsDownload
    ? null
    : await binariesManager.checkYtDlpUpdateAvailable();

  const needsUpdate = updateInfo?.needsUpdate;
  if (!status.needsDownload && !needsUpdate) return;

  const loadingWin = createLoadingWindow();

  try {
    if (!status.ytdlpExists) {
      loadingWin.webContents.send('download-status', 'yt-dlp indiriliyor...');
      const ok = await binariesManager.downloadYtDlp((progress) => {
        loadingWin.webContents.send('download-progress', { tool: 'yt-dlp', progress });
      });
      if (!ok) throw new Error('yt-dlp indirilemedi');
    }

    if (!status.ffmpegExists) {
      loadingWin.webContents.send('download-status', 'FFmpeg indiriliyor...');
      const ok = await binariesManager.downloadFfmpeg((progress) => {
        loadingWin.webContents.send('download-progress', { tool: 'ffmpeg', progress });
      });
      if (!ok) throw new Error('FFmpeg indirilemedi');
    }

    if (needsUpdate) {
      loadingWin.webContents.send(
        'download-status',
        `yt-dlp guncelleniyor (${updateInfo.local} -> ${updateInfo.remote})...`
      );
      const ok = await binariesManager.downloadYtDlp((progress) => {
        loadingWin.webContents.send('download-progress', { tool: 'yt-dlp', progress });
      });
      if (!ok) {
        console.warn('yt-dlp guncellemesi basarisiz, mevcut surumle devam ediliyor.');
        loadingWin.webContents.send('download-status', 'Guncelleme basarisiz, mevcut surum kullaniliyor...');
        await new Promise((r) => setTimeout(r, 1200));
      }
    }

    const verified = await binariesManager.verifyBinaries();
    if (!verified) throw new Error('Binary dogrulama basarisiz');

    loadingWin.webContents.send('download-status', 'Hazir.');
    setTimeout(() => loadingWin.close(), 1000);
  } catch (error) {
    loadingWin.close();
    dialog.showErrorBox('Hata', 'Gerekli araclar hazirlanamadi: ' + error.message);
    app.quit();
  }
}

const hasInstanceLock = app.isPackaged ? app.requestSingleInstanceLock() : true;
if (!hasInstanceLock) {
  app.quit();
} else if (app.isPackaged) {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

// The cookie jar copy must not outlive the app: stop the yt-dlp that holds it,
// then remove every Instagram temp dir.
app.on('will-quit', () => {
  if (activeDownload?.instagram?.workspace && activeDownload.proc) {
    killProcessTree(activeDownload.proc);
  }
  sweepInstagramWorkspaces({ patient: true });
});

app.whenReady().then(async () => {
  if (!hasInstanceLock) return;
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.mediapull.app');
  }
  if (APP_ICON && process.platform === 'darwin' && app.dock) {
    app.dock.setIcon(APP_ICON);
  }

  const updateResult = await checkForAppUpdate({
    isPackaged: app.isPackaged,
    devMode: process.env.MEDIAPULL_DEV === '1',
    createLoadingWindow
  });
  if (updateResult === 'installing') return;

  loadLicenseState();
  loadSettings();
  purgeStaleInstagramWorkspaces();
  
  // SECURITY: Verify existing license on app startup
  if (isProUser && licenseToken) {
    const isValid = await verifyLicenseWithServer(licenseToken);
    if (!isValid) {
      console.warn('Lisans doğrulanamadı, Pro durumu iptal ediliyor.');
      clearLocalLicense();
    }
  }
  
  await checkAndDownloadBinaries();
  createWindow();
  binariesManager.detectH264Encoder().catch((err) => {
    console.warn('H.264 encoder on yuklemesi:', err.message);
  });
  binariesManager.selfUpdateYtDlp().catch((err) => {
    console.warn('yt-dlp arka plan guncellemesi:', err.message);
  });
  binariesManager.ensureDeno().catch((err) => {
    console.warn('Deno arka plan indirmesi:', err.message);
  });

  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('license:check', () => getLicenseSnapshot());
  ipcMain.handle('clipboard:read', () => readClipboardText());

  ipcMain.handle('instagram-cookies:status', () => getInstagramCookiesSnapshot());

  // SECURITY: The path comes from the native dialog only, never from the renderer.
  ipcMain.handle('instagram-cookies:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Instagram Çerez Dosyası (cookies.txt)',
      properties: ['openFile'],
      filters: [
        { name: 'Netscape cookies.txt', extensions: ['txt'] },
        { name: 'Tüm dosyalar', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) {
      return { ...getInstagramCookiesSnapshot(), ok: false, cancelled: true };
    }
    const chosen = result.filePaths[0];
    const cookies = inspectInstagramCookiesFile(chosen);
    if (!cookies.ok) {
      return { ...getInstagramCookiesSnapshot(), ok: false, error: cookies.error };
    }
    try {
      instagramCookiesFile = chosen;
      saveSettings();
    } catch (err) {
      return { ...getInstagramCookiesSnapshot(), ok: false, error: err.message || 'Ayar kaydedilemedi.' };
    }
    return { ...getInstagramCookiesSnapshot(), ok: true };
  });

  ipcMain.handle('instagram-cookies:clear', () => {
    instagramCookiesFile = '';
    try {
      saveSettings();
    } catch (err) {
      return { ...getInstagramCookiesSnapshot(), ok: false, error: err.message || 'Ayar kaydedilemedi.' };
    }
    return { ...getInstagramCookiesSnapshot(), ok: true };
  });

  ipcMain.handle('license:activate', async (_event, key) => {
    const licenseKey = String(key || '').trim();
    if (!licenseKey) {
      return { ok: false, error: 'Lisans anahtarı gir.' };
    }
    try {
      const token = await activateLicenseOnServer(licenseKey);
      licenseToken = token;
      isProUser = true;
      licenseMasked = maskLicenseKey(licenseKey);
      saveLicenseState();
      mainWindow?.webContents.send('license:updated', getLicenseSnapshot());
      return { ok: true, ...getLicenseSnapshot() };
    } catch (err) {
      return { ok: false, error: err.message || 'Lisans sunucusuna ulaşılamadı.' };
    }
  });

  ipcMain.handle('license:logout', async () => {
    try {
      await deactivateLicenseOnServer();
    } catch (err) {
      clearLocalLicense();
      mainWindow?.webContents.send('license:updated', getLicenseSnapshot());
      return {
        ok: true,
        warning: err.message || 'Sunucu çıkışı tamamlanamadı; bu cihazdan Pro kaldırıldı.',
        ...getLicenseSnapshot()
      };
    }
    clearLocalLicense();
    mainWindow?.webContents.send('license:updated', getLicenseSnapshot());
    return { ok: true, ...getLicenseSnapshot() };
  });

  ipcMain.on('pause-ytdlp', () => {
    if (!activeDownload?.proc || activeDownload.paused || activeDownload.pausing) return;
    activeDownload.pausing = true;
    killProcessTree(activeDownload.proc);
  });

  ipcMain.on('resume-ytdlp', () => {
    if (!activeDownload?.paused) return;
    const {
      sender,
      url,
      format,
      retriedTikTokUserAgent,
      tiktokDeviceId,
      retriedAfterUpdate,
      clientChainIndex,
      retriedH264Software,
      h264Plan,
      instagram
    } = activeDownload;
    activeDownload.paused = false;
    sender.send('download-resumed');
    spawnDownload(sender, url, format, {
      retriedTikTokUserAgent,
      tiktokDeviceId,
      retriedAfterUpdate,
      clientChainIndex,
      retriedH264Software,
      h264PlanCached: h264Plan,
      instagramResume: instagram
    });
  });

  ipcMain.on('stop-ytdlp', () => {
    if (!activeDownload) return;
    const { sender, logAcc, proc } = activeDownload;
    activeDownload.cancelled = true;
    if (proc) {
      killProcessTree(proc);
      return;
    }
    cleanupPartFiles(logAcc);
    discardInstagramSession(activeDownload);
    activeDownload = null;
    sender.send('download-cancelled');
  });

  ipcMain.on('window-minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.on('window-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });

  ipcMain.on('window-close', () => {
    mainWindow?.close();
  });

  ipcMain.on('app-notify', (_event, payload) => {
    if (!Notification.isSupported()) return;
    const notification = new Notification({
      title: payload?.title || 'MediaPull',
      body: payload?.body || '',
      icon: APP_ICON || undefined
    });
    notification.show();
  });

  ipcMain.on('start-ytdlp', async (event, url, format) => {
    const rawUrl = typeof url === 'string' ? url.trim() : '';
    if (!rawUrl || !isSupportedUrl(rawUrl)) {
      event.sender.send('download-error', unsupportedUrlMessage(rawUrl));
      return;
    }
    // Instagram share links carry tracking parameters (?igsh=, ?dmpr=); only
    // the canonical post URL is passed on.
    const trimmedUrl = normalizeInstagramUrl(rawUrl) || rawUrl;

    // SECURITY: Server-side license verification for Pro formats
    if (PRO_FORMATS.has(format)) {
      if (!isProUser || !licenseToken) {
        event.sender.send('download-error', 'Bu format Pro plana özel. Lütfen lisansını etkinleştir.');
        event.sender.send('license:required');
        return;
      }
      
      // SECURITY: Verify token with server to prevent license.json tampering
      const isValid = await verifyLicenseWithServer(licenseToken);
      if (!isValid) {
        clearLocalLicense();
        mainWindow?.webContents.send('license:updated', getLicenseSnapshot());
        event.sender.send('download-error', 'Lisans doğrulanamadı. Lütfen tekrar giriş yap.');
        event.sender.send('license:required');
        return;
      }
    }

    if (activeDownload) {
      activeDownload.cancelled = true;
      if (activeDownload.proc) killProcessTree(activeDownload.proc);
      else discardInstagramSession(activeDownload);
    }
    activeDownload = null;

    spawnDownload(event.sender, trimmedUrl, format);
  });
});