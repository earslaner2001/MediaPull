/**
 * Format selection + URL helpers for the MediaPull renderer.
 * Works both as a browser script and as a Node module (tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MediaPullFormat = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const KIND = Object.freeze({
    MP4: 'mp4',
    PRORES: 'prores',
    AUDIO: 'audio'
  });

  const RESOLUTION = Object.freeze({
    P1080: '1080',
    P4K: '4k'
  });

  const AUDIO = Object.freeze({
    MP3: 'mp3',
    WAV: 'wav'
  });

  const FORMAT_META = Object.freeze({
    'yt-1080-avc1': { id: 'yt-1080-avc1', label: '1080p MP4 H.264', pro: false },
    'yt-4k-avc1': { id: 'yt-4k-avc1', label: '4K MP4 H.264', pro: true },
    'yt-prores': { id: 'yt-prores', label: 'Apple ProRes 422 HQ', pro: true },
    bestaudio: { id: 'bestaudio', label: 'MP3', pro: false },
    'yt-wav': { id: 'yt-wav', label: 'WAV / 320kbps', pro: true }
  });

  const TWITTER_HOSTS = new Set([
    'twitter.com',
    'www.twitter.com',
    'mobile.twitter.com',
    'x.com',
    'www.x.com'
  ]);

  const YOUTUBE_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtu.be'
  ]);

  // Standard watch URL: https://www.tiktok.com/@user/video/123
  const TIKTOK_STANDARD_URL =
    /^https?:\/\/(?:(?:www|m)\.)?tiktok\.com\/@[^/?#\s]+\/video\/\d+\/?(?:[?#][^\s]*)?$/i;
  // Short share: https://vm.tiktok.com/ZTR45GpSF/ and https://vt.tiktok.com/ZSe4FqkKd
  const TIKTOK_SHORT_URL =
    /^https?:\/\/(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9_-]+\/?(?:[?#][^\s]*)?$/i;
  // Web share: https://www.tiktok.com/t/ZTRC5xgJp
  const TIKTOK_WEB_SHORT_URL =
    /^https?:\/\/(?:(?:www|m)\.)?tiktok\.com\/t\/[A-Za-z0-9_-]+\/?(?:[?#][^\s]*)?$/i;

  const TIKTOK_URL_RULES = Object.freeze({
    standard: TIKTOK_STANDARD_URL,
    short: TIKTOK_SHORT_URL,
    webShort: TIKTOK_WEB_SHORT_URL
  });

  // Reel, post and IGTV: /reel/<id>, /reels/<id>, /p/<id>, /tv/<id>, plus the
  // share form /<username>/reel/<id>. Profiles (/username/), stories and
  // /reels/audio/ pages do not match.
  const INSTAGRAM_POST_URL =
    /^https?:\/\/(?:(?:www|m)\.)?instagram\.com\/(?:(?!(?:stories|highlights|explore|accounts)\/)[A-Za-z0-9._]+\/)?(reels?|p|tv)\/(?!audio(?:[/?#]|$))([A-Za-z0-9_-]{5,64})\/?(?:[?#][^\s]*)?$/i;

  const INSTAGRAM_URL_RULES = Object.freeze({
    post: INSTAGRAM_POST_URL
  });

  const INSTAGRAM_HOSTS = new Set([
    'instagram.com',
    'www.instagram.com',
    'm.instagram.com'
  ]);

  function createFormatState(initial) {
    return {
      kind: initial?.kind || KIND.MP4,
      resolution: initial?.resolution || RESOLUTION.P1080,
      audio: initial?.audio || AUDIO.MP3
    };
  }

  function selectCard(state, cardId) {
    const next = {
      kind: state.kind,
      resolution: state.resolution,
      audio: state.audio
    };

    switch (cardId) {
      case 'prores':
        next.kind = KIND.PRORES;
        break;
      case 'mp4':
        next.kind = KIND.MP4;
        break;
      case '4k':
        next.kind = KIND.MP4;
        next.resolution = RESOLUTION.P4K;
        break;
      case '1080p':
        next.kind = KIND.MP4;
        next.resolution = RESOLUTION.P1080;
        break;
      case 'audio':
        next.kind = KIND.AUDIO;
        if (next.audio !== AUDIO.WAV) next.audio = AUDIO.MP3;
        break;
      case 'mp3':
        next.kind = KIND.AUDIO;
        next.audio = AUDIO.MP3;
        break;
      case 'wav':
        next.kind = KIND.AUDIO;
        next.audio = AUDIO.WAV;
        break;
      default:
        break;
    }

    return next;
  }

  function resolveFormat(state) {
    if (state.kind === KIND.PRORES) return FORMAT_META['yt-prores'];
    if (state.kind === KIND.AUDIO) {
      return state.audio === AUDIO.WAV ? FORMAT_META['yt-wav'] : FORMAT_META.bestaudio;
    }
    if (state.resolution === RESOLUTION.P4K) return FORMAT_META['yt-4k-avc1'];
    return FORMAT_META['yt-1080-avc1'];
  }

  function isCardActive(state, cardId) {
    switch (cardId) {
      case 'prores':
        return state.kind === KIND.PRORES;
      case 'mp4':
        return state.kind === KIND.MP4;
      case '4k':
        return state.kind === KIND.MP4 && state.resolution === RESOLUTION.P4K;
      case '1080p':
        return state.kind === KIND.MP4 && state.resolution === RESOLUTION.P1080;
      case 'audio':
        return state.kind === KIND.AUDIO;
      case 'mp3':
        return state.kind === KIND.AUDIO && state.audio === AUDIO.MP3;
      case 'wav':
        return state.kind === KIND.AUDIO && state.audio === AUDIO.WAV;
      default:
        return false;
    }
  }

  function isCardLocked(state, cardId, isPro) {
    if (isPro) return false;
    if (cardId === 'prores' || cardId === '4k' || cardId === 'wav') return true;
    if (cardId === 'audio' && state.audio === AUDIO.WAV) return true;
    return false;
  }

  function hostnameOf(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  function isTwitterOrXUrl(raw) {
    return TWITTER_HOSTS.has(hostnameOf(raw));
  }

  function isYoutubeUrl(raw) {
    const host = hostnameOf(raw);
    return YOUTUBE_HOSTS.has(host) || host.endsWith('.youtube.com');
  }

  function isTikTokUrl(raw) {
    const value = String(raw || '').trim();
    return TIKTOK_STANDARD_URL.test(value) ||
      TIKTOK_SHORT_URL.test(value) ||
      TIKTOK_WEB_SHORT_URL.test(value);
  }

  function isInstagramUrl(raw) {
    return INSTAGRAM_POST_URL.test(String(raw || '').trim());
  }

  // Canonical post URL without tracking parameters (?igsh=, ?dmpr=, ?img_index=).
  // Returns '' for anything that is not a supported Instagram post link.
  function normalizeInstagramUrl(raw) {
    const match = String(raw || '').trim().match(INSTAGRAM_POST_URL);
    if (!match) return '';
    const kind = match[1].toLowerCase() === 'reels' ? 'reel' : match[1].toLowerCase();
    return `https://www.instagram.com/${kind}/${match[2]}/`;
  }

  function isSupportedUrl(raw) {
    return isTwitterOrXUrl(raw) || isYoutubeUrl(raw) || isTikTokUrl(raw) || isInstagramUrl(raw);
  }

  function detectPlatform(raw) {
    if (isTikTokUrl(raw)) return 'tiktok';
    if (isInstagramUrl(raw)) return 'instagram';
    if (isTwitterOrXUrl(raw)) return 'x';
    if (isYoutubeUrl(raw)) return 'youtube';
    return '';
  }

  function unsupportedUrlMessage(raw) {
    if (INSTAGRAM_HOSTS.has(hostnameOf(raw)) && !isInstagramUrl(raw)) {
      return 'Instagram profil ve hikaye bağlantıları desteklenmiyor. Bir Reels, gönderi (/p/) veya IGTV bağlantısı yapıştır.';
    }
    return 'Geçerli bir YouTube, X / Twitter, TikTok veya Instagram bağlantısı gir.';
  }

  function normalizeProgress(data) {
    if (typeof data === 'number' && Number.isFinite(data)) {
      return { percent: data, speed: null, size: null, eta: null };
    }
    if (!data || typeof data !== 'object') {
      return { percent: 0, speed: null, size: null, eta: null };
    }
    const percent = Number(data.percent);
    return {
      percent: Number.isFinite(percent) ? percent : 0,
      speed: data.speed || null,
      size: data.size || null,
      eta: data.eta || null
    };
  }

  function displaySpeed(speed) {
    if (!speed) return null;
    return String(speed).replace(/\s+/g, ' ').trim();
  }

  function displayEta(eta) {
    if (!eta) return null;
    return String(eta).trim();
  }

  return {
    KIND,
    RESOLUTION,
    AUDIO,
    FORMAT_META,
    createFormatState,
    selectCard,
    resolveFormat,
    isCardActive,
    isCardLocked,
    TIKTOK_URL_RULES,
    INSTAGRAM_URL_RULES,
    isTwitterOrXUrl,
    isYoutubeUrl,
    isTikTokUrl,
    isInstagramUrl,
    normalizeInstagramUrl,
    isSupportedUrl,
    detectPlatform,
    unsupportedUrlMessage,
    normalizeProgress,
    displaySpeed,
    displayEta
  };
});
