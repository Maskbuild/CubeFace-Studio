import { invoke } from '@tauri-apps/api/core'
import type { ProjectJson } from '../skin/doc'
import type { Rights } from '../skin/rights'
import { zip } from './zip'

export interface AvatarMeta {
  id: string
  name: string
  authors: string[]
  description: string
  files: number
  bytes: number
  importedAt: number
  thumb: string | null
  thumb3d?: string
  category?: string
  rights?: Rights
}

export interface MergeResult {
  out: string
  count: number
  renamed: { from: string; to: string }[]
}

export interface SkinEntry {
  project: ProjectJson
  thumb: string | null
}

export interface SavePayload {
  project: ProjectJson
  layers: Record<string, string> // layer id -> PNG data URL
  thumb: string | null
}

export interface Storage {
  listSkins(): Promise<SkinEntry[]>
  loadSkin(id: string): Promise<{ project: ProjectJson; layers: Record<string, string> } | null>
  saveSkin(p: SavePayload): Promise<boolean>
  deleteSkin(id: string): Promise<boolean>
  getGlobal<T>(name: string): Promise<T | null>
  setGlobal(name: string, value: unknown): Promise<boolean>
  getAsset(kind: string, id: string): Promise<string | null>
  setAsset(kind: string, id: string, dataUrl: string): Promise<boolean>
  deleteAsset(kind: string, id: string): Promise<boolean>
  exportFigura(folder: string, files: Record<string, string | Uint8Array>, attachIds?: string[]): Promise<string | null>
  /** One .zip with the avatar (and the chosen library avatars, separate or merged). */
  exportFiguraZip(name: string, files: Record<string, string | Uint8Array>, attachIds?: string[], merge?: boolean): Promise<string | null>
  listAvatars(): Promise<AvatarMeta[]>
  importAvatars(paths?: string[], archives?: boolean): Promise<{ added: AvatarMeta[]; failed: string[] } | null>
  updateAvatar(id: string, patch: { name?: string; category?: string; thumb3d?: string; rights?: Rights }): Promise<void>
  avatarFiles(id: string): Promise<{ path: string; size: number }[]>
  readAvatarFile(id: string, rel: string): Promise<string | null>
  deleteAvatar(id: string): Promise<boolean>
  mergeAvatars(ids: string[], current: { name: string; files: Record<string, string | Uint8Array> } | null, outName: string): Promise<MergeResult | null>
  /** Where the Minecraft client jar for a version was found (launcher name), or null. */
  mcFind(version: string): Promise<string | null>
  mcRead(version: string): Promise<Uint8Array | null>
  mcDownload(version: string): Promise<Uint8Array>
  pathForFile?(file: File): string
  setZoom?(factor: number): void
  openImage(): Promise<{ name: string; dataUrl: string } | null>
  savePng(dataUrl: string, name: string): Promise<string | null>
  saveFile(data: Uint8Array, name: string, ext: string, label: string): Promise<string | null>
}

declare global {
  interface Window {
    nkw?: Storage
  }
}

// ---- Browser fallback (vite dev:web) — IndexedDB key/value ----------------------------------
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('nkw-skin-figura', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('kv')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function kv<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction('kv', mode).objectStore('kv'))
    req.onsuccess = () => resolve(req.result as T)
    req.onerror = () => reject(req.error)
  })
}

function pickFile(): Promise<{ name: string; dataUrl: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.onchange = () => {
      const f = input.files?.[0]
      if (!f) return resolve(null)
      const r = new FileReader()
      r.onload = () => resolve({ name: f.name.replace(/\.[^.]+$/, ''), dataUrl: r.result as string })
      r.readAsDataURL(f)
    }
    input.click()
  })
}

const webStorage: Storage = {
  async listSkins() {
    const keys = await kv<string[]>('readonly', (s) => s.getAllKeys())
    const out: SkinEntry[] = []
    for (const k of keys.filter((k) => String(k).startsWith('skin:'))) {
      const v = await kv<SavePayload>('readonly', (s) => s.get(k))
      out.push({ project: v.project, thumb: v.thumb })
    }
    return out
  },
  async loadSkin(id) {
    return (await kv<SavePayload | undefined>('readonly', (s) => s.get('skin:' + id))) ?? null
  },
  async saveSkin(p) {
    await kv('readwrite', (s) => s.put(p, 'skin:' + p.project.id))
    return true
  },
  async deleteSkin(id) {
    await kv('readwrite', (s) => s.delete('skin:' + id))
    return true
  },
  async getGlobal<T>(name: string) {
    return ((await kv<T | undefined>('readonly', (s) => s.get('global:' + name))) ?? null) as T | null
  },
  async setGlobal(name, value) {
    await kv('readwrite', (s) => s.put(value, 'global:' + name))
    return true
  },
  async getAsset(kind, id) {
    return (await kv<string | undefined>('readonly', (s) => s.get(`asset:${kind}:${id}`))) ?? null
  },
  async setAsset(kind, id, dataUrl) {
    await kv('readwrite', (s) => s.put(dataUrl, `asset:${kind}:${id}`))
    return true
  },
  async deleteAsset(kind, id) {
    await kv('readwrite', (s) => s.delete(`asset:${kind}:${id}`))
    return true
  },
  // the browser build has no folder access: offer each file as a download instead
  async exportFigura(folder, files) {
    for (const [name, data] of Object.entries(files)) {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([data as BlobPart]))
      a.download = folder + '_' + name
      a.click()
    }
    return folder
  },
  // the browser build can only zip this avatar's own files
  async exportFiguraZip(name, files) {
    const safe = name.replace(/[^\w\- ]+/g, '').trim() || 'avatar'
    const data = zip(Object.entries(files).map(([n, d]) => ({ name: safe + '/' + n, data: d })))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data as BlobPart]))
    a.download = safe + '.zip'
    a.click()
    return safe + '.zip'
  },
  // avatar folders need the desktop app (no folder access in the browser build)
  async listAvatars() {
    return []
  },
  async importAvatars() {
    return null
  },
  async updateAvatar() {},
  async avatarFiles() {
    return []
  },
  async readAvatarFile() {
    return null
  },
  async deleteAvatar() {
    return false
  },
  async mergeAvatars() {
    return null
  },
  // dev server only: vite.web.config serves jars found on this computer at /__mc/<version>
  async mcFind(v) {
    const r = await fetch('/__mc/' + v, { method: 'HEAD' }).catch(() => null)
    return r?.ok ? 'dev server' : null
  },
  async mcRead(v) {
    const r = await fetch('/__mc/' + v).catch(() => null)
    return r?.ok ? new Uint8Array(await r.arrayBuffer()) : null
  },
  async mcDownload() {
    throw new Error('download needs the desktop app')
  },
  openImage: pickFile,
  async saveFile(data, name) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data as BlobPart]))
    a.download = name
    a.click()
    return name
  },
  async savePng(dataUrl, name) {
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = name
    a.click()
    return name
  }
}

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

