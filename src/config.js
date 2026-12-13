const fs = require('fs');
const path = require('path');
const os = require('os');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const ROOT_DIR = path.join(__dirname, '..');
const STORAGE_DIR = path.join(ROOT_DIR, 'storage');
const SESSIONS_DIR = path.join(STORAGE_DIR, 'sessions');
const SETTINGS_FILE = path.join(STORAGE_DIR, 'settings.json');
const FRAMES_CONFIG_FILE = path.join(ROOT_DIR, 'config', 'frames.json');
const FRAMES_DIR = path.join(ROOT_DIR, 'public', 'frames');
const DEFAULT_TETHER_DIR = path.join(ROOT_DIR, 'tether-inbox');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function initializeDirectories() {
  ensureDir(STORAGE_DIR);
  ensureDir(SESSIONS_DIR);
  ensureDir(FRAMES_DIR);
  ensureDir(DEFAULT_TETHER_DIR);
  ensureDir(path.join(ROOT_DIR, 'config'));
}

function listNetworkInterfaces() {
  const nets = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        const isHotspot = addr.address === '192.168.137.1' || /hotspot|wi-fi direct|local area connection\*/i.test(name);
        const isWifi = /wi-?fi|wlan|wireless/i.test(name);
        candidates.push({
          name,
          address: addr.address,
          isHotspot,
          isWifi,
          priority: isHotspot ? 1 : isWifi ? 2 : 3
        });
      }
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates;
}

function resolveHostIp(preferredIp) {
  const candidates = listNetworkInterfaces();
  if (preferredIp && preferredIp !== 'auto') {
    const matched = candidates.find((c) => c.address === preferredIp);
    if (matched) return matched.address;
    // Allow manually entered IP even if not currently matched
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(preferredIp)) return preferredIp;
  }
  return candidates.length > 0 ? candidates[0].address : '127.0.0.1';
}

function getDefaultSettings() {
  return {
    port: Number(process.env.PORT) || 3000,
    eventTitle: process.env.EVENT_TITLE || 'Christmas Celebration Photo Booth',
    eventSubtitle: process.env.EVENT_SUBTITLE || 'Merry Christmas & Happy New Year',
    tetherWatchDir: process.env.TETHER_WATCH_DIR
      ? path.resolve(ROOT_DIR, process.env.TETHER_WATCH_DIR)
      : DEFAULT_TETHER_DIR,
    distributionMode: process.env.DISTRIBUTION_MODE || 'local', // 'local' | 'gdrive' | 'r2'
    localHostIp: process.env.LOCAL_HOST_IP || 'auto',
    hotspotSsid: process.env.HOTSPOT_SSID || 'Natal-PhotoBooth',
    hotspotPassword: process.env.HOTSPOT_PASSWORD || '',
    tabletAdminPin: process.env.TABLET_ADMIN_PIN || '2512',
    autoFallbackToLocal: true,
    requiredPhotos: 3,
    gdrive: {
      parentFolderId: process.env.GDRIVE_PARENT_FOLDER_ID || '',
      serviceAccountKeyPath: process.env.GDRIVE_SERVICE_ACCOUNT_KEY_PATH || './config/gdrive-service-account.json'
    },
    r2: {
      accountId: process.env.R2_ACCOUNT_ID || '',
      accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
      bucketName: process.env.R2_BUCKET_NAME || '',
      publicBaseUrl: process.env.R2_PUBLIC_BASE_URL || ''
    }
  };
}

function loadSettings() {
  initializeDirectories();
  const defaults = getDefaultSettings();
  if (!fs.existsSync(SETTINGS_FILE)) {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(defaults, null, 2));
    return defaults;
  }
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    return {
      ...defaults,
      ...saved,
      gdrive: { ...defaults.gdrive, ...(saved.gdrive || {}) },
      r2: { ...defaults.r2, ...(saved.r2 || {}) }
    };
  } catch (err) {
    console.error('[Config] Failed to parse settings.json, using defaults:', err.message);
    return defaults;
  }
}

function saveSettings(partial) {
  const current = loadSettings();
  const next = {
    ...current,
    ...partial,
    gdrive: { ...current.gdrive, ...(partial.gdrive || {}) },
    r2: { ...current.r2, ...(partial.r2 || {}) }
  };
  if (next.tetherWatchDir) {
    next.tetherWatchDir = path.resolve(ROOT_DIR, next.tetherWatchDir);
    ensureDir(next.tetherWatchDir);
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2));
  return next;
}

function sanitizeSettingsForClient(settings) {
  const clone = JSON.parse(JSON.stringify(settings));
  if (clone.r2 && clone.r2.secretAccessKey) {
    clone.r2.hasSecretAccessKey = true;
    clone.r2.secretAccessKey = '';
  }
  return clone;
}

function loadFramesConfig() {
  const raw = fs.readFileSync(FRAMES_CONFIG_FILE, 'utf8');
  return JSON.parse(raw);
}

module.exports = {
  ROOT_DIR,
  STORAGE_DIR,
  SESSIONS_DIR,
  FRAMES_DIR,
  FRAMES_CONFIG_FILE,
  DEFAULT_TETHER_DIR,
  ensureDir,
  initializeDirectories,
  listNetworkInterfaces,
  resolveHostIp,
  loadSettings,
  saveSettings,
  sanitizeSettingsForClient,
  loadFramesConfig
};
