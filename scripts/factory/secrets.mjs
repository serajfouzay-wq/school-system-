/**
 * Keeping the GitHub token off the disk in plain text.
 *
 * On Windows it is encrypted with the signed-in person's own Windows account
 * (DPAPI, through PowerShell, which ships with Windows): another account on
 * the same computer, or the settings file copied to another computer, cannot
 * read it. Elsewhere it is kept in a file only this user may read.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const powershell = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

const run = (script, input) =>
  execFileSync(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script], {
    input, encoding: 'utf8', windowsHide: true, timeout: 20_000,
  }).trim()

/** Text safe to store: { kind, value }. */
export function protect(secret) {
  if (!secret) return null
  if (process.platform !== 'win32') return { kind: 'plain', value: secret }
  // The secret travels on standard input, never on a command line.
  const value = run('$s = [Console]::In.ReadToEnd(); ConvertTo-SecureString -String $s -AsPlainText -Force | ConvertFrom-SecureString', secret)
  return { kind: 'dpapi', value }
}

export function reveal(stored) {
  if (!stored) return null
  if (stored.kind === 'plain') return stored.value
  if (stored.kind !== 'dpapi' || process.platform !== 'win32') return null
  try {
    return run('$e = [Console]::In.ReadToEnd().Trim(); $s = ConvertTo-SecureString -String $e; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))', stored.value)
  } catch {
    return null // made by another Windows account, or on another computer
  }
}
