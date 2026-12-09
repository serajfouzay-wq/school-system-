/**
 * What the factory remembers: the schools (one brand file each, plus their
 * logo, spreadsheets, build history and licences under clients/<id>/), its own
 * settings, and where finished files go.
 *
 * Finished files go to Downloads/School Factory/<school>/, which is where a
 * person looks for something they made, not inside the program's folder.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BRANDS = path.join(ROOT, 'brands')
const CLIENTS = path.join(ROOT, 'clients')

/** A folder name safe on every platform. */
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'school'

/** Plain enough for a Windows file name. */
export const safeName = (s) => String(s ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'School'

/** Brand files that are examples or the developer's own, not schools. */
const NOT_SCHOOLS = new Set(['default.json', 'example.json', 'alnoor.json'])

export function outputRoot() {
  const dir = path.join(os.homedir(), 'Downloads', 'School Factory')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function schoolOutput(school) {
  const dir = path.join(outputRoot(), safeName(school.appName))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function clientDir(id) {
  const dir = path.join(CLIENTS, slug(id))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export const brandPath = (id) => path.join(BRANDS, `${slug(id)}.json`)

export function readSchool(id) {
  const file = brandPath(id)
  if (!fs.existsSync(file)) throw new Error('There is no school with that name in the factory.')
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function listSchools() {
  if (!fs.existsSync(BRANDS)) return []
  return fs.readdirSync(BRANDS)
    .filter((f) => f.endsWith('.json') && !NOT_SCHOOLS.has(f))
    .map((f) => {
      try {
        const b = JSON.parse(fs.readFileSync(path.join(BRANDS, f), 'utf8'))
        const builds = readBuilds(b.id)
        return {
          id: b.id, appName: b.appName, appNameAr: b.appNameAr ?? null, color: b.color,
          school: b.school?.name ?? null, locked: b.license !== false,
          lastVersion: builds.find((x) => x.status === 'done')?.version ?? null,
          builds: builds.length,
        }
      } catch { return null }
    })
    .filter(Boolean)
    .sort((a, b) => a.appName.localeCompare(b.appName))
}

/**
 * Writes a school from the factory's form: the brand file, and the logo and
 * spreadsheets beside it. Files not sent this time are kept from before, so
 * changing a colour does not throw away the spreadsheets.
 */
export function saveSchool(form) {
  if (!String(form.appName ?? '').trim()) throw new Error('Give the program a name.')
  if (!/^#[0-9a-fA-F]{6}$/.test(String(form.color ?? ''))) throw new Error('Pick a colour.')
  const id = slug(form.id || form.appName)
  const dir = clientDir(id)
  const previous = fs.existsSync(brandPath(id)) ? readSchool(id) : null
  if (previous && form.isNew) throw new Error(`There is already a school called "${previous.appName}". Open it from the list instead.`)

  const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/')
  const write = (name, dataUrl) => {
    if (!dataUrl) return null
    const file = path.join(dir, name)
    fs.writeFileSync(file, Buffer.from(String(dataUrl).split(',').pop(), 'base64'))
    return rel(file)
  }

  const logo = form.logo === null
    ? null
    : write(`logo${path.extname(form.logoName || '.png') || '.png'}`, form.logo) ?? previous?.logo ?? null

  const data = { ...(previous?.data ?? {}) }
  for (const kind of ['classes', 'subjects', 'students', 'staff']) {
    if (form.files?.[kind] === null) delete data[kind]
    const written = write(`${kind}.csv`, form.files?.[kind])
    if (written) data[kind] = written
  }
  if (form.owner && (form.owner.name || form.owner.pin)) {
    data.owner = { name: form.owner.name || 'School Owner', username: 'owner', pin: form.owner.pin || '0000' }
  }
  if (!data.terms) data.terms = [
    { name: 'First Term', name_ar: 'الفصل الأول' },
    { name: 'Second Term', name_ar: 'الفصل الثاني' },
  ]

  const brand = {
    id,
    appName: String(form.appName).trim(),
    appNameAr: form.appNameAr?.trim() || null,
    color: form.color,
    logo,
    school: form.school ?? previous?.school ?? {},
    modules: form.modules ?? previous?.modules ?? {},
    notes: form.notes?.trim() || null,
  }
  const hasData = ['classes', 'subjects', 'students', 'staff'].some((k) => data[k]) || data.owner
  if (hasData) brand.data = data
  if (form.license === false) brand.license = false
  else if (form.machines?.length || form.expires) {
    brand.license = { ...(form.machines?.length ? { machines: form.machines } : {}), ...(form.expires ? { expires: form.expires } : {}) }
  }

  fs.mkdirSync(BRANDS, { recursive: true })
  fs.writeFileSync(brandPath(id), JSON.stringify(brand, null, 2) + '\n')
  return brand
}

/* ---------------- Builds ---------------- */

const buildsFile = (id) => path.join(clientDir(id), 'builds.json')

export function readBuilds(id) {
  try { return JSON.parse(fs.readFileSync(buildsFile(id), 'utf8')) } catch { return [] }
}

export function writeBuilds(id, builds) {
  fs.writeFileSync(buildsFile(id), JSON.stringify(builds.slice(0, 50), null, 2) + '\n')
}

/** Adds or replaces one build in the history (newest first). */
export function recordBuild(id, build) {
  const builds = readBuilds(id).filter((b) => b.id !== build.id)
  builds.unshift(build)
  writeBuilds(id, builds)
  return build
}

/**
 * The next version for a school: 1.0.1, 1.0.2 … one higher for every build
 * that was started, so no two installers of one school share a number.
 */
export function nextVersion(id) {
  const last = readBuilds(id).map((b) => Number(String(b.version).split('.')[2]) || 0)
  return `1.0.${(last.length ? Math.max(...last) : 0) + 1}`
}

/* ---------------- Licences ---------------- */

export function licenceHistory(id) {
  const dir = path.join(clientDir(id), 'licences')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) } catch { return null } })
    .filter(Boolean)
    .sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)))
}

export function recordLicence(id, entry, text) {
  const dir = path.join(clientDir(id), 'licences')
  fs.mkdirSync(dir, { recursive: true })
  const name = `${entry.issuedAt.replace(/[:.]/g, '-')}-${slug(entry.computers.join('+')).slice(0, 60)}`
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(entry, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, `${name}.schoollicense`), text + '\n')
}

/* ---------------- Settings ---------------- */

/**
 * The factory's own settings live in the person's profile, not in the program
 * folder, so a copy of the folder carries no GitHub token.
 */
const SETTINGS_DIR = path.join(os.homedir(), '.school-factory')
const SETTINGS = path.join(SETTINGS_DIR, 'settings.json')

export function readSettings() {
  try { return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) } catch { return {} }
}

export function writeSettings(patch) {
  const next = { ...readSettings(), ...patch }
  fs.mkdirSync(SETTINGS_DIR, { recursive: true })
  fs.writeFileSync(SETTINGS, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
  return next
}

/** Whether the local build tools (Electron, electron-builder, the database driver) are in place. */
export function buildToolsReady() {
  return fs.existsSync(path.join(ROOT, 'node_modules', '.setup-done')) &&
    fs.existsSync(path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js'))
}
