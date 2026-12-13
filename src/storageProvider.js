const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { google } = require('googleapis');
const { S3Client, PutObjectCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');
const { ZipArchive } = require('archiver');
const { ROOT_DIR, SESSIONS_DIR, loadSettings, resolveHostIp } = require('./config');

function buildLocalShareUrl(token, settings) {
  const ip = resolveHostIp(settings.localHostIp);
  return `http://${ip}:${settings.port}/s/${token}`;
}

async function generateQrAssets(token, url) {
  const outputDir = path.join(SESSIONS_DIR, token, 'output');
  const qrPath = path.join(outputDir, `qr_${token}.png`);

  const options = {
    width: 600,
    margin: 2,
    color: {
      dark: '#0A1628',
      light: '#FFFFFF'
    },
    errorCorrectionLevel: 'M'
  };

  await QRCode.toFile(qrPath, url, options);
  const qrDataUrl = await QRCode.toDataURL(url, options);
  return { qrPath, qrDataUrl };
}

function getDriveClient(settings) {
  const keyPath = path.resolve(ROOT_DIR, settings.gdrive.serviceAccountKeyPath || './config/gdrive-service-account.json');
  if (!fs.existsSync(keyPath)) {
    throw new Error(`File Service Account Google Drive tidak ditemukan di: ${keyPath}`);
  }
  const auth = new google.auth.GoogleAuth({
    keyFile: keyPath,
    scopes: ['https://www.googleapis.com/auth/drive']
  });
  return google.drive({ version: 'v3', auth });
}

async function uploadToGoogleDrive(session, settings) {
  const drive = getDriveClient(settings);
  const parentId = (settings.gdrive.parentFolderId || '').trim();
  const folderName = `Session_${session.token}`;

  const folderMetadata = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
    ...(parentId ? { parents: [parentId] } : {})
  };

  const folderRes = await drive.files.create({
    requestBody: folderMetadata,
    fields: 'id, webViewLink',
    supportsAllDrives: true
  });

  const folderId = folderRes.data.id;

  // Set permission: Anyone with the link can view
  await drive.permissions.create({
    fileId: folderId,
    requestBody: {
      role: 'reader',
      type: 'anyone'
    },
    supportsAllDrives: true
  });

  const sessionDir = path.join(SESSIONS_DIR, session.token);
  const filesToUpload = [
    {
      name: session.stripFile,
      filePath: path.join(sessionDir, 'output', session.stripFile),
      mimeType: 'image/jpeg'
    },
    ...session.photos.map((p) => ({
      name: p.filename,
      filePath: path.join(sessionDir, 'raw', p.filename),
      mimeType: 'image/jpeg'
    }))
  ];

  for (const item of filesToUpload) {
    if (!fs.existsSync(item.filePath)) continue;
    await drive.files.create({
      requestBody: {
        name: item.name,
        parents: [folderId]
      },
      media: {
        mimeType: item.mimeType,
        body: fs.createReadStream(item.filePath)
      },
      fields: 'id',
      supportsAllDrives: true
    });
  }

  const folderLink = folderRes.data.webViewLink || `https://drive.google.com/drive/folders/${folderId}`;
  return {
    folderId,
    shareUrl: folderLink
  };
}

function getR2Client(settings) {
  const { accountId, accessKeyId, secretAccessKey } = settings.r2 || {};
  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error('Kredensial Cloudflare R2 (Account ID, Access Key, Secret Key) belum lengkap.');
  }
  return new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey
    }
  });
}

function normalizePublicBaseUrl(rawUrl) {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createZipBuffer(session, sessionDir) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('data', (chunk) => chunks.push(chunk));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);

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
}