const serializeFiles = (files: Record<string, string | Uint8Array>) =>
  Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? v : Array.from(v)]))

const tauriStorage: Storage = {
  listSkins: () => invoke('lib_list'),
  loadSkin: (id) => invoke('lib_load', { id }),
  saveSkin: (payload) => invoke('lib_save', { payload }),
  deleteSkin: (id) => invoke('lib_delete', { id }),
  getGlobal: (name) => invoke('global_get', { name }),
  setGlobal: (name, value) => invoke('global_set', { name, value }),
  getAsset: (kind, id) => invoke('asset_get', { kind, id }),
  setAsset: (kind, id, dataUrl) => invoke('asset_set', { kind, id, dataUrl }),
  deleteAsset: (kind, id) => invoke('asset_delete', { kind, id }),
  exportFigura: (folder, files, attachIds) => invoke('figura_export', { folder, files: serializeFiles(files), attachIds }),
  exportFiguraZip: (name, files) => invoke('figura_export_zip', { name, files: serializeFiles(files) }),
  listAvatars: () => invoke('avatars_list'),
  importAvatars: (paths, archives) => invoke('avatars_import', { paths, archives }),
  updateAvatar: (id, patch) => invoke('avatars_update', { id, patch }),
  avatarFiles: (id) => invoke('avatars_files', { id }),
  readAvatarFile: (id, rel) => invoke('avatars_read', { id, rel }),
  deleteAvatar: (id) => invoke('avatars_delete', { id }),
  async mergeAvatars(ids, current, outName) {
    const merged: Record<string, string | Uint8Array> = {}
    const renamed: { from: string; to: string }[] = []
    if (current) {
      for (const [k, v] of Object.entries(current.files)) merged[k] = v
    }
    const metas = await invoke<AvatarMeta[]>('avatars_list')
    const usedFolders = new Set<string>()
    for (const id of ids) {
      const m = metas.find((x) => x.id === id)
      const base = (m?.name ?? id).replace(/[^\w\- ]+/g, '').trim() || 'avatar'
      let folder = base
      for (let n = 2; usedFolders.has(folder.toLowerCase()); n++) folder = `${base}_${n}`
      usedFolders.add(folder.toLowerCase())
      const files = await invoke<{ path: string; size: number }[]>('avatars_files', { id })
      for (const f of files) {
        const content = await invoke<string | null>('avatars_read', { id, rel: f.path })
        if (content == null) continue
        const isApi = /^api\//i.test(f.path)
        const target = isApi ? `api/${f.path.slice(4)}` : `${folder}/${f.path}`
        if (isApi && merged[target] !== undefined) continue
        if (f.path.toLowerCase().endsWith('.lua')) {
          const prefix = folder.replace(/\s+/g, '_')
          const rewritten = content.replace(/\brequire\s*\(\s*(["'])([^"']+)\1\s*\)/g, (_m, q, mod) => {
            const relMod = mod.replace(/^\.\/?/, '')
            if (/^api\./i.test(relMod)) return `require(${q}api.${relMod.slice(4)}${q})`
            return `require(${q}${prefix}.${relMod}${q})`
          })
          merged[target] = rewritten
          if (rewritten !== content) renamed.push({ from: f.path, to: target })
        } else {
          merged[target] = content
        }
      }
    }
    const out = await invoke<string | null>('figura_export', { folder: outName, files: serializeFiles(merged) })
    return out ? { out, count: 1 + ids.length, renamed } : null
  },
  setZoom: (factor) => void invoke('set_zoom', { factor }),
  mcFind: (v) => invoke('mc_find', { v }),
  async mcRead(v) {
    const res = await invoke<number[] | null>('mc_read', { v })
    return res ? new Uint8Array(res) : null
  },
  async mcDownload(v) {
    const res = await invoke<number[]>('mc_download', { v })
    return new Uint8Array(res)
  },
  openImage: () => invoke('dialog_open_image'),
  saveFile: (data, defaultName, ext, label) => invoke('dialog_save_file', { data: Array.from(data), defaultName, ext, label }),
  savePng: (dataUrl, defaultName) => invoke('dialog_save_png', { dataUrl, defaultName })
}

export const storage: Storage = window.nkw ?? (isTauri ? tauriStorage : webStorage)
