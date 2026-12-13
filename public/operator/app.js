(function () {
  const socket = io({ query: { role: 'operator' } });

  let systemState = null;
  let selectedSettingsMode = 'local';

  // Snowfall effect
  const canvas = document.getElementById('snowCanvas');
  const ctx = canvas.getContext('2d');
  let flakes = [];

  function initSnow() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    flakes = Array.from({ length: 55 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 2.5 + 1,
      s: Math.random() * 0.7 + 0.3
    }));
  }

  function animateSnow() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(224, 242, 254, 0.75)';
    for (const f of flakes) {
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
      f.y += f.s;
      f.x += Math.sin(f.y * 0.01) * 0.3;
      if (f.y > canvas.height) {
        f.y = -5;
        f.x = Math.random() * canvas.width;
      }
    }
    requestAnimationFrame(animateSnow);
  }
  window.addEventListener('resize', initSnow);
  initSnow();
  animateSnow();

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 3600);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function modeLabel(mode) {
    if (mode === 'gdrive') return 'Opsi A: Google Drive';
    if (mode === 'r2') return 'Opsi A: Cloudflare R2';
    return 'Opsi B: Local Hotspot';
  }

  function stateLabel(state) {
    switch (state) {
      case 'CAPTURING': return 'PEMOTRETAN DSLR AKTIF';
      case 'CHOOSE_FRAME': return 'MENUNGGU KLIEN PILIH FRAME';
      case 'PROCESSING': return 'COMPOSITING & UPLOAD...';
      case 'READY_QR': return 'QR CODE SIAP DIPINDAI';
      default: return 'IDLE — MENUNGGU SESI BARU';
    }
  }

  function renderState(snapshot) {
    systemState = snapshot;
    const { activeSession, settings, network, clients, watcher, frames } = snapshot;

    document.getElementById('hdrEventTitle').textContent = settings.eventTitle || 'Christmas Photo Booth';
    document.getElementById('lblServerIp').textContent = `Server: ${network.activeIp}:${network.port}`;
    document.getElementById('lblWatchDir').textContent = watcher.watchDir || '-';
    document.getElementById('lblKioskUrl').textContent = network.kioskUrl;
    document.getElementById('lblDistMode').textContent = modeLabel(settings.distributionMode);

    const dotWatcher = document.getElementById('dotWatcher');
    dotWatcher.className = `dot ${watcher.watching ? 'ok' : 'err'}`;
    document.getElementById('lblWatcher').textContent = watcher.watching ? 'DSLR Watcher Aktif' : 'Watcher Mati';

    const dotKiosk = document.getElementById('dotKiosk');
    dotKiosk.className = `dot ${clients.kioskCount > 0 ? 'ok' : 'warn'}`;
    document.getElementById('lblKiosk').textContent = `${clients.kioskCount} Tablet Terhubung`;

    const tokenEl = document.getElementById('activeToken');
    const stateBadge = document.getElementById('activeStateBadge');
    const counterEl = document.getElementById('activePhotoCounter');
    const btnSim = document.getElementById('btnSimulateShot');
    const slotsEl = document.getElementById('photoSlots');
    const frameOverrideSec = document.getElementById('frameOverrideSection');
    const resultSec = document.getElementById('resultSection');

    if (!activeSession) {
      tokenEl.textContent = 'BELUM ADA SESI';
      stateBadge.textContent = stateLabel('IDLE');
      counterEl.textContent = 'Foto masuk: 0 / 3';
      btnSim.disabled = true;
      updateStepper(0);
      slotsEl.innerHTML = [1, 2, 3].map((i) => `<div class="slot-card">Menunggu Foto ${i}...</div>`).join('');
      frameOverrideSec.style.display = 'none';
      resultSec.style.display = 'none';
      return;
    }

    tokenEl.textContent = activeSession.token;
    stateBadge.textContent = stateLabel(activeSession.state);
    counterEl.textContent = `Foto masuk: ${activeSession.photos.length} / ${activeSession.requiredPhotos}`;
    btnSim.disabled = activeSession.state !== 'CAPTURING';

    // Stepper progress
    let currentStep = 1;
    if (activeSession.state === 'CAPTURING') currentStep = activeSession.photos.length > 0 ? 2 : 1;
    else if (activeSession.state === 'CHOOSE_FRAME') currentStep = 3;
    else if (activeSession.state === 'PROCESSING') currentStep = 4;
    else if (activeSession.state === 'READY_QR') currentStep = 5;
    updateStepper(currentStep);

    // 3 photo slots
    slotsEl.innerHTML = [1, 2, 3]
      .map((idx) => {
        const photo = activeSession.photos.find((p) => p.index === idx);
        if (photo) {
          return `<div class="slot-card filled">
            <img src="${photo.thumbUrl}?t=${Date.now()}" alt="Foto ${idx}" />
            <span class="slot-label">Foto #${idx}</span>
          </div>`;
        }
        return `<div class="slot-card">Menunggu Jepretan #${idx}...</div>`;
      })
      .join('');

    // Frame override grid
    if (activeSession.state === 'CHOOSE_FRAME') {
      frameOverrideSec.style.display = 'block';
      const grid = document.getElementById('frameOverrideGrid');
      grid.innerHTML = frames
        .map(
          (f) => `<div class="frame-mini" data-frame-id="${f.id}">
            <img src="/frames/${f.file}" alt="${f.name}" />
            <div style="font-size:12px; font-weight:700;">${f.name}</div>
            <div style="font-size:11px; color:#94a3b8;">Pilih Frame Ini</div>
          </div>`
        )
        .join('');
      grid.querySelectorAll('.frame-mini').forEach((el) => {
        el.addEventListener('click', () => handleSelectFrame(activeSession.token, el.dataset.frameId));
      });
    } else {
      frameOverrideSec.style.display = 'none';
    }

    // Result panel
    if (activeSession.state === 'READY_QR' && activeSession.qrDataUrl) {
      resultSec.style.display = 'block';
      document.getElementById('resultStripImg').src = `${activeSession.stripPreviewUrl}?t=${Date.now()}`;
      document.getElementById('resultQrImg').src = activeSession.qrDataUrl;
      document.getElementById('resultShareUrl').textContent = activeSession.shareUrl || '-';

      const cloudBadge = document.getElementById('resultCloudBadge');
      const errBox = document.getElementById('resultCloudError');
      const retryBtn = document.getElementById('btnRetryUpload');

      if (activeSession.cloudStatus === 'uploaded') {
        cloudBadge.textContent = `☁️ Terupload (${modeLabel(activeSession.distributionMode)})`;
        errBox.style.display = 'none';
        retryBtn.style.display = 'none';
      } else if (activeSession.cloudStatus === 'fallback_local') {
        cloudBadge.textContent = '⚠️ Fallback Lokal Hotspot';
        errBox.style.display = 'block';
        errBox.textContent = `Cloud gagal: ${activeSession.cloudError}. QR dialihkan ke server lokal agar antrean tetap jalan.`;
        retryBtn.style.display = 'inline-flex';
      } else {
        cloudBadge.textContent = '📶 Local Wi-Fi Hotspot';
        errBox.style.display = 'none';
        retryBtn.style.display = settings.distributionMode !== 'local' ? 'inline-flex' : 'none';
      }

      document.getElementById('btnOpenGallery').href = activeSession.shareUrl || activeSession.localUrl;
      document.getElementById('btnDownloadStrip').href = `/api/gallery/${activeSession.token}/download/strip/${activeSession.stripFile}`;
    } else {
      resultSec.style.display = 'none';
    }
  }

  function updateStepper(activeStep) {
    document.querySelectorAll('#stepper .step-item').forEach((el) => {
      const s = Number(el.dataset.step);
      el.classList.remove('active', 'done');
      if (activeStep === 0) return;
      if (s < activeStep || activeStep === 5) el.classList.add('done');
      else if (s === activeStep) el.classList.add('active');
    });
  }

  async function handleSelectFrame(token, frameId) {
    try {
      showToast('Menggabungkan foto & membuat QR...');
      await api(`/api/sessions/${token}/select-frame`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frameId })
      });
      loadHistory();
    } catch (err) {
      showToast(`Gagal: ${err.message}`);
    }
  }

  async function loadHistory() {
    try {
      const data = await api('/api/sessions');
      const list = document.getElementById('historyList');
      if (!data.sessions.length) {
        list.innerHTML = '<div style="color:#94a3b8; font-size:13px;">Belum ada riwayat sesi.</div>';
        return;
      }
      list.innerHTML = data.sessions
        .map((s) => {
          const time = new Date(s.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
          const galleryHref = s.shareUrl || `/s/${s.token}`;
          return `<div class="history-item">
            <div>
              <strong>${s.token}</strong>
              <div class="history-meta">${time} • ${s.photos.length}/3 foto • ${s.state}</div>
            </div>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-sm" data-resume="${s.token}" title="Tampilkan kembali di Kiosk">📱 Kiosk</button>
              <a class="btn btn-sm" href="${galleryHref}" target="_blank" title="Buka Galeri">🔗</a>
            </div>
          </div>`;
        })
        .join('');

      list.querySelectorAll('[data-resume]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await api(`/api/sessions/${btn.dataset.resume}/resume`, { method: 'POST' });
          showToast(`Sesi ${btn.dataset.resume} ditampilkan di Tablet.`);
        });
      });
    } catch (err) {
      console.error(err);
    }
  }

  // Event listeners
  document.getElementById('btnNewSession').addEventListener('click', async () => {
    try {
      const { session } = await api('/api/sessions', { method: 'POST' });
      showToast(`Sesi baru ${session.token} siap menerima jepretan DSLR!`);
      loadHistory();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btnSimulateShot').addEventListener('click', async () => {
    try {
      await api('/api/sessions/simulate-shot', { method: 'POST' });
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('fileManualUpload').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const form = new FormData();
    form.append('photo', file);
    try {
      await api('/api/sessions/upload-photo', { method: 'POST', body: form });
      showToast('Foto manual berhasil ditambahkan!');
    } catch (err) {
      showToast(err.message);
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btnResetSession').addEventListener('click', async () => {
    await api('/api/sessions/reset', { method: 'POST' });
    showToast('Layar Tablet di-reset ke posisi standby.');
  });

  document.getElementById('btnRetryUpload').addEventListener('click', async () => {
    if (!systemState?.activeSession) return;
    try {
      showToast('Mencoba upload ulang ke Cloud...');
      await api(`/api/sessions/${systemState.activeSession.token}/retry-upload`, { method: 'POST' });
      showToast('Upload Cloud berhasil!');
    } catch (err) {
      showToast(`Retry gagal: ${err.message}`);
    }
  });

  document.getElementById('btnCopyKiosk').addEventListener('click', async () => {
    const url = systemState?.network?.kioskUrl || `${location.origin}/kiosk`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(`URL Tablet disalin: ${url}`);
    } catch {
      showToast(`Buka di Tablet: ${url}`);
    }
  });

  document.getElementById('btnRefreshHistory').addEventListener('click', loadHistory);

  // Settings Modal
  const settingsModal = document.getElementById('settingsModal');
  function switchModeTab(mode) {
    selectedSettingsMode = mode;
    document.querySelectorAll('.mode-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.mode === mode);
    });
    document.getElementById('panelModeLocal').style.display = mode === 'local' ? 'block' : 'none';
    document.getElementById('panelModeGdrive').style.display = mode === 'gdrive' ? 'block' : 'none';
    document.getElementById('panelModeR2').style.display = mode === 'r2' ? 'block' : 'none';
  }

  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchModeTab(tab.dataset.mode));
  });

  document.getElementById('btnOpenSettings').addEventListener('click', () => {
    if (!systemState) return;
    const { settings, network } = systemState;
    document.getElementById('setEventTitle').value = settings.eventTitle || '';
    document.getElementById('setWatchDir').value = settings.tetherWatchDir || '';
    document.getElementById('setTabletPin').value = settings.tabletAdminPin || '';
    document.getElementById('setHotspotSsid').value = settings.hotspotSsid || '';
    document.getElementById('setHotspotPass').value = settings.hotspotPassword || '';

    const ipSelect = document.getElementById('setLocalIp');
    const options = [
      `<option value="auto">Otomatis (${network.activeIp})</option>`,
      ...network.interfaces.map(
        (iface) => `<option value="${iface.address}">${iface.address} — ${iface.name}${iface.isHotspot ? ' (Hotspot)' : ''}</option>`
      )
    ];
    ipSelect.innerHTML = options.join('');
    ipSelect.value = settings.localHostIp || 'auto';

    document.getElementById('setGdriveFolderId').value = settings.gdrive?.parentFolderId || '';
    document.getElementById('setGdriveKeyPath').value = settings.gdrive?.serviceAccountKeyPath || '';
    document.getElementById('setR2AccountId').value = settings.r2?.accountId || '';
    document.getElementById('setR2AccessKey').value = settings.r2?.accessKeyId || '';
    document.getElementById('setR2SecretKey').value = '';
    document.getElementById('setR2Bucket').value = settings.r2?.bucketName || '';
    document.getElementById('setR2PublicUrl').value = settings.r2?.publicBaseUrl || '';

    switchModeTab(settings.distributionMode || 'local');
    settingsModal.classList.add('open');
  });

  document.getElementById('btnCloseSettings').addEventListener('click', () => {
    settingsModal.classList.remove('open');
  });

  async function saveCurrentSettings() {
    const payload = {
      eventTitle: document.getElementById('setEventTitle').value.trim(),
      tetherWatchDir: document.getElementById('setWatchDir').value.trim(),
      tabletAdminPin: document.getElementById('setTabletPin').value.trim(),
      distributionMode: selectedSettingsMode,
      localHostIp: document.getElementById('setLocalIp').value,
      hotspotSsid: document.getElementById('setHotspotSsid').value.trim(),
      hotspotPassword: document.getElementById('setHotspotPass').value.trim(),
      gdrive: {
        parentFolderId: document.getElementById('setGdriveFolderId').value.trim(),
        serviceAccountKeyPath: document.getElementById('setGdriveKeyPath').value.trim()
      },
      r2: {
        accountId: document.getElementById('setR2AccountId').value.trim(),
        accessKeyId: document.getElementById('setR2AccessKey').value.trim(),
        secretAccessKey: document.getElementById('setR2SecretKey').value.trim(),
        bucketName: document.getElementById('setR2Bucket').value.trim(),
        publicBaseUrl: document.getElementById('setR2PublicUrl').value.trim()
      }
    };
    await api('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  }

  document.getElementById('btnSaveSettings').addEventListener('click', async () => {
    try {
      await saveCurrentSettings();
      settingsModal.classList.remove('open');
      showToast('Pengaturan berhasil disimpan!');
    } catch (err) {
      showToast(`Gagal simpan: ${err.message}`);
    }
  });

  document.getElementById('btnTestCloud').addEventListener('click', async () => {
    try {
      await saveCurrentSettings();
      const res = await api('/api/settings/test-cloud', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: selectedSettingsMode })
      });
      showToast(`Sukses: ${res.detail}`);
    } catch (err) {
      showToast(`Tes gagal: ${err.message}`);
    }
  });

  // Socket subscriptions
  socket.on('state:updated', renderState);
  socket.on('session:created', (s) => { renderState(s); loadHistory(); });
  socket.on('photo:received', (s) => { renderState(s); showToast('📸 Foto baru diterima dari DSLR!'); });
  socket.on('session:ready_for_frame', (s) => { renderState(s); showToast('🎉 3 foto lengkap! Klien memilih frame di Tablet.'); });
  socket.on('session:processing', renderState);
  socket.on('session:ready_qr', (s) => { renderState(s); loadHistory(); showToast('✅ Strip & QR Code selesai dibuat!'); });
  socket.on('session:reset', renderState);
  socket.on('settings:updated', renderState);
  socket.on('clients:updated', (clients) => {
    const dotKiosk = document.getElementById('dotKiosk');
    dotKiosk.className = `dot ${clients.kioskCount > 0 ? 'ok' : 'warn'}`;
    document.getElementById('lblKiosk').textContent = `${clients.kioskCount} Tablet Terhubung`;
  });
  socket.on('system:error', (err) => showToast(`⚠️ ${err.message}`));

  loadHistory();
})();
