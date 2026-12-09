/**
 * Running a school's build, on this computer or on GitHub, and putting what
 * comes out where a person looks for it:
 *
 *   Downloads/School Factory/<School>/<version>/
 *     <School>-Setup-<version>.exe          the installer, for the USB stick
 *     <School> <version> update.schoolupdate the same, as a signed update
 *
 * Every build gets the next version, a live log the page reads, and a line in
 * the school's build history.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ROOT, brandPath, clientDir, nextVersion, readBuilds, readSchool, readSettings, recordBuild, safeName,
  schoolOutput, buildToolsReady,
} from './store.mjs'
import * as github from './github.mjs'
import { reveal as revealSecret } from './secrets.mjs'
import { makeUpdate } from '../make-update.mjs'
import { makePack } from '../make-pack.mjs'
import { isLocked, makeLicense, publicKeyPem } from '../license-keys.mjs'
import { parseComputerList } from '../../shared/license.mjs'
import { unzip } from '../unzip.mjs'

/** Live logs, by build id. Kept in memory: the history keeps the outcome. */
const logs = new Map()

export function readLog(buildId, from = 0) {
  const lines = logs.get(buildId) ?? []
  return { lines: lines.slice(from), next: lines.length }
}

function logger(buildId) {
  const lines = []
  logs.set(buildId, lines)
  return (text) => {
    for (const line of String(text).replace(/\r/g, '').split('\n')) {
      if (!line.trim() || /dbus|bus\.cc|viz_main|command_buffer|GPU process|NODE_OPTION/.test(line)) continue
      lines.push(line)
      if (lines.length > 4000) lines.splice(0, 1000)
    }
  }
}

/** Running builds, one per school at a time. */
const running = new Set()

function begin(schoolId, where, extra) {
  if (running.has(schoolId)) throw new Error('This school is already being built. Wait for it to finish.')
  const school = readSchool(schoolId)
  const build = {
    id: github.newBuildId(), version: nextVersion(schoolId), where, status: 'running',
    started: new Date().toISOString(), finished: null, folder: null, files: [], message: null, ...extra,
  }
  recordBuild(schoolId, build)
  running.add(schoolId)
  return { school, build, log: logger(build.id) }
}

function finish(schoolId, build, patch) {
  running.delete(schoolId)
  return recordBuild(schoolId, { ...build, ...patch, finished: new Date().toISOString() })
}

/**
 * Copies a finished installer into the school's Downloads folder and wraps it
 * as a signed update beside it. Returns the files, for the history.
 */
function deliver(school, build, installers, log) {
  const folder = path.join(schoolOutput(school), build.version)
  fs.mkdirSync(folder, { recursive: true })
  const files = []
  for (const file of installers) {
    const target = path.join(folder, path.basename(file))
    fs.copyFileSync(file, target)
    files.push({ kind: 'installer', path: target })
    log(`  installer: ${target}`)
    if (/\.exe$/i.test(file) && isLocked(school)) {
      // The installer is what matters; an update file that cannot be signed
      // (the key locked after a restart) is said, not fatal.
      try {
        const u = makeUpdate({ brandFile: brandPath(school.id), installer: target, version: build.version, notes: build.notes, outDir: folder, platform: 'win32' })
        files.push({ kind: 'update', path: u.file })
        log(`  update:    ${u.file}`)
      } catch (e) {
        log(`  no update file: ${e.message}`)
      }
    }
  }
  return { folder, files }
}

/* ---------------- On this computer ---------------- */

/**
 * A build with the tools in node_modules. `passphrase` is the signing key's
 * password, when it has one: the build makes the licence for computers
 * entered in advance, and gets it through its environment.
 */
