const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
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
  disposeInstagramWorkspace
} = require('./instagram-download');

const REEL = 'https://www.instagram.com/reel/Dg22A1Su7-u/';
const JAR = path.join('C:', 'tmp', 'mediapull-ig-abc', 'cookies.txt');

// Made-up values. A real session cookie never belongs in a test.
const FAKE_SESSION = 'FAKE-SESSION-VALUE';
const FUTURE = '4102444800';
const COOKIES_TXT = [
  '# Netscape HTTP Cookie File',
  '# This is a generated file! Do not edit.',
  '',
  `.instagram.com\tTRUE\t/\tTRUE\t${FUTURE}\tcsrftoken\tfake-csrf`,
  `#HttpOnly_.instagram.com\tTRUE\t/\tTRUE\t${FUTURE}\tsessionid\t${FAKE_SESSION}`,
  `www.instagram.com\tFALSE\t/\tTRUE\t0\tig_nrcb\t1`,
  `.youtube.com\tTRUE\t/\tTRUE\t${FUTURE}\tSID\tother-site-secret`,
  `.notinstagram.com\tTRUE\t/\tTRUE\t${FUTURE}\tsessionid\tother-site-session`,
  'broken line without tabs',
  ''
].join('\n');

const VIDEO_FORMATS = [
  { format_id: 'dash-audio', vcodec: 'none', acodec: 'mp4a.40.5', ext: 'm4a' },
  { format_id: 'dash-video', vcodec: 'vp09.00.40.08', acodec: 'none', ext: 'mp4', width: 1080, height: 1080 }
];

function videoEntry(id) {
  return { id, title: 'Video by someone', formats: VIDEO_FORMATS };
}

function photoEntry(id) {
  return { id, title: 'Photo by someone', formats: [] };
}

function valueAfter(args, flag) {
  return args[args.indexOf(flag) + 1];
}

test('default plan is anonymous with a desktop User-Agent and bv*+ba/b', () => {
  const args = planInstagramDownload(REEL, 'yt-1080-avc1');
  assert.ok(args, 'expected an Instagram plan');
  const line = args.join(' ');
  assert.match(line, /--user-agent Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/158\.0\.8127\.89 Safari\/537\.36/);
  assert.equal(valueAfter(args, '-f'), 'bv*+ba/b');
  assert.equal(valueAfter(args, '--merge-output-format'), 'mp4/mkv');
  assert.equal(valueAfter(args, '--playlist-items'), '1');
  assert.doesNotMatch(line, /cookies/i);
  assert.doesNotMatch(line, /--sleep-requests/);
  assert.doesNotMatch(line, /--recode-video/);
  assert.equal(args.includes(REEL), false, 'the caller appends the URL');
});

test('cookie fallback passes only the temp jar and slows requests down', () => {
  const args = planInstagramDownload(REEL, 'yt-1080-avc1', { cookieJar: JAR });
  assert.equal(valueAfter(args, '--cookies'), JAR);
  assert.equal(valueAfter(args, '--sleep-requests'), '1');
  assert.doesNotMatch(args.join(' '), /cookies-from-browser/);

  const probe = buildInstagramProbeArgs(REEL, { cookieJar: JAR });
  assert.equal(valueAfter(probe, '--cookies'), JAR);
  assert.equal(valueAfter(probe, '--sleep-requests'), '1');
});

test('probe keeps photo slides and prints a single JSON without cookies', () => {
  const args = buildInstagramProbeArgs(REEL);
  assert.equal(args.includes('--ignore-no-formats-error'), true);
  assert.equal(args.includes('--dump-single-json'), true);
  assert.equal(args.includes('--no-warnings'), true);
  assert.equal(args[args.length - 1], REEL);
  assert.doesNotMatch(args.join(' '), /cookies/i);
});

test('carousel downloads the probed video slide, not blindly the first slide', () => {
  const byIndex = buildInstagramDownloadArgs('yt-1080-avc1', { playlistIndex: 3 });
  assert.equal(valueAfter(byIndex, '--playlist-items'), '3');
  assert.equal(byIndex.includes('--load-info-json'), false);

  const infoJsonPath = path.join('C:', 'tmp', 'mediapull-ig-abc', 'entry.info.json');
  const replay = buildInstagramDownloadArgs('yt-1080-avc1', { playlistIndex: 3, infoJsonPath });
  assert.equal(valueAfter(replay, '--load-info-json'), infoJsonPath);
  assert.equal(replay.includes('--playlist-items'), false);
});

