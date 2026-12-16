import { useEffect, useMemo, useRef, useState } from 'react'
import { storage, type AvatarMeta } from '../../lib/storage'
import type { SkinDoc } from '../../skin/doc'
import { buildAvatar } from '../../figura/avatar'
import { Icon } from '../common/Icon'
import { Modal } from '../common/dialogs'

const SUGGESTIONS: { label: string; kind: 'Lua' | 'Figura' | 'MC'; insert: string }[] = [
  { label: 'events.RENDER:register', kind: 'Figura', insert: 'events.RENDER:register(function(delta, ctx)\n  \nend)' },
  { label: 'events.TICK:register', kind: 'Figura', insert: 'events.TICK:register(function()\n  \nend)' },
  { label: 'events.ENTITY_INIT:register', kind: 'Figura', insert: 'events.ENTITY_INIT:register(function()\n  \nend)' },
  { label: 'vanilla_model.HEAD:setVisible', kind: 'Figura', insert: 'vanilla_model.HEAD:setVisible(false)' },
  { label: 'vanilla_model.HAT:setVisible', kind: 'Figura', insert: 'vanilla_model.HAT:setVisible(false)' },
  { label: 'vanilla_model.ARMOR:setVisible', kind: 'Figura', insert: 'vanilla_model.ARMOR:setVisible(false)' },
  { label: 'action_wheel:newPage', kind: 'Figura', insert: 'action_wheel:newPage("Main")' },
  { label: 'action_wheel:setPage', kind: 'Figura', insert: 'action_wheel:setPage(page)' },
  { label: 'models.model', kind: 'Figura', insert: 'models.model' },
  { label: 'animations', kind: 'Figura', insert: 'animations' },
  { label: 'pings', kind: 'Figura', insert: 'pings.' },
  { label: 'player:getRot(delta)', kind: 'Figura', insert: 'player:getRot(delta)' },
  { label: 'player:getBodyYaw(delta)', kind: 'Figura', insert: 'player:getBodyYaw(delta)' },
  { label: 'renderer:isFirstPerson()', kind: 'Figura', insert: 'renderer:isFirstPerson()' },
  { label: 'host:isHost()', kind: 'Figura', insert: 'host:isHost()' },
  { label: 'client.getSystemTime()', kind: 'Figura', insert: 'client.getSystemTime()' },
  { label: 'local function', kind: 'Lua', insert: 'local function name()\n  \nend' },
  { label: 'for _, v in ipairs()', kind: 'Lua', insert: 'for _, v in ipairs(list) do\n  \nend' },
  { label: 'if ... then ... end', kind: 'Lua', insert: 'if cond then\n  \nend' },
  { label: 'math.clamp(x, min, max)', kind: 'Lua', insert: 'math.clamp(x, 0, 1)' },
  { label: 'require("catphy")', kind: 'Lua', insert: 'require("catphy")' },
  { label: 'minecraft:player_head', kind: 'MC', insert: '"minecraft:player_head"' },
  { label: 'minecraft:ender_eye', kind: 'MC', insert: '"minecraft:ender_eye"' },
  { label: 'minecraft:fermented_spider_eye', kind: 'MC', insert: '"minecraft:fermented_spider_eye"' },
  { label: 'minecraft:arrow', kind: 'MC', insert: '"minecraft:arrow"' },
  { label: 'minecraft:spectral_arrow', kind: 'MC', insert: '"minecraft:spectral_arrow"' },
  { label: 'minecraft:glowstone_dust', kind: 'MC', insert: '"minecraft:glowstone_dust"' },
  { label: 'minecraft:feather', kind: 'MC', insert: '"minecraft:feather"' }
]

const KIND_COLOR: Record<'Lua' | 'Figura' | 'MC', string> = {
  Lua: '#569cd6',
  Figura: '#3fd6e3',
  MC: '#4fdba0'
}

interface LuaIdeModalProps {
  filePath: string
  initialCode: string
  onSave: (code: string) => void
  onClose: () => void
}

