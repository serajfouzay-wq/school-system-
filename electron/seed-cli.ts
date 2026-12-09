/**
 * Builds a school's database before the program is ever installed.
 *
 * Run headlessly at build time with a plan describing the school, its classes
 * and its people. The result is a `school_data.db` that ships inside the
 * package, so the client installs the program and their data is already there
 * — no setup wizard, no import, no typing.
 *
 * It deliberately goes through the same service functions the app itself uses,
 * so every rule (student codes, receipt numbers, PIN hashing, soft deletes)
 * holds exactly as it would if a person had typed it all in.
 *
 *   npx electron dist-electron/seed-cli.js <plan.json> <output.db>
 */
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { getDb, closeDb } from './db/index'
import { applyPlan } from './db/seedPlan'
import type { Plan } from './db/seedPlan'

const out: string[] = []
const say = (line: string) => { out.push(line); console.log('  ' + line) }

function run(): void {
  const [planFile, outFile] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  if (!planFile || !outFile) throw new Error('Usage: seed-cli <plan.json> <output.db>')

  const plan: Plan = JSON.parse(fs.readFileSync(planFile, 'utf8'))

  // Work in a throwaway folder so a build never touches a real installation.
  const workshop = fs.mkdtempSync(path.join(os.tmpdir(), 'school-preseed-'))
  app.setPath('userData', workshop)

  getDb()
  applyPlan(plan, say)
  closeDb()

  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.copyFileSync(path.join(workshop, 'school_data.db'), outFile)
  // Any photos or documents the plan brought along travel with the database.
  const files = path.join(workshop, 'files')
  if (fs.existsSync(files)) fs.cpSync(files, path.join(path.dirname(outFile), 'files'), { recursive: true })
  fs.rmSync(workshop, { recursive: true, force: true })

  const size = (fs.statSync(outFile).size / 1024).toFixed(0)
  say(`written: ${outFile} (${size} KB)`)
}

app.whenReady().then(() => {
  try {
    run()
    app.exit(0)
  } catch (e) {
    console.error('  data build FAILED: ' + (e instanceof Error ? e.message : String(e)))
    app.exit(1)
  }
})
