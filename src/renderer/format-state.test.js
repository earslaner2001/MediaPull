const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const F = require('./format-state');

test('default state resolves to free 1080p H.264', () => {
  const state = F.createFormatState();
  const format = F.resolveFormat(state);
  assert.equal(format.id, 'yt-1080-avc1');
  assert.equal(format.pro, false);
  assert.equal(F.isCardActive(state, 'mp4'), true);
  assert.equal(F.isCardActive(state, '1080p'), true);
});

test('4K card selects pro H.264 and unlocks only for Pro', () => {
  const state = F.selectCard(F.createFormatState(), '4k');
  const format = F.resolveFormat(state);
  assert.equal(format.id, 'yt-4k-avc1');
  assert.equal(format.pro, true);
  assert.equal(F.isCardActive(state, '4k'), true);
  assert.equal(F.isCardLocked(state, '4k', false), true);
  assert.equal(F.isCardLocked(state, '4k', true), false);
});

test('ProRes card maps to yt-prores', () => {
  const state = F.selectCard(F.createFormatState(), 'prores');
  assert.equal(F.resolveFormat(state).id, 'yt-prores');
  assert.equal(F.isCardActive(state, 'prores'), true);
});

test('audio card defaults to MP3 and can switch to WAV', () => {
  const mp3 = F.selectCard(F.createFormatState(), 'audio');
  assert.equal(F.resolveFormat(mp3).id, 'bestaudio');
  const wav = F.selectCard(mp3, 'wav');
  assert.equal(F.resolveFormat(wav).id, 'yt-wav');
  assert.equal(F.resolveFormat(wav).pro, true);
});

test('resolution cards leave audio mode', () => {
  const audio = F.selectCard(F.createFormatState(), 'audio');
  const back = F.selectCard(audio, '4k');
  assert.equal(back.kind, F.KIND.MP4);
  assert.equal(F.resolveFormat(back).id, 'yt-4k-avc1');
});

test('1080p and 4K leave ProRes instead of staying stuck', () => {
  const prores = F.selectCard(F.createFormatState(), 'prores');
  const hd = F.selectCard(prores, '1080p');
  assert.equal(hd.kind, F.KIND.MP4);
  assert.equal(F.resolveFormat(hd).id, 'yt-1080-avc1');
  assert.equal(F.isCardActive(hd, 'prores'), false);
  assert.equal(F.isCardActive(hd, '1080p'), true);

  const uhd = F.selectCard(prores, '4k');
  assert.equal(F.resolveFormat(uhd).id, 'yt-4k-avc1');
  assert.equal(F.isCardActive(uhd, '4k'), true);
  assert.equal(F.isCardActive(prores, '1080p'), false);
});

test('MP3 card always selects MP3 even if WAV was leftover', () => {
  const wav = F.selectCard(F.createFormatState(), 'wav');
  const mp3 = F.selectCard(wav, 'mp3');
  assert.equal(F.resolveFormat(mp3).id, 'bestaudio');
  assert.equal(F.isCardActive(mp3, 'mp3'), true);
  assert.equal(F.isCardActive(mp3, 'wav'), false);
});

