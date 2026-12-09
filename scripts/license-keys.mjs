/**
 * The workshop's signing key, and what it signs: licences, school data files
 * and update files.
 *
 * The key pair is made once, the first time it is needed, and kept in keys/ on
 * this machine. The private half never leaves: it is not in git, not in any
 * package, not sent anywhere. Every build carries the public half, which can
 * check a signature but cannot make one.
 *
 * The private half can be protected with a password. Then a copy of keys/
 * alone (a stolen laptop, a backup stick found by someone) cannot make
 * licences: the factory asks for the password once each time it starts.
 *
 * Lose keys/ and you can no longer activate new computers for the builds you
 * have already delivered (the ones already activated keep working). Keep a
 * copy of that folder somewhere safe, away from this computer.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  encodePayload, joinLicense, normaliseMachineCode, parseActivation, parseLicense,
} from '../shared/license.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const KEYS_DIR = path.join(ROOT, 'keys')
const PRIVATE = path.join(KEYS_DIR, 'license-private.pem')
const PUBLIC = path.join(KEYS_DIR, 'license-public.pem')

/** The unlocked private key, held only in this process's memory. */
let unlocked = null

/**
 * Whether a build is locked to the computers it is licensed for.
 *
 * Every client build is, unless its brand file says `"license": false` (a demo
 * to show a prospective school, say). The plain default build is the
 * developer's own and is never locked.
 */
/** The public key as PEM: what the factory commits with a school for a build on GitHub. */
export function publicKeyPem() {
  ensureKeys()
  return fs.readFileSync(PUBLIC, 'utf8')
}

export function isLocked(brand) {
  return brand.id !== 'default' && brand.license !== false
}

const README = 'These two files let you activate your clients\' copies of the School System.\n\n' +
  'Copy this whole folder somewhere safe (a USB stick you keep, not the one\n' +
  'you take to clients). If it is lost, the schools you have already set up\n' +
  'keep working, but you cannot activate a new or replaced computer for them\n' +
  'without building and installing their copy again.\n\n' +
  'Never give license-private.pem to anyone. Whoever has it (and its password,\n' +
  'if you set one) can activate copies of your system.\n'

/** Makes the key pair if there is none yet. Returns true if it was just made. */
export function ensureKeys(passphrase) {
  if (fs.existsSync(PRIVATE) && fs.existsSync(PUBLIC)) return false
  if (process.env.CI || process.env.SCHOOL_LICENSE_PUBLIC_KEY_FILE) {
    // A build on GitHub carries the factory's public key in with the school's
    // files. A key pair made there would lock the school to a key nobody has.
    throw new Error('No signing key here, and a build server must never make one. Commit the factory\'s public key with the school.')
  }
  if (fs.existsSync(PRIVATE) !== fs.existsSync(PUBLIC)) {
    // Half a pair is a copy gone wrong. Making a new pair here would quietly
    // orphan every build already delivered, so stop and say so instead.
    throw new Error(
      `keys/ has only one of license-private.pem and license-public.pem.\n` +
        `  Put the missing one back from your backup. A new pair would stop you\n` +
        `  activating computers for every school you have already delivered.`
    )
  }
  fs.mkdirSync(KEYS_DIR, { recursive: true })
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
  fs.writeFileSync(PRIVATE, exportPrivate(privateKey, passphrase), { mode: 0o600 })
  fs.writeFileSync(PUBLIC, publicKey.export({ type: 'spki', format: 'pem' }))
  fs.writeFileSync(path.join(KEYS_DIR, 'README - BACK THIS FOLDER UP.txt'), README)
  unlocked = privateKey
  return true
}

function exportPrivate(key, passphrase) {
  return passphrase
    ? key.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase })
    : key.export({ type: 'pkcs8', format: 'pem' })
}

/** What the factory shows about the key. */
export function keyState() {
  const exists = fs.existsSync(PRIVATE) && fs.existsSync(PUBLIC)
  const isProtected = exists && fs.readFileSync(PRIVATE, 'utf8').includes('ENCRYPTED')
  return {
    exists,
    protected: isProtected,
    unlocked: exists && (!isProtected || unlocked !== null),
    fingerprint: exists ? keyFingerprint() : null,
    folder: KEYS_DIR,
  }
}

/** Opens a password-protected key for this session. Throws with a plain message on a wrong password. */
export function unlock(passphrase) {
  try {
    unlocked = crypto.createPrivateKey({ key: fs.readFileSync(PRIVATE), passphrase: String(passphrase ?? '') })
  } catch {
    throw new Error('That password is not right.')
  }
  return keyState()
}

/** Puts a password on the key, or changes it. Needs the key open. */
export function protectKey(passphrase) {
  if (String(passphrase ?? '').length < 6) throw new Error('Choose a password of at least 6 characters.')
  const key = privateKey()
  fs.writeFileSync(PRIVATE, exportPrivate(key, passphrase), { mode: 0o600 })
  return keyState()
}

