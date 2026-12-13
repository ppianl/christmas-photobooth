const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { ZipArchive } = require('archiver');
const { Server } = require('socket.io');

const {
  ROOT_DIR,
  SESSIONS_DIR,
  FRAMES_DIR,
  initializeDirectories,
  listNetworkInterfaces,
  resolveHostIp,
  loadSettings,
  saveSettings,
  sanitizeSettingsForClient,
  loadFramesConfig
} = require('./src/config');
const { ensureFramesGenerated } = require('./src/frameGenerator');
const { SessionManager } = require('./src/sessionManager');
const { compositeSessionStrip } = require('./src/compositor');
const { distributeSession, testCloudConnection } = require('./src/storageProvider');
const { TetherWatcher } = require('./src/tetherWatcher');

initializeDirectories();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST', 'PUT'] }
});

app.use(cors());
app.use(express.json({ limit: '5mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});

const sessionManager = new SessionManager();
const connectedClients = new Map();

function buildSystemSnapshot() {
  const settings = loadSettings();
  const hostIp = resolveHostIp(settings.localHostIp);
  const interfaces = listNetworkInterfaces();
  const framesConfig = loadFramesConfig();
  let kioskCount = 0;
  let operatorCount = 0;

  for (const role of connectedClients.values()) {
    if (role === 'kiosk') kioskCount++;
    if (role === 'operator') operatorCount++;
  }

  return {
    activeSession: sessionManager.getActiveSession(),
    frames: framesConfig.frames,
    canvas: framesConfig.canvas,
    settings: sanitizeSettingsForClient(settings),
    network: {
      activeIp: hostIp,
      port: settings.port,
      baseUrl: `http://${hostIp}:${settings.port}`,
      kioskUrl: `http://${hostIp}:${settings.port}/kiosk`,
      interfaces
    },
    clients: { kioskCount, operatorCount },
    watcher: {
      watching: Boolean(tetherWatcher.watcher),
      watchDir: tetherWatcher.watchDir
    }
  };
}

function broadcastState(eventName = 'state:updated', extra = {}) {
  const snapshot = buildSystemSnapshot();
  io.emit(eventName, { ...snapshot, ...extra });
}

const tetherWatcher = new TetherWatcher(
  sessionManager,
  ({ session, photo }) => {
    broadcastState('photo:received', { latestPhoto: photo });
    if (session.state === 'CHOOSE_FRAME') {
      broadcastState('session:ready_for_frame');
    }
  },
  (err) => {
    io.emit('system:error', { message: err.message });
  }
);

// Socket.IO connection tracking
io.on('connection', (socket) => {
  const role = socket.handshake.query.role === 'kiosk' ? 'kiosk' : 'operator';
  connectedClients.set(socket.id, role);
  socket.emit('state:updated', buildSystemSnapshot());
  io.emit('clients:updated', buildSystemSnapshot().clients);

  socket.on('disconnect', () => {
    connectedClients.delete(socket.id);
    io.emit('clients:updated', buildSystemSnapshot().clients);
  });
});

// Static assets
app.use('/frames', express.static(FRAMES_DIR));
app.use('/operator', express.static(path.join(ROOT_DIR, 'public', 'operator')));
app.use('/kiosk', express.static(path.join(ROOT_DIR, 'public', 'kiosk')));
app.use('/gallery-assets', express.static(path.join(ROOT_DIR, 'public', 'gallery')));

// Page routes
app.get('/', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'public', 'operator', 'index.html'));
});

app.get('/kiosk', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'public', 'kiosk', 'index.html'));
});

app.get('/s/:token', (req, res) => {
  const { token } = req.params;
  const session = sessionManager.getSession(token);
  if (!session) {
    return res.status(404).send(`
      <!DOCTYPE html>
      <html lang="id">
      <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Sesi Tidak Ditemukan</title>
      <style>body{margin:0;font-family:system-ui,sans-serif;background:#071121;color:#f8fafc;display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px;} .card{max-width:420px;background:#0f213e;border:1px solid rgba(148,163,184,.25);border-radius:18px;padding:28px;} h1{margin:0 0 8px;color:#fde047;font-size:22px;} p{color:#94a3b8;font-size:14px;line-height:1.5;}</style>
      </head><body><div class="card"><h1>Link Sesi Tidak Valid</h1><p>Folder foto untuk kode sesi ini tidak ditemukan atau sudah dihapus. Silakan hubungi operator photo booth.</p></div></body></html>
    `);
  }
  res.sendFile(path.join(ROOT_DIR, 'public', 'gallery', 'index.html'));
});

// Scoped media endpoint (no directory browsing, strictly validates token & folder)
app.get('/media/:token/:folder/:filename', (req, res) => {
  const { token, folder, filename } = req.params;
  if (!sessionManager.isValidToken(token)) {
    return res.status(404).json({ error: 'Invalid session token' });
  }
  if (folder !== 'raw' && folder !== 'output') {
    return res.status(403).json({ error: 'Forbidden folder' });
  }
  const safeName = path.basename(filename);
  if (safeName !== filename) {
    return res.status(400).json({ error: 'Invalid filename' });
  }
  const fullPath = path.join(SESSIONS_DIR, token, folder, safeName);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'File not found' });
  }
  res.sendFile(fullPath);
});

