/**
 * A signed update: a new installer for one school's copy, wrapped so the
 * program can tell it is genuine before running it.
 *
 *   SSU1\n
 *   <header>.<signature>\n
 *   <the installer's bytes>
 *
 * The header is JSON — which school's copy, the version, the system, the
 * installer's size and SHA-256, and the release notes — and the signature is
 * the workshop's Ed25519 key over the header as written. The program refuses
 * an update for another school, another system or an older version, and one
 * whose installer does not match the hash.
 *
 * Node only: the factory and the program's main process.
 */
import crypto from 'node:crypto'

export const UPDATE_EXT = '.schoolupdate'
const MAGIC = Buffer.from('SSU1\n', 'ascii')

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')

/** The whole file, ready to write. `sign` gets the bytes to sign. */
export function encodeUpdate({ brand, appName, version, platform, notes }, installer, sign) {
  const header = b64url(Buffer.from(JSON.stringify({
    v: 1, brand, app: appName, version, platform, notes: notes || '',
    size: installer.length, sha256: crypto.createHash('sha256').update(installer).digest('hex'),
    made: new Date().toISOString(),
  }), 'utf8'))
  const line = Buffer.from(`${header}.${b64url(sign(Buffer.from(header, 'ascii')))}\n`, 'ascii')
  return Buffer.concat([MAGIC, line, installer])
}

/**
 * Reads the header and finds the installer, without trusting either yet.
 * Returns { info, signed, signature, installer } or null when it is not an update.
 */
export function parseUpdate(buf) {
  if (buf.length < MAGIC.length + 10 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) return null
  const end = buf.indexOf(0x0a, MAGIC.length)
  if (end < 0 || end - MAGIC.length > 16384) return null
  const m = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/.exec(buf.subarray(MAGIC.length, end).toString('ascii'))
  if (!m) return null
  let info
  try { info = JSON.parse(unb64url(m[1]).toString('utf8')) } catch { return null }
  if (!info || info.v !== 1 || typeof info.brand !== 'string' || typeof info.version !== 'string') return null
  return { info, signed: Buffer.from(m[1], 'ascii'), signature: unb64url(m[2]), installer: buf.subarray(end + 1) }
}

/** 1.0.10 is newer than 1.0.9: compared as numbers, part by part. */
export function isNewer(candidate, current) {
  const a = String(candidate).split('.').map((n) => parseInt(n, 10) || 0)
  const b = String(current).split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return false
}
