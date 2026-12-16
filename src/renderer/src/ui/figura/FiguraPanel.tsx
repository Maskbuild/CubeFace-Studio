import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SkinDoc } from '../../skin/doc'
import { exprKeys, liveWheel, toEnglish, type FiguraConfig } from '../../skin/figura'
import { frameLabel } from './frameLabel'
import { buildAvatar, glowInfo } from '../../figura/avatar'
import { figuraSize } from '../../figura/size'
import { squareLogo } from '../../pose/library'
import { storage, type AvatarMeta } from '../../lib/storage'
import { useEditor } from '../../store/editor'
import { MOTION_MODES } from '../../three/motion'
import { Icon } from '../common/Icon'
import { AttachWindow } from './AvatarLibrary'
import { EyeRegionSection, FacePanel } from './FacePanel'
import { HairPanel } from '../instance/HairPanel'
import { WheelWindow } from './WheelWindow'
import { ValueField } from '../common/ValueField'

const LIMIT = 100 * 1024
const kb = (n: number) => (n / 1024).toFixed(1) + ' KB'

function Toggle({ label, on, onChange, children }: { label: string; on: boolean; onChange: (v: boolean) => void; children?: ReactNode }) {
  return (
    <div className="fig-opt">
      <label className="row">
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
        <span className="grow">{label}</span>
      </label>
      {on && children && <div className="fig-sub">{children}</div>}
    </div>
  )
}

function Range({ label, value, min, max, step, fmt, onChange }: { label: string; value: number; min: number; max: number; step: number; fmt?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="phys-row">
      <span className="muted">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <ValueField value={value} display={fmt ? fmt(value) : String(value)} min={min} max={max} step={step} onChange={onChange} />
    </label>
  )
}

/** Avatar name/author/description default from the skin; everything exported is English. */
export const avatarMeta = (doc: SkinDoc) => ({
  name: toEnglish(doc.figura.avatarName) || toEnglish(doc.name) || 'My Avatar',
  author: toEnglish(doc.figura.author),
  description: toEnglish(doc.figura.description)
})

export function FiguraLimitBadge({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  const tick = useEditor((s) => s.tick)
  const [total, setTotal] = useState<number | null>(null)
  const attachedKey = doc.figura.attached.filter((a) => a.enabled).map((a) => a.id).join()
  useEffect(() => {
    let stale = false
    const id = setTimeout(async () => {
      const r = await buildAvatar(doc, avatarMeta(doc))
      let extra = 0
      if (attachedKey) {
        for (const aid of attachedKey.split(',')) extra += await attachedSize(aid)
      }
      if (!stale) setTotal(r.size + extra)
    }, 450)
    return () => {
      stale = true
      clearTimeout(id)
    }
  }, [doc, tick, attachedKey])
  const over = total !== null && total > LIMIT
  const pct = total !== null ? Math.min(100, (total / LIMIT) * 100) : 0
  return (
    <div
      title={t('figura.size')}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '0 8px',
        height: 28,
        borderRadius: 6,
        border: '1px solid var(--border)',
        background: 'var(--bg-elev)',
        fontSize: 11,
        fontWeight: 600,
        color: over ? '#e05252' : 'var(--text-muted)'
      }}
    >
      <span>{total !== null ? `${kb(total)} / 100 KB` : t('figura.calculating')}</span>
      <span style={{ width: 38, height: 5, borderRadius: 3, background: 'var(--border)', overflow: 'hidden', display: 'inline-block' }}>
        <span style={{ display: 'block', height: '100%', width: `${pct}%`, background: over ? '#e05252' : 'var(--accent)' }} />
      </span>
    </div>
  )
}

