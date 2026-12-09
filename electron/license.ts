import { app } from 'electron'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import brand from './brand'
import {
  ACTIVATION_EXT, LICENSE_EXT, encodeActivation, extractLicense, formatMachineCode, matchDevice,
  normaliseReading, parseLicense,
} from '../shared/license.mjs'
import type { DeviceHashes } from '../shared/license.mjs'
import type { FoundLicense, LicenseProblem, LicenseStatus } from '../shared/types'

/**
 * Keeps a school's copy on the school's computers.
 *
 * A client build carries the workshop's public key. On start it reads this
 * computer's identity and looks for a licence, signed by the workshop, that
 * names this build and this computer. Without one, the program shows the
 * activation screen and nothing else: every other action is refused by the
 * main process, so the school's data stays closed.
 *
 * The computer's identity is four readings — the Windows installation id, the
 * processor, the motherboard serial and the system disk's serial — each hashed
 * with this school's id. Copying the installed program, its data folder, its
 * installer, or the whole disk to another computer changes them, no licence
 * names the result, and the copy does not open. Making a licence needs the
 * private key, which never leaves the workshop.
 *
 * A build without a key (the plain default build, or a demo made with
 * `"license": false`) is not locked at all.
 */

const FILE_NAME = 'license.key'
const STATE_FILE = 'license.state'
/** How far back the clock may go before an expiring licence stops trusting it. */
const CLOCK_SLACK_MS = 2 * 24 * 60 * 60 * 1000

interface Readings { guid: string; cpu: string; board: string; disk: string }