test('H.264 output is recoded for Premiere / After Effects', () => {
  for (const format of ['yt-1080-avc1', 'yt-4k-avc1', 'unknown-format']) {
    const plan = buildInstagramTranscodePlan(format);
    assert.equal(plan.container, 'mp4');
    const a = plan.ffmpegArgs;
    assert.equal(valueAfter(a, '-c:v'), 'libx264');
    assert.equal(valueAfter(a, '-pix_fmt'), 'yuv420p');
    assert.equal(valueAfter(a, '-crf'), '20');
    assert.equal(valueAfter(a, '-preset'), 'fast');
    assert.equal(valueAfter(a, '-tag:v'), 'avc1');
    assert.equal(valueAfter(a, '-c:a'), 'aac');
    assert.equal(valueAfter(a, '-ar'), '48000');
    assert.equal(valueAfter(a, '-b:a'), '192k');
    assert.equal(valueAfter(a, '-movflags'), '+faststart');
    assert.equal(valueAfter(a, '-fps_mode'), 'cfr');
    assert.equal(a.includes('copy'), false);
  }
});

test('ProRes output is 422 HQ 10-bit with PCM audio in MOV', () => {
  const plan = buildInstagramTranscodePlan('yt-prores');
  assert.equal(plan.container, 'mov');
  const a = plan.ffmpegArgs;
  assert.equal(valueAfter(a, '-c:v'), 'prores_ks');
  assert.equal(valueAfter(a, '-profile:v'), '3');
  assert.equal(valueAfter(a, '-pix_fmt'), 'yuv422p10le');
  assert.equal(valueAfter(a, '-c:a'), 'pcm_s16le');
  assert.equal(valueAfter(a, '-ar'), '48000');
  assert.equal(a.includes('libx264'), false);
  assert.equal(a.includes('copy'), false);
});

test('audio formats extract audio and skip the video transcode', () => {
  assert.equal(buildInstagramTranscodePlan('bestaudio'), null);
  assert.equal(buildInstagramTranscodePlan('yt-wav'), null);

  const mp3 = buildInstagramDownloadArgs('bestaudio');
  assert.equal(valueAfter(mp3, '-f'), 'bestaudio/best');
  assert.equal(valueAfter(mp3, '--audio-format'), 'mp3');
  assert.equal(mp3.includes('--merge-output-format'), false);

  const wav = buildInstagramDownloadArgs('yt-wav');
  assert.equal(valueAfter(wav, '--audio-format'), 'wav');
  assert.match(wav.join(' '), /ExtractAudio:-c:a pcm_s16le/);
});

test('raw source is marked and maps to a final file next to it', () => {
  assert.equal(buildInstagramOutputTemplate('yt-1080-avc1'), '%(title)s [%(id)s].ig-src.%(ext)s');
  assert.equal(buildInstagramOutputTemplate('yt-prores'), '%(title)s [%(id)s].ig-src.%(ext)s');
  assert.equal(buildInstagramOutputTemplate('bestaudio'), '%(title)s [%(id)s].%(ext)s');

  const dir = path.join('C:', 'Users', 'someone', 'Downloads', 'MediaPullDownloads');
  const raw = path.join(dir, 'Video by someone [Dg22A1Su7-u].ig-src.mkv');
  assert.equal(resolveInstagramFinalPath(raw, 'mp4'), path.join(dir, 'Video by someone [Dg22A1Su7-u].mp4'));
  assert.equal(resolveInstagramFinalPath(raw, 'mov'), path.join(dir, 'Video by someone [Dg22A1Su7-u].mov'));

  assert.deepEqual(instagramRawPrefix(raw), { dir, prefix: 'Video by someone [Dg22A1Su7-u].ig-src.' });
  assert.deepEqual(
    instagramRawPrefix(path.join(dir, 'Video by someone [Dg22A1Su7-u].ig-src.f123.mp4.part')),
    { dir, prefix: 'Video by someone [Dg22A1Su7-u].ig-src.' }
  );
  assert.equal(instagramRawPrefix(path.join(dir, 'Video by someone [Dg22A1Su7-u].mp4')), null);
  assert.equal(instagramRawPrefix(path.join(dir, 'holiday.mp4')), null);
});

test('non-Instagram, profile and story URLs do not receive the Instagram plan', () => {
  assert.equal(planInstagramDownload('https://www.youtube.com/watch?v=abc', 'yt-1080-avc1'), null);
  assert.equal(planInstagramDownload('https://www.instagram.com/someone/', 'yt-1080-avc1'), null);
  assert.equal(planInstagramDownload('https://www.instagram.com/stories/someone/123456/', 'yt-1080-avc1'), null);
});

