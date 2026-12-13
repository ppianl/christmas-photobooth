const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { FRAMES_DIR, loadFramesConfig, ensureDir } = require('./config');

/**
 * Generates high-resolution (1200x3600) transparent PNG photo strip frames
 * with genuine transparent cutout holes so DSLR photos composite cleanly behind the PNG layer.
 */
function buildFrameSvg(frame, canvas) {
  const { width, height } = canvas;
  const slots = frame.slots;

  // Build SVG mask so photo slots become 100% transparent cutouts
  const slotMasks = slots
    .map(
      (s) => `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" rx="22" ry="22" fill="black" />`
    )
    .join('\n      ');

  const slotBorders = slots
    .map((s) => {
      if (frame.id === 'navy-gold') {
        return `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" rx="22" ry="22" fill="none" stroke="#FACC15" stroke-width="6" opacity="0.92" />
                <rect x="${s.x - 10}" y="${s.y - 10}" width="${s.width + 20}" height="${s.height + 20}" rx="28" ry="28" fill="none" stroke="#FEF08A" stroke-width="2" opacity="0.45" />`;
      }
      if (frame.id === 'winter-frost') {
        return `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" rx="22" ry="22" fill="none" stroke="#BAE6FD" stroke-width="6" opacity="0.95" />
                <rect x="${s.x - 10}" y="${s.y - 10}" width="${s.width + 20}" height="${s.height + 20}" rx="28" ry="28" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-dasharray="10 8" opacity="0.55" />`;
      }
      return `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" rx="22" ry="22" fill="none" stroke="#FCA5A5" stroke-width="6" opacity="0.92" />
              <rect x="${s.x - 10}" y="${s.y - 10}" width="${s.width + 20}" height="${s.height + 20}" rx="28" ry="28" fill="none" stroke="#FDE047" stroke-width="2.5" opacity="0.5" />`;
    })
    .join('\n  ');

  // Decorative stars & snowflakes
  const stars = [
    [130, 120, 12], [280, 95, 7], [920, 95, 7], [1070, 120, 12],
    [70, 620, 8], [1130, 650, 8], [65, 1580, 10], [1135, 1600, 10],
    [70, 2550, 8], [1130, 2520, 8], [140, 3440, 11], [1060, 3440, 11]
  ]
    .map(([cx, cy, r]) => {
      const color = frame.id === 'navy-gold' ? '#FDE047' : frame.id === 'winter-frost' ? '#E0F2FE' : '#FBBF24';
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" opacity="0.85" />
              <circle cx="${cx}" cy="${cy}" r="${r * 2.2}" fill="${color}" opacity="0.18" />`;
    })
    .join('\n  ');

  if (frame.id === 'navy-gold') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad1" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#071121" />
      <stop offset="50%" stop-color="#0D2142" />
      <stop offset="100%" stop-color="#081428" />
    </linearGradient>
    <linearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#D97706" />
      <stop offset="50%" stop-color="#FEF08A" />
      <stop offset="100%" stop-color="#CA8A04" />
    </linearGradient>
    <mask id="cutoutMask">
      <rect width="${width}" height="${height}" fill="white" />
      ${slotMasks}
    </mask>
  </defs>

  <g mask="url(#cutoutMask)">
    <rect width="${width}" height="${height}" fill="url(#bgGrad1)" />
    <rect x="34" y="34" width="${width - 68}" height="${height - 68}" rx="32" fill="none" stroke="url(#goldGrad)" stroke-width="5" opacity="0.85" />
    <rect x="52" y="52" width="${width - 104}" height="${height - 104}" rx="24" fill="none" stroke="#FACC15" stroke-width="1.5" opacity="0.45" />
    <!-- Top Header -->
    <polygon points="600,66 614,104 654,104 622,127 634,165 600,142 566,165 578,127 546,104 586,104" fill="url(#goldGrad)" />
    <text x="600" y="205" text-anchor="middle" font-family="Georgia, serif" font-size="44" font-weight="bold" letter-spacing="8" fill="#FEF08A">MERRY CHRISTMAS</text>
    <!-- Footer -->
    <line x1="210" y1="3060" x2="990" y2="3060" stroke="url(#goldGrad)" stroke-width="3" opacity="0.7" />
    <polygon points="600,3105 660,3210 540,3210" fill="#14532D" stroke="#FACC15" stroke-width="3" />
    <polygon points="600,3155 685,3275 515,3275" fill="#166534" stroke="#FACC15" stroke-width="3" />
    <rect x="586" y="3275" width="28" height="32" fill="#92400E" />
    <text x="600" y="3375" text-anchor="middle" font-family="Georgia, serif" font-size="52" font-weight="bold" letter-spacing="6" fill="url(#goldGrad)">SILENT NIGHT</text>
    <text x="600" y="3435" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" letter-spacing="10" fill="#CBD5E1">CHRISTMAS CELEBRATION • 2026</text>
    ${stars}
  </g>
  ${slotBorders}
</svg>`;
  }

  if (frame.id === 'winter-frost') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad2" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#0B1E3D" />
      <stop offset="50%" stop-color="#143261" />
      <stop offset="100%" stop-color="#0A1830" />
    </linearGradient>
    <linearGradient id="iceGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7DD3FC" />
      <stop offset="50%" stop-color="#FFFFFF" />
      <stop offset="100%" stop-color="#38BDF8" />
    </linearGradient>
    <mask id="cutoutMask2">
      <rect width="${width}" height="${height}" fill="white" />
      ${slotMasks}
    </mask>
  </defs>

  <g mask="url(#cutoutMask2)">
    <rect width="${width}" height="${height}" fill="url(#bgGrad2)" />
    <rect x="30" y="30" width="${width - 60}" height="${height - 60}" rx="36" fill="none" stroke="url(#iceGrad)" stroke-width="6" opacity="0.85" />
    <!-- Top Snowflake Emblem -->
    <g stroke="#E0F2FE" stroke-width="5" stroke-linecap="round">
      <line x1="600" y1="70" x2="600" y2="146" />
      <line x1="562" y1="108" x2="638" y2="108" />
      <line x1="573" y1="81" x2="627" y2="135" />
      <line x1="627" y1="81" x2="573" y2="135" />
    </g>
    <text x="600" y="198" text-anchor="middle" font-family="Arial, sans-serif" font-size="40" font-weight="bold" letter-spacing="10" fill="#E0F2FE">WINTER WONDERLAND</text>
    <!-- Bottom Frost Design -->
    <g stroke="#BAE6FD" stroke-width="6" stroke-linecap="round" opacity="0.85">
      <line x1="600" y1="3080" x2="600" y2="3220" />
      <line x1="530" y1="3150" x2="670" y2="3150" />
      <line x1="550" y1="3100" x2="650" y2="3200" />
      <line x1="650" y1="3100" x2="550" y2="3200" />
    </g>
    <text x="600" y="3310" text-anchor="middle" font-family="Georgia, serif" font-size="58" font-weight="bold" letter-spacing="5" fill="#FFFFFF">Winter Wishes</text>
    <text x="600" y="3375" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" letter-spacing="9" fill="#7DD3FC">WARM MOMENTS • NATAL 2026</text>
    <circle cx="220" cy="3160" r="14" fill="#FFFFFF" opacity="0.5" />
    <circle cx="980" cy="3160" r="14" fill="#FFFFFF" opacity="0.5" />
    <circle cx="320" cy="3230" r="8" fill="#BAE6FD" opacity="0.6" />
    <circle cx="880" cy="3230" r="8" fill="#BAE6FD" opacity="0.6" />
    ${stars}
  </g>
  ${slotBorders}
</svg>`;
  }

  // Frame 3: Midnight Holly & Lights
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad3" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#09152B" />
      <stop offset="55%" stop-color="#112447" />
      <stop offset="100%" stop-color="#1B102B" />
    </linearGradient>
    <mask id="cutoutMask3">
      <rect width="${width}" height="${height}" fill="white" />
      ${slotMasks}
    </mask>
  </defs>

  <g mask="url(#cutoutMask3)">
    <rect width="${width}" height="${height}" fill="url(#bgGrad3)" />
    <rect x="36" y="36" width="${width - 72}" height="${height - 72}" rx="30" fill="none" stroke="#EF4444" stroke-width="6" opacity="0.85" />
    <rect x="52" y="52" width="${width - 104}" height="${height - 104}" rx="22" fill="none" stroke="#FACC15" stroke-width="2" opacity="0.6" />
    <!-- Fairy lights garland -->
    <path d="M 80 75 Q 340 135 600 75 T 1120 75" fill="none" stroke="#94A3B8" stroke-width="3" />
    <circle cx="200" cy="100" r="11" fill="#EF4444" />
    <circle cx="400" cy="100" r="11" fill="#FACC15" />
    <circle cx="600" cy="75" r="12" fill="#22C55E" />
    <circle cx="800" cy="100" r="11" fill="#38BDF8" />
    <circle cx="1000" cy="100" r="11" fill="#EF4444" />
    <text x="600" y="198" text-anchor="middle" font-family="Georgia, serif" font-size="44" font-weight="bold" letter-spacing="7" fill="#FCA5A5">JOY TO THE WORLD</text>
    <!-- Bottom Holly & Ornament -->
    <circle cx="600" cy="3165" r="78" fill="#DC2626" stroke="#FDE047" stroke-width="5" />
    <rect x="582" y="3072" width="36" height="22" rx="4" fill="#FACC15" />
    <path d="M 555 3165 Q 600 3120 645 3165" fill="none" stroke="#FECACA" stroke-width="5" opacity="0.65" />
    <text x="600" y="3325" text-anchor="middle" font-family="Georgia, serif" font-size="56" font-weight="bold" letter-spacing="4" fill="#FEF08A">Holly &amp; Joy</text>
    <text x="600" y="3390" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" letter-spacing="8" fill="#FCA5A5">CHRISTMAS PHOTO BOOTH • 2026</text>
    ${stars}
  </g>
  ${slotBorders}
</svg>`;
}

async function ensureFramesGenerated(force = false) {
  ensureDir(FRAMES_DIR);
  const config = loadFramesConfig();
  const generated = [];

  for (const frame of config.frames) {
    const outPath = path.join(FRAMES_DIR, frame.file);
    if (!force && fs.existsSync(outPath)) {
      generated.push(outPath);
      continue;
    }
    const svg = buildFrameSvg(frame, config.canvas);
    await sharp(Buffer.from(svg))
      .png({ compressionLevel: 9 })
      .toFile(outPath);
    generated.push(outPath);
    console.log(`[Frames] Generated ${frame.file}`);
  }
  return generated;
}

if (require.main === module) {
  ensureFramesGenerated(true)
    .then((files) => {
      console.log('Successfully generated frames:', files);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Frame generation failed:', err);
      process.exit(1);
    });
}

module.exports = { ensureFramesGenerated };
