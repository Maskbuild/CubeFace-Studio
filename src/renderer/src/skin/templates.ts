import { cuboids, scaleRect, type FaceName, type Variant } from './layout'
import { createImg, fillRect, type Img, type RGBA } from './pixels'
import { mirrorTexel } from './mirror'

const FACE_PALETTE: Record<FaceName, { border: RGBA; fill: RGBA }> = {
  top: { border: [180, 215, 235, 255], fill: [226, 243, 252, 255] },
  bottom: { border: [52, 60, 72, 255], fill: [82, 92, 108, 255] },
  right: { border: [76, 214, 114, 255], fill: [134, 242, 162, 255] },
  front: { border: [76, 170, 224, 255], fill: [129, 204, 245, 255] },
  left: { border: [229, 110, 110, 255], fill: [247, 157, 157, 255] },
  back: { border: [237, 217, 107, 255], fill: [250, 240, 165, 255] }
}

/** Blockbench-style colour-coded mannequin template (Wide & Slim). */
export function colorMannequin(res: number, variant: Variant): Img {
  const img = createImg(res, res)
  const k = res / 64
  for (const c of cuboids(variant)) {
    if (c.kind !== 'base') continue
    for (const f of c.faces) {
      const r = scaleRect(f.rect, res)
      const pal = FACE_PALETTE[f.name]
      fillRect(img, r, pal.border, 1)
      if (r.w > 2 * k && r.h > 2 * k) {
        fillRect(img, { x: r.x + k, y: r.y + k, w: r.w - 2 * k, h: r.h - 2 * k }, pal.fill, 1)
      }
    }
  }
  // White eyes on head front
  const eye: RGBA = [255, 255, 255, 255]
  fillRect(img, { x: 9 * k, y: 12 * k, w: k, h: k }, eye, 1)
  fillRect(img, { x: 14 * k, y: 12 * k, w: k, h: k }, eye, 1)
  return img
}

/** Neutral grey mannequin template (Wide & Slim). */
export function mannequin(res: number, variant: Variant): Img {
  const img = createImg(res, res)
  const k = res / 64
  const fill: RGBA = [196, 200, 207, 255]
  const border: RGBA = [169, 174, 184, 255]
  const eye: RGBA = [46, 50, 60, 255]
  for (const c of cuboids(variant)) {
    if (c.kind !== 'base') continue
    for (const f of c.faces) {
      const r = scaleRect(f.rect, res)
      fillRect(img, r, border, 1)
      if (r.w > 2 * k && r.h > 2 * k) {
        fillRect(img, { x: r.x + k, y: r.y + k, w: r.w - 2 * k, h: r.h - 2 * k }, fill, 1)
      }
    }
  }
  fillRect(img, { x: 9 * k, y: 12 * k, w: k, h: k }, eye, 1)
  fillRect(img, { x: 14 * k, y: 12 * k, w: k, h: k }, eye, 1)
  return img
}

/**
 * Convert a legacy 64x32 skin to 64x64: the left arm/leg (absent in the old format) are the
 * mirrored right arm/leg, exactly as the game does when it loads an old skin.
 */
export function upgradeLegacy(src: Img): Img {
  const res = src.w
  const out = createImg(res, res)
  out.data.set(src.data)
  for (const c of cuboids('wide')) {
    if (c.kind !== 'base' || (c.part !== 'rightArm' && c.part !== 'rightLeg')) continue
    for (const f of c.faces) {
      const r = scaleRect(f.rect, res)
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++) {
          const m = mirrorTexel('wide', res, x, y)!
          const s = (y * res + x) * 4
          out.data.set(src.data.subarray(s, s + 4), (m[1] * res + m[0]) * 4)
        }
    }
  }
  return out
}

/** Slim skins leave the last 2 columns of the right arm's back face unused (x 54-55, y 20-31). */
export function detectVariant(img: Img): Variant {
  const k = img.w / 64
  for (let y = 20 * k; y < 32 * k; y++)
    for (let x = 54 * k; x < 56 * k; x++) if (img.data[(y * img.w + x) * 4 + 3] > 0) return 'wide'
  return 'slim'
}