export function startLocalBuild({ schoolId, target = 'win', notes = '', passphrase = null }) {
  if (!buildToolsReady()) throw new Error('The build tools are not installed on this computer. Install them in Settings, or build on GitHub.')
  if (!['win', 'linux', 'dir'].includes(target)) throw new Error('Unknown package type.')
  const { school, build, log } = begin(schoolId, 'local', { target, notes })
  const out = path.join(ROOT, 'release', school.id, build.version)
  fs.rmSync(out, { recursive: true, force: true })
  log(`Building ${school.appName} ${build.version} on this computer`)

  const args = ['scripts/build-school.mjs', `brands/${school.id}.json`, `--${target}`, `--version=${build.version}`, `--out=${out}`]
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, FORCE_COLOR: '0', ...(passphrase ? { SCHOOL_KEY_PASSPHRASE: passphrase } : {}) },
  })
  child.stdout.on('data', log)
  child.stderr.on('data', log)
  child.on('error', (e) => { log(e.message); finish(schoolId, build, { status: 'failed', message: e.message }) })
  child.on('close', (code) => {
    if (code !== 0) {
      finish(schoolId, build, { status: 'failed', message: 'The build stopped. The reason is at the end of the log.' })
      return
    }
    try {
      const made = fs.existsSync(out) ? fs.readdirSync(out) : []
      const installers = made.filter((f) => /\.(exe|AppImage|deb)$/i.test(f)).map((f) => path.join(out, f))
      if (target === 'dir') {
        const unpacked = made.find((f) => f.endsWith('-unpacked'))
        log(`Ready: ${path.join(out, unpacked ?? '')}`)
        finish(schoolId, build, { status: 'done', folder: path.join(out, unpacked ?? ''), files: [] })
        return
      }
      if (!installers.length) throw new Error('The build finished but no installer was made.')
      const { folder, files } = deliver(school, { ...build }, installers, log)
      log('Ready.')
      finish(schoolId, build, { status: 'done', folder, files })
    } catch (e) {
      log(e.message)
      finish(schoolId, build, { status: 'failed', message: e.message })
    }
  })
  return build
}

/* ---------------- On GitHub ---------------- */

export function githubTarget() {
  const s = readSettings()
  return { repo: s.githubRepo, branch: s.githubBranch || 'main', token: revealSecret(s.githubToken) }
}

/**
 * What goes to GitHub for one school: its settings without the data section
 * (no spreadsheets, no owner PIN), its logo, the factory's public key, and a
 * licence for any computers entered in advance (a licence works only on those
 * computers, so it is not a secret).
 */
function cloudFiles(school) {
  const files = {}
  const brand = { ...school }
  delete brand.data
  if (brand.logo && fs.existsSync(path.resolve(ROOT, brand.logo))) {
    const name = `logo${path.extname(brand.logo)}`
    files[name] = fs.readFileSync(path.resolve(ROOT, brand.logo))
    brand.logo = `clients/${school.id}/${name}`
  } else {
    brand.logo = null
  }
  if (isLocked(school)) {
    files['license-public.pem'] = Buffer.from(publicKeyPem())
    if (school.license?.machines?.length) {
      const { activations, codes } = parseComputerList(school.license.machines.join('\n'))
      files['license.key'] = Buffer.from(makeLicense({
        brand: school.id, school: school.school?.name || school.appName, appName: school.appName,
        activations, codes, expires: school.license.expires ?? null,
      }).text + '\n')
    }
  }
  brand.license = isLocked(school) ? {} : false
  files['brand.json'] = Buffer.from(JSON.stringify(brand, null, 2) + '\n')
  return files
}

// Tests shorten the waits between looks at GitHub.
const POLL = Number(process.env.SCHOOL_FACTORY_POLL_MS) || 0
const sleep = (ms) => new Promise((r) => setTimeout(r, POLL || ms))

export function startCloudBuild({ schoolId, notes = '' }) {
  const target = githubTarget()
  if (!target.repo || !target.token) throw new Error('Connect a GitHub repository in Settings first.')
  const { school, build, log } = begin(schoolId, 'cloud', { target: 'win', notes })
  void followCloudBuild(school, build, target, log, true)
  return build
}

/**
 * Sends, starts, follows and downloads. Also used after the factory restarts
 * mid-build (`fresh` false): it picks the run up again by its build id.
 */
