/**
 * Wraps a built installer into a signed update file for one school.
 *
 *   node scripts/make-update.mjs brands/<school>.json <installer.exe> <version> [notes] [output-folder]
 *
 * The school copies it to a USB stick and opens it from Settings → About →
 * Updates. Their copy checks the signature, the school, the system and the
 * version before anything changes.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sign } from './license-keys.mjs'
import { UPDATE_EXT, encodeUpdate } from '../shared/update.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

export function makeUpdate({ brandFile, installer, version, notes = '', outDir, platform }) {
  const brand = JSON.parse(fs.readFileSync(path.resolve(ROOT, brandFile), 'utf8'))
  brand.id ||= String(brand.appName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (!/^\d+\.\d+\.\d+$/.test(String(version))) throw new Error('The version must look like 1.0.3.')
  const bytes = fs.readFileSync(installer)
  const sys = platform ?? (bytes.subarray(0, 2).toString('latin1') === 'MZ' ? 'win32' : 'linux')
  const safe = String(brand.appName).replace(/[<>:"/\\|?*]/g, '').trim() || brand.id
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `${safe} ${version} update${UPDATE_EXT}`)
  fs.writeFileSync(file, encodeUpdate({ brand: brand.id, appName: brand.appName, version, platform: sys, notes }, bytes, sign))
  return { file, size: fs.statSync(file).size }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [brandFile, installer, version, notes, out] = process.argv.slice(2)
  if (!brandFile || !installer || !version) {
    console.error('Usage: node scripts/make-update.mjs brands/<school>.json <installer> <version> [notes] [output-folder]')
    process.exit(1)
  }
  try {
    const r = makeUpdate({ brandFile, installer, version, notes, outDir: path.resolve(out ?? path.join(ROOT, 'release')) })
    console.log(`  update file: ${r.file} (${(r.size / 1048576).toFixed(1)} MB)`)
  } catch (e) {
    console.error(`  Stopped: ${e.message}`)
    process.exit(1)
  }
}
