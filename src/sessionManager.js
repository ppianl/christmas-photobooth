const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { SESSIONS_DIR, ensureDir, loadSettings } = require('./config');

const TOKEN_REGEX = /^PB-[A-F0-9]{6}$/;

class SessionManager {
  constructor() {
    ensureDir(SESSIONS_DIR);
    this.activeToken = null;
    this.processingLock = false;
  }

  isValidToken(token) {
    return typeof token === 'string' && TOKEN_REGEX.test(token);
  }

  getSessionDir(token) {
    if (!this.isValidToken(token)) {
      throw new Error('Invalid session token');
    }
    return path.join(SESSIONS_DIR, token);
  }

  generateUniqueToken() {
    for (let i = 0; i < 20; i++) {
      const hex = crypto.randomBytes(3).toString('hex').toUpperCase();
      const token = `PB-${hex}`;
      if (!fs.existsSync(path.join(SESSIONS_DIR, token))) {
        return token;
      }
    }
    throw new Error('Failed to generate unique session token');
  }

  saveSessionMeta(session) {
    const dir = this.getSessionDir(session.token);
    ensureDir(dir);
    session.updatedAt = new Date().toISOString();
    fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(session, null, 2));
    return session;
  }

  getSession(token) {
    if (!this.isValidToken(token)) return null;
    const metaPath = path.join(SESSIONS_DIR, token, 'session.json');
    if (!fs.existsSync(metaPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      return null;
    }
  }

  getActiveSession() {
    if (!this.activeToken) return null;
    return this.getSession(this.activeToken);
  }

  createSession() {
    const settings = loadSettings();
    const token = this.generateUniqueToken();
    const sessionDir = this.getSessionDir(token);
    ensureDir(path.join(sessionDir, 'raw'));
    ensureDir(path.join(sessionDir, 'output'));

    const session = {
      token,
      state: 'CAPTURING',
      requiredPhotos: settings.requiredPhotos || 3,
      photos: [],
      selectedFrameId: null,
      stripFile: null,
      stripPreviewFile: null,
      distributionMode: settings.distributionMode,
      shareUrl: null,
      localUrl: null,
      cloudFolderUrl: null,
      cloudStatus: 'pending',
      cloudError: null,
      qrDataUrl: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: null
    };

    this.saveSessionMeta(session);
    this.activeToken = token;
    return session;
  }

  resetActiveSession() {
    const prev = this.getActiveSession();
    this.activeToken = null;
    return prev;
  }

  resumeSession(token) {
    const session = this.getSession(token);
    if (!session) throw new Error('Session not found');
    this.activeToken = session.token;
    return session;
  }

  async addPhotoToActiveSession(sourcePathOrBuffer, originalName = 'shot.jpg') {
    const session = this.getActiveSession();
    if (!session) {
      throw new Error('Tidak ada sesi aktif. Buat Sesi Baru terlebih dahulu.');
    }
    if (session.state !== 'CAPTURING') {
      throw new Error(`Sesi ${session.token} sedang dalam tahap ${session.state}, tidak menerima foto baru.`);
    }
    if (session.photos.length >= session.requiredPhotos) {
      throw new Error(`Sesi ${session.token} sudah lengkap (${session.requiredPhotos} foto).`);
    }

    const index = session.photos.length + 1;
    const rawDir = path.join(this.getSessionDir(session.token), 'raw');
    ensureDir(rawDir);

    const photoFilename = `photo_${index}.jpg`;
    const thumbFilename = `thumb_${index}.jpg`;
    const photoDest = path.join(rawDir, photoFilename);
    const thumbDest = path.join(rawDir, thumbFilename);

    // Auto-orient EXIF & save high-quality raw JPEG + fast preview thumbnail
    const pipeline = sharp(sourcePathOrBuffer).rotate();
    await pipeline
      .clone()
      .jpeg({ quality: 95, mozjpeg: true })
      .toFile(photoDest);

    await pipeline
      .clone()
      .resize({ width: 900, withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toFile(thumbDest);

    const photoRecord = {
      index,
      filename: photoFilename,
      thumbFilename,
      originalName,
      url: `/media/${session.token}/raw/${photoFilename}`,
      thumbUrl: `/media/${session.token}/raw/${thumbFilename}`,
      capturedAt: new Date().toISOString()
    };

    session.photos.push(photoRecord);
    if (session.photos.length >= session.requiredPhotos) {
      session.state = 'CHOOSE_FRAME';
    }

    this.saveSessionMeta(session);
    return { session, photo: photoRecord };
  }

  listSessions(limit = 30) {
    ensureDir(SESSIONS_DIR);
    const dirs = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && this.isValidToken(d.name));

    const sessions = [];
    for (const d of dirs) {
      const s = this.getSession(d.name);
      if (s) sessions.push(s);
    }

    sessions.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return sessions.slice(0, limit);
  }
}

module.exports = { SessionManager, TOKEN_REGEX };