async function followCloudBuild(school, build, target, log, fresh) {
  const done = (patch) => finish(school.id, build, patch)
  try {
    if (fresh) {
      log(`Sending ${school.appName} ${build.version} to GitHub (${target.repo})`)
      const sha = await github.publish(target, `clients/${school.id}`, cloudFiles(school), `School factory: ${school.appName} ${build.version}`)
      log(`  committed ${sha.slice(0, 7)}`)
      await github.dispatch(target, { client: school.id, build_id: build.id, version: build.version, notes: String(build.notes ?? '').slice(0, 900) })
      log('  build started; waiting for a Windows machine on GitHub…')
    }
    let run = null
    for (let i = 0; i < 40 && !run; i++) {
      run = await github.findRun(target, build.id)
      if (!run) await sleep(i < 6 ? 5000 : 15000)
    }
    if (!run) throw new Error('GitHub did not start the build. Check the Actions tab of the repository.')
    recordBuild(school.id, { ...build, runUrl: run.url })
    log(`  following ${run.url}`)
    let last = ''
    const deadline = Date.now() + 120 * 60 * 1000
    while (run.status !== 'completed') {
      if (Date.now() > deadline) throw new Error('The build has taken more than two hours. Look at it on GitHub.')
      if (run.status !== last) { log(`  ${run.status === 'queued' ? 'waiting for a machine' : 'building'}…`); last = run.status }
      await sleep(20000)
      run = await github.findRun(target, build.id) ?? run
    }
    if (run.conclusion !== 'success') {
      throw new Error(`The build on GitHub ${run.conclusion === 'cancelled' ? 'was cancelled' : 'failed'}. Open it to see why: ${run.url}`)
    }
    const arts = (await github.artifacts(target, run.id)).filter((a) => !a.expired)
    if (!arts.length) throw new Error('The build finished but left nothing to download.')
    log(`  downloading the installer (${(arts[0].size / 1048576).toFixed(0)} MB)…`)
    const zip = await github.downloadArtifact(target, arts[0].id)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'school-factory-'))
    fs.writeFileSync(path.join(tmp, 'a.zip'), zip)
    unzip(path.join(tmp, 'a.zip'), path.join(tmp, 'out'))
    const installers = fs.readdirSync(path.join(tmp, 'out')).filter((f) => /\.exe$/i.test(f)).map((f) => path.join(tmp, 'out', f))
    if (!installers.length) throw new Error('The download had no installer in it.')
    const { folder, files } = deliver(school, build, installers, log)
    // The children's data never went to GitHub: it travels as a signed file.
    try {
      const pack = school.data ? makePack(brandPath(school.id), folder) : null
      if (pack) { files.push({ kind: 'data', path: pack.file }); log(`  data file: ${pack.file}`) }
    } catch (e) {
      log(`  no data file: ${e.message} (make it from the Data tab)`)
    }
    fs.rmSync(tmp, { recursive: true, force: true })
    log('Ready.')
    done({ status: 'done', folder, files, runUrl: run.url })
  } catch (e) {
    log(e.message)
    done({ status: 'failed', message: e.message })
  }
}


/** Builds on GitHub that were still going when the factory closed are followed again. */
export function resumeCloudBuilds(schoolIds) {
  const target = githubTarget()
  if (!target.repo || !target.token) return
  for (const id of schoolIds) {
    const b = readBuilds(id).find((x) => x.where === 'cloud' && x.status === 'running')
    if (!b || running.has(id)) continue
    running.add(id)
    const log = logger(b.id)
    log('Picking up the build on GitHub again…')
    try { void followCloudBuild(readSchool(id), b, target, log, false) } catch { running.delete(id) }
  }
}

/** A data file for the school, on its own, into its Downloads folder. */
export function makeDataFile(schoolId) {
  const school = readSchool(schoolId)
  if (!school.data) throw new Error('Attach the school\'s spreadsheets first (the Data tab).')
  return makePack(brandPath(schoolId), schoolOutput(school))
}

/** Installs Electron, electron-builder and the database driver for local builds. */
export function installBuildTools(onLog) {
  return new Promise((resolve) => {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    const step = (cmd, args, shell, next) => {
      const child = spawn(cmd, args, { cwd: ROOT, shell, env: { ...process.env, FORCE_COLOR: '0' } })
      child.stdout.on('data', onLog)
      child.stderr.on('data', onLog)
      child.on('error', (e) => { onLog(e.message); resolve(false) })
      child.on('close', (code) => (code === 0 ? next() : resolve(false)))
    }
    onLog('Downloading the build tools (5 to 15 minutes, once)…')
    // npm.cmd is a batch file: Windows starts those only through a shell (its
    // arguments here have no spaces). Node itself never goes through one.
    step(npm, ['install', '--no-audit', '--no-fund', '--ignore-scripts'], process.platform === 'win32', () =>
      step(process.execPath, ['scripts/setup.mjs'], false, () => resolve(true)))
  })
}

export { safeName, clientDir }