function SkinPartsSection({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  return (
    <div className="section">
      <div className="field">
        <span className="muted" style={{ fontSize: 12 }}>{t('figura.skinParts')}</span>
        <div className="seg">
          <button className={doc.figura.skinParts === 'needed' ? 'on' : ''} onClick={() => doc.updateFigura({ skinParts: 'needed' })}>{t('figura.partsNeeded')}</button>
          <button className={doc.figura.skinParts === 'all' ? 'on' : ''} onClick={() => doc.updateFigura({ skinParts: 'all' })}>{t('figura.partsAll')}</button>
        </div>
        <span className="muted" style={{ fontSize: 11 }}>
          {doc.figura.skinParts === 'needed' ? t('figura.partsNeededNone') : t('figura.partsAllHint')}
          {doc.figura.skinParts === 'needed' && doc.res > 64 ? ' ' + t('figura.partsHdNote') : ''}
        </span>
      </div>
    </div>
  )
}

/** Wheel summary in the panel; the full editor opens in its own window. */
function WheelSummary({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [attachedActions, setAttachedActions] = useState<{ id: string; name: string }[]>([])
  const c = doc.figura
  const pages = liveWheel(c, {
    frames: (f) => !!doc.faces[f],
    physics: c.hairPhysics && doc.hair.some((h) => h.visible),
    glow: glowInfo(doc)
  })
  const count = pages.reduce((n, p) => n + p.items.length, 0)

  const attachedKey = c.attached.filter((a) => a.enabled).map((a) => a.id).join()
  useEffect(() => {
    let live = true
    ;(async () => {
      const ids = attachedKey ? attachedKey.split(',') : []
      if (!ids.length) {
        if (live) setAttachedActions([])
        return
      }
      const metas = await storage.listAvatars()
      const found: { id: string; name: string }[] = []
      for (const id of ids) {
        const files = await storage.avatarFiles(id)
        let hasAct = files.some((f) => /actions?\.lua$/i.test(f.path))
        if (!hasAct) {
          for (const f of files) {
            if (!f.path.toLowerCase().endsWith('.lua')) continue
            const src = await storage.readAvatarFile(id, f.path)
            if (src && src.includes('action_wheel')) {
              hasAct = true
              break
            }
          }
        }
        if (hasAct) found.push({ id, name: metas.find((m) => m.id === id)?.name ?? id })
      }
      if (live) setAttachedActions(found)
    })()
    return () => { live = false }
  }, [attachedKey])

  return (
    <div className="wheel-edit">
      <span className="muted" style={{ fontSize: 12 }}>{t('wheel.summary', { style: t('figura.wheelFigura'), n: count, p: pages.length })}</span>
      <button className="btn" onClick={() => setOpen(true)}><Icon name="settings" />{t('wheel.open')}</button>
      {attachedActions.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
          <span className="label" style={{ margin: 0 }}>Attached Actions</span>
          {attachedActions.map((aa) => {
            const entry = c.attached.find((x) => x.id === aa.id)
            const inc = entry?.includeActions !== false
            return (
              <div key={aa.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 6, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg-elev)' }}>
                <label className="row" style={{ gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={inc}
                    onChange={(e) =>
                      doc.updateFigura({
                        attached: c.attached.map((x) => (x.id === aa.id ? { ...x, includeActions: e.target.checked } : x))
                      })
                    }
                  />
                  <span style={{ fontWeight: 600 }}>{aa.name}</span>
                </label>
                {inc && (
                  <input
                    className="input sm"
                    placeholder={aa.name}
                    value={entry?.actionTitle ?? ''}
                    onChange={(e) =>
                      doc.updateFigura({
                        attached: c.attached.map((x) => (x.id === aa.id ? { ...x, actionTitle: e.target.value } : x))
                      })
                    }
                  />
                )}
              </div>
            )
          })}
        </div>
      )}
      {open && <WheelWindow doc={doc} onClose={() => setOpen(false)} />}
    </div>
  )
}

/** Upload size of a library avatar, estimated the same way as this skin's (reads its scripts and models). */
async function attachedSize(id: string): Promise<number> {
  const list = await storage.avatarFiles(id)
  const files: Record<string, string> = {}
  for (const f of list) {
    const low = f.path.toLowerCase()
    if (!low.endsWith('.lua') && !low.endsWith('.bbmodel')) continue
    const text = await storage.readAvatarFile(id, f.path)
    if (text != null) files[f.path] = text
  }
  // no file access (browser build): fall back to the file sizes
  if (!Object.keys(files).length) return Math.round(list.reduce((n, f) => n + (/\.(lua|bbmodel)$/i.test(f.path) ? f.size * 0.3 : 0), 0))
  return (await figuraSize(files)).total
}

/** The picture next to the avatar in Figura's wardrobe list (avatar.png). */
function AvatarIcon({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  const icon = doc.figura.icon
  const pick = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/webp,image/gif'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f) return
      const url = await new Promise<string>((res) => {
        const r = new FileReader()
        r.onload = () => res(r.result as string)
        r.readAsDataURL(f)
      })
      doc.updateFigura({ icon: await squareLogo(url) })
    }
    input.click()
  }
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('figura.icon')}</span>
      </div>
      <div className="row" style={{ gap: 10 }}>
        <button className="avatar-icon-pick checker" title={t('figura.iconPick')} onClick={pick}>
          {icon ? <img src={icon} alt="" /> : <Icon name="plus" />}
        </button>
        <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="muted" style={{ fontSize: 11 }}>{t('figura.iconHint')}</span>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm-btn" onClick={pick}>{icon ? t('figura.iconChange') : t('figura.iconPick')}</button>
            {icon && <button className="btn sm-btn" onClick={() => doc.updateFigura({ icon: undefined })}>{t('common.delete')}</button>}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Library avatars used with this skin: toggled in the preview, exported as separate folders. */
function AttachedAvatars({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  const [lib, setLib] = useState<AvatarMeta[]>([])
  const [picking, setPicking] = useState(false)
  const attached = doc.figura.attached
  useEffect(() => {
    storage.listAvatars().then(setLib)
  }, [picking])
  const meta = (id: string) => lib.find((a) => a.id === id)
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('figura.attached')}</span>
        <button className="btn sm-btn" onClick={() => setPicking(true)}><Icon name="plus" size={13} />{t('figura.addFigura')}</button>
      </div>
      {attached.length === 0 && <span className="muted" style={{ fontSize: 12 }}>{t('figura.attachedEmpty')}</span>}
      {attached.map((a) => {
        const m = meta(a.id)
        const thumb = m?.thumb3d ?? m?.thumb
        return (
          <div key={a.id} className={'layer' + (a.enabled ? '' : ' hidden-layer')}>
            <button className="icon-btn sm" onClick={() => doc.updateFigura({ attached: attached.map((x) => (x.id === a.id ? { ...x, enabled: !x.enabled } : x)) })}>
              <Icon name={a.enabled ? 'eye' : 'eyeOff'} size={14} />
            </button>
            {thumb ? <img className="lthumb" src={thumb} alt="" /> : <span className="lthumb" />}
            <span className="lname">{m?.name ?? t('figura.missingAvatar')}</span>
            <button className="icon-btn sm" title={t('common.delete')} onClick={() => doc.updateFigura({ attached: attached.filter((x) => x.id !== a.id) })}><Icon name="x" size={13} /></button>
          </div>
        )
      })}
      {picking && (
        <AttachWindow
          initial={attached.map((a) => a.id)}
          onClose={() => setPicking(false)}
          onApply={(ids) => {
            doc.updateFigura({ attached: ids.map((id) => attached.find((a) => a.id === id) ?? { id, enabled: true }) })
            setPicking(false)
          }}
        />
      )}
    </div>
  )
}

export function FiguraPanel({ doc }: { doc: SkinDoc }) {
  const { t } = useTranslation()
  useEditor((s) => s.tick)
  const { figura: preview, figExpr, motion, figuraTab: subTab, set } = useEditor()
  const c = doc.figura
  const up = (p: Partial<FiguraConfig>) => doc.updateFigura(p)

  return (
    <div className="panel-scroll">
      <div className="section" style={{ paddingBottom: 8 }}>
        <div className="seg" style={{ width: '100%' }}>
          {([
            ['face', 'Face'],
            ['eyes', 'Eyes'],
            ['hair', 'Hair'],
            ['files', 'Files'],
            ['action', 'Action']
          ] as const).map(([id, label]) => (
            <button key={id} style={{ flex: 1, padding: '0 4px', fontSize: 12 }} className={subTab === id ? 'on' : ''} onClick={() => set({ figuraTab: id })}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {!preview && (
        <div className="section">
          <span className="muted" style={{ fontSize: 12 }}>{t('figura.previewOff')}</span>
          <button className="btn" onClick={() => set({ figura: true })}><Icon name="sparkle" />Preview</button>
        </div>
      )}

      {subTab === 'face' && (
        <>
          <div className="section">
            <Toggle label="Face System" on={c.useFace !== false} onChange={(v) => up({ useFace: v })} />
          </div>
          {c.useFace !== false && (
            <>
              <FacePanel doc={doc} />
              <div className="section">
                <Toggle label={t('figura.expressions')} on={c.expressions} onChange={(v) => up({ expressions: v })}>
                  <span className="muted" style={{ fontSize: 12 }}>{t('figura.previewExpr')}</span>
                  <div className="expr-grid">
                    <button className={'btn sm-btn' + (figExpr === null ? ' primary' : '')} onClick={() => set({ figExpr: null })}>{t('figura.none')}</button>
                    {exprKeys(c).map((e) => (
                      <button key={e} className={'btn sm-btn' + (figExpr === e ? ' primary' : '')} disabled={!doc.faces[e]} onClick={() => set({ figExpr: figExpr === e ? null : e })}>
                        {frameLabel(t, c, e)}
                      </button>
                    ))}
                  </div>
                </Toggle>
              </div>
            </>
          )}
        </>
      )}

      {subTab === 'eyes' && (
        <>
          {c.eyeTracking !== false && <EyeRegionSection doc={doc} />}
          <div className="section">
            <span className="label">Eye Tracking &amp; Blink</span>
          <Toggle label="Eye Tracking" on={c.eyeTracking !== false} onChange={(v) => up({ eyeTracking: v })}>
            <div className="field">
              <span className="muted" style={{ fontSize: 12 }}>Mode</span>
              <div className="seg" style={{ width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}>
                <button style={{ flex: 1, minWidth: 0, padding: '0 6px', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis' }} className={(c.eyeMode ?? 'spring') === 'spring' ? 'on' : ''} onClick={() => up({ eyeMode: 'spring' })}>Mason (Spring)</button>
                <button style={{ flex: 1, minWidth: 0, padding: '0 6px', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis' }} className={c.eyeMode === 'gaze' ? 'on' : ''} onClick={() => up({ eyeMode: 'gaze' })}>FOX Gaze API</button>
              </div>
            </div>
            {(c.eyeMode ?? 'spring') === 'spring' ? (
              <>
                <Range label="แรงดีดตาสปริง (Stiffness)" value={c.eyeStiffness ?? 220} min={60} max={400} step={10} fmt={(v) => String(v)} onChange={(v) => up({ eyeStiffness: v })} />
                <Range label="ความหน่วงตา (Damping)" value={c.eyeDamping ?? 14} min={4} max={30} step={1} fmt={(v) => String(v)} onChange={(v) => up({ eyeDamping: v })} />
              </>
            ) : (
              <>
                <Range label="ความสนใจผู้เล่น/สัตว์ (Social)" value={c.gazeSocialInterest ?? 0.8} min={0} max={1} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ gazeSocialInterest: v })} />
                <Range label="ความสนใจเสียง (Sound)" value={c.gazeSoundInterest ?? 0.5} min={0} max={1} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ gazeSoundInterest: v })} />
                <Range label="ความแรงการหัน (Turn Strength)" value={c.gazeTurnStrength ?? 22.5} min={0} max={45} step={0.5} fmt={(v) => v.toFixed(1)} onChange={(v) => up({ gazeTurnStrength: v })} />
                <Range label="ความหน่วงการหัน (Turn Dampen)" value={c.gazeTurnDampen ?? 0.7} min={0} max={1} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ gazeTurnDampen: v })} />
                <Range label="ความถี่กระพริบ (Blink Freq)" value={c.gazeBlinkFreq ?? 7} min={1} max={30} step={1} fmt={(v) => String(v)} onChange={(v) => up({ gazeBlinkFreq: v })} />
                <Toggle label="สุ่มมองรอบตัว (Random Gaze)" on={c.gazeRandom !== false} onChange={(v) => up({ gazeRandom: v })} />
              </>
            )}
            <Range label="ขอบเขตซ้าย (Left)" value={c.eyeLeft ?? 0.2} min={0.05} max={1.5} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ eyeLeft: v })} />
            <Range label="ขอบเขตขวา (Right)" value={c.eyeRight ?? 0.85} min={0.05} max={1.5} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ eyeRight: v })} />
            <Range label="ขอบเขตบน (Up)" value={c.eyeUp ?? 0.125} min={0.05} max={1} step={0.025} fmt={(v) => v.toFixed(3)} onChange={(v) => up({ eyeUp: v })} />
            <Range label="ขอบเขตล่าง (Down)" value={c.eyeDown ?? 0.125} min={0.05} max={1} step={0.025} fmt={(v) => v.toFixed(3)} onChange={(v) => up({ eyeDown: v })} />
          </Toggle>
          <Toggle label={t('figura.blink')} on={c.blink} onChange={(v) => up({ blink: v })}>
            <div className="row blink-secs">
              <span className="muted">{t('figura.blinkEvery')}</span>
              <input className="input num" type="number" min={0.5} max={30} step={0.5} value={c.blinkMin} onChange={(e) => e.target.value && up({ blinkMin: Math.max(0.5, Number(e.target.value)), blinkMax: Math.max(c.blinkMax, Number(e.target.value)) })} />
              <span className="muted">–</span>
              <input className="input num" type="number" min={0.5} max={30} step={0.5} value={c.blinkMax} onChange={(e) => e.target.value && up({ blinkMax: Math.max(0.5, Number(e.target.value)), blinkMin: Math.min(c.blinkMin, Number(e.target.value)) })} />
              <span className="muted">{t('figura.seconds')}</span>
            </div>
            <Range label="ความเร็วกระพริบ (Blink Speed)" value={c.blinkSpeed ?? 0.75} min={0.25} max={2} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ blinkSpeed: v })} />
            <span className="muted" style={{ fontSize: 11 }}>{t('figura.blinkDrawHint')}</span>
          </Toggle>
        </div>
        </>
      )}

      {subTab === 'hair' && (
        <>
          <HairPanel doc={doc} />
          <div className="section">
            <span className="label">ฟิสิกส์ผม (MayJung CatPhy)</span>
            <Toggle label={t('figura.hairPhysics')} on={c.hairPhysics} onChange={(v) => up({ hairPhysics: v })}>
              <Range label="Stiffness" value={c.hairStiffness ?? 160} min={40} max={320} step={10} fmt={(v) => String(v)} onChange={(v) => up({ hairStiffness: v })} />
              <Range label="Damping" value={c.hairDamping ?? 15} min={4} max={30} step={1} fmt={(v) => String(v)} onChange={(v) => up({ hairDamping: v })} />
              <Range label="Gravity Weight" value={c.hairGravity ?? 0.25} min={0} max={1} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ hairGravity: v })} />
              <Range label="Walk Strength" value={c.hairWalkStrength ?? 0.35} min={0} max={1.5} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ hairWalkStrength: v })} />
              <Range label="Sprint Strength" value={c.hairSprintStrength ?? 0.85} min={0} max={2} step={0.05} fmt={(v) => v.toFixed(2)} onChange={(v) => up({ hairSprintStrength: v })} />
              <Range label="Strafe Strength" value={c.hairStrafeStrength ?? 1.6} min={0} max={3} step={0.1} fmt={(v) => v.toFixed(1)} onChange={(v) => up({ hairStrafeStrength: v })} />
              <Range label="Max Roll (°)" value={c.hairMaxRoll ?? 22} min={5} max={45} step={1} fmt={(v) => v + '°'} onChange={(v) => up({ hairMaxRoll: v })} />
            </Toggle>
            <div className="seg" style={{ flexWrap: 'wrap', marginTop: 4 }}>
              {MOTION_MODES.map((m) => (
                <button key={m} className={motion === m ? 'on' : ''} onClick={() => set({ motion: m })}>{t(`hair.motions.${m}`)}</button>
              ))}
            </div>
          </div>
        </>
      )}

      {subTab === 'files' && (
        <>
          <div className="section">
            <button className="btn sm-btn" onClick={() => set({ figuraTab: 'face' })}><Icon name="eye" size={14} />3D View</button>
          </div>
          <AttachedAvatars doc={doc} />
          <AvatarIcon doc={doc} />
          <SkinPartsSection doc={doc} />
        </>
      )}

      {subTab === 'action' && (
        <div className="section" style={{ borderBottom: 0 }}>
          <span className="label">Action Wheel</span>
          <WheelSummary doc={doc} />
        </div>
      )}
    </div>
  )
}
