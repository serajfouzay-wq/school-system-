import { app } from 'electron'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import brand from './brand'
import { findOnDrives } from './drives'
import { createBackup } from './services/backup'
import { UPDATE_EXT, isNewer, parseUpdate } from '../shared/update.mjs'
import type { UpdateInfo } from '../shared/types'

/**
 * Updating from a file the factory made: no internet, no reinstalling by hand.
 *
 * The update is checked in full before anything changes: signed by the
 * workshop that made this copy, for this school, for this system, newer than
 * what is installed, and the installer inside matches its hash. Then today's
 * data is backed up, the installer runs silently over the top (the data and
 * the licence live elsewhere and are untouched), and the program reopens on
 * the new version.
 */

const MAX_BYTES = 600 * 1024 * 1024

function verified(file: string): { info: UpdateInfo; installer: Buffer } {
  if (!brand.licenseKey) throw new Error('This copy was built without a factory key, so it cannot check an update file.')
  if (fs.statSync(file).size > MAX_BYTES) throw new Error('That file is too large to be an update.')
  const parsed = parseUpdate(fs.readFileSync(file))
  if (!parsed) throw new Error('That is not an update file, or it was damaged on the way.')

  const key = crypto.createPublicKey({ key: Buffer.from(brand.licenseKey, 'base64'), format: 'der', type: 'spki' })
  let genuine = false
  try { genuine = crypto.verify(null, parsed.signed, key, parsed.signature) } catch { genuine = false }
  if (!genuine) throw new Error('That update was not made by the factory that made this program, or it was changed.')

  const h = parsed.info
  if (h.brand !== brand.id) throw new Error(`That update is for "${h.app || h.brand}", not this program.`)
  if (h.platform !== process.platform) throw new Error('That update is for a different kind of computer.')
  const current = app.getVersion()
  if (!isNewer(h.version, current)) throw new Error(`This computer already has version ${current}; the update is version ${h.version}.`)
  if (parsed.installer.length !== h.size || crypto.createHash('sha256').update(parsed.installer).digest('hex') !== h.sha256) {
    throw new Error('The installer inside the update is damaged. Copy the file to the USB stick again.')
  }
  return { info: { file, version: h.version, current, notes: h.notes, made: h.made }, installer: parsed.installer }
}

/** What an update file holds, checked, before anything happens. */
export function previewUpdate(file: string): UpdateInfo {
  return verified(file).info
}

/** A newer update for this copy on a USB stick, if there is one. */
export function findUpdateOnDrives(): UpdateInfo | null {
  if (!brand.licenseKey) return null
  return findOnDrives(UPDATE_EXT, (file) => {
    try { return verified(file).info } catch { return null }
  })
}

/**
 * Backs up, starts the installer, and closes the program so it can be
 * replaced. Windows only: the installer is the NSIS setup, run silently and
 * told to reopen the program when it finishes.
 */
export async function installUpdate(file: string): Promise<UpdateInfo> {
  const { info, installer } = verified(file)
  if (process.platform !== 'win32') throw new Error('Updating from a file is for Windows computers.')
  await createBackup('manual')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-update-'))
  const exe = path.join(dir, `${brand.id}-setup-${info.version}.exe`)
  fs.writeFileSync(exe, installer)
  const child = spawn(exe, ['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: false })
  child.unref()
  // Give the screen a moment to say what is happening, then make way.
  setTimeout(() => app.quit(), 1500)
  return info
}
