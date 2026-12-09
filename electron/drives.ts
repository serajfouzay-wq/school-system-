import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Finding the files the factory hands a school — a licence, a data file, an
 * update — on whatever USB stick they arrive on, so nobody has to hunt
 * through folders in a file picker.
 */

/** Removable drives and mounted sticks: where a licence file from the workshop turns up. */
function driveRoots(): string[] {
  if (process.platform === 'win32') {
    const roots: string[] = []
    for (let c = 68; c <= 90; c++) {           // D: to Z:; C: is the system disk
      const root = `${String.fromCharCode(c)}:\\`
      try { if (fs.existsSync(root)) roots.push(root) } catch { /* empty card reader */ }
    }
    return roots
  }
  const roots: string[] = []
  for (const base of ['/media', '/run/media', '/Volumes']) {
    try {
      for (const a of fs.readdirSync(base)) {
        const p = path.join(base, a)
        roots.push(p)
        try { for (const b of fs.readdirSync(p)) roots.push(path.join(p, b)) } catch { /* not a folder */ }
      }
    } catch { /* not on this system */ }
  }
  return roots
}

/** Files near the top of a drive: the root and two folders down, a bounded look. */
function filesIn(root: string, ext: string): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries.slice(0, 400)) {
      const p = path.join(dir, e.name)
      if (e.isFile() && e.name.toLowerCase().endsWith(ext)) found.push(p)
      else if (e.isDirectory() && depth < 2 && !e.name.startsWith('.') && !/^(\$|System Volume Information|Windows|Program Files)/i.test(e.name)) walk(p, depth + 1)
      if (found.length > 50) return
    }
  }
  walk(root, 0)
  return found
}

/**
 * The first file with this extension, on any USB stick (or the Desktop or
 * Downloads folder), that `accept` turns into a result. `accept` returns null
 * for a file that would not work here, so only a working one is offered.
 */
export function findOnDrives<T>(ext: string, accept: (file: string) => T | null): T | null {
  const extra = [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Downloads')]
  for (const root of [...driveRoots(), ...extra]) {
    for (const file of filesIn(root, ext)) {
      try {
        const result = accept(file)
        if (result) return result
      } catch { /* unreadable: skip */ }
    }
  }
  return null
}
