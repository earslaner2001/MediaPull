/**
 * TikTok download plan for yt-dlp.
 * Public videos are requested without cookies. yt-dlp 2026.11 already returns
 * the no-watermark streams from the webpage (h264_* / bytevc1_*). The format
 * id "download" is the watermarked file. format_note is empty on the clean
 * streams, and format_note!*=watermark therefore matches nothing.
 * Those clean streams are often HEVC, so every video output is recoded here
 * and never remuxed or stream-copied.
 */
const { isTikTokUrl } = require('../renderer/format-state');

// Stable desktop Chrome, used only after a bot wall. The first attempt keeps
// yt-dlp's impersonated client so the webpage challenge still solves.
const TIKTOK_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.8127.89 Safari/537.36';

const TIKTOK_CLEAN_VIDEO = [
  'b[format_id!=download][vcodec!=none]',
  'b[vcodec!=none]',
  'b'
].join('/');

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

function buildTikTokTranscodePlan(format) {
  const key = normalizeFormatKey(format);
  if (key === 'bestaudio' || key === 'yt-wav') return null;
  if (key === 'yt-prores') {
    return {
      container: 'mov',
      ffmpegArgs: [
        '-c:v', 'prores_ks',
        '-profile:v', '3',
        '-vendor', 'apl0',
        '-bits_per_mb', '8000',
        '-pix_fmt', 'yuv422p10le',
        '-c:a', 'pcm_s16le',
        '-ar', '48000'
      ]
    };
  }
  const fourK = key === 'yt-4k-avc1';
  return {
    container: 'mp4',
    ffmpegArgs: [
      '-c:v', 'libx264',
      '-preset', 'superfast',
      '-crf', fourK ? '20' : '21',
      '-threads', '0',
      '-maxrate', fourK ? '120M' : '35M',
      '-bufsize', fourK ? '240M' : '70M',
      '-g', fourK ? '72' : '60',
      '-keyint_min', fourK ? '72' : '60',
      '-sc_threshold', '0',
      '-pix_fmt', 'yuv420p',
      '-profile:v', 'high',
      '-level', fourK ? '5.2' : '5.1',
      '-c:a', 'aac',
      '-aac_coder', 'fast',
      '-ac', '2',
      '-b:a', fourK ? '320k' : '192k',
      '-ar', '48000',
      '-movflags', '+faststart',
      '-fps_mode', 'cfr',
      '-brand', 'mp42',
      '-tag:v', 'avc1'
    ]
  };
}

function buildTikTokDownloadArgs(format, { userAgent = false } = {}) {
  const args = [
    '--no-playlist'
  ];

  if (userAgent) {
    args.push('--user-agent', TIKTOK_BROWSER_USER_AGENT);
    args.push('--add-header', 'Accept-Language:en-US,en;q=0.9');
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
  if (key === 'yt-prores') {
    args.push('-f', TIKTOK_CLEAN_VIDEO, '-S', 'res,fps,br');
    return args;
  }

  const fourK = key === 'yt-4k-avc1';
  args.push('-f', TIKTOK_CLEAN_VIDEO, '-S', fourK ? 'res:2160,fps,br' : 'res:1080,fps,br');
  return args;
}

function planTikTokDownload(url, format, options) {
  if (!isTikTokUrl(url)) return null;
  return buildTikTokDownloadArgs(format, options);
}

function isTikTokBotBlock(log) {
  return /IP address is blocked|status code 10204|Unable to extract universal data|Unable to download webpage|Fresh cookies|Please wait\.\.\.|Unexpected response from webpage|blocked from accessing this post/i.test(String(log || ''));
}

function isTikTokRetryableFailure(log) {
  const text = String(log || '');
  return isTikTokBotBlock(text) || /HTTP Error 403|ERROR:.*\b403\b/i.test(text);
}

module.exports = {
  TIKTOK_BROWSER_USER_AGENT,
  TIKTOK_CLEAN_VIDEO,
  buildTikTokDownloadArgs,
  buildTikTokTranscodePlan,
  planTikTokDownload,
  isTikTokBotBlock,
  isTikTokRetryableFailure
};
