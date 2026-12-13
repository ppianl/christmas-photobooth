const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');
const sharp = require('sharp');
const { loadSettings, ensureDir } = require('./config');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png']);

class TetherWatcher {
  constructor(sessionManager, onPhotoAdded, onWatcherError) {
    this.sessionManager = sessionManager;
    this.onPhotoAdded = onPhotoAdded;
    this.onWatcherError = onWatcherError;
    this.watcher = null;
    this.watchDir = null;
    this.processedFiles = new Set();
    this.queue = Promise.resolve();
  }

  start(customDir) {
    const settings = loadSettings();
    const targetDir = customDir || settings.tetherWatchDir;
    ensureDir(targetDir);

    if (this.watcher && this.watchDir === targetDir) {
      return;
    }

    this.stop();
    this.watchDir = targetDir;

    this.watcher = chokidar.watch(targetDir, {
      ignoreInitial: true,
      depth: 2,
      awaitWriteFinish: {
        stabilityThreshold: 400,
        pollInterval: 100
      }
    });

    this.watcher.on('add', (filePath) => {
      this.enqueueFile(filePath);
    });

    this.watcher.on('error', (err) => {
      console.error('[TetherWatcher] Error:', err.message);
      if (this.onWatcherError) this.onWatcherError(err);
    });

    console.log(`[TetherWatcher] Watching DSLR tether folder: ${targetDir}`);
  }

  stop() {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  enqueueFile(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) return;

    const base = path.basename(filePath);
    if (base.startsWith('.') || base.startsWith('~') || base.includes('.tmp')) return;

    if (this.processedFiles.has(filePath)) return;
    this.processedFiles.add(filePath);
    if (this.processedFiles.size > 500) {
      const first = this.processedFiles.values().next().value;
      this.processedFiles.delete(first);
    }

    this.queue = this.queue.then(() => this.handleIncomingFile(filePath)).catch((err) => {
      console.error('[TetherWatcher] Intake error:', err.message);
      if (this.onWatcherError) this.onWatcherError(err);
    });
  }

  async handleIncomingFile(filePath) {
    const session = this.sessionManager.getActiveSession();
    if (!session || session.state !== 'CAPTURING') {
      console.log(`[TetherWatcher] Ignored ${path.basename(filePath)} (no active CAPTURING session)`);
      return;
    }

    const result = await this.sessionManager.addPhotoToActiveSession(
      filePath,
      path.basename(filePath)
    );
    console.log(
      `[TetherWatcher] Imported ${path.basename(filePath)} -> ${result.session.token} (${result.session.photos.length}/${result.session.requiredPhotos})`
    );
    if (this.onPhotoAdded) {
      this.onPhotoAdded(result);
    }
  }

  /**
   * Generates a festive mock DSLR JPEG into the watched tether folder (or directly imports)
   * so operators can verify the entire end-to-end flow without a DSLR plugged in.
   */
  async simulateDslrShot() {
    const session = this.sessionManager.getActiveSession();
    if (!session || session.state !== 'CAPTURING') {
      throw new Error('Buat Sesi Baru terlebih dahulu sebelum melakukan simulasi jepretan.');
    }

    const shotNum = session.photos.length + 1;
    const palettes = [
      { bg1: '#102A56', bg2: '#1E3A8A', accent: '#FACC15', label: 'Pose 1 • Warm Smile' },
      { bg1: '#0F2942', bg2: '#155E75', accent: '#7DD3FC', label: 'Pose 2 • Festive Cheer' },
      { bg1: '#1E1B4B', bg2: '#7F1D1D', accent: '#FCA5A5', label: 'Pose 3 • Merry Christmas!' }
    ];
    const p = palettes[(shotNum - 1) % palettes.length];
    const timestamp = new Date().toLocaleTimeString('id-ID');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" viewBox="0 0 1600 1200">
      <defs>
        <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${p.bg1}" />
          <stop offset="100%" stop-color="${p.bg2}" />
        </linearGradient>
      </defs>
      <rect width="1600" height="1200" fill="url(#g)" />
      <circle cx="260" cy="220" r="120" fill="${p.accent}" opacity="0.16" />
      <circle cx="1340" cy="960" r="180" fill="#FFFFFF" opacity="0.08" />
      <!-- Stylized Christmas Silhouettes -->
      <polygon points="800,190 950,450 650,450" fill="#166534" opacity="0.85" />
      <polygon points="800,320 1010,630 590,630" fill="#15803D" opacity="0.85" />
      <rect x="765" y="630" width="70" height="90" fill="#78350F" />
      <polygon points="800,130 816,172 860,172 824,198 838,240 800,214 762,240 776,198 740,172 784,172" fill="#FACC15" />
      <!-- Foreground Guest Card -->
      <rect x="420" y="760" width="760" height="260" rx="28" fill="rgba(7,17,33,0.72)" stroke="${p.accent}" stroke-width="4" />
      <text x="800" y="855" text-anchor="middle" font-family="Georgia, serif" font-size="64" font-weight="bold" fill="#FFFFFF">DSLR SHOT #${shotNum}</text>
      <text x="800" y="925" text-anchor="middle" font-family="Arial, sans-serif" font-size="36" fill="${p.accent}">${p.label}</text>
      <text x="800" y="982" text-anchor="middle" font-family="monospace" font-size="26" fill="#CBD5E1">Sesi ${session.token} • ${timestamp}</text>
    </svg>`;

    const filename = `IMG_SIM_${session.token}_${shotNum}_${Date.now()}.jpg`;
    const dest = path.join(this.watchDir || loadSettings().tetherWatchDir, filename);
    ensureDir(path.dirname(dest));

    await sharp(Buffer.from(svg))
      .jpeg({ quality: 92 })
      .toFile(dest);

    return dest;
  }
}

module.exports = { TetherWatcher };
