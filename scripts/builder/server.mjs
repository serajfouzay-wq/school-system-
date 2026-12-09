/**
 * The School Factory: makes each school's copy of the system, activates their
 * computers, and keeps a record of both.
 *
 * Runs on this computer only (127.0.0.1) and opens in a browser. It needs
 * nothing but Node: builds can run on GitHub, and the build tools for building
 * here are installed only when asked for.
 *
 *   node scripts/builder/server.mjs [--open]
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MODULE_NAMES } from '../../shared/modules.mjs'
import { parseActivation, parseComputerList, LICENSE_EXT } from '../../shared/license.mjs'
import * as keys from '../license-keys.mjs'
import * as store from '../factory/store.mjs'
import * as builds from '../factory/builds.mjs'
import * as github from '../factory/github.mjs'
import { protect as protectSecret } from '../factory/secrets.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = store.ROOT
const PORT = Number(process.env.PORT) || 4321
// Started by double-clicking on Windows: open the page, and folders the person
// asks to see, instead of leaving them to find them.
const OPEN = process.argv.includes('--open')

/** Shows a web address or a folder the way the desktop would. */
function reveal(target, always = false) {
  if (!OPEN && !always) return
  const [cmd, args] =
    process.platform === 'win32' ? ['explorer.exe', [target]]
    : process.platform === 'darwin' ? ['open', [target]]
    : ['xdg-open', [target]]
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
  } catch { /* the path is shown on the page anyway */ }
}

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' })
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => {
      data += c
      if (data.length > 80 * 1024 * 1024) { reject(new Error('That is a very large upload')); req.destroy() }
    })
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}) } catch (e) { reject(e) } })
    req.on('error', reject)
  })

/** The signing key's password, once given, for builds started from here. */
let keyPassphrase = null

/** Background jobs that are not builds (installing the build tools). */
const jobs = new Map()

function state() {
  const settings = store.readSettings()
  const schools = store.listSchools()
  return {
    key: keys.keyState(),
    keysBackedUpAt: settings.keysBackedUpAt ?? null,
    schools,
    licensedAny: schools.some((s) => store.licenceHistory(s.id).length > 0),
    builtAny: schools.some((s) => s.lastVersion),
    tools: store.buildToolsReady(),
    github: { repo: settings.githubRepo ?? '', branch: settings.githubBranch ?? 'main', hasToken: Boolean(settings.githubToken), okAt: settings.githubOkAt ?? null },
    output: store.outputRoot(),
    modules: MODULE_NAMES,
  }
}

