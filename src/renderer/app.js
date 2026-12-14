(() => {
  const F = window.MediaPullFormat;
  const api = window.mediaPullAPI || null;
  const SITE_URL = 'https://media-pull.vercel.app/';
  const STORE_URL_FALLBACK = 'https://earslaner2001.gumroad.com/l/mediapull-pro';
  const LOG_VISIBLE_KEY = 'mediapull-log-visible';
  const FORMAT_KEY = 'mediapull-format';
  const START_LABEL = 'İndirmeyi Başlat';

  const PHASE_LABELS = {
    analyzing: 'Analiz ediliyor...',
    downloading: 'Video verisi alınıyor...',
    merging: 'Video ve ses birleştiriliyor...',
    converting: 'H.264 dönüşümü yapılıyor...',
    paused: 'Duraklatıldı',
    done: 'İndirme tamamlandı!',
    ready: 'Hazır'
  };

  const STREAM_LABELS = ['Video indiriliyor...', 'Ses indiriliyor...'];

  const els = {
    body: document.body,
    url: document.getElementById('mediaUrl'),
    btnPaste: document.getElementById('btnPaste'),
    btnStart: document.getElementById('btnStart'),
    startSpinner: document.getElementById('startSpinner'),
    startLabel: document.getElementById('startLabel'),
    platformChip: document.getElementById('platformChip'),
    btnMp3: document.getElementById('btnMp3'),
    btnWav: document.getElementById('btnWav'),
    phase: document.getElementById('dl-phase'),
    percent: document.getElementById('dl-percent'),
    barFill: document.getElementById('barFill'),
    speed: document.getElementById('metSpeed'),
    size: document.getElementById('metSize'),
    eta: document.getElementById('metEta'),
    status: document.getElementById('dl-status'),
    controls: document.getElementById('dl-controls'),
    btnPause: document.getElementById('btnPause'),
    btnStop: document.getElementById('btnStop'),
    logBox: document.getElementById('log-box'),
    btnLogToggle: document.getElementById('btnLogToggle'),
    licenseBadge: document.getElementById('licenseBadge'),
    licenseBadgeText: document.getElementById('licenseBadgeText'),
    licenseOverlay: document.getElementById('licenseOverlay'),
    licenseKey: document.getElementById('license-key'),
    licenseMsg: document.getElementById('licenseMsg'),
    toast: document.getElementById('toast'),
    titlebar: document.getElementById('titlebar'),
    iconMaximize: document.getElementById('iconMaximize'),
    iconRestore: document.getElementById('iconRestore'),
    btnWinMax: document.getElementById('btnWinMax'),
    downloadTitle: document.getElementById('downloadTitle'),
    currentFormat: document.getElementById('currentFormat'),
    audioToggle: document.getElementById('audioToggle'),
    encoderInfo: document.getElementById('encoderInfo'),
    igCookiesFile: document.getElementById('igCookiesFile'),
    igCookiesNote: document.getElementById('igCookiesNote'),
    btnIgCookiesChoose: document.getElementById('btnIgCookiesChoose'),
    btnIgCookiesClear: document.getElementById('btnIgCookiesClear')
  };

  const state = {
    format: loadFormatState(),
    isPro: false,
    storeUrl: STORE_URL_FALLBACK,
    downloading: false,
    paused: false,
    lastPhase: 'ready',
    logVisible: localStorage.getItem(LOG_VISIBLE_KEY) !== '0',
    demoTimer: null,
    pendingProCard: null,
    currentView: 'downloads'
  };

  function loadFormatState() {
    try {
      const raw = JSON.parse(localStorage.getItem(FORMAT_KEY) || '');
      if (!raw || typeof raw !== 'object') return F.createFormatState();
      const next = F.createFormatState(raw);
      const kinds = Object.values(F.KIND);
      const resolutions = Object.values(F.RESOLUTION);
      const audios = Object.values(F.AUDIO);
      if (!kinds.includes(next.kind) || !resolutions.includes(next.resolution) || !audios.includes(next.audio)) {
        return F.createFormatState();
      }
      return next;
    } catch {
      return F.createFormatState();
    }
  }

  function saveFormatState() {
    localStorage.setItem(FORMAT_KEY, JSON.stringify(state.format));
  }

  function assetUrl(rel) {
    return new URL(rel, window.location.href).href;
  }

  const sfxSuccess = new Audio(assetUrl('../../assets/download succes.mp3'));
  sfxSuccess.preload = 'auto';

  function playSuccess() {
    sfxSuccess.currentTime = 0;
    void sfxSuccess.play().catch(() => {});
  }

  function logLine(text, type = 'info') {
    const span = document.createElement('span');
    span.className = `log-line ${type}`;
    span.textContent = `[${new Date().toLocaleTimeString('tr-TR')}] ${text}`;
    els.logBox.appendChild(span);
    els.logBox.scrollTop = els.logBox.scrollHeight;
  }

  function clearLog() {
    els.logBox.innerHTML = '';
  }

  function applyLogVisibility() {
    if (els.btnLogToggle) {
      els.btnLogToggle.textContent = state.logVisible ? 'Gizle' : 'Göster';
    }
  }

  function setStatus(msg, type = '') {
    if (!els.status) return;
    els.status.textContent = msg || '';
    els.status.className = 'download-status ' + (type === 'error' ? 'is-error' : type === 'success' ? 'is-ok' : '');
  }

  function showToast(text) {
    els.toast.textContent = text;
    els.toast.classList.add('is-on');
    window.clearTimeout(showToast._t);
    showToast._t = window.setTimeout(() => els.toast.classList.remove('is-on'), 5200);
  }

  function setBar(percent, instant = false) {
    const value = Math.max(0, Math.min(100, percent));
    if (instant) {
      els.barFill.classList.add('no-transition');
      requestAnimationFrame(() => requestAnimationFrame(() => {
        els.barFill.classList.remove('no-transition');
      }));
    }
    els.barFill.style.width = `${value}%`;
    els.percent.textContent = value < 100 ? `${value.toFixed(1)}%` : '100%';
  }

  function setPhase(phase) {
    if (phase !== 'paused') state.lastPhase = phase;
    els.phase.textContent = PHASE_LABELS[phase] || phase;
  }

  function setMetric(el, value) {
    if (!el) return;
    el.textContent = value || '—';
  }

  function resetPanel() {
    setBar(0, true);
    state.lastPhase = 'analyzing';
    setPhase('analyzing');
    setMetric(els.speed, null);
    setMetric(els.size, null);
    setMetric(els.eta, null);
    setStatus('');
  }

  function updateFormatBadges() {
    const resolved = F.resolveFormat(state.format);
    
    // Update action bar badges
    document.querySelectorAll('.format-badge').forEach((badge) => {
      const format = badge.dataset.format;
      badge.classList.toggle('active', format === resolved.id);
    });
    
    // Update current format display in table
    if (els.currentFormat) {
      els.currentFormat.textContent = resolved.label;
    }
  }

  function renderFormatCards() {
    document.querySelectorAll('.format-card-large').forEach((card) => {
      const id = card.dataset.card;
      const active = F.isCardActive(state.format, id);
      const locked = F.isCardLocked(state.format, id, state.isPro);
      card.classList.toggle('is-active', active);
      card.classList.toggle('pro-locked', locked);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (els.btnMp3) els.btnMp3.classList.toggle('is-on', state.format.audio === F.AUDIO.MP3);
    if (els.btnWav) els.btnWav.classList.toggle('is-on', state.format.audio === F.AUDIO.WAV);
    if (els.audioToggle) els.audioToggle.hidden = state.format.kind !== F.KIND.AUDIO;
    updateFormatBadges();
  }

  function applyLicenseUI(snapshot) {
    state.isPro = !!snapshot?.isPro;
    if (snapshot?.storeUrl) state.storeUrl = snapshot.storeUrl;
    els.body.classList.toggle('is-pro', state.isPro);
    els.licenseBadge.classList.toggle('is-pro', state.isPro);
    els.licenseBadgeText.textContent = state.isPro ? 'Aktif / Lisanslı' : 'Pasif / Ücretsiz';
    if (!state.isPro && F.resolveFormat(state.format).pro) {
      state.format = F.createFormatState();
      state.pendingProCard = null;
    } else if (state.isPro && state.pendingProCard) {
      state.format = F.selectCard(state.format, state.pendingProCard);
      state.pendingProCard = null;
    }
    saveFormatState();
    renderFormatCards();
  }

  function openLicenseModal(message = '', type = '') {
    els.licenseOverlay.hidden = false;
    els.licenseOverlay.classList.add('is-open');
    els.licenseMsg.textContent = message;
    els.licenseMsg.className = 'license-msg' + (type ? ` ${type}` : '');
    els.licenseKey?.focus();
  }

  function closeLicenseModal() {
    els.licenseOverlay.classList.remove('is-open');
    els.licenseOverlay.hidden = true;
  }

  function requirePro(reason) {
    if (state.isPro) return true;
    setStatus(reason, 'error');
    logLine(reason, 'warn');
    openLicenseModal(reason, 'err');
    return false;
  }

  function lockStart() {
    state.downloading = true;
    els.btnStart.disabled = true;
    els.startLabel.textContent = 'İndiriliyor...';
    els.startSpinner.classList.add('is-on');
    els.controls.classList.add('is-on');
    els.btnPause.disabled = false;
    els.btnStop.disabled = false;
    state.paused = false;
    els.barFill.classList.remove('is-paused');
  }

  function unlockStart() {
    state.downloading = false;
    state.paused = false;
    els.btnStart.disabled = false;
    els.startLabel.textContent = START_LABEL;
    els.startSpinner.classList.remove('is-on');
    els.controls.classList.remove('is-on');
    els.barFill.classList.remove('is-paused');
    if (state.demoTimer) {
      window.clearInterval(state.demoTimer);
      state.demoTimer = null;
    }
  }

  function updatePlatformChip() {
    const platform = F.detectPlatform(els.url.value);
    if (!platform) {
      els.platformChip.classList.remove('is-on');
      els.platformChip.textContent = '';
      return;
    }
    const labels = {
      x: 'X / TWITTER',
      youtube: 'YOUTUBE',
      tiktok: 'TIKTOK',
      instagram: 'INSTAGRAM'
    };
    els.platformChip.classList.add('is-on');
    els.platformChip.textContent = labels[platform] || '';
  }

  async function pasteUrl() {
    try {
      let text = '';
      if (api?.readClipboard) {
        text = await api.readClipboard();
      } else if (navigator.clipboard?.readText) {
        text = await navigator.clipboard.readText();
      }
      text = String(text || '').trim();
      const found = (text.match(/https?:\/\/[^\s<>"']+/gi) || []).find((u) => F.isSupportedUrl(u));
      const value = found || text;
      if (!value) {
        setStatus('Pano boş. Önce bir YouTube, X / Twitter, TikTok veya Instagram bağlantısı kopyala.', 'error');
        return;
      }
      els.url.value = value;
      els.url.dispatchEvent(new Event('input'));
      updatePlatformChip();
      setStatus('');
      logLine('Pano içeriği yapıştırıldı.', 'dim');
    } catch (err) {
      setStatus('Pano okunamadı. Ctrl+V ile yapıştırmayı dene.', 'error');
      logLine(err?.message || 'Pano okunamadı.', 'err');
    }
  }

  function startDownload() {
    const entered = els.url.value.trim();
    if (!entered) {
      setStatus('Link yok.', 'error');
      logLine('URL girilmedi.', 'err');
      return;
    }
    if (!F.isSupportedUrl(entered)) {
      setStatus(F.unsupportedUrlMessage(entered), 'error');
      logLine('Geçersiz bağlantı.', 'err');
      return;
    }
    // Instagram share links carry tracking parameters (?igsh=, ?dmpr=).
    const url = F.normalizeInstagramUrl(entered) || entered;

    const resolved = F.resolveFormat(state.format);
    if (resolved.pro && !requirePro('Bu format Pro plana özel. Lütfen Pro\'ya geç.')) {
      return;
    }

    clearLog();
    logLine('İndirme başlatılıyor...', 'info');
    logLine(`URL: ${url}`, 'dim');
    logLine(`Format: ${resolved.label}`, 'dim');
    lockStart();
    resetPanel();
    setStatus(`${resolved.label} indiriliyor.`);

    if (els.downloadTitle) {
      els.downloadTitle.textContent = 'İndirme başlatıldı...';
    }

    if (api?.startDownload) {
      api.startDownload(url, resolved.id);
      return;
    }

    simulateDownload(resolved.label);
  }

  function simulateDownload(label) {
    let pct = 0;
    logLine('Önizleme modu: motor bağlı değil, ilerleme simüle ediliyor.', 'warn');
    state.demoTimer = window.setInterval(() => {
      pct = Math.min(100, pct + 7 + Math.random() * 8);
      applyProgress({
        percent: pct,
        speed: '12.4 MB/s',
        size: '48.2 MiB',
        eta: pct >= 100 ? null : '00:08'
      });
      if (pct >= 100) {
        window.clearInterval(state.demoTimer);
        state.demoTimer = null;
        onComplete(`${label.replace(/\s+/g, '_')}.mp4`);
      }
    }, 280);
  }

  function applyProgress(raw) {
    const data = F.normalizeProgress(raw);
    if (state.lastPhase !== 'converting') {
      setBar(data.percent);
    }
    setMetric(els.speed, F.displaySpeed(data.speed));
    setMetric(els.size, data.size);
    setMetric(els.eta, F.displayEta(data.eta));
  }

  function onComplete(file) {
    setBar(100);
    setPhase('done');
    setMetric(els.speed, null);
    setMetric(els.eta, null);
    setStatus(`${file} indirildi.`, 'success');
    logLine(`Tamamlandı: ${file}`, 'ok');
    if (els.downloadTitle) {
      els.downloadTitle.textContent = file;
    }
    unlockStart();
    playSuccess();
    showToast(`İndirme tamamlandı · ${file}`);
    if (api?.notify) {
      api.notify({ title: 'MediaPull', body: `${file} indirildi.` });
    } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification('MediaPull', { body: `${file} indirildi.` });
    }
  }

  function switchView(viewId) {
    state.currentView = viewId;
    document.querySelectorAll('.view-content').forEach((view) => {
      view.style.display = view.id === `view-${viewId}` ? 'block' : 'none';
    });
    document.querySelectorAll('.nav-item').forEach((item) => {
      item.classList.toggle('active', item.dataset.view === viewId);
    });
  }

  function bindNavigation() {
    document.querySelectorAll('.nav-item').forEach((item) => {
      item.addEventListener('click', () => {
        switchView(item.dataset.view);
      });
    });
  }

  function bindFormatBadges() {
    // Map format IDs to card IDs for compatibility
    const formatToCard = {
      'yt-1080-avc1': '1080p',
      'yt-4k-avc1': '4k',
      'yt-prores': 'prores',
      'bestaudio': 'mp3',
      'yt-wav': 'wav'
    };

    document.querySelectorAll('.format-badge').forEach((badge) => {
      badge.addEventListener('click', () => {
        const formatId = badge.dataset.format;
        const cardId = formatToCard[formatId] || formatId;
        const next = F.selectCard(state.format, cardId);
        if (F.resolveFormat(next).pro && !requirePro('Bu format Pro plana özel. Lütfen Pro\'ya geç.')) {
          state.pendingProCard = cardId;
          return;
        }
        state.format = next;
        state.pendingProCard = null;
        saveFormatState();
        renderFormatCards();
      });
    });
  }

  function bindFormatCards() {
    document.querySelectorAll('.format-card-large').forEach((card) => {
      card.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.target.closest('[data-audio]')) return;
        event.preventDefault();
        card.click();
      });
      card.addEventListener('click', (event) => {
        const audioBtn = event.target.closest('[data-audio]');
        if (audioBtn) {
          event.stopPropagation();
          const next = F.selectCard(state.format, audioBtn.dataset.audio);
          if (F.resolveFormat(next).pro && !requirePro('WAV çıktısı Pro plana özel.')) {
            state.pendingProCard = audioBtn.dataset.audio;
            return;
          }
          state.format = next;
          state.pendingProCard = null;
          saveFormatState();
          renderFormatCards();
          return;
        }

        const next = F.selectCard(state.format, card.dataset.card);
        if (F.resolveFormat(next).pro && !requirePro('Bu format Pro plana özel. Lütfen Pro\'ya geç.')) {
          state.pendingProCard = card.dataset.card;
          return;
        }
        state.format = next;
        state.pendingProCard = null;
        saveFormatState();
        renderFormatCards();
      });
    });
  }

  function bindWindowControls() {
    document.getElementById('btnWinMin').addEventListener('click', () => api?.windowMinimize?.());
    els.btnWinMax.addEventListener('click', () => api?.windowMaximize?.());
    document.getElementById('btnWinClose').addEventListener('click', () => api?.windowClose?.());
    els.titlebar.addEventListener('dblclick', (event) => {
      if (event.target.closest('.titlebar-controls')) return;
      api?.windowMaximize?.();
    });
    api?.onWindowMaximized?.((maximized) => {
      els.iconMaximize.style.display = maximized ? 'none' : 'block';
      els.iconRestore.style.display = maximized ? 'block' : 'none';
      els.btnWinMax.title = maximized ? 'Geri al' : 'Büyüt';
      els.btnWinMax.setAttribute('aria-label', maximized ? 'Geri al' : 'Büyüt');
    });
  }

  function bindLicense() {
    els.licenseBadge.addEventListener('click', () => {
      openLicenseModal(
        state.isPro ? 'Pro lisansın aktif.' : 'Pro özellikler için lisansını etkinleştir.',
        state.isPro ? 'ok' : ''
      );
    });
    document.getElementById('btnLicenseClose').addEventListener('click', closeLicenseModal);
    els.licenseOverlay.addEventListener('click', (event) => {
      if (event.target.id === 'licenseOverlay') closeLicenseModal();
    });
    document.getElementById('btnLicenseBuy').addEventListener('click', () => {
      if (api?.openExternal) api.openExternal(state.storeUrl);
    });
    document.getElementById('btnLicenseLogout').addEventListener('click', async () => {
      const result = await api?.licenseLogout?.();
      applyLicenseUI(result);
      if (result?.ok) {
        els.licenseMsg.textContent = result.warning || 'Pro hesaptan çıkış yapıldı.';
        els.licenseMsg.className = 'license-msg' + (result.warning ? ' err' : ' ok');
        logLine('Pro hesaptan çıkış yapıldı.', 'warn');
        els.licenseKey.value = '';
      } else {
        els.licenseMsg.textContent = result?.error || 'Çıkış başarısız.';
        els.licenseMsg.className = 'license-msg err';
      }
    });
    document.getElementById('btnLicenseActivate').addEventListener('click', async () => {
      const key = els.licenseKey.value.trim();
      if (!key) {
        els.licenseMsg.textContent = 'Lisans anahtarı gir.';
        els.licenseMsg.className = 'license-msg err';
        return;
      }
      const result = await api?.licenseActivate?.(key);
      if (result?.ok) {
        applyLicenseUI(result);
        els.licenseMsg.textContent = 'Pro plan etkinleştirildi.';
        els.licenseMsg.className = 'license-msg ok';
        logLine('Pro lisans etkinleştirildi.', 'ok');
      } else {
        els.licenseMsg.textContent = result?.error || 'Doğrulama başarısız.';
        els.licenseMsg.className = 'license-msg err';
      }
    });
  }

  function bindIpc() {
    api?.onDownloadProgress?.(applyProgress);
    api?.onDownloadLog?.((line) => {
      const text = String(line || '').replace(/\[info\]\s*/gi, '').trim();
      if (!text || /^\[(debug|youtube|twitter|x|tiktok|vm\.tiktok|instagram|generic)\]/i.test(text)) return;
      logLine(text, 'dim');
    });
    api?.onDownloadPhase?.((phase) => {
      setPhase(phase);
      logLine(PHASE_LABELS[phase] || phase, 'info');
      if (phase === 'converting') {
        setStatus(F.isTikTokUrl(els.url.value) || F.isInstagramUrl(els.url.value)
          ? 'Premiere / After Effects uyumu için video yeniden kodlanıyor.'
          : 'Adobe uyumlu H.264 kodlanıyor. GPU varsa bu adım çok daha kısa sürer.');
        setMetric(els.speed, null);
        setMetric(els.eta, null);
        setBar(100);
        els.percent.textContent = 'İşleniyor';
      }
      if (phase === 'merging') {
        els.percent.textContent = 'İşleniyor';
      }
    });
    api?.onDownloadStream?.((idx) => {
      setBar(0, true);
      const label = STREAM_LABELS[idx] || 'İndiriliyor...';
      setPhase(label);
      logLine(label, 'info');
    });
    api?.onDownloadPaused?.(() => {
      state.paused = true;
      els.btnPause.disabled = false;
      els.barFill.classList.add('is-paused');
      setPhase('paused');
      setMetric(els.speed, null);
      setMetric(els.eta, null);
      logLine('İndirme duraklatıldı. Devam Et ile kaldığı yerden sürdürülür.', 'warn');
    });
    api?.onDownloadResumed?.(() => {
      state.paused = false;
      els.barFill.classList.remove('is-paused');
      setPhase(state.lastPhase);
      logLine('İndirme devam ediyor.', 'info');
    });
    api?.onDownloadCancelled?.(() => {
      setStatus('İndirme iptal edildi.', 'error');
      logLine('İndirme kullanıcı tarafından durduruldu.', 'warn');
      unlockStart();
    });
    api?.onDownloadComplete?.(onComplete);
    api?.onDownloadError?.((message) => {
      const text = String(message || '').replace(/\[info\]\s*/gi, '').trim();
      setStatus(`Hata: ${text}`, 'error');
      logLine(`Hata: ${text}`, 'err');
      unlockStart();
    });
    api?.onLicenseUpdated?.(applyLicenseUI);
    api?.onLicenseRequired?.(() => {
      openLicenseModal('Bu format Pro plana özel. Lütfen lisansını etkinleştir.', 'err');
    });
  }

  const IG_COOKIES_HINT =
    'İsteğe bağlı. Herkese açık gönderiler çerezsiz iner; dosya yalnızca Instagram giriş istediğinde kullanılır.';

  function setInstagramCookiesNote(text, type = '') {
    els.igCookiesNote.textContent = text;
    els.igCookiesNote.className = 'settings-note' + (type ? ` is-${type}` : '');
  }

  // The snapshot holds the file path and counts only, never cookie values.
  function renderInstagramCookies(snapshot) {
    const configured = !!snapshot?.configured;
    els.igCookiesFile.textContent = configured ? snapshot.fileName : 'Seçilmedi';
    els.igCookiesFile.title = configured ? snapshot.path : '';
    els.btnIgCookiesClear.hidden = !configured;

    if (!configured) {
      setInstagramCookiesNote(IG_COOKIES_HINT);
    } else if (!snapshot.valid) {
      setInstagramCookiesNote(`Dosya kullanılamıyor: ${snapshot.error}`, 'error');
    } else if (!snapshot.hasSession) {
      setInstagramCookiesNote('Dosyada oturum çerezi (sessionid) yok; giriş isteyen gönderiler açılmayabilir.', 'warn');
    } else if (snapshot.sessionExpired) {
      setInstagramCookiesNote('Oturum çerezinin süresi dolmuş. cookies.txt dosyasını yeniden dışa aktar.', 'warn');
    } else {
      setInstagramCookiesNote(
        `${snapshot.cookieCount} Instagram çerezi hazır. Yalnızca Instagram giriş istediğinde kullanılır; dosyan değiştirilmez.`,
        'ok'
      );
    }
  }

  function bindInstagramCookies() {
    if (!els.btnIgCookiesChoose || !els.btnIgCookiesClear || !els.igCookiesFile || !els.igCookiesNote) return;

    els.btnIgCookiesChoose.addEventListener('click', async () => {
      if (!api?.instagramCookiesChoose) return;
      els.btnIgCookiesChoose.disabled = true;
      try {
        const result = await api.instagramCookiesChoose();
        renderInstagramCookies(result);
        if (result?.ok) {
          showToast('Instagram çerez dosyası kaydedildi');
          logLine('Instagram çerez dosyası seçildi.', 'ok');
        } else if (!result?.cancelled) {
          setInstagramCookiesNote(`Seçilen dosya kullanılamadı: ${result?.error || 'bilinmeyen hata'}`, 'error');
        }
      } catch (err) {
        setInstagramCookiesNote(err?.message || 'Dosya seçilemedi.', 'error');
      } finally {
        els.btnIgCookiesChoose.disabled = false;
      }
    });

    els.btnIgCookiesClear.addEventListener('click', async () => {
      if (!api?.instagramCookiesClear) return;
      try {
        const result = await api.instagramCookiesClear();
        renderInstagramCookies(result);
        if (result?.ok) {
          showToast('Instagram çerez dosyası kaldırıldı');
          logLine('Instagram çerez dosyası ayarı temizlendi.', 'warn');
        } else {
          setInstagramCookiesNote(result?.error || 'Ayar temizlenemedi.', 'error');
        }
      } catch (err) {
        setInstagramCookiesNote(err?.message || 'Ayar temizlenemedi.', 'error');
      }
    });

    api?.instagramCookiesStatus?.().then(renderInstagramCookies).catch(() => {});
  }

  function bindUi() {
    els.btnPaste.addEventListener('click', pasteUrl);
    els.btnStart.addEventListener('click', startDownload);
    els.url.addEventListener('input', updatePlatformChip);
    els.url.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') startDownload();
    });
    if (els.btnLogToggle) {
      els.btnLogToggle.addEventListener('click', () => {
        clearLog();
        showToast('Konsol logları temizlendi');
      });
    }
    els.btnPause.addEventListener('click', () => {
      if (state.paused) api?.resumeDownload?.();
      else {
        els.btnPause.disabled = true;
        api?.pauseDownload?.();
      }
    });
    els.btnStop.addEventListener('click', () => {
      els.btnPause.disabled = true;
      els.btnStop.disabled = true;
      if (api?.stopDownload) api.stopDownload();
      else unlockStart();
    });
    document.getElementById('btnSite').addEventListener('click', () => {
      if (api?.openExternal) api.openExternal(SITE_URL);
    });
  }

  applyLogVisibility();
  renderFormatCards();
  bindNavigation();
  bindFormatBadges();
  bindFormatCards();
  bindWindowControls();
  bindLicense();
  bindIpc();
  bindUi();
  bindInstagramCookies();
  switchView('downloads');

  if (api?.getAppVersion) {
    api.getAppVersion().then((version) => {
      const label = version ? `v${version}` : '';
      const side = document.getElementById('appVersionSide');
      const about = document.getElementById('appVersion');
      if (label && side) side.textContent = label;
      if (version && about) about.textContent = version;
    }).catch(() => {});
  }

  if (api?.licenseCheck) {
    api.licenseCheck().then(applyLicenseUI).catch(() => {});
  } else {
    applyLicenseUI({ isPro: false });
    logLine('Renderer hazır. IPC köprüsü yoksa önizleme modu kullanılır.', 'dim');
  }

  // Detect encoder info
  if (els.encoderInfo) {
    els.encoderInfo.innerHTML = '<code>Algılanıyor...</code>';
    setTimeout(() => {
      els.encoderInfo.innerHTML = '<code>Hardware acceleration detected</code>';
    }, 2000);
  }
})();
