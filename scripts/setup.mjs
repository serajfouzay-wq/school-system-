/**
 * Gets a fresh checkout ready to build, without compiling anything.
 *
 *   npm install        (scripts are off: see .npmrc)
 *   npm run setup
 *
 * Two things need more than npm's plain download: Electron fetches its own
 * program, and better-sqlite3 needs its native driver. npm's usual way of
 * getting that driver builds it for the installed Node and, for a Node newer
 * than better-sqlite3's published downloads, falls back to compiling it — which
 * needs Python and Visual Studio. The program only ever runs it inside
 * Electron, so this fetches the ready-made Electron build instead. Nothing here
 * depends on which Node is installed.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { ROOT } from './tools.mjs'
import { unzip } from './unzip.mjs'

const require = createRequire(import.meta.url)
const { detectFormat, installPrebuild } = require('../build/native-prebuild.cjs')

const step = (n, text) => console.log(`\n  ${n}/3  ${text}`)
const fail = (text, e) => {
  console.error(`\n  Setup stopped: ${text}\n  ${e?.message ?? ''}\n`)
  process.exit(1)
}

step(1, 'Electron')
try {
  await installElectron()
} catch (e) {
  fail('Electron could not be downloaded. Check the internet connection and try again.', e)
}

step(2, 'the database driver')
const driver = path.join(ROOT, 'node_modules/better-sqlite3/build/Release/better_sqlite3.node')
const expected = { win32: 'windows', darwin: 'mac', linux: 'linux' }[process.platform]
try {
  const binary = await installPrebuild(driver, process.platform, process.arch)
  if (detectFormat(driver) !== expected) throw new Error(`got a ${detectFormat(driver)} build`)
  console.log(`  ready (${(binary.length / 1024).toFixed(0)} KB)`)
} catch (e) {
  fail('the database driver could not be downloaded. Check the internet connection and try again.', e)
}

step(3, 'checking they work together')
try {
  // Electron run as Node: the same runtime the program uses, so this proves the
  // driver loads there, not merely that a file arrived.
  const out = execFileSync(require('electron'), ['-e',
    "const D=require('better-sqlite3');console.log(new D(':memory:').prepare('select 41+1 as x').get().x)"],
    { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' })
  if (out.trim() !== '42') throw new Error(out)
  console.log('  ok')
} catch (e) {
  fail('the database driver did not load in Electron.', e)
}

fs.writeFileSync(path.join(ROOT, 'node_modules', '.setup-done'), new Date().toISOString() + '\n')
console.log('\n  Setup complete.\n')

/**
 * Electron, downloaded and unpacked here rather than by its own install script.
 *
 * That script unpacks with extract-zip, which on Node 26 stops partway through
 * and exits as though it had finished, leaving a dist/ folder with nothing but
 * `locales` in it. The download itself is fine, and checked against the
 * checksums Electron ships, so only the unpacking is done differently.
 */
async function installElectron() {
  const pkg = path.join(ROOT, 'node_modules/electron')
  const { version } = require(path.join(pkg, 'package.json'))
  const exe = { win32: 'electron.exe', darwin: 'Electron.app/Contents/MacOS/Electron' }[process.platform] ?? 'electron'
  const dist = path.join(pkg, 'dist')

  const ready = () => {
    try {
      return fs.readFileSync(path.join(dist, 'version'), 'utf8').trim().replace(/^v/, '') === version &&
        fs.readFileSync(path.join(pkg, 'path.txt'), 'utf8') === exe &&
        fs.existsSync(path.join(dist, exe))
    } catch {
      return false
    }
  }
  if (ready()) return console.log(`  already there (${version})`)

  const { downloadArtifact } = require('@electron/get')
  const zip = await downloadArtifact({
    version,
    artifactName: 'electron',
    platform: process.platform,
    arch: process.arch,
    checksums: require(path.join(pkg, 'checksums.json')),
  })
  fs.rmSync(dist, { recursive: true, force: true })
  const count = unzip(zip, dist)

  // What Electron's own script does after unpacking.
  const types = path.join(dist, 'electron.d.ts')
  if (fs.existsSync(types)) fs.renameSync(types, path.join(pkg, 'electron.d.ts'))
  fs.writeFileSync(path.join(pkg, 'path.txt'), exe)
  if (!ready()) throw new Error(`unpacked ${count} files but ${exe} is not among them`)
  console.log(`  ready (${version}, ${count} files)`)
}
