/**
 * A school's data file: their classes, subjects, students, staff and owner
 * account, prepared in the factory and opened by the program on first start.
 *
 *   SSD1.<payload>.<signature>
 *
 * The payload is the plan, gzipped; the signature is the workshop's Ed25519
 * key over the payload as written. A locked build checks it with the public key
 * it carries, and refuses a file made for another school's copy, so the file
 * can travel on a USB stick next to the installer.
 *
 * Kept out of the installer on purpose: a build made on GitHub then holds no
 * child's name, guardian or phone number.
 *
 * Node only (zlib): the factory and the program's main process.
 */
import zlib from 'node:zlib'

export const DATAPACK_EXT = '.schooldata'

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')

/** The text to write to the file. `sign` gets the bytes to sign and returns the signature. */
export function encodePack({ brand, appName, plan }, sign) {
  const payload = b64url(zlib.gzipSync(Buffer.from(JSON.stringify({ v: 1, brand, app: appName, made: new Date().toISOString(), plan }), 'utf8')))
  return `SSD1.${payload}.${b64url(sign(Buffer.from(payload, 'ascii')))}`
}

/** { payload, signed, signature } or null when the text is not a data file. */
export function parsePack(text) {
  const m = /SSD1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})/.exec(String(text ?? '').replace(/\s+/g, ''))
  if (!m) return null
  let payload
  try {
    payload = JSON.parse(zlib.gunzipSync(unb64url(m[1]), { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8'))
  } catch {
    return null
  }
  if (!payload || payload.v !== 1 || typeof payload.brand !== 'string' || !payload.plan) return null
  return { payload, signed: Buffer.from(m[1], 'ascii'), signature: unb64url(m[2]) }
}