test('URL detectors accept YouTube, X, and TikTok video links', () => {
  const standard = 'https://www.tiktok.com/@leenabhushan/video/6748451240264420610';
  const shortLink = 'https://vm.tiktok.com/ZTR45GpSF/';
  const vtLink = 'https://vt.tiktok.com/ZSe4FqkKd';

  assert.equal(F.isYoutubeUrl('https://www.youtube.com/watch?v=abc'), true);
  assert.equal(F.isYoutubeUrl('https://youtu.be/abc'), true);
  assert.equal(F.isTwitterOrXUrl('https://x.com/i/status/1'), true);
  assert.equal(F.isSupportedUrl('https://example.com/video'), false);
  assert.equal(F.detectPlatform('https://music.youtube.com/watch?v=1'), 'youtube');
  assert.equal(F.detectPlatform('https://twitter.com/a/status/1'), 'x');

  assert.equal(F.TIKTOK_URL_RULES.standard.test(standard), true);
  assert.equal(F.TIKTOK_URL_RULES.short.test(shortLink), true);
  assert.equal(F.TIKTOK_URL_RULES.short.test(vtLink), true);
  assert.equal(F.isTikTokUrl(standard), true);
  assert.equal(F.isTikTokUrl('https://tiktok.com/@user.name/video/7107337212743830830?lang=en'), true);
  assert.equal(F.isTikTokUrl('https://m.tiktok.com/@user/video/1/'), true);
  assert.equal(F.isTikTokUrl(shortLink), true);
  assert.equal(F.isTikTokUrl(vtLink), true);
  assert.equal(F.isTikTokUrl('https://www.tiktok.com/t/ZTRC5xgJp'), true);
  assert.equal(F.isSupportedUrl(standard), true);
  assert.equal(F.isSupportedUrl(shortLink), true);
  assert.equal(F.detectPlatform(shortLink), 'tiktok');
  assert.equal(F.detectPlatform(standard), 'tiktok');
  assert.equal(F.isTikTokUrl('https://www.tiktok.com/@user'), false);
  assert.equal(F.isTikTokUrl('https://vm.tiktok.com/'), false);
  assert.equal(F.isTikTokUrl('https://www.tiktok.com/@user/photo/123'), false);
  assert.equal(F.isTikTokUrl('https://vm.tiktok.com.evil.com/abc'), false);
  assert.equal(F.isYoutubeUrl(standard), false);
});

test('Instagram detector accepts reel, post and IGTV links only', () => {
  const reel = 'https://www.instagram.com/reel/Dg22A1Su7-u/';
  const accepted = [
    reel,
    'https://www.instagram.com/reels/Dg22A1Su7-u/',
    'https://www.instagram.com/p/C4GhVSIqClB/',
    'https://www.instagram.com/tv/B5_Zr1nAb2C',
    'https://instagram.com/reel/Dg22A1Su7-u',
    'https://m.instagram.com/p/C4GhVSIqClB/?img_index=2',
    'https://www.instagram.com/reel/Dg22A1Su7-u/?igsh=MWQ1ZGUxMzBkMA==',
    'https://www.instagram.com/p/C4GhVSIqClB/?dmpr=abc&utm_source=ig_web_copy_link',
    'https://www.instagram.com/some.user_1/reel/Dg22A1Su7-u/'
  ];
  for (const url of accepted) {
    assert.equal(F.isInstagramUrl(url), true, url);
    assert.equal(F.isSupportedUrl(url), true, url);
    assert.equal(F.detectPlatform(url), 'instagram', url);
  }
  assert.equal(F.INSTAGRAM_URL_RULES.post.test(reel), true);

  const rejected = [
    'https://www.instagram.com/some.user_1/',
    'https://www.instagram.com/some.user_1',
    'https://www.instagram.com/some.user_1/reels/',
    'https://www.instagram.com/stories/some.user_1/3412345678901234567/',
    'https://www.instagram.com/stories/highlights/17900000000000000/',
    'https://www.instagram.com/reels/audio/1234567890123456/',
    'https://www.instagram.com/explore/tags/birds/',
    'https://www.instagram.com/accounts/login/',
    'https://www.instagram.com/',
    'https://www.instagram.com/p/',
    'https://www.instagram.com.evil.com/reel/Dg22A1Su7-u/',
    'https://evil.com/?u=https://www.instagram.com/reel/Dg22A1Su7-u/',
    'ftp://www.instagram.com/reel/Dg22A1Su7-u/'
  ];
  for (const url of rejected) {
    assert.equal(F.isInstagramUrl(url), false, url);
    assert.equal(F.isSupportedUrl(url), false, url);
    assert.equal(F.normalizeInstagramUrl(url), '', url);
  }
  assert.equal(F.isYoutubeUrl(reel), false);
  assert.equal(F.isTikTokUrl(reel), false);
});