function buildStaticR2GalleryHtml(session, settings) {
  const zipFilename = `ChristmasPhotoBooth_${session.token}.zip`;
  const previewSrc = session.stripPreviewFile || session.stripFile;
  const eventTitle = escapeHtml(settings.eventTitle || 'Christmas Photo Booth');
  const eventSubtitle = escapeHtml(
    settings.eventSubtitle || 'Terima kasih sudah merayakan Natal bersama kami. Simpan foto Anda di bawah ini.'
  );

  const photoCards = session.photos
    .map(
      (p) => `
      <div class="card">
        <img src="./${p.filename}" alt="Foto ${p.index}" loading="lazy" />
        <a class="btn-sm" href="./${p.filename}" download="${session.token}_${p.filename}">⬇️ Simpan Foto #${p.index}</a>
      </div>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${eventTitle} — ${session.token}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin:0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: radial-gradient(circle at top, #183462 0%, #0a1628 55%, #050d1a 100%); color: #f8fafc; min-height: 100vh; padding: 24px 16px 48px; }
    .wrap { max-width: 680px; margin: 0 auto; text-align: center; }
    .badge { display:inline-block; padding: 6px 14px; border-radius: 999px; background: rgba(250,204,21,0.14); border: 1px solid rgba(250,204,21,0.45); color: #fde047; font-family: ui-monospace, monospace; font-size: 13px; font-weight: 700; letter-spacing: 1px; }
    h1 { margin: 12px 0 6px; font-size: 24px; }
    p.sub { margin: 0 0 22px; color: #94a3b8; font-size: 14px; }
    .strip-box { background: rgba(17,36,68,0.78); border: 1px solid rgba(148,163,184,0.22); border-radius: 22px; padding: 20px; margin-bottom: 24px; box-shadow: 0 14px 36px rgba(0,0,0,0.4); }
    .strip-box img { max-width: 280px; width: 100%; border-radius: 14px; box-shadow: 0 14px 36px rgba(0,0,0,0.5); }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 16px; }
    .btn { display: inline-flex; align-items: center; gap: 8px; padding: 12px 20px; border-radius: 12px; background: linear-gradient(135deg, #facc15, #eab308); color: #071121; font-weight: 700; font-size: 14px; text-decoration: none; }
    .btn.secondary { background: #1b386b; color: #f8fafc; border: 1px solid rgba(125,211,252,0.35); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 14px; }
    .card { background: rgba(10,22,40,0.8); border: 1px solid rgba(148,163,184,0.2); border-radius: 16px; padding: 10px; }
    .card img { width: 100%; aspect-ratio: 4/3; object-fit: cover; border-radius: 10px; margin-bottom: 8px; }
    .btn-sm { display: block; padding: 9px 12px; border-radius: 10px; font-size: 13px; font-weight: 700; text-decoration: none; background: #1b386b; color: #e2e8f0; border: 1px solid rgba(125,211,252,0.3); }
  </style>
</head>
<body>
  <div class="wrap">
    <span class="badge">SESI PRIVAT • ${session.token}</span>
    <h1>${eventTitle}</h1>
    <p class="sub">${eventSubtitle}</p>
    <div class="strip-box">
      <img src="./${previewSrc}" alt="Photo Strip ${session.token}" />
      <div class="actions">
        <a class="btn" href="./${session.stripFile}" download="${session.stripFile}">⬇️ Download Photo Strip (HD)</a>
        <a class="btn secondary" href="./${zipFilename}" download="${zipFilename}">📦 Download Semua (ZIP)</a>
      </div>
    </div>
    <h3 style="margin:0 0 12px; color:#bae6fd;">Foto Satuan (Resolusi Asli DSLR)</h3>
    <div class="grid">${photoCards}</div>
  </div>
</body>
</html>`;
}

async function uploadToCloudflareR2(session, settings) {
  const client = getR2Client(settings);
  const bucket = (settings.r2.bucketName || '').trim();
  const publicBase = normalizePublicBaseUrl(settings.r2.publicBaseUrl);
  if (!bucket || !publicBase) {
    throw new Error('Bucket Name atau Public Base URL Cloudflare R2 belum diisi.');
  }

  const prefix = `Session_${session.token}`;
  const sessionDir = path.join(SESSIONS_DIR, session.token);
  const zipFilename = `ChristmasPhotoBooth_${session.token}.zip`;
  const zipBuffer = await createZipBuffer(session, sessionDir);

  const uploads = [
    {
      key: `${prefix}/${session.stripFile}`,
      body: fs.readFileSync(path.join(sessionDir, 'output', session.stripFile)),
      contentType: 'image/jpeg',
      cacheControl: 'public, max-age=31536000, immutable'
    },
    ...(session.stripPreviewFile
      ? [
          {
            key: `${prefix}/${session.stripPreviewFile}`,
            body: fs.readFileSync(path.join(sessionDir, 'output', session.stripPreviewFile)),
            contentType: 'image/jpeg',
            cacheControl: 'public, max-age=31536000, immutable'
          }
        ]
      : []),
    ...session.photos.map((p) => ({
      key: `${prefix}/${p.filename}`,
      body: fs.readFileSync(path.join(sessionDir, 'raw', p.filename)),
      contentType: 'image/jpeg',
      cacheControl: 'public, max-age=31536000, immutable'
    })),
    {
      key: `${prefix}/${zipFilename}`,
      body: zipBuffer,
      contentType: 'application/zip',
      contentDisposition: `attachment; filename="${zipFilename}"`,
      cacheControl: 'public, max-age=31536000, immutable'
    },
    {
      key: `${prefix}/index.html`,
      body: Buffer.from(buildStaticR2GalleryHtml(session, settings), 'utf8'),
      contentType: 'text/html; charset=utf-8',
      cacheControl: 'public, max-age=300'
    }
  ];

  await Promise.all(
    uploads.map((item) =>
      client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: item.key,
          Body: item.body,
          ContentType: item.contentType,
          ...(item.contentDisposition ? { ContentDisposition: item.contentDisposition } : {}),
          ...(item.cacheControl ? { CacheControl: item.cacheControl } : {})
        })
      )
    )
  );

  return {
    shareUrl: `${publicBase}/${prefix}/index.html`
  };
}

