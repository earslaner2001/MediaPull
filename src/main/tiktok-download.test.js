const test = require('node:test');
const assert = require('node:assert/strict');
const { planTikTokDownload, buildTikTokTranscodePlan, isTikTokBotBlock, isTikTokRetryableFailure } = require('./tiktok-download');

const STANDARD = 'https://www.tiktok.com/@leenabhushan/video/6748451240264420610';
const SHORT = 'https://vm.tiktok.com/ZTR45GpSF/';
const DEVICE = '7250000000000000001';

function joined(url, format, options = {}) {
  const args = planTikTokDownload(url, format, { deviceId: DEVICE, ...options });
  assert.ok(args, `expected a TikTok plan for ${url}`);
  return args.join(' ');
}

test('standard and vm.tiktok.com links plan a cookie-free no-watermark H.264 recode', () => {
  for (const url of [STANDARD, SHORT]) {
    const line = joined(url, 'yt-1080-avc1');
    assert.match(line, /b\[format_id!=download\]\[vcodec!=none\]/);
    assert.doesNotMatch(line, /--recode-video/);
    assert.doesNotMatch(line, /cookies/i);
    assert.doesNotMatch(line, /--user-agent/);
    assert.doesNotMatch(line, /format_note!\*=/);
    assert.doesNotMatch(line, /api_hostname/);
    assert.doesNotMatch(line, /youtube:player_client/);
    const ffmpegArgs = buildTikTokTranscodePlan('yt-1080-avc1').ffmpegArgs;
    assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-c:v') + 1], 'libx264');
    assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-pix_fmt') + 1], 'yuv420p');
    assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-c:a') + 1], 'aac');
    assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-fps_mode') + 1], 'cfr');
    assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-tag:v') + 1], 'avc1');
    assert.equal(ffmpegArgs.includes('copy'), false);
  }
});

test('vt.tiktok.com short links use the same clean H.264 transcode', () => {
  const line = joined('https://vt.tiktok.com/ZSe4FqkKd', 'yt-4k-avc1');
  assert.match(line, /format_id!=download/);
  const ffmpegArgs = buildTikTokTranscodePlan('yt-4k-avc1').ffmpegArgs;
  assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-c:v') + 1], 'libx264');
  assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-level') + 1], '5.2');
  assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-pix_fmt') + 1], 'yuv420p');
  assert.equal(ffmpegArgs[ffmpegArgs.indexOf('-c:a') + 1], 'aac');
});

test('ProRes output is transcoded and not a raw HEVC file', () => {
  const line = joined(STANDARD, 'yt-prores');
  assert.match(line, /format_id!=download/);
  assert.doesNotMatch(line, /--recode-video/);
  const plan = buildTikTokTranscodePlan('yt-prores');
  assert.equal(plan.container, 'mov');
  assert.equal(plan.ffmpegArgs[plan.ffmpegArgs.indexOf('-c:v') + 1], 'prores_ks');
  assert.equal(plan.ffmpegArgs[plan.ffmpegArgs.indexOf('-profile:v') + 1], '3');
  assert.equal(plan.ffmpegArgs[plan.ffmpegArgs.indexOf('-pix_fmt') + 1], 'yuv422p10le');
  assert.equal(plan.ffmpegArgs.includes('libx264'), false);
  assert.equal(plan.ffmpegArgs.includes('copy'), false);
});

test('non-TikTok URLs do not receive the TikTok plan', () => {
  assert.equal(planTikTokDownload('https://www.youtube.com/watch?v=abc', 'yt-1080-avc1'), null);
  assert.equal(planTikTokDownload('https://www.tiktok.com/@user', 'yt-1080-avc1'), null);
});

test('bot wall retry adds the current browser User-Agent', () => {
  const line = joined(SHORT, 'yt-1080-avc1', { userAgent: true });
  assert.match(line, /--user-agent Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/158\.0\.8127\.89 Safari\/537\.36/);
  assert.equal(buildTikTokTranscodePlan('yt-1080-avc1').ffmpegArgs.includes('libx264'), true);
  assert.doesNotMatch(line, /cookies/i);
});

test('bot-block detector ignores a normal TikTok failure', () => {
  assert.equal(isTikTokBotBlock('ERROR: Video not available, status code 10204'), true);
  assert.equal(isTikTokBotBlock('ERROR: Unsupported URL'), false);
  assert.equal(isTikTokBotBlock('WARNING: Failed to parse JSON (caused by JSONDecodeError("Expecting value"))'), false);
  assert.equal(isTikTokRetryableFailure('ERROR: Requested format is not available. Use --list-formats for a list of available formats'), false);
  assert.equal(isTikTokRetryableFailure('ERROR: unable to download video data: HTTP Error 403'), true);
});
