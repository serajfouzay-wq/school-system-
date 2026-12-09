/**
 * The licence format, shared by the workshop that issues licences and the
 * program that checks them.
 *
 * A licence is one line of text:
 *
 *   SSL1.<payload>.<signature>
 *
 * The payload is JSON — which school's build it is for and which computers may
 * run it — and the signature is Ed25519 over the payload exactly as written.
 * Only the workshop holds the private key, so only the workshop can make a
 * licence; each build carries the public key, so it can check one without a
 * network. Being one line of plain text, a licence can travel as a file on a
 * USB stick or be pasted from a WhatsApp message.
 *
 * Version 1 licences name computers by a short code from Windows' installation
 * id alone. Version 2 licences name *devices*: four hardware readings (the
 * Windows id, the processor, the motherboard serial and the system disk's
 * serial), each hashed with the school's id, so a copy of the disk in another
 * computer, or a licence for another school, does not match. Both versions
 * are still accepted.
 *
 * Plain JavaScript so node (the workshop) and vite (the app) share one copy.
 */

export const LICENSE_PREFIX = 'SSL1'
export const ACTIVATION_PREFIX = 'SSA1'

/** File extensions, so a school's USB stick shows plainly what each file is. */
export const LICENSE_EXT = '.schoollicense'
export const ACTIVATION_EXT = '.schoolactivation'

/* ---------------- Computer codes ---------------- */

// Crockford's base32: no I, L, O or U, so a code read aloud over the phone or
// copied by hand cannot be mistaken for another.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** 80 bits as sixteen characters, grouped in fours: K7QF-3M9D-XW2P-A4TE. */
export function formatMachineCode(bytes) {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes.slice(0, 10)) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  return out.match(/.{4}/g).join('-')
}

/**
 * Tidies a code however it was typed: lower case, spaces, missing dashes, and
 * the letters people write for the digits that look like them.
 * Returns null for anything that cannot be a code.
 */
export function normaliseMachineCode(input) {
  const raw = String(input ?? '')
    .toUpperCase()
    .replace(/[O]/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-Z]/g, '')
  if (raw.length !== 16 || [...raw].some((c) => !ALPHABET.includes(c))) return null
  return raw.match(/.{4}/g).join('-')
}

/**
 * Every code in a list typed or pasted by a person: one per line, or separated
 * by commas. Returns the tidy codes and anything that was not one, so the
 * caller can say which entry was wrong.
 */
export function parseMachineCodes(text) {
  const codes = []
  const bad = []
  for (const item of String(text ?? '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)) {
    const one = normaliseMachineCode(item)
    if (one) { codes.push(one); continue }
    // Several codes on one line with only spaces between them.
    const parts = item.split(/\s+/).map(normaliseMachineCode)
    if (parts.length > 1 && parts.every(Boolean)) codes.push(...parts)
    else bad.push(item)
  }
  return { codes: [...new Set(codes)], bad }
}

/**
 * Computers typed or pasted into the workshop: activation codes (SSA1…, the
 * strong kind) and short codes (read out over the phone), one per line or
 * separated by commas.
 */
export function parseComputerList(text) {
  const activations = []
  const codes = []
  const bad = []
  for (const item of String(text ?? '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)) {
    if (/SSA1\./.test(item.replace(/\s+/g, ''))) { activations.push(item.replace(/\s+/g, '')); continue }
    const one = normaliseMachineCode(item)
    if (one) { codes.push(one); continue }
    const parts = item.split(/\s+/).map(normaliseMachineCode)
    if (parts.length > 1 && parts.every(Boolean)) codes.push(...parts)
    else bad.push(item)
  }
  return { activations: [...new Set(activations)], codes: [...new Set(codes)], bad }
}

/* ---------------- The licence text ---------------- */

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')

/** The bytes the signature covers. */
export function encodePayload(payload) {
  return b64url(Buffer.from(JSON.stringify(payload), 'utf8'))
}

export function joinLicense(encodedPayload, signature) {
  return `${LICENSE_PREFIX}.${encodedPayload}.${b64url(signature)}`
}

// An Ed25519 signature is always 64 bytes: 86 characters here. Fixing the
// length is what lets a licence be found with other words run straight on after
// it, which is what happens once a pasted message loses its line breaks.
const LICENSE_PATTERN = /SSL1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})/

/**
 * Pulls a licence out of whatever it arrived in — a file with a blank line at
 * the end, a WhatsApp message with a greeting around it, a paste that picked up
 * a line break halfway through — as the single line it was issued as.
 * Returns null when there is no licence in the text at all.
 */
