import crypto from 'node:crypto'
import fs from 'node:fs'
import brand from './brand'
import { getDb } from './db/index'
import { applyPlan } from './db/seedPlan'
import type { Plan } from './db/seedPlan'
import { findOnDrives } from './drives'
import { countUsers } from './services/users'
import { DATAPACK_EXT, parsePack } from '../shared/datapack.mjs'
import type { DataPackInfo, DataPackResult } from '../shared/types'

/**
 * Opening a school's data file on first start.
 *
 * The file is checked against the workshop's key the build carries and must be
 * for this school's copy. It loads only into a new installation (nobody has an
 * account yet), so it can never mix into, or replace, a school's real work.
 */

const MAX_BYTES = 40 * 1024 * 1024

function read(file: string): { plan: Plan; info: DataPackInfo } {
  if (fs.statSync(file).size > MAX_BYTES) throw new Error('That file is too large to be a school data file.')
  const parsed = parsePack(fs.readFileSync(file, 'utf8'))
  if (!parsed) throw new Error('That is not a school data file, or it was damaged on the way.')
  if (parsed.payload.brand !== brand.id) {
    throw new Error(`That data file is for "${parsed.payload.app || parsed.payload.brand}", not this program.`)
  }
  if (brand.licenseKey) {
    const key = crypto.createPublicKey({ key: Buffer.from(brand.licenseKey, 'base64'), format: 'der', type: 'spki' })
    let ok = false
    try { ok = crypto.verify(null, parsed.signed, key, parsed.signature) } catch { ok = false }
    if (!ok) throw new Error('That data file was not made by the factory that made this program, or it was changed.')
  }
  const plan = parsed.payload.plan as unknown as Plan
  return {
    plan,
    info: {
      file,
      school: plan.school?.name ?? brand.appName,
      made: parsed.payload.made,
      students: plan.students?.length ?? 0,
      staff: plan.staff?.length ?? 0,
      classes: plan.classes?.length ?? 0,
    },
  }
}

const isNew = () => countUsers() === 0

/** What a file holds, before anything is loaded: for the screen to show. */
export function previewPack(file: string): DataPackInfo {
  return read(file).info
}

/** Loads the file into this new installation, all or nothing. */
export function importPack(file: string): DataPackResult {
  if (!isNew()) throw new Error('A data file can only be opened in a new installation, before anyone has signed in.')
  const { plan, info } = read(file)
  const summary = getDb().transaction(() => applyPlan(plan))()
  return { ...info, sections: summary.sections, subjects: summary.subjects }
}

/** A data file for this program on a USB stick, while the installation is still new. */
export function findPackOnDrives(): DataPackInfo | null {
  if (!isNew()) return null
  return findOnDrives(DATAPACK_EXT, (file) => {
    try { return read(file).info } catch { return null }
  })
}