/**
 * The private key, ready to sign. A child process (a build started by the
 * factory) receives the password through its environment, never on a command
 * line.
 */
function privateKey() {
  if (unlocked) return unlocked
  ensureKeys()
  const pem = fs.readFileSync(PRIVATE, 'utf8')
  if (!pem.includes('ENCRYPTED')) return (unlocked = crypto.createPrivateKey(pem))
  if (process.env.SCHOOL_KEY_PASSPHRASE) return unlock(process.env.SCHOOL_KEY_PASSPHRASE) && unlocked
  throw new Error('Your signing key is locked. Open the factory\'s Licences page and enter its password.')
}

/** Copies keys/ into a dated folder inside `dest`. Returns the new folder. */
export function backupKeys(dest) {
  if (!keyState().exists) throw new Error('There is no signing key yet. It is made with the first locked build.')
  const target = path.join(dest, `School Factory keys ${new Date().toISOString().slice(0, 10)}`)
  fs.mkdirSync(target, { recursive: true })
  for (const f of fs.readdirSync(KEYS_DIR)) fs.copyFileSync(path.join(KEYS_DIR, f), path.join(target, f))
  return target
}

/** The public key as base64 DER, which is what a build carries. */
export function publicKeyForBuild() {
  const given = process.env.SCHOOL_LICENSE_PUBLIC_KEY_FILE
  if (given) return crypto.createPublicKey(fs.readFileSync(given)).export({ type: 'spki', format: 'der' }).toString('base64')
  ensureKeys()
  return crypto.createPublicKey(fs.readFileSync(PUBLIC)).export({ type: 'spki', format: 'der' }).toString('base64')
}

/** A short fingerprint, so two copies of keys/ can be told apart at a glance. */
export function keyFingerprint() {
  return crypto.createHash('sha256').update(Buffer.from(publicKeyForBuild(), 'base64')).digest('hex').slice(0, 12)
}

/** Signs bytes with the workshop's key. */
export function sign(bytes) {
  return crypto.sign(null, bytes, privateKey())
}

/** Checks bytes against the workshop's public key. */
export function verify(bytes, signature) {
  return crypto.verify(null, bytes, crypto.createPublicKey(fs.readFileSync(PUBLIC)), signature)
}

/**
 * Signs a licence for one school's build.
 *
 *   activations  activation codes (SSA1…) from the school's computers: the
 *                strong lock, on four hardware readings
 *   codes        short codes read out over the phone: the Windows id only
 *   expires      YYYY-MM-DD, or nothing for a licence with no end date
 *
 * Throws with a plain message for a code that is not one, or that belongs to
 * another school's copy.
 */
export function makeLicense({ brand, school, appName, activations = [], codes = [], machines = [], expires = null }) {
  if (!brand) throw new Error('Which school is this licence for?')
  const devices = []
  for (const text of activations) {
    const a = parseActivation(text)
    if (!a.ok) {
      throw new Error(a.reason === 'damaged'
        ? 'That activation code is incomplete or was changed. Ask the school to copy it again, or to save the activation file.'
        : 'That is not an activation code.')
    }
    if (a.brand !== brand) {
      throw new Error(`That activation code comes from "${a.app || a.brand}", not ${appName || brand}. Pick that school instead.`)
    }
    if (!devices.some((d) => d.g === a.device.g)) devices.push({ ...a.device, k: a.code })
  }
  const shortCodes = [...new Set([...codes, ...machines].map((m) => {
    const code = normaliseMachineCode(m)
    if (!code) throw new Error(`"${m}" is not a computer code. It looks like K7QF-3M9D-XW2P-A4TE.`)
    return code
  }))]
  if (!devices.length && !shortCodes.length) throw new Error('Paste the activation code from the school\'s screen, or open their activation file.')
  if (expires !== null && expires !== '' && expires !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(expires))) throw new Error('The end date must look like 2027-09-01.')
    if (String(expires) <= new Date().toISOString().slice(0, 10)) throw new Error('The end date must be in the future.')
  } else {
    expires = null
  }

  const payload = {
    v: 2,
    brand: String(brand),
    school: String(school || brand),
    ...(devices.length ? { devices } : {}),
    ...(shortCodes.length ? { machines: shortCodes } : {}),
    ...(expires ? { expires } : {}),
    issued: new Date().toISOString().slice(0, 10),
  }
  const encoded = encodePayload(payload)
  const text = joinLicense(encoded, sign(Buffer.from(encoded, 'ascii')))

  // Checked against the public key before it is handed over, so a damaged key
  // file shows up here and not at the client's desk.
  const parsed = parseLicense(text)
  if (!verify(parsed.signed, parsed.signature)) {
    throw new Error('The two files in keys/ do not belong together. Restore them from your backup.')
  }
  return { text, payload }
}