function schoolDetail(id) {
  const brand = store.readSchool(id)
  const files = {}
  for (const k of ['classes', 'subjects', 'students', 'staff']) {
    const rel = brand.data?.[k]
    if (rel && fs.existsSync(path.resolve(ROOT, rel))) {
      const text = fs.readFileSync(path.resolve(ROOT, rel), 'utf8')
      files[k] = { rows: Math.max(0, text.split(/\r?\n/).filter((l) => l.trim()).length - 1) }
    }
  }
  let logo = null
  if (brand.logo && fs.existsSync(path.resolve(ROOT, brand.logo))) {
    const ext = path.extname(brand.logo).slice(1).toLowerCase() || 'png'
    logo = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fs.readFileSync(path.resolve(ROOT, brand.logo)).toString('base64')}`
  }
  return { brand, files, logo, builds: store.readBuilds(id), licences: store.licenceHistory(id), output: store.schoolOutput(brand) }
}

/** Only folders the factory itself made may be opened from the page. */
function openable(p) {
  const full = path.resolve(String(p ?? ''))
  return [store.outputRoot(), path.join(ROOT, 'release'), keys.KEYS_DIR].some((root) => full === root || full.startsWith(root + path.sep))
}

const routes = {
  'GET /api/state': () => state(),
  'GET /api/school': (_, q) => schoolDetail(q.get('id')),
  'POST /api/school': (b) => schoolDetail(store.saveSchool(b).id),

  'POST /api/build': (b) => {
    // Builds sign things (the update file, an advance licence), so the key
    // must be open before one starts rather than fail at the end.
    if (keys.keyState().protected && !keys.keyState().unlocked) throw new Error('Enter your signing key\'s password first (Licences page).')
    if (b.where === 'cloud') return builds.startCloudBuild({ schoolId: b.id, notes: b.notes })
    return builds.startLocalBuild({ schoolId: b.id, target: b.target, notes: b.notes, passphrase: keyPassphrase })
  },
  'GET /api/build/log': (_, q) => {
    const job = jobs.get(q.get('id'))
    if (job) return { lines: job.lines.slice(Number(q.get('from')) || 0), next: job.lines.length, done: job.done, ok: job.ok }
    return builds.readLog(q.get('id'), Number(q.get('from')) || 0)
  },
  'POST /api/datafile': (b) => {
    const r = builds.makeDataFile(b.id)
    reveal(path.dirname(r.file))
    return r
  },

  // Licences
  'POST /api/license/identify': (b) => {
    const a = parseActivation(b.text)
    if (!a.ok) {
      const list = parseComputerList(b.text)
      if (list.codes.length && !list.bad.length) return { kind: 'codes', codes: list.codes }
      throw new Error(a.reason === 'damaged'
        ? 'That activation code is incomplete or was changed. Ask the school to save the activation file instead.'
        : 'Paste the activation code from the school\'s screen, or open their activation file.')
    }
    const school = store.listSchools().find((s) => s.id === a.brand)
    if (!school) throw new Error(`That code is from "${a.app || a.brand}", which is not a school in this factory.`)
    if (!school.locked) throw new Error(`${school.appName} was built unlocked, so it needs no activation.`)
    return { kind: 'activation', school: { id: school.id, appName: school.appName }, code: a.code }
  },
  'POST /api/license': (b) => {
    const school = store.readSchool(b.id)
    if (school.license === false) throw new Error(`${school.appName} was built unlocked, so it needs no activation.`)
    const { activations, codes, bad } = parseComputerList(b.text)
    if (bad.length) throw new Error(`"${bad[0].slice(0, 40)}" is not an activation code or a computer code.`)
    const { text, payload } = keys.makeLicense({
      brand: school.id, school: school.school?.name || school.appName, appName: school.appName,
      activations, codes, expires: b.expires || null,
    })
    const computers = [...(payload.devices ?? []).map((d) => d.k), ...(payload.machines ?? [])]
    const folder = path.join(store.schoolOutput(school), 'licences')
    fs.mkdirSync(folder, { recursive: true })
    const fileName = `${store.safeName(school.appName)} - ${computers[0]}${LICENSE_EXT}`
    fs.writeFileSync(path.join(folder, fileName), text + '\n')
    store.recordLicence(school.id, {
      issuedAt: new Date().toISOString(), computers, strong: Boolean(payload.devices?.length),
      expires: payload.expires ?? null, note: String(b.note ?? '').slice(0, 200),
    }, text)
    return { text, file: path.join(folder, fileName), fileName, folder, computers, expires: payload.expires ?? null }
  },

  // The signing key
  'POST /api/key/create': (b) => {
    if (b.password && String(b.password).length < 6) throw new Error('Choose a password of at least 6 characters.')
    keys.ensureKeys(b.password || undefined)
    if (b.password) keyPassphrase = b.password
    return keys.keyState()
  },
  'POST /api/key/unlock': (b) => { const s = keys.unlock(b.password); keyPassphrase = b.password; return s },
  'POST /api/key/protect': (b) => { const s = keys.protectKey(b.password); keyPassphrase = b.password; return s },
  'POST /api/key/backup': () => {
    const folder = keys.backupKeys(path.join(store.outputRoot(), 'Key backups'))
    store.writeSettings({ keysBackedUpAt: new Date().toISOString() })
    reveal(folder)
    return { folder }
  },

  // GitHub
  'POST /api/github': async (b) => {
    const patch = { githubRepo: String(b.repo ?? '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, ''), githubBranch: String(b.branch ?? 'main').trim() || 'main' }
    if (b.token) patch.githubToken = protectSecret(String(b.token).trim())
    store.writeSettings({ ...patch, githubOkAt: null })
    return state().github
  },
  'POST /api/github/test': async () => {
    const r = await github.checkRepo(builds.githubTarget())
    store.writeSettings({ githubOkAt: new Date().toISOString() })
    return r
  },

  // Build tools for building on this computer
  'POST /api/tools/install': () => {
    const id = `tools-${Date.now()}`
    const job = { lines: [], done: false, ok: false }
    jobs.set(id, job)
    const log = (t) => { for (const l of String(t).split(/\r?\n/)) if (l.trim()) job.lines.push(l) }
    builds.installBuildTools(log).then((ok) => { job.done = true; job.ok = ok; log(ok ? 'Build tools ready.' : 'The build tools could not be installed. Check the internet and try again.') })
    return { id }
  },

  'POST /api/open': (b) => {
    if (!openable(b.path)) throw new Error('That folder is not one the factory made.')
    reveal(path.resolve(b.path), true)
    return { ok: true }
  },
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)
  // Only this computer's own browser: refuse pages from elsewhere that try to
  // drive the factory through the visitor's browser.
  const origin = req.headers.origin
  if (origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return send(res, 403, { error: 'Not allowed' })

  if (req.method === 'GET' && url.pathname === '/') return send(res, 200, fs.readFileSync(path.join(HERE, 'page.html'), 'utf8'), 'text/html')
  if (req.method === 'GET' && url.pathname === '/playbook') return send(res, 200, fs.readFileSync(path.join(ROOT, 'PLAYBOOK.html'), 'utf8'), 'text/html')
  if (req.method === 'GET' && url.pathname === '/palette.mjs') {
    return send(res, 200, fs.readFileSync(path.join(ROOT, 'shared', 'palette.mjs'), 'utf8'), 'text/javascript')
  }

  const route = routes[`${req.method} ${url.pathname}`]
  if (!route) return send(res, 404, { error: 'Not found' })
  try {
    const body = req.method === 'POST' ? await readBody(req) : {}
    send(res, 200, (await route(body, url.searchParams)) ?? {})
  } catch (e) {
    send(res, 400, { error: e.message })
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  The School Factory is open at  http://localhost:${PORT}\n`)
  console.log('  Open that address in your browser. Close this window when you are done.\n')
  reveal(`http://localhost:${PORT}`)
  builds.resumeCloudBuilds(store.listSchools().map((s) => s.id))
})

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE'
    ? `\n  The factory is already running. Open http://localhost:${PORT} in your browser.\n`
    : `\n  The factory could not start: ${e.message}\n`)
  reveal(`http://localhost:${PORT}`)
  process.exitCode = 1
})
