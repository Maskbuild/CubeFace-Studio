import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SkinDoc } from '../../skin/doc'
import { allFrames, eyePartRect, FACE_RESOLUTIONS, type EyePartKey, type FaceFrame } from '../../skin/figura'
import type { Rect } from '../../skin/layout'
import { useEditor } from '../../store/editor'
import { confirmBox, Modal, promptBox } from '../common/dialogs'
import { Icon } from '../common/Icon'
import { ContextMenu, type MenuItem } from '../common/ContextMenu'
import { frameLabel } from './frameLabel'
import { FacePainter } from './FacePainter'
import { FaceSetWindow } from './FaceSetWindow'

type Key = EyePartKey | 'mouth'
const KEYS: Key[] = ['eyeR', 'eyeL', 'pupilR', 'pupilL', 'eyelidR', 'eyelidL', 'eyebrowR', 'eyebrowL', 'mouth']
const COLORS: Record<Key, string> = {
  eyeR: '#3fa9f5',
  eyeL: '#7c5cff',
  pupilR: '#06b6d4',
  pupilL: '#38bdf8',
  eyebrowR: '#f59e0b',
  eyebrowL: '#fbbf24',
  eyelidR: '#ec4899',
  eyelidL: '#fb7185',
  mouth: '#ff6b8a'
}
const PART_LABEL: Record<Key, string> = {
  eyeR: 'ตาขวา',
  eyeL: 'ตาซ้าย',
  pupilR: 'ดวงตาขวา',
  pupilL: 'ดวงตาซ้าย',
  eyebrowR: 'คิ้วขวา',
  eyebrowL: 'คิ้วซ้าย',
  eyelidR: 'ขนตา/เปลือกตาขวา',
  eyelidL: 'ขนตา/เปลือกตาซ้าย',
  mouth: 'ปาก'
}
const snap4 = (v: number) => Math.round(v * 4) / 4

/**
 * Head-front view where the eye and mouth boxes are dragged into place (corner square resizes).
 * Always fits the full face cleanly without zooming.
 */
