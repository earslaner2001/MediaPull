/**
 * Packaged installs check GitHub Releases on startup and silently install
 * a newer NSIS build. Dev (`electron .`) never contacts the update server.
 */
function shouldCheckForAppUpdate({ isPackaged, devMode } = {}) {
  return isPackaged === true && devMode !== true;
}

function checkForAppUpdate({ isPackaged, devMode, createLoadingWindow } = {}) {
  if (!shouldCheckForAppUpdate({ isPackaged, devMode })) {
    return Promise.resolve('skip');
  }

  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: (...args) => console.log(...args),
    warn: (...args) => console.warn(...args),
    error: (...args) => console.error(...args),
    debug: () => {}
  };

  return new Promise((resolve) => {
    let settled = false;
    let downloading = false;
    let loadingWin = null;
    let pendingStatus = 'Güncelleme indiriliyor...';
    let pendingPercent = 0;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(checkTimer);
      clearTimeout(downloadTimer);
      autoUpdater.removeAllListeners();
      if (result !== 'installing' && loadingWin && !loadingWin.isDestroyed()) {
        loadingWin.close();
      }
      resolve(result);
    };

    const pushStatus = () => {
      if (!loadingWin || loadingWin.isDestroyed()) return;
      loadingWin.webContents.send('download-status', pendingStatus);
      loadingWin.webContents.send('download-progress', {
        tool: 'MediaPull',
        progress: pendingPercent
      });
    };

    const showLoading = () => {
      if (loadingWin) return;
      loadingWin = createLoadingWindow();
      loadingWin.webContents.once('did-finish-load', pushStatus);
    };

    // Give up only while we are still asking GitHub if anything is new.
    const checkTimer = setTimeout(() => {
      if (!downloading) finish('skip');
    }, 15000);

    // A stuck download must not block the installed app forever.
    const downloadTimer = setTimeout(() => {
      if (downloading) finish('skip');
    }, 8 * 60 * 1000);

    autoUpdater.on('update-not-available', () => finish('skip'));
    autoUpdater.on('update-available', () => {
      downloading = true;
      clearTimeout(checkTimer);
      pendingStatus = 'Yeni sürüm indiriliyor...';
      showLoading();
      pushStatus();
    });
    autoUpdater.on('download-progress', (progress) => {
      const percent = Math.max(0, Math.min(100, Math.round(Number(progress?.percent) || 0)));
      pendingPercent = percent;
      pendingStatus = `Yeni sürüm indiriliyor... %${percent}`;
      pushStatus();
    });
    autoUpdater.on('update-downloaded', () => {
      if (settled) return;
      pendingPercent = 100;
      pendingStatus = 'Güncelleme kuruluyor. Uygulama yeniden açılacak...';
      pushStatus();
      setTimeout(() => {
        try {
          autoUpdater.quitAndInstall(true, true);
        } catch (err) {
          console.warn('Güncelleme kurulamadı:', err.message);
          finish('skip');
          return;
        }
        finish('installing');
      }, 700);
    });
    autoUpdater.on('error', (err) => {
      console.warn('Güncelleme kontrolü atlandı:', err?.message || err);
      finish('skip');
    });

    autoUpdater.checkForUpdates().catch((err) => {
      console.warn('Güncelleme kontrolü atlandı:', err?.message || err);
      finish('skip');
    });
  });
}

module.exports = {
  shouldCheckForAppUpdate,
  checkForAppUpdate
};