test('probe picks the first slide that has a video stream', () => {
  const mixed = { _type: 'playlist', entries: [photoEntry('a'), photoEntry('b'), videoEntry('c'), videoEntry('d')] };
  const pick = pickInstagramVideoEntry(mixed);
  assert.equal(pick.playlistIndex, 3);
  assert.equal(pick.total, 4);
  assert.equal(pick.entry.id, 'c');

  const single = pickInstagramVideoEntry(videoEntry('solo'));
  assert.equal(single.playlistIndex, null);
  assert.equal(single.total, 1);

  // A mixed carousel exits 1 in some yt-dlp builds; usable JSON still wins.
  const probe = readInstagramProbe(JSON.stringify(mixed), 'ERROR: [Instagram] a: No video formats found!', { exitCode: 1 });
  assert.equal(probe.ok, true);
  assert.equal(probe.playlistIndex, 3);
  assert.equal(JSON.parse(probe.infoJson).id, 'c', 'only the picked entry is replayed');
});

test('photo-only posts report NO_VIDEO_STREAM and never reach the cookies', () => {
  const photos = { _type: 'playlist', entries: [photoEntry('a'), photoEntry('b')] };
  assert.equal(pickInstagramVideoEntry(photos), null);
  assert.deepEqual(readInstagramProbe(JSON.stringify(photos), '', { exitCode: 0 }), { ok: false, code: 'NO_VIDEO_STREAM' });
  assert.deepEqual(readInstagramProbe(JSON.stringify(photoEntry('one')), '', { exitCode: 0 }), { ok: false, code: 'NO_VIDEO_STREAM' });
  assert.deepEqual(
    readInstagramProbe('', 'ERROR: [Instagram] BsOGulcndj-: There is no video in this post', { exitCode: 1 }),
    { ok: false, code: 'NO_VIDEO_STREAM' }
  );

  assert.equal(isInstagramLoginWall('NO_VIDEO_STREAM'), false);
  assert.equal(
    instagramErrorMessage('NO_VIDEO_STREAM'),
    'Bu Instagram gönderisi yalnızca fotoğraf içeriyor (video akışı bulunamadı).'
  );
  assert.equal(instagramErrorMessage('NO_VIDEO_STREAM', { withCookies: true }), INSTAGRAM_PHOTO_ONLY_MESSAGE);
});

test('login wall and rate limit are the only failures that fall back to cookies', () => {
  const emptyResponse =
    'ERROR: [Instagram] CtXtwOop1W5: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in. If it is not, then use --cookies-from-browser or --cookies for the authentication.';
  assert.equal(classifyInstagramFailure(emptyResponse), 'LOGIN_REQUIRED');
  assert.equal(classifyInstagramFailure('ERROR: [Instagram] x: Unable to download JSON metadata: HTTP Error 429: Too Many Requests'), 'RATE_LIMITED');
  assert.equal(classifyInstagramFailure('ERROR: unable to download video data: HTTP Error 403: Forbidden'), 'HTTP_FORBIDDEN');
  for (const code of ['LOGIN_REQUIRED', 'RATE_LIMITED', 'HTTP_FORBIDDEN']) {
    assert.equal(isInstagramLoginWall(code), true, code);
  }

  assert.equal(classifyInstagramFailure('ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>'), 'NETWORK');
  assert.equal(classifyInstagramFailure('ERROR: [Instagram] x: Unable to extract shared data'), 'EXTRACTOR_ERROR');
  assert.equal(classifyInstagramFailure('ERROR: something else'), 'UNKNOWN');
  for (const code of ['NETWORK', 'EXTRACTOR_ERROR', 'UNKNOWN', 'POST_UNAVAILABLE', 'COOKIE_FILE_INVALID', 'TIMEOUT']) {
    assert.equal(isInstagramLoginWall(code), false, code);
  }
  assert.deepEqual(readInstagramProbe('', emptyResponse, { exitCode: 1 }), { ok: false, code: 'LOGIN_REQUIRED' });
});

test('failures are classified from ERROR lines, not from file names in the log', () => {
  const log = [
    '[download] Destination: C:\\Users\\someone\\Downloads\\MediaPullDownloads\\Video by private.login [abc].ig-src.f1.mp4',
    'ERROR: unable to download video data: <urlopen error [Errno 11001] getaddrinfo failed>'
  ].join('\n');
  assert.equal(classifyInstagramFailure(log), 'NETWORK');
});