function FaceBoxes({
  doc,
  big,
  keys = KEYS,
  eyesOnly = false,
  selected,
  onSelect
}: {
  doc: SkinDoc
  big?: boolean
  keys?: Key[]
  eyesOnly?: boolean
  selected?: Key
  onSelect?: (k: Key) => void
}) {
  const tick = useEditor((s) => s.tick)
  const ref = useRef<HTMLCanvasElement>(null)
  const view = useRef({ scale: 1, ox: 0, oy: 0 })
  const cam = useRef({ zoom: 1, px: 0, py: 0 })
  const [zoomUi, setZoomUi] = useState(1)
  const n = doc.faceSize()
  const rectOf = (k: Key): Rect => (k === 'mouth' ? doc.figura.mouth : eyePartRect(doc.figura, k, n))

  useEffect(() => {
    const c = ref.current!
    const dpr = window.devicePixelRatio
    const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr)
    if (c.width !== W || c.height !== H) (c.width = W), (c.height = H)
    const v = view.current
    const z = big ? cam.current.zoom : 1
    const px = big ? cam.current.px : 0
    const py = big ? cam.current.py : 0
    v.scale = ((Math.min(W, H) * 0.92) / n) * z
    v.ox = (W - n * v.scale) / 2 + px * dpr
    v.oy = (H - n * v.scale) / 2 + py * dpr
    const ctx = c.getContext('2d')!
    const face = doc.faceImage()
    const tmp = document.createElement('canvas')
    tmp.width = tmp.height = n
    tmp.getContext('2d')!.putImageData(new ImageData(face.data, n, n), 0, 0)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, W, H)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(tmp, v.ox, v.oy, n * v.scale, n * v.scale)
    if (v.scale >= 6) {
      ctx.strokeStyle = 'rgba(0,0,0,.18)'
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let i = 0; i <= n; i++) {
        const p = Math.round(v.ox + i * v.scale) + 0.5, q = Math.round(v.oy + i * v.scale) + 0.5
        ctx.moveTo(p, v.oy), ctx.lineTo(p, v.oy + n * v.scale)
        ctx.moveTo(v.ox, q), ctx.lineTo(v.ox + n * v.scale, q)
      }
      ctx.stroke()
    }
    const hs = 8 * dpr
    if (eyesOnly) {
      // Mask everything outside the eye regions (eyes, pupils, eyebrows, eyelids) so only the eyes show clearly
      ctx.save()
      ctx.fillStyle = 'rgba(18, 20, 26, 0.82)'
      ctx.beginPath()
      ctx.rect(v.ox, v.oy, n * v.scale, n * v.scale)
      for (const ek of keys) {
        const er = rectOf(ek)
        ctx.rect(v.ox + er.x * v.scale, v.oy + er.y * v.scale, er.w * v.scale, er.h * v.scale)
      }
      ctx.fill('evenodd')
      ctx.restore()
    }
    for (const key of keys) {
      const r = rectOf(key)
      const isSel = selected === key
      ctx.strokeStyle = COLORS[key]
      ctx.lineWidth = (isSel ? 3 : 2) * dpr
      ctx.strokeRect(v.ox + r.x * v.scale, v.oy + r.y * v.scale, r.w * v.scale, r.h * v.scale)
      ctx.fillStyle = COLORS[key]
      ctx.fillRect(v.ox + (r.x + r.w) * v.scale - hs, v.oy + (r.y + r.h) * v.scale - hs, hs, hs)
    }
  })

  useEffect(() => {
    const c = ref.current!
    const dpr = () => window.devicePixelRatio
    let drag: { key: Key; mode: 'move' | 'size'; start: [number, number]; orig: Rect } | null = null
    let pan: { startX: number; startY: number; origPx: number; origPy: number } | null = null
    const at = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = c.getBoundingClientRect()
      return [(e.clientX - r.left) * dpr(), (e.clientY - r.top) * dpr()]
    }
    const tex = (p: [number, number]): [number, number] => [(p[0] - view.current.ox) / view.current.scale, (p[1] - view.current.oy) / view.current.scale]
    const hitTest = (x: number, y: number): { key: Key; mode: 'move' | 'size'; rect: Rect } | null => {
      const hs = (8 * dpr()) / view.current.scale + 0.25
      for (const key of [...keys].reverse()) {
        const r = rectOf(key)
        if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) continue
        const corner = x >= r.x + r.w - hs && y >= r.y + r.h - hs
        return { key, mode: corner ? 'size' : 'move', rect: r }
      }
      return null
    }
    const down = (e: PointerEvent) => {
      if (big && (e.button === 1 || e.button === 2 || (e.button === 0 && e.altKey))) {
        e.preventDefault()
        c.setPointerCapture(e.pointerId)
        pan = { startX: e.clientX, startY: e.clientY, origPx: cam.current.px, origPy: cam.current.py }
        c.style.cursor = 'grabbing'
        return
      }
      if (e.button !== 0) return
      const [x, y] = tex(at(e))
      const hit = hitTest(x, y)
      if (!hit) {
        if (big) {
          c.setPointerCapture(e.pointerId)
          pan = { startX: e.clientX, startY: e.clientY, origPx: cam.current.px, origPy: cam.current.py }
          c.style.cursor = 'grabbing'
        }
        return
      }
      c.setPointerCapture(e.pointerId)
      onSelect?.(hit.key)
      drag = { key: hit.key, mode: hit.mode, start: [x, y], orig: { ...hit.rect } }
      c.style.cursor = hit.mode === 'size' ? 'nwse-resize' : 'grabbing'
    }
    const move = (e: PointerEvent) => {
      if (pan) {
        cam.current.px = pan.origPx + (e.clientX - pan.startX)
        cam.current.py = pan.origPy + (e.clientY - pan.startY)
        setZoomUi((z) => z + 1e-6)
        return
      }
      const [x, y] = tex(at(e))
      if (!drag) {
        const hit = hitTest(x, y)
        c.style.cursor = !hit ? 'default' : hit.mode === 'size' ? 'nwse-resize' : 'grab'
        return
      }
      const dx = snap4(x - drag.start[0]), dy = snap4(y - drag.start[1])
      const o = drag.orig
      const r =
        drag.mode === 'move'
          ? { ...o, x: snap4(Math.max(0, Math.min(n - o.w, o.x + dx))), y: snap4(Math.max(0, Math.min(n - o.h, o.y + dy))) }
          : { ...o, w: snap4(Math.max(0.25, Math.min(n - o.x, o.w + dx))), h: snap4(Math.max(0.25, Math.min(n - o.y, o.h + dy))) }
      const cur = rectOf(drag.key)
      if (r.x !== cur.x || r.y !== cur.y || r.w !== cur.w || r.h !== cur.h) doc.updateFigura({ [drag.key]: r })
    }
    const up = (e: PointerEvent) => {
      if ((drag || pan) && c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId)
      drag = null
      pan = null
      c.style.cursor = 'default'
    }
    const onWheel = (e: WheelEvent) => {
      if (!big) return
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18
      const prevZ = cam.current.zoom
      const nextZ = Math.max(1, Math.min(8, prevZ * factor))
      if (nextZ === prevZ) return
      const rect = c.getBoundingClientRect()
      const cx = e.clientX - rect.left - rect.width / 2
      const cy = e.clientY - rect.top - rect.height / 2
      const ratio = nextZ / prevZ
      cam.current.px = cx - (cx - cam.current.px) * ratio
      cam.current.py = cy - (cy - cam.current.py) * ratio
      cam.current.zoom = nextZ
      if (nextZ === 1) {
        cam.current.px = 0
        cam.current.py = 0
      }
      setZoomUi(nextZ)
    }
    const noCtx = (e: MouseEvent) => { if (big) e.preventDefault() }
    c.addEventListener('pointerdown', down)
    c.addEventListener('pointermove', move)
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    c.addEventListener('wheel', onWheel, { passive: false })
    c.addEventListener('contextmenu', noCtx)
    return () => {
      c.removeEventListener('pointerdown', down)
      c.removeEventListener('pointermove', move)
      c.removeEventListener('pointerup', up)
      c.removeEventListener('pointercancel', up)
      c.removeEventListener('wheel', onWheel)
      c.removeEventListener('contextmenu', noCtx)
    }
  }, [doc, n, keys, big])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
      {big && (
        <div className="row" style={{ gap: 8, width: '100%', fontSize: 11 }}>
          <span className="muted">ซูม: {Math.round(zoomUi * 100)}%</span>
          <input
            type="range"
            className="grow"
            min={1}
            max={8}
            step={0.1}
            value={zoomUi}
            onChange={(e) => {
              const z = Number(e.target.value)
              cam.current.zoom = z
              if (z === 1) (cam.current.px = 0), (cam.current.py = 0)
              setZoomUi(z)
            }}
          />
          <button
            className="btn sm-btn"
            onClick={() => {
              cam.current = { zoom: 1, px: 0, py: 0 }
              setZoomUi(1)
            }}
          >
            รีเซ็ตซูม
          </button>
        </div>
      )}
      <canvas ref={ref} data-tick={tick} data-zoom={zoomUi} className={'face-rects checker' + (big ? ' big' : '')} />
    </div>
  )
}