export function extractLicense(text) {
  return LICENSE_PATTERN.exec(String(text ?? '').replace(/\s+/g, ''))?.[0] ?? null
}

/** The licence's parts, or null when there is no licence in the text. */
export function parseLicense(text) {
  const line = extractLicense(text)
  if (!line) return null
  const [, encodedPayload, encodedSignature] = LICENSE_PATTERN.exec(line)
  let payload
  try {
    payload = JSON.parse(unb64url(encodedPayload).toString('utf8'))
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object') return null
  return { payload, signed: Buffer.from(encodedPayload, 'ascii'), signature: unb64url(encodedSignature) }
}

/* ---------------- Activation codes (version 2) ---------------- */

/*
 * What a computer sends to be activated: which school's copy it is running,
 * its short code (to read out and to recognise it later), and its four
 * hardware hashes. Not secret: the hashes say nothing about the computer, and
 * only the workshop can turn a code into a licence.
 *
 *   SSA1.<payload>.<check>
 *
 * The check is a CRC-32 of the payload, so a code cut short in a message or
 * mistyped is caught before it is signed rather than at the school.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(text) {
  let c = 0xffffffff
  for (const byte of Buffer.from(text, 'utf8')) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return ((c ^ 0xffffffff) >>> 0).toString(36).toUpperCase().padStart(7, '0')
}

/** The four readings, in the order they are stored. */
export const DEVICE_PARTS = ['g', 'c', 'm', 'd']   // windows id, cpu, motherboard, disk

export function encodeActivation({ brand, app, code, device }) {
  const payload = encodePayload({ v: 1, b: brand, a: app, k: code, d: device, t: new Date().toISOString().slice(0, 10) })
  return `${ACTIVATION_PREFIX}.${payload}.${crc32(payload)}`
}

/**
 * Reads an activation code out of whatever it came in (a file, a message).
 * Returns { ok: true, brand, app, code, device } or { ok: false, reason }.
 */
export function parseActivation(text) {
  const compact = String(text ?? '').replace(/\s+/g, '')
  const m = /SSA1\.([A-Za-z0-9_-]+)\.([0-9A-Z]{7})/.exec(compact)
  if (!m) return { ok: false, reason: 'missing' }
  if (crc32(m[1]) !== m[2]) return { ok: false, reason: 'damaged' }
  let p
  try {
    p = JSON.parse(unb64url(m[1]).toString('utf8'))
  } catch {
    return { ok: false, reason: 'damaged' }
  }
  const device = p && p.d
  if (!p || p.v !== 1 || typeof p.b !== 'string' || !device || typeof device.g !== 'string' || !device.g) {
    return { ok: false, reason: 'damaged' }
  }
  const clean = {}
  for (const k of DEVICE_PARTS) clean[k] = typeof device[k] === 'string' ? device[k].slice(0, 64) : ''
  return { ok: true, brand: p.b, app: String(p.a ?? ''), code: String(p.k ?? ''), device: clean }
}

/**
 * Whether the computer in front of us is the one a licence names.
 *
 * The Windows id must match: it is what tells two identical off-the-shelf
 * computers apart. Of the other three, a motherboard that reads differently
 * means another computer, and so do any two readings that differ. A reading
 * missing on either side (many boards report no serial) counts for nothing,
 * so one upgraded part, or a reading Windows could not give this time, does
 * not lock a school out.
 */
export function matchDevice(licensed, current) {
  if (!licensed || !current || !licensed.g || licensed.g !== current.g) return false
  let differ = 0
  for (const k of ['c', 'm', 'd']) {
    if (licensed[k] && current[k] && licensed[k] !== current[k]) {
      if (k === 'm') return false
      differ++
    }
  }
  return differ < 2
}

/**
 * Normalises a hardware reading: spacing and case, and the placeholder text
 * manufacturers leave in place of a real serial, which would make every
 * computer of a model look the same.
 */
export function normaliseReading(raw) {
  const v = String(raw ?? '').split(/\s+/).filter(Boolean).join(' ').toUpperCase()
  if (!v) return ''
  if (/^(TO BE FILLED BY O\.?E\.?M\.?|DEFAULT STRING|NONE|N\/A|NOT APPLICABLE|SYSTEM SERIAL NUMBER|BASE BOARD SERIAL NUMBER|SERIAL NUMBER|INVALID|O\.E\.M\.?|123456789|CHASSIS SERIAL NUMBER)$/.test(v)) return ''
  if (/^[0F-]+$/.test(v.replace(/[\s.]/g, ''))) return ''
  return v
}
