import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/**
 * Unpacks a zip file with nothing but Node's own zlib: enough for Electron's
 * archives (stored and deflated entries, Unix permissions, symbolic links).
 */
export function unzip(file, outDir) {
  const buf = fs.readFileSync(file)
  // The end-of-central-directory record sits in the last 64 KB.
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error(`${path.basename(file)} is not a complete zip file`)
  const entries = buf.readUInt16LE(eocd + 10)
  let at = buf.readUInt32LE(eocd + 16)
  const root = path.resolve(outDir)
  let written = 0

  for (let n = 0; n < entries; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('damaged zip directory')
    const method = buf.readUInt16LE(at + 10)
    const compressed = buf.readUInt32LE(at + 20)
    const nameLen = buf.readUInt16LE(at + 28)
    const extraLen = buf.readUInt16LE(at + 30)
    const commentLen = buf.readUInt16LE(at + 32)
    const mode = buf.readUInt32LE(at + 38) >>> 16
    const local = buf.readUInt32LE(at + 42)
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen)
    at += 46 + nameLen + extraLen + commentLen

    const target = path.resolve(root, name)
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`unsafe path in zip: ${name}`)
    if (name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue }

    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + compressed)
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : null
    if (!data) throw new Error(`unsupported compression in zip: ${name}`)

    fs.mkdirSync(path.dirname(target), { recursive: true })
    if ((mode & 0o170000) === 0o120000 && process.platform !== 'win32') {
      fs.symlinkSync(data.toString('utf8'), target)
    } else {
      fs.writeFileSync(target, data)
      if (process.platform !== 'win32' && mode & 0o777) fs.chmodSync(target, mode & 0o777)
    }
    written++
  }
  return written
}