const LUA_KW = new Set(['local', 'function', 'end', 'if', 'then', 'else', 'elseif', 'for', 'in', 'ipairs', 'pairs', 'do', 'while', 'repeat', 'until', 'return', 'not', 'and', 'or', 'true', 'false', 'nil', 'require', 'break'])
const FIGURA_GLOBALS = new Set(['events', 'models', 'vanilla_model', 'action_wheel', 'pings', 'player', 'renderer', 'host', 'vectors', 'animations', 'textures', 'avatar', 'client', 'math', 'table', 'string', 'M', 'HEADS', 'P', 'AW', 'Gaze', 'catphy', 'MasonFace'])

function highlightLuaLine(line: string): React.ReactNode {
  const commentIdx = line.indexOf('--')
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : ''
  const parts: React.ReactNode[] = []
  const re = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-fA-F]{6}\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g
  let last = 0
  let m: RegExpExecArray | null
  let key = 0
  while ((m = re.exec(codePart)) !== null) {
    if (m.index > last) parts.push(codePart.slice(last, m.index))
    const tok = m[0]
    let color = '#d4d4d4'
    if (tok.startsWith('"') || tok.startsWith("'")) color = '#ce9178'
    else if (tok.startsWith('#')) color = '#dcdcaa'
    else if (/^\d/.test(tok)) color = '#b5cea8'
    else if (LUA_KW.has(tok)) color = '#c586c0'
    else if (FIGURA_GLOBALS.has(tok)) color = '#4ec9b0'
    parts.push(<span key={key++} style={{ color }}>{tok}</span>)
    last = m.index + tok.length
  }
  if (last < codePart.length) parts.push(codePart.slice(last))
  if (commentPart) parts.push(<span key="c" style={{ color: '#6a9955', fontStyle: 'italic' }}>{commentPart}</span>)
  return parts.length ? parts : ' '
}

interface LineColor {
  hex: string
  kind: 'hex' | 'vec'
  raw: string
}

function toHexByte(n: number) {
  return Math.max(0, Math.min(255, Math.round(n * 255))).toString(16).padStart(2, '0')
}

function extractLineColor(line: string): LineColor | null {
  const hm = /#[0-9a-fA-F]{6}\b/.exec(line)
  if (hm) return { hex: hm[0].toLowerCase(), kind: 'hex', raw: hm[0] }
  const vm = /vec\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\)/.exec(line)
  if (vm) {
    const r = parseFloat(vm[1]), g = parseFloat(vm[2]), b = parseFloat(vm[3])
    if (r <= 1.01 && g <= 1.01 && b <= 1.01) {
      return { hex: `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`, kind: 'vec', raw: vm[0] }
    }
  }
  return null
}

function replaceColorOnLine(line: string, lc: LineColor, newHex: string): string {
  if (lc.kind === 'hex') return line.replace(lc.raw, newHex)
  const r = (parseInt(newHex.slice(1, 3), 16) / 255).toFixed(3).replace(/\.?0+$/, '') || '0'
  const g = (parseInt(newHex.slice(3, 5), 16) / 255).toFixed(3).replace(/\.?0+$/, '') || '0'
  const b = (parseInt(newHex.slice(5, 7), 16) / 255).toFixed(3).replace(/\.?0+$/, '') || '0'
  return line.replace(lc.raw, `vec(${r}, ${g}, ${b})`)
}

