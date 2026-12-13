const fs = require('fs');
const path = require('path');
const assert = require('assert');
const http = require('http');

const { SESSIONS_DIR } = require('../src/config');

async function waitFor(fn, timeoutMs = 8000, intervalMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('Timeout waiting for condition');
}

async function run() {
  // Use ephemeral port so it never collides with running server
  process.env.PORT = '0';
  const { app, server, sessionManager } = require('../server');
  const { ensureFramesGenerated } = require('../src/frameGenerator');
  const { TetherWatcher } = require('../src/tetherWatcher');
  const { normalizePublicBaseUrl, buildStaticR2GalleryHtml } = require('../src/storageProvider');

  await ensureFramesGenerated(false);

  const watcher = new TetherWatcher(sessionManager);
  watcher.start();

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  let createdToken = null;

  try {
    console.log(`[SmokeTest] Server listening on ${baseUrl}`);

    // 1. Check Operator, Kiosk, and State endpoints
    const stateRes = await fetch(`${baseUrl}/api/state`);
    assert.strictEqual(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.strictEqual(stateJson.frames.length, 3, 'Expected 3 Christmas PNG frames');

    const opRes = await fetch(`${baseUrl}/`);
    assert.strictEqual(opRes.status, 200);
    const kioskRes = await fetch(`${baseUrl}/kiosk`);
    assert.strictEqual(kioskRes.status, 200);

    // 2. Create New Session & verify random token format
    const createRes = await fetch(`${baseUrl}/api/sessions`, { method: 'POST' });
    assert.strictEqual(createRes.status, 201);
    const { session } = await createRes.json();
    createdToken = session.token;
    assert.match(createdToken, /^PB-[A-F0-9]{6}$/);
    assert.strictEqual(session.state, 'CAPTURING');
    console.log(`[SmokeTest] Created unique session ${createdToken}`);

    // 3. Simulate 3 DSLR shots dropped into tether folder & ingested by chokidar
    for (let i = 1; i <= 3; i++) {
      const filePath = await watcher.simulateDslrShot();
      watcher.enqueueFile(filePath);
      await waitFor(() => {
        const s = sessionManager.getSession(createdToken);
        return s && s.photos.length >= i ? s : null;
      });
      // Remove simulated source file from tether-inbox after ingestion
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }

    const readyForFrame = sessionManager.getSession(createdToken);
    assert.strictEqual(readyForFrame.state, 'CHOOSE_FRAME');
    assert.strictEqual(readyForFrame.photos.length, 3);
    console.log('[SmokeTest] 3 DSLR shots ingested -> state CHOOSE_FRAME');

    // 4. Select Frame 1 ('navy-gold') -> composite + QR generation
    const selectRes = await fetch(`${baseUrl}/api/sessions/${createdToken}/select-frame`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frameId: 'navy-gold' })
    });
    assert.strictEqual(selectRes.status, 200);
    const { session: completed } = await selectRes.json();
    assert.strictEqual(completed.state, 'READY_QR');
    assert.ok(completed.qrDataUrl.startsWith('data:image/png;base64,'));
    assert.ok(completed.shareUrl.includes(createdToken));

    const stripPath = path.join(SESSIONS_DIR, createdToken, 'output', `strip_${createdToken}.jpg`);
    assert.ok(fs.existsSync(stripPath), 'Expected final composited strip JPG on disk');
    console.log('[SmokeTest] Compositing & QR generation succeeded');

    // 5. Verify Client Gallery & ZIP Download & 404 isolation
    const galRes = await fetch(`${baseUrl}/api/gallery/${createdToken}`);
    assert.strictEqual(galRes.status, 200);
    const galJson = await galRes.json();
    assert.strictEqual(galJson.photos.length, 3);

    const galPageRes = await fetch(`${baseUrl}/s/${createdToken}`);
    assert.strictEqual(galPageRes.status, 200);

    const zipRes = await fetch(`${baseUrl}/api/gallery/${createdToken}/zip`);
    assert.strictEqual(zipRes.status, 200);
    assert.ok(zipRes.headers.get('content-type').includes('application/zip'));
    const zipBytes = await zipRes.arrayBuffer();
    assert.ok(zipBytes.byteLength > 1000, 'Expected non-empty ZIP archive');

    const missingRes = await fetch(`${baseUrl}/s/PB-000000`);
    assert.strictEqual(missingRes.status, 404);
    console.log('[SmokeTest] Client gallery, ZIP bundle, and 404 isolation verified');

    // 6. Verify R2 URL normalization and static R2 gallery HTML output
    assert.strictEqual(normalizePublicBaseUrl('foto.domainku.com/'), 'https://foto.domainku.com');
    assert.strictEqual(normalizePublicBaseUrl('https://foto.domainku.com///'), 'https://foto.domainku.com');
    const r2Html = buildStaticR2GalleryHtml(completed, {
      eventTitle: 'Natal 2026',
      eventSubtitle: 'God Bless'
    });
    assert.ok(r2Html.includes(`ChristmasPhotoBooth_${createdToken}.zip`));
    assert.ok(r2Html.includes(`strip_${createdToken}.jpg`));
    assert.ok(r2Html.includes('photo_3.jpg'));
    console.log('[SmokeTest] Cloudflare R2 URL normalization and static gallery builder verified');

    console.log('✅ ALL SMOKE TESTS PASSED');
  } finally {
    watcher.stop();
    server.close();
    if (createdToken) {
      const testDir = path.join(SESSIONS_DIR, createdToken);
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
    }
    sessionManager.resetActiveSession();
  }
}

run().catch((err) => {
  console.error('❌ Smoke test failed:', err);
  process.exit(1);
});