// API: System snapshot
app.get('/api/state', (req, res) => {
  res.json(buildSystemSnapshot());
});

// API: Session History
app.get('/api/sessions', (req, res) => {
  res.json({ sessions: sessionManager.listSessions(40) });
});

// API: Create New Session
app.post('/api/sessions', (req, res) => {
  try {
    const session = sessionManager.createSession();
    broadcastState('session:created');
    res.status(201).json({ session });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Reset Active Session (back to IDLE)
app.post('/api/sessions/reset', (req, res) => {
  const prev = sessionManager.resetActiveSession();
  broadcastState('session:reset', { previousToken: prev?.token || null });
  res.json({ ok: true, previousToken: prev?.token || null });
});

// API: Resume a session into active display (e.g. from history)
app.post('/api/sessions/:token/resume', (req, res) => {
  try {
    const session = sessionManager.resumeSession(req.params.token);
    broadcastState('state:updated');
    res.json({ session });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

// API: Simulate DSLR Capture
app.post('/api/sessions/simulate-shot', async (req, res) => {
  try {
    const filePath = await tetherWatcher.simulateDslrShot();
    res.json({ ok: true, file: path.basename(filePath) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// API: Manual Photo Upload fallback from Operator Dashboard
app.post('/api/sessions/upload-photo', upload.single('photo'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File foto tidak ditemukan.' });
    }
    const result = await sessionManager.addPhotoToActiveSession(
      req.file.buffer,
      req.file.originalname
    );
    broadcastState('photo:received', { latestPhoto: result.photo });
    if (result.session.state === 'CHOOSE_FRAME') {
      broadcastState('session:ready_for_frame');
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Helper to run compositing + distribution
async function processSessionOutput(session, frameId) {
  session.selectedFrameId = frameId;
  session.state = 'PROCESSING';
  session.cloudError = null;
  sessionManager.saveSessionMeta(session);
  broadcastState('session:processing');

  const compResult = await compositeSessionStrip(session, frameId);
  session.stripFile = compResult.stripFilename;
  session.stripPreviewFile = compResult.stripPreviewFilename;
  session.stripUrl = `/media/${session.token}/output/${compResult.stripFilename}`;
  session.stripPreviewUrl = `/media/${session.token}/output/${compResult.stripPreviewFilename}`;

  const dist = await distributeSession(session);
  session.distributionMode = dist.distributionMode;
  session.effectiveMode = dist.effectiveMode;
  session.localUrl = dist.localUrl;
  session.shareUrl = dist.shareUrl;
  session.cloudFolderUrl = dist.cloudFolderUrl;
  session.cloudStatus = dist.cloudStatus;
  session.cloudError = dist.cloudError;
  session.qrDataUrl = dist.qrDataUrl;
  session.state = 'READY_QR';
  session.completedAt = session.completedAt || new Date().toISOString();

  sessionManager.saveSessionMeta(session);
  broadcastState('session:ready_qr');
  return session;
}

// API: Client selects 1 of 3 frames on Tablet (or Operator selects)
app.post('/api/sessions/:token/select-frame', async (req, res) => {
  const { token } = req.params;
  const { frameId } = req.body || {};

  if (!frameId) {
    return res.status(400).json({ error: 'frameId wajib dipilih.' });
  }

  const session = sessionManager.getSession(token);
  if (!session) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }

  if (sessionManager.processingLock) {
    return res.status(409).json({ error: 'Sedang memproses foto sebelumnya, harap tunggu sebentar.' });
  }

  sessionManager.processingLock = true;
  try {
    const updated = await processSessionOutput(session, frameId);
    res.json({ session: updated });
  } catch (err) {
    console.error('[SelectFrame] Error:', err);
    session.state = 'CHOOSE_FRAME';
    session.cloudError = err.message;
    sessionManager.saveSessionMeta(session);
    broadcastState('system:error', { message: err.message });
    res.status(500).json({ error: err.message });
  } finally {
    sessionManager.processingLock = false;
  }
});

// API: Retry Cloud Upload / Re-distribute
app.post('/api/sessions/:token/retry-upload', async (req, res) => {
  const session = sessionManager.getSession(req.params.token);
  if (!session || !session.stripFile) {
    return res.status(404).json({ error: 'Hasil strip sesi belum tersedia.' });
  }
  try {
    session.state = 'PROCESSING';
    sessionManager.saveSessionMeta(session);
    broadcastState('session:processing');

    const dist = await distributeSession(session);
    session.distributionMode = dist.distributionMode;
    session.effectiveMode = dist.effectiveMode;
    session.localUrl = dist.localUrl;
    session.shareUrl = dist.shareUrl;
    session.cloudFolderUrl = dist.cloudFolderUrl;
    session.cloudStatus = dist.cloudStatus;
    session.cloudError = dist.cloudError;
    session.qrDataUrl = dist.qrDataUrl;
    session.state = 'READY_QR';
    sessionManager.saveSessionMeta(session);
    broadcastState('session:ready_qr');
    res.json({ session });
  } catch (err) {
    session.state = 'READY_QR';
    session.cloudStatus = 'failed';
    session.cloudError = err.message;
    sessionManager.saveSessionMeta(session);
    broadcastState('state:updated');
    res.status(500).json({ error: err.message });
  }
});

// API: Client Mobile Gallery Data (strictly scoped to :token)
app.get('/api/gallery/:token', (req, res) => {
  const session = sessionManager.getSession(req.params.token);
  if (!session) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  }
  const settings = loadSettings();
  res.json({
    token: session.token,
    eventTitle: settings.eventTitle,
    eventSubtitle: settings.eventSubtitle,
    selectedFrameId: session.selectedFrameId,
    stripFile: session.stripFile,
    stripUrl: session.stripUrl,
    stripPreviewUrl: session.stripPreviewUrl,
    photos: session.photos.map((p) => ({
      index: p.index,
      filename: p.filename,
      url: p.url,
      thumbUrl: p.thumbUrl
    })),
    createdAt: session.createdAt,
    completedAt: session.completedAt
  });
});

// API: Download individual file with Content-Disposition attachment
app.get('/api/gallery/:token/download/:kind/:filename', (req, res) => {
  const { token, kind, filename } = req.params;
  if (!sessionManager.isValidToken(token)) {
    return res.status(404).send('Invalid token');
  }
  const folder = kind === 'strip' ? 'output' : 'raw';
  const safeName = path.basename(filename);
  const filePath = path.join(SESSIONS_DIR, token, folder, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send('File not found');
  }
  res.download(filePath, `${token}_${safeName}`);
});

// API: Download All Photos + Strip as ZIP
app.get('/api/gallery/:token/zip', (req, res) => {
  const session = sessionManager.getSession(req.params.token);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const sessionDir = path.join(SESSIONS_DIR, session.token);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="ChristmasPhotoBooth_${session.token}.zip"`);

  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', (err) => {
    console.error('[ZIP] Error:', err);
    if (!res.headersSent) res.status(500).end();
  });
  archive.pipe(res);

  if (session.stripFile) {
    const stripPath = path.join(sessionDir, 'output', session.stripFile);
    if (fs.existsSync(stripPath)) {
      archive.file(stripPath, { name: session.stripFile });
    }
  }

  for (const p of session.photos) {
    const rawPath = path.join(sessionDir, 'raw', p.filename);
    if (fs.existsSync(rawPath)) {
      archive.file(rawPath, { name: p.filename });
    }
  }

  archive.finalize();
});

// API: Update Settings
app.put('/api/settings', (req, res) => {
  try {
    const current = loadSettings();
    const payload = req.body || {};

    // Preserve existing R2 secret if left blank on edit
    if (payload.r2 && !payload.r2.secretAccessKey && current.r2?.secretAccessKey) {
      payload.r2.secretAccessKey = current.r2.secretAccessKey;
    }

    const updated = saveSettings(payload);
    if (updated.tetherWatchDir !== tetherWatcher.watchDir) {
      tetherWatcher.start(updated.tetherWatchDir);
    }
    broadcastState('settings:updated');
    res.json({ settings: sanitizeSettingsForClient(updated) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// API: Test Cloud / Local Distribution Connection
app.post('/api/settings/test-cloud', async (req, res) => {
  try {
    const mode = req.body?.mode || loadSettings().distributionMode;
    const result = await testCloudConnection(mode);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// API: Verify Tablet Hidden Operator PIN
app.post('/api/kiosk/verify-pin', (req, res) => {
  const settings = loadSettings();
  const expected = (settings.tabletAdminPin || '').trim();
  const provided = String(req.body?.pin || '').trim();
  if (!expected || expected === provided) {
    return res.json({ ok: true });
  }
  return res.status(401).json({ ok: false, error: 'PIN salah' });
});

async function startServer() {
  await ensureFramesGenerated(false);
  const settings = loadSettings();
  tetherWatcher.start(settings.tetherWatchDir);

  const port = settings.port || 3000;
  server.listen(port, '0.0.0.0', () => {
    const hostIp = resolveHostIp(settings.localHostIp);
    console.log('====================================================');
    console.log('  CHRISTMAS PHOTO BOOTH SERVER READY (NAVY EDITION) ');
    console.log(`  Operator Dashboard : http://localhost:${port}/`);
    console.log(`  Tablet Kiosk URL   : http://${hostIp}:${port}/kiosk`);
    console.log(`  DSLR Tether Folder : ${tetherWatcher.watchDir}`);
    console.log(`  Distribution Mode  : ${settings.distributionMode}`);
    console.log('====================================================');
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { app, server, startServer, sessionManager };