function LuaCodeEditor({
  code,
  onChange,
  height = 360
}: {
  code: string
  onChange: (next: string) => void
  height?: number | string
}) {
  const [acOpen, setAcOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [acIdx, setAcIdx] = useState(0)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const preRef = useRef<HTMLPreElement>(null)
  const gutterRef = useRef<HTMLDivElement>(null)

  const lines = useMemo(() => code.split('\n'), [code])
  const lineColors = useMemo(() => lines.map(extractLineColor), [lines])
  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    return SUGGESTIONS.filter((s) => !q || s.label.toLowerCase().includes(q) || s.kind.toLowerCase().includes(q)).slice(0, 12)
  }, [query])

  const insertSuggestion = (s: (typeof SUGGESTIONS)[number]) => {
    const ta = taRef.current
    if (!ta) return
    const pos = ta.selectionStart
    const before = code.slice(0, pos)
    const tokenMatch = /[\w.:-]+$/.exec(before)
    const start = tokenMatch ? pos - tokenMatch[0].length : pos
    const next = code.slice(0, start) + s.insert + code.slice(pos)
    onChange(next)
    setAcOpen(false)
    requestAnimationFrame(() => {
      ta.focus()
      const cur = start + s.insert.length
      ta.setSelectionRange(cur, cur)
    })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.ctrlKey && e.code === 'Space') {
      e.preventDefault()
      setQuery('')
      setAcOpen(true)
      setAcIdx(0)
      return
    }
    if (acOpen && filtered.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setAcIdx((i) => (i + 1) % filtered.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setAcIdx((i) => (i - 1 + filtered.length) % filtered.length)
        return
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault()
        insertSuggestion(filtered[acIdx] ?? filtered[0])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setAcOpen(false)
        return
      }
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      const ta = e.currentTarget
      const s = ta.selectionStart, end = ta.selectionEnd
      onChange(code.slice(0, s) + '  ' + code.slice(end))
      requestAnimationFrame(() => ta.setSelectionRange(s + 2, s + 2))
    }
  }

  const syncScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = e.currentTarget
    if (preRef.current) {
      preRef.current.scrollTop = scrollTop
      preRef.current.scrollLeft = scrollLeft
    }
    if (gutterRef.current) gutterRef.current.scrollTop = scrollTop
  }

  const updateLineColor = (lineIdx: number, newHex: string) => {
    const lc = lineColors[lineIdx]
    if (!lc) return
    const nextLines = [...lines]
    nextLines[lineIdx] = replaceColorOnLine(nextLines[lineIdx], lc, newHex)
    onChange(nextLines.join('\n'))
  }

  const foundColors = lineColors
    .map((lc, i) => (lc ? { line: i, ...lc } : null))
    .filter((x): x is { line: number } & LineColor => x !== null)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minHeight: 0 }}>
      {foundColors.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '4px 8px', background: '#1b1b1d', border: '1px solid var(--border)', borderRadius: 6, fontSize: 11 }}>
          <span style={{ color: '#9ca3af', fontWeight: 600 }}>โค้ดสีในสคริปต์:</span>
          {foundColors.slice(0, 12).map((c) => (
            <label key={`${c.line}-${c.raw}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#27272a', padding: '2px 6px', borderRadius: 4, cursor: 'pointer', color: '#e5e7eb' }}>
              <input
                type="color"
                value={c.hex}
                onChange={(e) => updateLineColor(c.line, e.target.value)}
                style={{ width: 14, height: 14, padding: 0, border: '1px solid #52525b', borderRadius: 3, background: 'transparent', cursor: 'pointer' }}
              />
              <span>L{c.line + 1}: {c.hex}</span>
            </label>
          ))}
        </div>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '58px 1fr',
          height,
          flex: typeof height === 'string' ? 1 : undefined,
          minHeight: 0,
          background: '#1e1e1e',
          border: '1px solid var(--border)',
          borderRadius: 8,
          overflow: 'hidden',
          position: 'relative',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 12,
          lineHeight: '19px'
        }}
      >
        <div ref={gutterRef} style={{ background: '#181818', color: '#6e7681', padding: '10px 6px', textAlign: 'right', overflow: 'hidden', userSelect: 'none' }}>
          {lines.map((_, i) => {
            const lc = lineColors[i]
            return (
              <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, height: 19 }}>
                {lc && (
                  <input
                    type="color"
                    title="คลิกเพื่อเปลี่ยนโค้ดสี"
                    value={lc.hex}
                    onChange={(e) => updateLineColor(i, e.target.value)}
                    style={{ width: 11, height: 11, padding: 0, border: '1px solid #6e7681', borderRadius: 2, background: 'transparent', cursor: 'pointer', flex: 'none' }}
                  />
                )}
                <span>{i + 1}</span>
              </div>
            )
          })}
        </div>
        <div style={{ position: 'relative', overflow: 'hidden' }}>
          <pre
            ref={preRef}
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              margin: 0,
              padding: '10px',
              fontFamily: 'inherit',
              fontSize: 'inherit',
              lineHeight: 'inherit',
              whiteSpace: 'pre',
              overflow: 'hidden',
              pointerEvents: 'none',
              color: '#d4d4d4'
            }}
          >
            {lines.map((ln, i) => (
              <div key={i} style={{ height: 19 }}>{highlightLuaLine(ln)}</div>
            ))}
          </pre>
          <textarea
            ref={taRef}
            value={code}
            spellCheck={false}
            onScroll={syncScroll}
            onChange={(e) => {
              const v = e.target.value
              onChange(v)
              const pos = e.target.selectionStart
              const m = /([a-zA-Z_][\w.:-]{1,})$/.exec(v.slice(0, pos))
              if (m) {
                setQuery(m[1])
                setAcOpen(true)
                setAcIdx(0)
              } else {
                setAcOpen(false)
              }
            }}
            onKeyDown={onKeyDown}
            style={{
              position: 'relative',
              width: '100%',
              height: '100%',
              background: 'transparent',
              color: 'transparent',
              caretColor: '#ffffff',
              border: 0,
              outline: 'none',
              resize: 'none',
              padding: '10px',
              fontFamily: 'inherit',
              fontSize: 'inherit',
              lineHeight: 'inherit',
              whiteSpace: 'pre',
              overflow: 'auto'
            }}
          />
        </div>
        {acOpen && filtered.length > 0 && (
          <div
            style={{
              position: 'absolute',
              right: 14,
              bottom: 14,
              width: 320,
              maxHeight: 200,
              overflowY: 'auto',
              background: '#252526',
              border: '1px solid #454545',
              borderRadius: 6,
              boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
              zIndex: 20,
              padding: 4
            }}
          >
            {filtered.map((s, i) => (
              <button
                key={s.label}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); insertSuggestion(s) }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '4px 8px',
                  border: 0,
                  borderRadius: 4,
                  background: i === acIdx ? '#094771' : 'transparent',
                  color: '#cccccc',
                  fontSize: 12,
                  textAlign: 'left',
                  cursor: 'pointer'
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
                <span style={{ fontSize: 10, color: KIND_COLOR[s.kind], fontWeight: 700 }}>{s.kind}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function LuaIdeModal({ filePath, initialCode, onSave, onClose }: LuaIdeModalProps) {
  const [code, setCode] = useState(initialCode)

  return (
    <Modal
      title={`Lua IDE — ${filePath}`}
      onClose={onClose}
      footer={
        <>
          <span className="muted" style={{ fontSize: 11, marginRight: 'auto' }}>Ctrl+Space: ตัวช่วยโค้ด (Lua / Figura / Minecraft) · กดสี่เหลี่ยมสีหน้าบรรทัดเพื่อเปลี่ยนสี</span>
          <button className="btn" onClick={onClose}>ยกเลิก</button>
          <button className="btn primary" onClick={() => { onSave(code); onClose() }}>บันทึกสคริปต์</button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 'min(820px, 86vw)' }}>
        <LuaCodeEditor code={code} onChange={setCode} height={380} />
      </div>
    </Modal>
  )
}

interface TreeGroup {
  id: string
  folderName: string
  files: { path: string; kind: 'bbmodel' | 'lua' | 'other' }[]
}

/** 3D cube box icon for .bbmodel files */
function Box3DIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3fd6e3" strokeWidth="1.8" aria-hidden="true">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
      <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
      <line x1="12" y1="22.08" x2="12" y2="12"/>
    </svg>
  )
}

/** Full-workspace TreeView + Lua IDE replacing the 3D viewport when the Files tab is active. */
export function FiguraFilesWorkspace({ doc }: { doc: SkinDoc }) {
  const [groups, setGroups] = useState<TreeGroup[]>([])
  const [selected, setSelected] = useState<{ groupId: string; path: string; code: string } | null>(null)
  const [lib, setLib] = useState<AvatarMeta[]>([])

  useEffect(() => {
    storage.listAvatars().then(setLib)
  }, [doc.figura.attached.length])

  useEffect(() => {
    let live = true
    ;(async () => {
      const built = await buildAvatar(doc, {
        name: doc.figura.avatarName || doc.name,
        author: doc.figura.author,
        description: doc.figura.description
      })
      const classify = (p: string): 'bbmodel' | 'lua' | 'other' =>
        p.toLowerCase().endsWith('.bbmodel') ? 'bbmodel' : p.toLowerCase().endsWith('.lua') ? 'lua' : 'other'

      const apiSeen = new Map<string, { path: string; kind: 'bbmodel' | 'lua' | 'other'; sourceGroup: string; sourcePath: string }>()
      const mainFiles: { path: string; kind: 'bbmodel' | 'lua' | 'other' }[] = []
      for (const p of Object.keys(built.files).sort()) {
        if (/^api\//i.test(p)) {
          const norm = 'api/' + p.slice(4)
          if (!apiSeen.has(norm.toLowerCase())) apiSeen.set(norm.toLowerCase(), { path: norm, kind: classify(p), sourceGroup: 'main', sourcePath: p })
        } else {
          mainFiles.push({ path: p, kind: classify(p) })
        }
      }

      const out: TreeGroup[] = [
        {
          id: 'main',
          folderName: doc.figura.avatarName || doc.name || 'avatar',
          files: mainFiles
        }
      ]
      for (const att of doc.figura.attached.filter((a) => a.enabled)) {
        const meta = lib.find((m) => m.id === att.id)
        const files = await storage.avatarFiles(att.id)
        const nonApi: { path: string; kind: 'bbmodel' | 'lua' | 'other' }[] = []
        for (const f of files) {
          if (/^api\//i.test(f.path)) {
            const norm = 'api/' + f.path.slice(4)
            if (!apiSeen.has(norm.toLowerCase())) apiSeen.set(norm.toLowerCase(), { path: norm, kind: classify(f.path), sourceGroup: att.id, sourcePath: f.path })
          } else {
            nonApi.push({ path: f.path, kind: classify(f.path) })
          }
        }
        out.push({
          id: att.id,
          folderName: meta?.name ?? att.id,
          files: nonApi
        })
      }
      if (apiSeen.size > 0) {
        out.splice(1, 0, {
          id: 'api',
          folderName: 'api (Shared)',
          files: [...apiSeen.values()].map(({ path, kind }) => ({ path, kind }))
        })
      }
      if (live) setGroups(out)
    })()
    return () => { live = false }
  }, [doc, doc.figura, lib])

  const dupScripts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const g of groups) {
      if (g.id === 'api') continue
      for (const f of g.files) {
        if (f.kind !== 'lua') continue
        const key = f.path.toLowerCase()
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
    return new Set([...counts.entries()].filter(([, n]) => n > 1).map(([k]) => k))
  }, [groups])

  const openFile = async (groupId: string, filePath: string) => {
    if (groupId === 'api') {
      const built = await buildAvatar(doc, { name: doc.figura.avatarName || doc.name, author: doc.figura.author, description: doc.figura.description })
      const content = built.files[filePath]
      if (typeof content === 'string') {
        setSelected({ groupId: 'main', path: filePath, code: doc.figura.customScripts?.[filePath] ?? content })
        return
      }
      for (const att of doc.figura.attached.filter((a) => a.enabled)) {
        const files = await storage.avatarFiles(att.id)
        const match = files.find((f) => /^api\//i.test(f.path) && ('api/' + f.path.slice(4)).toLowerCase() === filePath.toLowerCase())
        if (match) {
          const text = await storage.readAvatarFile(att.id, match.path)
          if (text !== null) {
            setSelected({ groupId: att.id, path: `${att.id}/${match.path}`, code: text })
            return
          }
        }
      }
      return
    }
    if (groupId === 'main') {
      const override = doc.figura.customScripts?.[filePath]
      if (override !== undefined) {
        setSelected({ groupId, path: filePath, code: override })
        return
      }
      const built = await buildAvatar(doc, {
        name: doc.figura.avatarName || doc.name,
        author: doc.figura.author,
        description: doc.figura.description
      })
      const content = built.files[filePath]
      if (typeof content === 'string') setSelected({ groupId, path: filePath, code: content })
    } else {
      const content = await storage.readAvatarFile(groupId, filePath)
      if (content !== null) setSelected({ groupId, path: `${groupId}/${filePath}`, code: content })
    }
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', flex: 1, minHeight: 0, background: 'var(--bg)' }}>
      <div style={{ borderRight: '1px solid var(--border)', padding: 12, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="label" style={{ margin: 0 }}>ไฟล์ Avatar (TreeView)</span>
        </div>
        {dupScripts.size > 0 && (
          <div className="size-warn" style={{ color: '#f87171', borderColor: 'rgba(248,113,113,0.4)' }}>
            <Icon name="warn" size={14} />
            <span>พบสคริปต์ซ้ำ ({[...dupScripts].join(', ')})</span>
          </div>
        )}
        {groups.map((g) => (
          <div key={g.id} style={{ padding: 8, border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-elev)' }}>
            <div className="row" style={{ gap: 6, fontWeight: 600, fontSize: 12 }}>
              <Icon name="folder" size={14} />
              <span>{g.folderName}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingLeft: 12, marginTop: 6 }}>
              {g.files.map((f) => {
                const isDup = f.kind === 'lua' && dupScripts.has(f.path.toLowerCase())
                const isSel = selected?.path === f.path || selected?.path === `${g.id}/${f.path}`
                return (
                  <div
                    key={f.path}
                    className="row"
                    style={{
                      fontSize: 12,
                      padding: '4px 6px',
                      borderRadius: 6,
                      cursor: f.kind === 'lua' || f.path.endsWith('.json') ? 'pointer' : 'default',
                      color: isDup ? '#f87171' : isSel ? 'var(--accent)' : undefined,
                      background: isSel ? 'rgba(63, 214, 227, 0.12)' : isDup ? 'rgba(248, 113, 113, 0.1)' : undefined
                    }}
                    onClick={() => (f.kind === 'lua' || f.path.endsWith('.json')) && void openFile(g.id, f.path)}
                  >
                    {f.kind === 'bbmodel' ? <Box3DIcon /> : <Icon name={f.kind === 'lua' ? 'edit' : 'file'} size={13} />}
                    <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.path}</span>
                    {isDup && <span style={{ fontSize: 10, color: '#f87171', fontWeight: 700 }}>ซ้ำ</span>}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', padding: 12, minHeight: 0, gap: 10 }}>
        {selected ? (
          <>
            <div className="row" style={{ gap: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{selected.path}</span>
              <span className="muted" style={{ fontSize: 11 }}>Ctrl+Space: ตัวช่วยโค้ด · กดสี่เหลี่ยมสีหน้าบรรทัดเพื่อเปลี่ยนสี</span>
              <div className="grow" />
              {doc.figura.customScripts?.[selected.path] !== undefined && (
                <button
                  className="btn sm-btn"
                  onClick={() => {
                    const next = { ...(doc.figura.customScripts ?? {}) }
                    delete next[selected.path]
                    doc.updateFigura({ customScripts: next })
                    setSelected(null)
                  }}
                >
                  รีเซ็ตค่าเริ่มต้น
                </button>
              )}
              <button
                className="btn sm-btn primary"
                onClick={() => {
                  doc.updateFigura({ customScripts: { ...(doc.figura.customScripts ?? {}), [selected.path]: selected.code } })
                }}
              >
                บันทึกสคริปต์
              </button>
            </div>
            <LuaCodeEditor code={selected.code} onChange={(code) => setSelected({ ...selected, code })} height="100%" />
          </>
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            เลือกไฟล์ .lua หรือ .json ทางซ้ายเพื่อแก้ไขใน Script IDE
          </div>
        )}
      </div>
    </div>
  )
}

/** TreeView of all avatar models (.bbmodel) & scripts (.lua) with duplicate-script red warnings. */
export function FiguraFilesTab({ doc }: { doc: SkinDoc }) {
  const [groups, setGroups] = useState<TreeGroup[]>([])
  const [editing, setEditing] = useState<{ path: string; code: string } | null>(null)
  const [lib, setLib] = useState<AvatarMeta[]>([])

  useEffect(() => {
    storage.listAvatars().then(setLib)
  }, [doc.figura.attached.length])

  useEffect(() => {
    let live = true
    ;(async () => {
      const built = await buildAvatar(doc, {
        name: doc.figura.avatarName || doc.name,
        author: doc.figura.author,
        description: doc.figura.description
      })
      const classify = (p: string): 'bbmodel' | 'lua' | 'other' =>
        p.toLowerCase().endsWith('.bbmodel') ? 'bbmodel' : p.toLowerCase().endsWith('.lua') ? 'lua' : 'other'

      const out: TreeGroup[] = [
        {
          id: 'main',
          folderName: (doc.figura.avatarName || doc.name || 'avatar') + ' (หลัก)',
          files: Object.keys(built.files).sort().map((p) => ({ path: p, kind: classify(p) }))
        }
      ]
      for (const att of doc.figura.attached.filter((a) => a.enabled)) {
        const meta = lib.find((m) => m.id === att.id)
        const files = await storage.avatarFiles(att.id)
        out.push({
          id: att.id,
          folderName: meta?.name ?? att.id,
          files: files.map((f) => ({ path: f.path, kind: classify(f.path) }))
        })
      }
      if (live) setGroups(out)
    })()
    return () => { live = false }
  }, [doc, doc.figura, lib])

  // Detect duplicate .lua script paths across groups
  const dupScripts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const g of groups) {
      for (const f of g.files) {
        if (f.kind !== 'lua') continue
        const key = f.path.toLowerCase()
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
    return new Set([...counts.entries()].filter(([, n]) => n > 1).map(([k]) => k))
  }, [groups])

  const openEditor = async (groupId: string, filePath: string) => {
    if (groupId === 'main') {
      const override = doc.figura.customScripts?.[filePath]
      if (override !== undefined) {
        setEditing({ path: filePath, code: override })
        return
      }
      const built = await buildAvatar(doc, {
        name: doc.figura.avatarName || doc.name,
        author: doc.figura.author,
        description: doc.figura.description
      })
      const content = built.files[filePath]
      if (typeof content === 'string') setEditing({ path: filePath, code: content })
    } else {
      const content = await storage.readAvatarFile(groupId, filePath)
      if (content !== null) setEditing({ path: `${groupId}/${filePath}`, code: content })
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {dupScripts.size > 0 && (
        <div className="size-warn" style={{ color: '#f87171', borderColor: 'rgba(248,113,113,0.4)' }}>
          <Icon name="warn" size={14} />
          <span>พบสคริปต์ชื่อซ้ำ ({[...dupScripts].join(', ')}) — ระบบจะแยกโฟลเดอร์และแก้ชื่อให้อัตโนมัติตอนรวม</span>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.id} className="section" style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
          <div className="row" style={{ gap: 6, fontWeight: 600, fontSize: 12 }}>
            <Icon name="folder" size={14} />
            <span>{g.folderName}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, paddingLeft: 14, marginTop: 4 }}>
            {g.files.map((f) => {
              const isDup = f.kind === 'lua' && dupScripts.has(f.path.toLowerCase())
              return (
                <div
                  key={f.path}
                  className="row"
                  style={{
                    fontSize: 12,
                    padding: '3px 6px',
                    borderRadius: 6,
                    cursor: f.kind === 'lua' ? 'pointer' : 'default',
                    color: isDup ? '#f87171' : undefined,
                    background: isDup ? 'rgba(248, 113, 113, 0.1)' : undefined
                  }}
                  onClick={() => f.kind === 'lua' && void openEditor(g.id, f.path)}
                >
                  {f.kind === 'bbmodel' ? <Box3DIcon /> : <Icon name={f.kind === 'lua' ? 'edit' : 'file'} size={13} />}
                  <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.path}</span>
                  {isDup && <span style={{ fontSize: 10, color: '#f87171', fontWeight: 700 }}>ซ้ำ</span>}
                  {f.kind === 'lua' && (
                    <button className="btn sm-btn ghost" style={{ height: 20, padding: '0 6px', fontSize: 11 }} onClick={(e) => { e.stopPropagation(); void openEditor(g.id, f.path) }}>
                      IDE
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
      {editing && (
        <LuaIdeModal
          filePath={editing.path}
          initialCode={editing.code}
          onSave={(code) => {
            doc.updateFigura({ customScripts: { ...(doc.figura.customScripts ?? {}), [editing.path]: code } })
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
