const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { FRAMES_DIR, SESSIONS_DIR, loadFramesConfig, ensureDir } = require('./config');

/**
 * Composites 3 client photos BEHIND the high-res transparent PNG frame overlay,
 * producing strip_<TOKEN>.jpg and strip_<TOKEN>_preview.jpg.
 */
async function compositeSessionStrip(session, frameId) {
  const framesConfig = loadFramesConfig();
  const frame = framesConfig.frames.find((f) => f.id === frameId);
  if (!frame) {
    throw new Error(`Frame "${frameId}" tidak ditemukan di config/frames.json`);
  }

  const frameOverlayPath = path.join(FRAMES_DIR, frame.file);
  if (!fs.existsSync(frameOverlayPath)) {
    throw new Error(`File PNG frame tidak ditemukan: ${frame.file}`);
  }

  if (!session.photos || session.photos.length < frame.slots.length) {
    throw new Error(`Jumlah foto (${session.photos?.length || 0}) kurang dari slot frame (${frame.slots.length})`);
  }

  const sessionDir = path.join(SESSIONS_DIR, session.token);
  const rawDir = path.join(sessionDir, 'raw');
  const outputDir = path.join(sessionDir, 'output');
  ensureDir(outputDir);

  const { width, height, background } = framesConfig.canvas;

  // Prepare resized/cropped photo layers for each slot
  const photoComposites = [];
  for (let i = 0; i < frame.slots.length; i++) {
    const slot = frame.slots[i];
    const photo = session.photos[i];
    const photoPath = path.join(rawDir, photo.filename);

    if (!fs.existsSync(photoPath)) {
      throw new Error(`Foto tidak ditemukan: ${photoPath}`);
    }

    const resizedPhotoBuffer = await sharp(photoPath)
      .rotate()
      .resize(slot.width, slot.height, {
        fit: 'cover',
        position: 'attention'
      })
      .toBuffer();

    photoComposites.push({
      input: resizedPhotoBuffer,
      left: slot.x,
      top: slot.y
    });
  }

  // Ensure frame overlay matches canvas dimensions even if user swaps in custom Canva PNG
  const frameOverlayBuffer = await sharp(frameOverlayPath)
    .resize(width, height, { fit: 'fill' })
    .toBuffer();

  // Put the transparent PNG frame on TOP of the 3 photos
  photoComposites.push({
    input: frameOverlayBuffer,
    left: 0,
    top: 0
  });

  const stripFilename = `strip_${session.token}.jpg`;
  const stripPreviewFilename = `strip_${session.token}_preview.jpg`;
  const stripOutPath = path.join(outputDir, stripFilename);
  const stripPreviewPath = path.join(outputDir, stripPreviewFilename);

  const baseCanvas = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: background || '#0A1628'
    }
  });

  await baseCanvas
    .composite(photoComposites)
    .jpeg({ quality: 93, mozjpeg: true })
    .toFile(stripOutPath);

  await sharp(stripOutPath)
    .resize({ width: 700, withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toFile(stripPreviewPath);

  return {
    frame,
    stripFilename,
    stripPreviewFilename,
    stripOutPath,
    stripPreviewPath
  };
}

module.exports = { compositeSessionStrip };