const run = (file: string, args: string[], timeout = 15_000): string => {
  try {
    return execFileSync(file, args, { encoding: 'utf8', windowsHide: true, timeout, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

/** The raw readings. Any one may come back empty; the Windows id may not. */
function readHardware(): Readings {
  const r: Readings = { guid: '', cpu: '', board: '', disk: '' }
  try {
    if (process.platform === 'win32') {
      const sys = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
      const reg = path.join(sys, 'reg.exe')
      const value = (key: string, name: string) =>
        new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`, 'i').exec(run(reg, ['query', key, '/v', name, '/reg:64']))?.[1]?.trim() ?? ''
      // MachineGuid is written when Windows is installed and survives updates.
      r.guid = value('HKLM\\SOFTWARE\\Microsoft\\Cryptography', 'MachineGuid')
      r.cpu = value('HKLM\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0', 'ProcessorNameString')
      // One PowerShell call for both WMI readings: it is the slow part.
      const ps = path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const out = run(ps, ['-NoProfile', '-NonInteractive', '-Command',
        "$b=(Get-CimInstance Win32_BaseBoard).SerialNumber; $d=(Get-CimInstance Win32_LogicalDisk -Filter \"DeviceID='C:'\").VolumeSerialNumber; \"B=$b\"; \"D=$d\""])
      r.board = /^B=(.*)$/m.exec(out)?.[1]?.trim() ?? ''
      r.disk = /^D=(.*)$/m.exec(out)?.[1]?.trim() ?? ''
      if (!r.disk) {
        // `vol` prints the same serial as XXXX-XXXX in any language.
        r.disk = /([0-9A-F]{4})-([0-9A-F]{4})/i.exec(run(path.join(sys, 'cmd.exe'), ['/d', '/c', 'vol', 'C:']))?.slice(1).join('') ?? ''
      }
    } else if (process.platform === 'darwin') {
      const io = run('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
      r.guid = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(io)?.[1] ?? ''
      r.board = /"IOPlatformSerialNumber"\s*=\s*"([^"]+)"/.exec(io)?.[1] ?? ''
      r.cpu = run('sysctl', ['-n', 'machdep.cpu.brand_string']).trim()
    } else {
      for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        if (!r.guid && fs.existsSync(file)) r.guid = fs.readFileSync(file, 'utf8').trim()
      }
      r.cpu = /^model name\s*:\s*(.+)$/m.exec(safeRead('/proc/cpuinfo'))?.[1] ?? ''
      r.board = safeRead('/sys/class/dmi/id/board_serial').trim()
      r.disk = run('findmnt', ['-no', 'UUID', '/']).trim()
    }
  } catch (e) {
    console.error('[license] could not read this computer\'s identity:', (e as Error).message)
  }
  return r
}

function safeRead(file: string): string {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}

let readings: Readings | undefined
const hw = () => (readings ??= readHardware())

/**
 * This computer's short code, as the school reads it out: K7QF-3M9D-XW2P-A4TE.
 * Hashed, so the code says nothing about the computer beyond being its own.
 * Version 1 licences name computers by it.
 */
export function getMachineCode(): string | null {
  const guid = hw().guid
  return guid
    ? formatMachineCode(crypto.createHash('sha256').update(`school-system:${guid.trim().toLowerCase()}`).digest())
    : null
}

/** The four readings, each hashed with this school's id: what version 2 licences name. */
export function getDevice(): DeviceHashes | null {
  const r = hw()
  if (!r.guid) return null
  const h = (part: string, raw: string) => {
    const v = normaliseReading(raw)
    if (!v) return ''
    return crypto.createHmac('sha256', `school-system/${brand.id}`).update(`hw/v2|${part}|${v}`).digest('base64url').slice(0, 16)
  }
  return { g: h('guid', r.guid), c: h('cpu', r.cpu), m: h('board', r.board), d: h('disk', r.disk) }
}

/** What this computer sends to be activated, as text and as a file's contents. */
export function activationCode(): string | null {
  const device = getDevice()
  const code = getMachineCode()
  if (!device || !code) return null
  return encodeActivation({ brand: brand.id, app: brand.appName, code, device })
}

function publicKey(): crypto.KeyObject | null {
  if (!brand.licenseKey) return null
  return crypto.createPublicKey({ key: Buffer.from(brand.licenseKey, 'base64'), format: 'der', type: 'spki' })
}

/** Where an activated licence is kept: beside the school's data. */
function savedFile(): string {
  return path.join(app.getPath('userData'), FILE_NAME)
}

/** A licence made for this computer before the build, carried inside it. */
function shippedFile(): string {
  return path.join(process.resourcesPath ?? '', 'preseed', FILE_NAME)
}

const today = () => new Date().toISOString().slice(0, 10)

/**
 * The latest moment this program has seen, so setting the clock back cannot
 * stretch a licence with an end date. Kept beside the data; only consulted for
 * licences that expire.
 */
function clockWentBack(): boolean {
  const file = path.join(app.getPath('userData'), STATE_FILE)
  let seen = 0
  try { seen = Number(JSON.parse(fs.readFileSync(file, 'utf8')).seen) || 0 } catch { /* first run */ }
  const now = Date.now()
  if (seen && now < seen - CLOCK_SLACK_MS) return true
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ seen: Math.max(seen, now) }))
  } catch { /* checked again next start */ }
  return false
}

type Checked = Omit<LicenseStatus, 'required' | 'machineCode' | 'activationCode'>

/** Checks one licence text against this build and this computer. */
function check(text: string): Checked {
  const fail = (problem: LicenseProblem): Checked => ({ licensed: false, school: null, issued: null, expires: null, problem })
  const key = publicKey()
  const parsed = parseLicense(text)
  if (!key || !parsed) return fail('invalid')

  let genuine = false
  try {
    genuine = crypto.verify(null, parsed.signed, key, parsed.signature)
  } catch {
    genuine = false
  }
  if (!genuine) return fail('invalid')

  const { payload } = parsed
  if (payload.v !== 1 && payload.v !== 2) return fail('invalid')
  if (payload.brand !== brand.id) return fail('otherSchool')

  const code = getMachineCode()
  const device = getDevice()
  if (!code || !device) return fail('noComputerCode')
  const byCode = Array.isArray(payload.machines) && payload.machines.includes(code)
  const byDevice = Array.isArray(payload.devices) && payload.devices.some((d) => matchDevice(d, device))
  if (!byCode && !byDevice) return fail('otherComputer')

  const expires = typeof payload.expires === 'string' ? payload.expires : null
  if (expires) {
    if (clockWentBack()) return { ...fail('clockBack'), expires }
    if (today() > expires) return { ...fail('expired'), school: payload.school ?? null, expires }
  }
  return { licensed: true, school: payload.school ?? null, issued: payload.issued ?? null, expires, problem: null }
}

let cached: LicenseStatus | null = null

export function licenseStatus(): LicenseStatus {
  if (cached) return cached
  const required = Boolean(brand.licenseKey)
  const machineCode = getMachineCode()
  if (!required) {
    cached = { required, licensed: true, machineCode, activationCode: null, school: null, issued: null, expires: null, problem: null }
    return cached
  }

  // The worst problem found is the one reported: a licence for another
  // computer says more about what happened than "none found".
  let best: Checked = {
    licensed: false, school: null, issued: null, expires: null, problem: machineCode ? 'missing' : 'noComputerCode',
  }
  for (const file of [savedFile(), shippedFile()]) {
    let text: string
    try {
      if (!fs.existsSync(file)) continue
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const result = check(text)
    if (result.licensed) {
      best = result
      // A licence that came inside the package is copied beside the data, so
      // a later build made without this computer's code still opens here.
      if (file !== savedFile()) {
        try { fs.writeFileSync(savedFile(), extractLicense(text) + '\n') } catch { /* it still works from the package */ }
      }
      break
    }
    if (best.problem === 'missing') best = result
  }
  cached = { required, machineCode, activationCode: activationCode(), ...best }
  return cached
}

/** True when this copy may open the school's data on this computer. */
export function isLicensed(): boolean {
  return licenseStatus().licensed
}

/**
 * Activates this computer with a licence — pasted, or read from a file. A
 * licence that does not fit is refused and nothing is saved, so a mistake can
 * never replace a licence that works.
 */
export function activate(text: string): LicenseStatus {
  const result = check(String(text ?? ''))
  if (!result.licensed) {
    return { required: Boolean(brand.licenseKey), machineCode: getMachineCode(), activationCode: activationCode(), ...result }
  }
  const line = extractLicense(text)!
  fs.mkdirSync(path.dirname(savedFile()), { recursive: true })
  fs.writeFileSync(savedFile(), line + '\n')
  cached = null
  return licenseStatus()
}

/** Reads a licence file the school picked, refusing anything that is plainly not one. */
export function activateFromFile(file: string): LicenseStatus {
  const size = fs.statSync(file).size
  if (size > 64 * 1024) {
    return {
      required: true, licensed: false, machineCode: getMachineCode(), activationCode: activationCode(),
      school: null, issued: null, expires: null, problem: 'invalid',
    }
  }
  return activate(fs.readFileSync(file, 'utf8'))
}

/** Writes this computer's activation file where the school chose (a USB stick). */
export function saveActivation(file: string): string {
  const code = activationCode()
  if (!code) throw new Error('This computer did not give its identity, so it cannot be activated.')
  fs.writeFileSync(file, code + '\n')
  return file
}

export function activationFileName(): string {
  const safe = brand.appName.replace(/[<>:"/\\|?*]/g, '').trim() || 'School System'
  return `${safe} - ${getMachineCode() ?? 'computer'}${ACTIVATION_EXT}`
}

/** Removable drives and mounted sticks: where a licence file from the workshop turns up. */
function driveRoots(): string[] {
  if (process.platform === 'win32') {
    const roots: string[] = []
    for (let c = 68; c <= 90; c++) {           // D: to Z:; C: is the system disk
      const root = `${String.fromCharCode(c)}:\\`
      try { if (fs.existsSync(root)) roots.push(root) } catch { /* empty card reader */ }
    }
    return roots
  }
  const roots: string[] = []
  for (const base of ['/media', '/run/media', '/Volumes']) {
    try {
      for (const a of fs.readdirSync(base)) {
        const p = path.join(base, a)
        roots.push(p)
        try { for (const b of fs.readdirSync(p)) roots.push(path.join(p, b)) } catch { /* not a folder */ }
      }
    } catch { /* not on this system */ }
  }
  return roots
}

/** Licence files near the top of a drive: the root and two folders down, a bounded look. */
function licenceFilesIn(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries.slice(0, 400)) {
      const p = path.join(dir, e.name)
      if (e.isFile() && e.name.toLowerCase().endsWith(LICENSE_EXT)) found.push(p)
      else if (e.isDirectory() && depth < 2 && !e.name.startsWith('.') && !/^(\$|System Volume Information|Windows|Program Files)/i.test(e.name)) walk(p, depth + 1)
      if (found.length > 50) return
    }
  }
  walk(root, 0)
  return found
}

/**
 * Looks on every USB stick for a licence that opens this copy on this
 * computer. Only one that would work is offered, so the school never presses
 * a button that then fails.
 */
export function findLicenceOnDrives(): FoundLicense | null {
  const extra = [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Downloads')]
  for (const root of [...driveRoots(), ...extra]) {
    for (const file of licenceFilesIn(root)) {
      try {
        if (fs.statSync(file).size > 64 * 1024) continue
        const result = check(fs.readFileSync(file, 'utf8'))
        if (result.licensed) return { file, school: result.school }
      } catch { /* unreadable: skip */ }
    }
  }
  return null
}