function Legend({ keys = KEYS }: { keys?: Key[] }) {
  return (
    <div className="row" style={{ gap: 10, fontSize: 12, flexWrap: 'wrap' }}>
      {keys.map((key) => (
        <span key={key} className="row" style={{ gap: 4 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: COLORS[key] }} />
          {PART_LABEL[key]}
        </span>
      ))}
    </div>
  )
}

type EyeGroupFilter = 'all' | 'eye' | 'pupil' | 'eyebrow' | 'eyelid'
const EYE_GROUPS: { id: EyeGroupFilter; label: string; keys: EyePartKey[] }[] = [
  { id: 'all', label: 'ทั้งหมด', keys: ['eyeR', 'eyeL', 'pupilR', 'pupilL', 'eyelidR', 'eyelidL', 'eyebrowR', 'eyebrowL'] },
  { id: 'eye', label: 'ตา', keys: ['eyeR', 'eyeL'] },
  { id: 'pupil', label: 'ดวงตา', keys: ['pupilR', 'pupilL'] },
  { id: 'eyebrow', label: 'คิ้ว', keys: ['eyebrowR', 'eyebrowL'] },
  { id: 'eyelid', label: 'ขนตา', keys: ['eyelidR', 'eyelidL'] }
]

/** Eye-only region selector + fine sub-pixel controls + glowing eyes toggle for the Eyes tab. */
export function EyeRegionSection({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  const [paintingGlow, setPaintingGlow] = useState(false)
  const [big, setBig] = useState(false)
  const [filter, setFilter] = useState<EyeGroupFilter>('all')
  const [sel, setSel] = useState<EyePartKey>('pupilR')
  const n = doc.faceSize()
  const activeKeys = EYE_GROUPS.find((g) => g.id === filter)!.keys
  const activeSel: EyePartKey = activeKeys.includes(sel) ? sel : activeKeys[0]
  const cur = eyePartRect(doc.figura, activeSel, n)
  const setCur = (patch: Partial<Rect>) => doc.updateFigura({ [activeSel]: { ...cur, ...patch } })

  return (
    <div className="section">
      <div className="section-head">
        <span className="label">กำหนดส่วนของตา</span>
        <button className="btn sm-btn" onClick={() => setBig(true)}><Icon name="zoom" size={13} />{t('figura.enlarge')}</button>
      </div>
      <div className="seg" style={{ width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}>
        {EYE_GROUPS.map((g) => (
          <button
            key={g.id}
            style={{ flex: 1, minWidth: 0, padding: '0 4px', fontSize: 11 }}
            className={filter === g.id ? 'on' : ''}
            onClick={() => {
              setFilter(g.id)
              setSel(g.keys[0])
            }}
          >
            {g.label}
          </button>
        ))}
      </div>
      {!big && <FaceBoxes doc={doc} keys={activeKeys} eyesOnly selected={activeSel} onSelect={(k) => k !== 'mouth' && setSel(k)} />}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {activeKeys.map((k) => (
          <button
            key={k}
            className={'btn sm-btn' + (activeSel === k ? ' primary' : '')}
            style={{ height: 22, padding: '0 7px', fontSize: 11, gap: 4 }}
            onClick={() => setSel(k)}
          >
            <span style={{ width: 8, height: 8, borderRadius: 2, background: COLORS[k], display: 'inline-block' }} />
            {PART_LABEL[k]}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 6, fontSize: 11 }}>
        {(['x', 'y', 'w', 'h'] as const).map((axis) => (
          <label key={axis} className="row" style={{ gap: 4, minWidth: 0 }}>
            <span className="muted" style={{ width: 12, flex: 'none', textTransform: 'uppercase' }}>{axis}</span>
            <input
              type="range"
              style={{ flex: 1, minWidth: 0 }}
              min={axis === 'w' || axis === 'h' ? 0.25 : 0}
              max={n}
              step={0.25}
              value={cur[axis]}
              onChange={(e) => setCur({ [axis]: Number(e.target.value) })}
            />
            <span style={{ width: 30, flex: 'none', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{cur[axis].toFixed(2)}</span>
          </label>
        ))}
      </div>
      <label className="row" style={{ fontSize: 12 }} title={t('glow.eyesHint')}>
        <input type="checkbox" checked={!!doc.figura.glowEyes} onChange={(e) => doc.updateFigura({ glowEyes: e.target.checked })} />
        <Icon name="sun" size={13} />
        {t('glow.eyes')}
      </label>
      {doc.figura.glowEyes && (
        <div className="row" style={{ gap: 6 }}>
          <button className="btn sm-btn grow" title={t('glow.spotsHint')} onClick={() => setPaintingGlow(true)}>
            <Icon name="brush" size={13} />
            {t('glow.spots')}
          </button>
          {doc.faces.glowMask && (
            <button className="btn sm-btn" title={t('glow.spotsResetHint')} onClick={() => doc.removeFace('glowMask')}>{t('glow.spotsReset')}</button>
          )}
        </div>
      )}
      {paintingGlow && <FacePainter doc={doc} frame={doc.ensureGlowMask()} onClose={() => setPaintingGlow(false)} />}
      {big && (
        <Modal title="กำหนดส่วนของตา (ขยาย)" onClose={() => setBig(false)} footer={<button className="btn primary" onClick={() => setBig(false)}>{t('common.close')}</button>}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="seg" style={{ width: '100%' }}>
              {EYE_GROUPS.map((g) => (
                <button
                  key={g.id}
                  style={{ flex: 1, minWidth: 0, padding: '0 6px', fontSize: 12 }}
                  className={filter === g.id ? 'on' : ''}
                  onClick={() => {
                    setFilter(g.id)
                    setSel(g.keys[0])
                  }}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <FaceBoxes doc={doc} big keys={activeKeys} eyesOnly selected={activeSel} onSelect={(k) => k !== 'mouth' && setSel(k)} />
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {activeKeys.map((k) => (
                <button
                  key={k}
                  className={'btn sm-btn' + (activeSel === k ? ' primary' : '')}
                  style={{ height: 24, padding: '0 8px', fontSize: 11, gap: 4 }}
                  onClick={() => setSel(k)}
                >
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: COLORS[k], display: 'inline-block' }} />
                  {PART_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

export function FacePanel({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  useEditor((s) => s.tick)
  const [big, setBig] = useState(false)
  const [painting, setPainting] = useState<FaceFrame | null>(null)
  const [sets, setSets] = useState(false)
  const has = (f: FaceFrame) => !!doc.faces[f]
  const frames = allFrames(doc.figura)
  const any = frames.some(has)
  const custom = (f: FaceFrame) => doc.figura.customExpr.find((c) => 'x_' + c.id === f)

  const generateAll = async () => {
    if (any && !(await confirmBox(t('figura.overwrite'), t('common.ok'), t('common.cancel')))) return
    doc.generateFaces()
  }
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const open = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  /** Everything you can do with a drawn frame, in one menu instead of a row of buttons. */
  const frameMenu = (e: React.MouseEvent, f: FaceFrame) => {
    const c = custom(f)
    open(e, [
      { label: t('figura.paintWindow'), icon: 'edit', onClick: () => setPainting(f) },
      ...(!c ? [{ label: f === 'base' ? t('figura.restartFromFace') : t('figura.regenerate'), icon: 'sparkle', onClick: () => doc.generateFaces([f]) }] : []),
      ...(f !== 'base' ? [{ label: t('figura.restartFromFace'), icon: 'copy', onClick: () => doc.createBlankFace(f, true) }] : []),
      ...(c
        ? [
            {
              label: t('common.rename'),
              icon: 'edit',
              onClick: async () => {
                const name = (await promptBox(t('figura.customName'), c.name, t('common.ok'), t('common.cancel')))?.trim()
                if (name) doc.updateCustomExpr(c.id, { name })
              }
            },
            { label: t('figura.coversEyes'), icon: c.coversEyes ? 'check' : undefined, onClick: () => doc.updateCustomExpr(c.id, { coversEyes: !c.coversEyes }) }
          ]
        : []),
      'sep',
      { label: t('figura.clearFrame'), icon: 'eraser', onClick: () => doc.clearFace(f) },
      { label: t('common.delete'), icon: 'trash', danger: true, onClick: () => (c ? doc.removeCustomExpr(c.id) : doc.removeFace(f)) }
    ])
  }
  /** Ways to start a frame that isn't drawn yet. */
  const newMenu = (e: React.MouseEvent, f: FaceFrame) =>
    open(e, [
      ...(f !== 'base' ? [{ label: t('figura.drawOwn'), icon: 'brush', onClick: () => doc.createBlankFace(f) }] : []),
      { label: t('figura.fromFace'), icon: 'copy', onClick: () => doc.createBlankFace(f, true) },
      ...(!custom(f) && f !== 'base' ? [{ label: t('figura.auto'), icon: 'sparkle', onClick: () => doc.generateFaces([f]) }] : [])
    ])
  const addCustom = async () => {
    const name = (await promptBox(t('figura.customName'), '', t('common.create'), t('common.cancel')))?.trim()
    if (name) doc.addCustomExpr(name)
  }

  return (
    <div className="face-panel">
      <div className="section">
        <div className="section-head">
          <span className="label">{t('figura.face')}</span>
          <button className="btn sm-btn" onClick={() => setBig(true)}><Icon name="zoom" size={13} />{t('figura.enlarge')}</button>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>{t('figura.faceHelp')}</span>
        <label className="row" style={{ fontSize: 12, gap: 6 }} title={t('figura.faceResHint')}>
          <span className="muted">{t('figura.faceRes')}</span>
          <select className="input sm" value={doc.figura.faceRes ?? ''} onChange={(e) => doc.setFaceRes(e.target.value ? Number(e.target.value) : undefined)}>
            <option value="">{t('figura.faceResSkin', { r: doc.res, n: doc.res / 8 })}</option>
            {FACE_RESOLUTIONS.map((r) => <option key={r} value={r}>{t('figura.faceResOpt', { r, n: r / 8 })}</option>)}
          </select>
        </label>
        {!big && <FaceBoxes doc={doc} keys={['mouth']} />}
        <Legend keys={['mouth']} />
        <div className="row" style={{ gap: 6 }}>
          <button className="btn primary grow" onClick={generateAll}><Icon name="sparkle" />{t('figura.generate')}</button>
          <button className="btn" onClick={() => setSets(true)} title={t('faceSets.hint')}><Icon name="smile" />{t('faceSets.open')}</button>
        </div>
      </div>
      <div className="section" style={{ borderBottom: 0 }}>
        <span className="muted" style={{ fontSize: 12 }}>{t('figura.paintHint')}</span>
        <div className="hair-list">
          {frames.map((f) =>
            has(f) ? (
              <div
                key={f}
                className={'layer frame-row' + (doc.faceFrame === f ? ' on' : '')}
                onClick={() => doc.selectFace(doc.faceFrame === f ? null : f)}
                onDoubleClick={() => setPainting(f)}
                onContextMenu={(e) => frameMenu(e, f)}
              >
                <Icon name="brush" size={13} />
                <span className="lname">{frameLabel(t, doc.figura, f)}</span>
                <button className="icon-btn sm" title={t('figura.paintWindow')} onClick={(e) => (e.stopPropagation(), setPainting(f))}><Icon name="edit" size={13} /></button>
                <button className="icon-btn sm" title={t('figura.more')} onClick={(e) => frameMenu(e, f)}><Icon name="more" size={13} /></button>
              </div>
            ) : (
              <div key={f} className="layer frame-row missing-frame" onClick={(e) => newMenu(e, f)}>
                <Icon name="plus" size={13} />
                <span className="lname muted">{frameLabel(t, doc.figura, f)}</span>
                <button className="icon-btn sm" title={t('figura.create')} onClick={(e) => newMenu(e, f)}><Icon name="more" size={13} /></button>
              </div>
            )
          )}
        </div>
        <button className="btn" onClick={addCustom}><Icon name="plus" />{t('figura.addCustom')}</button>
      </div>
      {painting && <FacePainter doc={doc} frame={painting} onClose={() => setPainting(null)} />}
      {sets && <FaceSetWindow doc={doc} onClose={() => setSets(false)} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {big && (
        <Modal title={t('figura.face')} onClose={() => setBig(false)} footer={<button className="btn primary" onClick={() => setBig(false)}>{t('common.close')}</button>}>
          <span className="muted" style={{ fontSize: 12 }}>{t('figura.faceHelp')} {t('figura.zoomHelp')}</span>
          <FaceBoxes doc={doc} big />
          <Legend />
        </Modal>
      )}
    </div>
  )
}
