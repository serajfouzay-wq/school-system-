/**
 * Builds the app for one school, start to finish.
 *
 *   npm run school -- brands/alnoor.json           just the branding + bundle
 *   npm run school -- brands/alnoor.json --win     ... and a Windows package
 *   npm run school -- brands/alnoor.json --linux
 *
 * Nothing in src/ or electron/ is edited for a new school. Copy
 * brands/example.json, change the name and the colour, run this.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeData } from './make-data.mjs'
import { isLocked, makeLicense } from './license-keys.mjs'
import { parseComputerList } from '../shared/license.mjs'
import { node, electron } from './tools.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('-'))
const targets = args.filter((a) => ['--win', '--mac', '--linux', '--dir'].includes(a))
// Each build of a school gets a higher version (the factory counts them), so
// an update file can tell new from old. Without one, package.json's.
const version = args.find((a) => a.startsWith('--version='))?.slice(10) ?? null
if (version && !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`  Stopped: "${version}" is not a version like 1.0.3.`)
  process.exit(1)
}
// Where the installer goes; the factory gives each build its own folder.
const output = args.find((a) => a.startsWith('--out='))?.slice(6) ?? null

if (!file) {
  console.error('Usage: npm run school -- brands/<school>.json [--win|--mac|--linux|--dir]')
  process.exit(1)
}

const run = (script, scriptArgs, label) => {
  try {
    node(script, scriptArgs, { stdio: 'inherit' })
  } catch {
    console.error(`\n  Stopped: ${label} failed.`)
    process.exit(1)
  }
}

const brand = JSON.parse(fs.readFileSync(path.resolve(ROOT, file), 'utf8'))
// The same default scripts/brand.mjs gives, so the licence names the id the
// app will actually have.
brand.id ||= String(brand.appName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
// Windows will not accept these in a file name, and the installer is named
// after the product.
const productName = String(brand.appName).replace(/[<>:"/\\|?*]/g, '').trim()
const appId = `com.schoolsystem.${String(brand.id ?? productName).toLowerCase().replace(/[^a-z0-9]/g, '')}`
// Linux names the binary after package.json unless told otherwise; Windows and
// macOS already follow productName.
const executableName = productName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

console.log(`\n== ${productName} ==\n`)

console.log('Step 1 of 5  branding')
run('scripts/brand.mjs', [file], 'branding')

// The lettered icon is drawn by Electron, which needs a screen. A machine
// without one still gets an icon in the school's colour rather than no build.
console.log('\nStep 2 of 5  icon')
try {
  electron(['scripts/make-icon.mjs', file, '--no-sandbox'], { stdio: 'inherit' })
} catch {
  run('scripts/icon-fallback.mjs', [file], 'the icon')
}

// The school's own data, if they gave us any. A fresh folder each time, so a
// previous client's database can never be left behind in the next package.
// Named `preseed` at the top level because electron-builder keeps the source
// path when copying extra resources: this is what puts it at resources/preseed.
const preseedDir = path.join(ROOT, 'preseed')
fs.rmSync(preseedDir, { recursive: true, force: true })
console.log('\nStep 3 of 5  the school\'s data')
let preseeded = null
try {
  preseeded = makeData(file, preseedDir)
} catch (e) {
  console.error(`\n  Stopped: the data could not be prepared.\n  ${e.message}`)
  process.exit(1)
}
if (!preseeded) console.log('  none given — the client will use the setup wizard')

// Computers already known get their licence inside the package, so they open
// it straight away. Any other computer shows its code and waits for one.
let licensed = false
if (isLocked(brand) && process.env.SCHOOL_BUNDLED_LICENSE) {
  // A build on GitHub: the factory made the licence (it has the private key)
  // and committed it with the school.
  fs.mkdirSync(preseedDir, { recursive: true })
  fs.copyFileSync(process.env.SCHOOL_BUNDLED_LICENSE, path.join(preseedDir, 'license.key'))
  licensed = true
  console.log('  licensed in advance (licence made by the factory)')
} else if (isLocked(brand) && brand.license?.machines?.length) {
  try {
    // Activation codes (the strong lock) and short codes can be mixed.
    const { activations, codes, bad } = parseComputerList(brand.license.machines.join('\n'))
    if (bad.length) throw new Error(`"${bad[0]}" is not an activation code or a computer code.`)
    const { text, payload } = makeLicense({
      brand: brand.id,
      school: brand.school?.name || brand.appName,
      appName: brand.appName,
      activations,
      codes,
      expires: brand.license.expires ?? null,
    })
    fs.mkdirSync(preseedDir, { recursive: true })
    fs.writeFileSync(path.join(preseedDir, 'license.key'), text + '\n')
    licensed = true
    console.log(`  licensed in advance for ${[...(payload.devices ?? []).map((d) => d.k), ...(payload.machines ?? [])].join(', ')}`)
  } catch (e) {
    console.error(`\n  Stopped: the licence could not be made.\n  ${e.message}`)
    process.exit(1)
  }
}

console.log('\nStep 4 of 5  bundle')
run('tsc', ['--noEmit', '-p', 'tsconfig.json'], 'the typecheck')
run('vite', ['build'], 'the bundle')

if (!targets.length) {
  console.log(`\nDone. Branded bundle ready. Add --win, --linux or --dir to make a package.\n`)
  process.exit(0)
}

console.log(`\nStep 5 of 5  package (${targets.join(' ')})`)
run('electron-builder', [
  ...targets,
  `-c.productName=${productName}`,
  `-c.appId=${appId}`,
  `-c.nsis.shortcutName=${productName}`,
  `-c.linux.executableName=${executableName}`,
  ...(version ? [`-c.extraMetadata.version=${version}`] : []),
  ...(output ? [`-c.directories.output=${output}`] : []),
  // Copies build/preseed into the package as resources/preseed, which is
  // where the app looks on its first run. Only passed when there is something
  // to copy: electron-builder fails on a path that is not there.
  ...(preseeded || licensed ? ['-c.extraResources=preseed'] : []),
], 'the package')

console.log(`\nDone. Look in release/ for "${productName}".`)
console.log(preseeded
  ? '  The school\'s data is inside the package: they install it and their\n  students, classes and staff are already there.'
  : '  The client will be asked to set the school up the first time they run it.')
console.log(!isLocked(brand)
  ? '  Not locked: this copy runs on any computer.\n'
  : licensed
    ? '  Locked: it opens on the computers licensed above. Any other computer\n  shows its code; make it a licence on the workshop page.\n'
    : '  Locked: on first start it shows the computer\'s code. Make that\n  computer a licence on the workshop page and give it to the school.\n')