test('Instagram links are normalized to the canonical post URL', () => {
  assert.equal(
    F.normalizeInstagramUrl('  https://www.instagram.com/reel/Dg22A1Su7-u/?igsh=MWQ1ZGUxMzBkMA==  '),
    'https://www.instagram.com/reel/Dg22A1Su7-u/'
  );
  assert.equal(
    F.normalizeInstagramUrl('http://m.instagram.com/reels/Dg22A1Su7-u?dmpr=1#frag'),
    'https://www.instagram.com/reel/Dg22A1Su7-u/'
  );
  assert.equal(
    F.normalizeInstagramUrl('https://instagram.com/P/C4GhVSIqClB/?img_index=2'),
    'https://www.instagram.com/p/C4GhVSIqClB/'
  );
  assert.equal(
    F.normalizeInstagramUrl('https://www.instagram.com/some.user_1/reel/Dg22A1Su7-u/'),
    'https://www.instagram.com/reel/Dg22A1Su7-u/'
  );
  assert.equal(
    F.normalizeInstagramUrl('https://www.instagram.com/tv/B5_Zr1nAb2C/'),
    'https://www.instagram.com/tv/B5_Zr1nAb2C/'
  );
  assert.equal(F.normalizeInstagramUrl('https://www.youtube.com/watch?v=abc'), '');
});

test('rejected Instagram profile and story links get their own message', () => {
  const generic = F.unsupportedUrlMessage('https://example.com/video');
  assert.match(generic, /YouTube, X \/ Twitter, TikTok veya Instagram/);
  for (const url of [
    'https://www.instagram.com/some.user_1/',
    'https://www.instagram.com/stories/some.user_1/3412345678901234567/'
  ]) {
    const message = F.unsupportedUrlMessage(url);
    assert.notEqual(message, generic, url);
    assert.match(message, /profil ve hikaye/, url);
  }
});

test('preload URL gate matches the renderer for TikTok, YouTube, X, and Instagram', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'preload', 'index.js'), 'utf8');
  const match = source.match(/function isSupportedMediaUrl\(raw\) \{[\s\S]*?\n\}/);
  assert.ok(match, 'preload isSupportedMediaUrl was not found');
  const gate = vm.runInThisContext(`${match[0]}\nisSupportedMediaUrl`);
  const samples = [
    'https://www.youtube.com/watch?v=abc',
    'https://youtu.be/abc',
    'https://music.youtube.com/watch?v=1',
    'https://x.com/i/status/1',
    'https://twitter.com/a/status/1',
    'https://www.tiktok.com/@leenabhushan/video/6748451240264420610',
    'https://vm.tiktok.com/ZTR45GpSF/',
    'https://vt.tiktok.com/ZSe4FqkKd',
    'https://www.tiktok.com/t/ZTRC5xgJp',
    'https://www.tiktok.com/@user',
    'https://vm.tiktok.com/',
    'https://www.instagram.com/reel/Dg22A1Su7-u/?igsh=MWQ1ZGUxMzBkMA==',
    'https://www.instagram.com/reels/Dg22A1Su7-u/',
    'https://www.instagram.com/p/C4GhVSIqClB/?img_index=2',
    'https://www.instagram.com/tv/B5_Zr1nAb2C',
    'https://www.instagram.com/some.user_1/reel/Dg22A1Su7-u/',
    'https://www.instagram.com/some.user_1/',
    'https://www.instagram.com/stories/some.user_1/3412345678901234567/',
    'https://www.instagram.com/reels/audio/1234567890123456/',
    'https://www.instagram.com.evil.com/reel/Dg22A1Su7-u/',
    'https://example.com/video'
  ];
  for (const url of samples) {
    assert.equal(gate(url), F.isSupportedUrl(url), url);
  }
});

test('progress payload normalizes number and object forms', () => {
  assert.deepEqual(F.normalizeProgress(42.2), {
    percent: 42.2,
    speed: null,
    size: null,
    eta: null
  });
  assert.equal(F.normalizeProgress({ percent: 80, speed: '4.2 MiB/s', eta: '00:12' }).speed, '4.2 MiB/s');
  assert.equal(F.displaySpeed(' 12.4  MB/s '), '12.4 MB/s');
  assert.equal(F.displayEta('00:18'), '00:18');
});
