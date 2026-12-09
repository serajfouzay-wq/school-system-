/**
 * Writes a school's data file (.schooldata) from their brand file and
 * spreadsheets: what the program opens on first start to fill itself in.
 *
 *   node scripts/make-pack.mjs brands/<school>.json [output-folder]
 *
 * Pure Node: no Electron and no build tools, so the factory can make one on
 * any computer, and a build made on GitHub never needs the children's data.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPlan } from './make-data.mjs'
import { sign } from './license-keys.mjs'
import { DATAPACK_EXT, encodePack } from '../shared/datapack.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Returns { file, students, staff, classes } or null when the brand has no data. */
export function makePack(brandFile, outDir) {
  const brand = JSON.parse(fs.readFileSync(path.resolve(ROOT, brandFile), 'utf8'))
  brand.id ||= String(brand.appName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const plan = buildPlan(brand)
  if (!plan) return null
  const text = encodePack({ brand: brand.id, appName: brand.appName, plan }, sign)
  const safe = String(brand.appName).replace(/[<>:"/\\|?*]/g, '').trim() || brand.id
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `${safe} - school data${DATAPACK_EXT}`)
  fs.writeFileSync(file, text + '\n')
  return { file, students: plan.students?.length ?? 0, staff: plan.staff?.length ?? 0, classes: plan.classes?.length ?? 0 }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2]
  if (!file) { console.error('Usage: node scripts/make-pack.mjs brands/<school>.json [output-folder]'); process.exit(1) }
  try {
    const r = makePack(file, path.resolve(process.argv[3] ?? path.join(ROOT, 'release')))
    console.log(r ? `  data file: ${r.file}\n  ${r.students} students, ${r.staff} staff, ${r.classes} classes` : '  this brand file asks for no data')
  } catch (e) {
    console.error(`  Stopped: ${e.message}`)
    process.exit(1)
  }
}