test('with a session, HTTP 400 means the post is unavailable', () => {
  const log = 'ERROR: [Instagram] CtXtwOop1W5: Video info extraction failed: HTTP Error 400: Bad Request';
  assert.equal(classifyInstagramFailure(log, { withCookies: true }), 'POST_UNAVAILABLE');
  assert.notEqual(classifyInstagramFailure(log), 'POST_UNAVAILABLE');
  assert.equal(
    classifyInstagramFailure('ERROR: \'cookies.txt\' does not look like a Netscape format cookies file', { withCookies: true }),
    'COOKIE_FILE_INVALID'
  );

  const htmlInsteadOfJson =
    'ERROR: [Instagram] CtXtwOop1W5: Failed to parse JSON (caused by JSONDecodeError("Expecting value in \'<!DOCTYPE \': line 1 column 1 (char 0)")); please report this issue';
  assert.equal(classifyInstagramFailure(htmlInsteadOfJson, { withCookies: true }), 'SESSION_REJECTED');
  assert.equal(classifyInstagramFailure(htmlInsteadOfJson), 'EXTRACTOR_ERROR');
  assert.equal(isInstagramLoginWall('SESSION_REJECTED'), false);
  assert.match(instagramErrorMessage('SESSION_REJECTED', { withCookies: true }), /oturumu kabul etmedi/);

  assert.match(instagramErrorMessage('LOGIN_REQUIRED'), /Ayarlar > Instagram Çerez Dosyası/);
  assert.match(instagramErrorMessage('LOGIN_REQUIRED', { withCookies: true }), /Oturum süresi dolmuş olabilir/);
  assert.equal(instagramErrorMessage('UNKNOWN'), '');
});

test('cookies.txt parsing keeps only instagram.com entries', () => {
  const cookies = parseInstagramCookies(COOKIES_TXT);
  assert.equal(cookies.ok, true);
  assert.equal(cookies.total, 5);
  assert.equal(cookies.instagramCount, 3);
  assert.equal(cookies.hasSession, true);
  assert.equal(cookies.sessionExpired, false);
  assert.equal(cookies.sessionExpiresAt, '2100-01-01T00:00:00.000Z');
  const kept = cookies.lines.join('\n');
  assert.match(kept, /#HttpOnly_\.instagram\.com/);
  assert.doesNotMatch(kept, /youtube\.com/);
  assert.doesNotMatch(kept, /notinstagram\.com/);

  const expired = parseInstagramCookies(`.instagram.com\tTRUE\t/\tTRUE\t1000000000\tsessionid\t${FAKE_SESSION}`);
  assert.equal(expired.sessionExpired, true);
  const noSession = parseInstagramCookies('.instagram.com\tTRUE\t/\tTRUE\t0\tcsrftoken\tfake-csrf');
  assert.equal(noSession.ok, true);
  assert.equal(noSession.hasSession, false);
});

test('unusable cookie files are rejected with a reason', () => {
  assert.equal(parseInstagramCookies('[{"domain":".instagram.com","name":"sessionid"}]').ok, false);
  assert.match(parseInstagramCookies('[{"domain":".instagram.com"}]').error, /JSON/);
  assert.equal(parseInstagramCookies('').ok, false);
  assert.equal(parseInstagramCookies('# Netscape HTTP Cookie File\n').ok, false);
  const otherSite = parseInstagramCookies(`.youtube.com\tTRUE\t/\tTRUE\t${FUTURE}\tSID\tx`);
  assert.equal(otherSite.ok, false);
  assert.match(otherSite.error, /instagram\.com/);
  assert.equal(inspectInstagramCookiesFile(path.join(os.tmpdir(), 'mediapull-missing-cookies.txt')).ok, false);
  assert.equal(inspectInstagramCookiesFile(os.tmpdir()).ok, false);
});

test('temp jar is a filtered copy and the user file is left untouched', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mediapull-test-'));
  const original = path.join(home, 'cookies.txt');
  fs.writeFileSync(original, COOKIES_TXT, 'utf8');
  const before = fs.readFileSync(original);

  const cookies = inspectInstagramCookiesFile(original);
  assert.equal(cookies.ok, true);

  const workspace = createInstagramWorkspace();
  try {
    assert.notEqual(path.dirname(workspace), home);
    const jar = writeInstagramCookieJar(workspace, cookies.lines);
    assert.equal(path.dirname(jar), workspace);
    assert.notEqual(jar, original);

    const jarText = fs.readFileSync(jar, 'utf8');
    assert.equal(jarText.startsWith('# Netscape HTTP Cookie File\n'), true);
    assert.match(jarText, new RegExp(`sessionid\\t${FAKE_SESSION}`));
    assert.doesNotMatch(jarText, /youtube\.com|other-site-secret|notinstagram\.com|other-site-session/);
    assert.equal(parseInstagramCookies(jarText).instagramCount, 3);

    // yt-dlp rewrites the jar it is given; the user's file must not change.
    fs.writeFileSync(jar, '# rewritten by yt-dlp\n', 'utf8');
    assert.deepEqual(fs.readFileSync(original), before);
  } finally {
    assert.equal(disposeInstagramWorkspace(workspace), true);
    assert.equal(fs.existsSync(workspace), false);
    fs.rmSync(home, { recursive: true, force: true });
  }
});
