// Generate the PWA icon suite from public/pwa-source.svg (a dark "J" mark on a
// white square). Deterministic and self-contained on `sharp` (already a
// devDependency) — the @vite-pwa/assets-generator "transparent" preset forces
// an alpha channel we do not want, so we render every variant here instead.
//
// Run from apps/web with `bun run icons:gen`, or from the repo root with
// `bun run --filter @j-os/web icons:gen`.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

const MASK_SAFE_ZONE = 0.8
const SOURCE_DENSITY = 512
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 }
const ICONS = [
  { size: 64, out: 'pwa-64x64.png' },
  { size: 192, out: 'pwa-192x192.png' },
  { size: 512, out: 'pwa-512x512.png' },
  { size: 180, out: 'apple-touch-icon-180x180.png' },
]
const MASKABLE = { size: 512, out: 'maskable-icon-512x512.png' }

const directory = path.dirname(fileURLToPath(import.meta.url))
const pub = path.join(directory, '..', 'public')
const source = path.join(pub, 'pwa-source.svg')

/**
 * @param {number} size
 * @param {string} out
 */
async function flat(size, out) {
  await sharp(source, { density: SOURCE_DENSITY })
    .resize(size, size, { fit: 'contain', background: WHITE })
    .flatten({ background: WHITE })
    .png()
    .toFile(path.join(pub, out))
}

// Maskable: glyph inside the 80% safe zone, white bleed to the edges.
/**
 * @param {number} size
 * @param {string} out
 */
async function maskable(size, out) {
  const inner = Math.round(size * MASK_SAFE_ZONE)
  const glyph = await sharp(source, { density: SOURCE_DENSITY })
    .resize(inner, inner, { fit: 'contain', background: WHITE })
    .flatten({ background: WHITE })
    .png()
    .toBuffer()
  await sharp({
    create: { width: size, height: size, channels: 3, background: WHITE },
  })
    .composite([{ input: glyph, gravity: 'centre' }])
    .png()
    .toFile(path.join(pub, out))
}

for (const { size, out } of ICONS) await flat(size, out)
await maskable(MASKABLE.size, MASKABLE.out)
process.stdout.write('PWA icons generated\n')