async function distributeSession(session) {
  const settings = loadSettings();
  const localUrl = buildLocalShareUrl(session.token, settings);
  const mode = settings.distributionMode || 'local';

  let finalUrl = localUrl;
  let cloudFolderUrl = null;
  let cloudStatus = 'local_only';
  let cloudError = null;
  let effectiveMode = mode;

  if (mode === 'gdrive') {
    try {
      const res = await uploadToGoogleDrive(session, settings);
      finalUrl = res.shareUrl;
      cloudFolderUrl = res.shareUrl;
      cloudStatus = 'uploaded';
    } catch (err) {
      cloudStatus = settings.autoFallbackToLocal ? 'fallback_local' : 'failed';
      cloudError = err.message;
      if (settings.autoFallbackToLocal) {
        effectiveMode = 'local';
        finalUrl = localUrl;
      } else {
        throw err;
      }
    }
  } else if (mode === 'r2') {
    try {
      const res = await uploadToCloudflareR2(session, settings);
      finalUrl = res.shareUrl;
      cloudFolderUrl = res.shareUrl;
      cloudStatus = 'uploaded';
    } catch (err) {
      cloudStatus = settings.autoFallbackToLocal ? 'fallback_local' : 'failed';
      cloudError = err.message;
      if (settings.autoFallbackToLocal) {
        effectiveMode = 'local';
        finalUrl = localUrl;
      } else {
        throw err;
      }
    }
  }

  const { qrDataUrl } = await generateQrAssets(session.token, finalUrl);

  return {
    distributionMode: mode,
    effectiveMode,
    localUrl,
    shareUrl: finalUrl,
    cloudFolderUrl,
    cloudStatus,
    cloudError,
    qrDataUrl
  };
}

async function testCloudConnection(mode) {
  const settings = loadSettings();
  if (mode === 'gdrive') {
    const drive = getDriveClient(settings);
    const about = await drive.about.get({ fields: 'user(emailAddress,displayName)' });
    return {
      ok: true,
      mode: 'gdrive',
      detail: `Terhubung sebagai ${about.data.user?.emailAddress || 'Service Account'}`
    };
  }
  if (mode === 'r2') {
    const client = getR2Client(settings);
    const bucket = (settings.r2.bucketName || '').trim();
    if (!bucket) throw new Error('R2 Bucket Name kosong.');
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    return {
      ok: true,
      mode: 'r2',
      detail: `Bucket "${bucket}" dapat diakses.`
    };
  }
  return {
    ok: true,
    mode: 'local',
    detail: `Mode Lokal siap di ${buildLocalShareUrl('PB-TEST01', settings)}`
  };
}

module.exports = {
  buildLocalShareUrl,
  generateQrAssets,
  distributeSession,
  testCloudConnection,
  normalizePublicBaseUrl,
  buildStaticR2GalleryHtml
};
