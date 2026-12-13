(function () {
  const socket = io({ query: { role: 'kiosk' } });
  let latestSnapshot = null;
  let tapCount = 0;
  let tapTimer = null;
  let isUnlocked = false;

  // Snowfall animation
  const canvas = document.getElementById('snowCanvas');
  const ctx = canvas.getContext('2d');
  let flakes = [];

  function initSnow() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    flakes = Array.from({ length: 65 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 2.8 + 1,
      s: Math.random() * 0.8 + 0.35
    }));
  }

  function animateSnow() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(224, 242, 254, 0.78)';
    for (const f of flakes) {
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
      f.y += f.s;
      f.x += Math.sin(f.y * 0.01) * 0.35;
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

  function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  async function api(url, options = {}) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function renderKiosk(snapshot) {
    latestSnapshot = snapshot;
    const { activeSession, settings, frames, canvas: canvasCfg } = snapshot;

    document.getElementById('kioskEventTitle').textContent = settings.eventTitle || 'Christmas Photo Booth';
    document.getElementById('idleTitle').textContent = settings.eventTitle || 'Christmas Celebration Photo Booth';
    document.getElementById('idleSubtitle').textContent =
      settings.eventSubtitle || 'Abadikan momen sukacita Natal bersama keluarga dan sahabat.';

    const tokenBadge = document.getElementById('kioskTokenBadge');
    if (!activeSession) {
      tokenBadge.style.display = 'none';
      showScreen('screenIdle');
      return;
    }

    tokenBadge.style.display = 'inline-block';
    tokenBadge.textContent = activeSession.token;

    if (activeSession.state === 'CAPTURING') {
      showScreen('screenCapturing');
      document.getElementById('captureProgressText').textContent =
        `Foto masuk: ${activeSession.photos.length} dari ${activeSession.requiredPhotos} — Lihat kamera DSLR!`;

      const grid = document.getElementById('captureGrid');
      grid.innerHTML = [1, 2, 3]
        .map((idx) => {
          const photo = activeSession.photos.find((p) => p.index === idx);
          if (photo) {
            return `<div class="capture-slot filled">
              <img src="${photo.thumbUrl}?t=${Date.now()}" alt="Pose ${idx}" />
              <span class="capture-badge">✓ Foto #${idx}</span>
            </div>`;
          }
          return `<div class="capture-slot">
            <div>
              <div style="font-size:32px; margin-bottom:8px;">📷</div>
              <div style="font-weight:700; color:#e2e8f0;">Foto #${idx}</div>
              <div style="font-size:12px; color:#94a3b8; margin-top:4px;">Bersiap untuk pose ke-${idx}</div>
            </div>
          </div>`;
        })
        .join('');
      return;
    }

    if (activeSession.state === 'CHOOSE_FRAME') {
      showScreen('screenChooseFrame');
      const framesGrid = document.getElementById('framesGrid');
      const cw = canvasCfg.width;
      const ch = canvasCfg.height;

      framesGrid.innerHTML = frames
        .map((frame) => {
          const slotImgs = frame.slots
            .map((slot, i) => {
              const p = activeSession.photos[i];
              if (!p) return '';
              const left = ((slot.x / cw) * 100).toFixed(2);
              const top = ((slot.y / ch) * 100).toFixed(2);
              const width = ((slot.width / cw) * 100).toFixed(2);
              const height = ((slot.height / ch) * 100).toFixed(2);
              return `<img class="slot-img" src="${p.thumbUrl}" style="left:${left}%; top:${top}%; width:${width}%; height:${height}%;" alt="Slot ${i + 1}" />`;
            })
            .join('');

          return `<div class="frame-choice-card" data-frame-id="${frame.id}">
            <div class="strip-live-preview">
              ${slotImgs}
              <img class="frame-overlay" src="/frames/${frame.file}" alt="${frame.name}" />
            </div>
            <h3>${frame.name}</h3>
            <p>${frame.subtitle}</p>
            <span class="tap-cta">Ketuk Untuk Pilih</span>
          </div>`;
        })
        .join('');

      framesGrid.querySelectorAll('.frame-choice-card').forEach((card) => {
        card.addEventListener('click', async () => {
          const frameId = card.dataset.frameId;
          showScreen('screenProcessing');
          try {
            await api(`/api/sessions/${activeSession.token}/select-frame`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ frameId })
            });
          } catch (err) {
            alert(`Gagal memproses frame: ${err.message}`);
          }
        });
      });
      return;
    }

    if (activeSession.state === 'PROCESSING') {
      showScreen('screenProcessing');
      return;
    }

    if (activeSession.state === 'READY_QR') {
      showScreen('screenReadyQr');
      document.getElementById('qrTokenLabel').textContent = `SESI PRIVAT • ${activeSession.token}`;
      document.getElementById('kioskFinalStrip').src = `${activeSession.stripPreviewUrl}?t=${Date.now()}`;
      document.getElementById('kioskQrImg').src = activeSession.qrDataUrl;

      const hint = document.getElementById('qrModeHint');
      if (activeSession.effectiveMode === 'local') {
        const ssid = settings.hotspotSsid || 'Wi-Fi PhotoBooth';
        const passHtml = settings.hotspotPassword
          ? ` (Password: <strong>${settings.hotspotPassword}</strong>)`
          : '';
        hint.innerHTML = `📶 <strong>Mode Hotspot Lokal:</strong><br/>1. Hubungkan HP ke Wi-Fi <strong>${ssid}</strong>${passHtml}.<br/>2. Pindai QR Code di atas dengan kamera HP untuk langsung mengunduh foto strip & foto satuan.`;
      } else {
        hint.innerHTML = `☁️ <strong>Folder Cloud Privat Siap:</strong><br/>Pindai QR Code di atas dengan kamera HP Anda untuk membuka & mengunduh foto strip beserta semua foto asli (aman & khusus untuk sesi <strong>${activeSession.token}</strong>).`;
      }
    }
  }

  // Fullscreen helper
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }
  document.getElementById('btnFullscreen').addEventListener('click', toggleFullscreen);

  // Client Finish Button
  document.getElementById('btnClientFinish').addEventListener('click', async () => {
    await api('/api/sessions/reset', { method: 'POST' });
  });

  // Hidden Operator Trigger (5 rapid taps on top-left star badge)
  const opModal = document.getElementById('operatorModal');
  function openHiddenModal() {
    const requiresPin = Boolean(latestSnapshot?.settings?.tabletAdminPin);
    if (!requiresPin || isUnlocked) {
      document.getElementById('pinGate').style.display = 'none';
      document.getElementById('opActions').style.display = 'block';
    } else {
      document.getElementById('pinGate').style.display = 'block';
      document.getElementById('opActions').style.display = 'none';
      document.getElementById('pinInput').value = '';
    }
    opModal.classList.add('open');
  }

  document.getElementById('hiddenTrigger').addEventListener('click', () => {
    tapCount++;
    clearTimeout(tapTimer);
    if (tapCount >= 5) {
      tapCount = 0;
      openHiddenModal();
    } else {
      tapTimer = setTimeout(() => { tapCount = 0; }, 2200);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') {
      openHiddenModal();
    }
  });

  document.getElementById('btnVerifyPin').addEventListener('click', async () => {
    const pin = document.getElementById('pinInput').value;
    try {
      await api('/api/kiosk/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });
      isUnlocked = true;
      document.getElementById('pinGate').style.display = 'none';
      document.getElementById('opActions').style.display = 'block';
    } catch {
      alert('PIN salah!');
    }
  });

  document.getElementById('btnCloseOpModal1').addEventListener('click', () => opModal.classList.remove('open'));
  document.getElementById('btnCloseOpModal2').addEventListener('click', () => opModal.classList.remove('open'));

  document.getElementById('btnTabNewSession').addEventListener('click', async () => {
    await api('/api/sessions', { method: 'POST' });
    opModal.classList.remove('open');
  });

  document.getElementById('btnTabSimShot').addEventListener('click', async () => {
    try {
      await api('/api/sessions/simulate-shot', { method: 'POST' });
    } catch (err) {
      alert(err.message);
    }
  });

  document.getElementById('btnTabFullscreen').addEventListener('click', () => {
    toggleFullscreen();
    opModal.classList.remove('open');
  });

  document.getElementById('btnTabReset').addEventListener('click', async () => {
    await api('/api/sessions/reset', { method: 'POST' });
    opModal.classList.remove('open');
  });

  // Socket events
  socket.on('state:updated', renderKiosk);
  socket.on('session:created', renderKiosk);
  socket.on('photo:received', renderKiosk);
  socket.on('session:ready_for_frame', renderKiosk);
  socket.on('session:processing', renderKiosk);
  socket.on('session:ready_qr', renderKiosk);
  socket.on('session:reset', renderKiosk);
  socket.on('settings:updated', renderKiosk);
})();
