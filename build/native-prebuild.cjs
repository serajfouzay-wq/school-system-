/**
 * The official prebuilt better-sqlite3 binary for Electron, fetched rather than
 * compiled.
 *
 * Compiling it needs Python and Visual Studio, which a workshop computer has no
 * reason to own, and npm would otherwise try to build it for whichever Node
 * happens to be installed: a Node too new for better-sqlite3's own downloads
 * (Node 26 at the time of writing) sends it straight to the compiler. The app
 * never runs on that Node anyway, only on Electron, and better-sqlite3
 * publishes a ready binary for each Electron version. This fetches that one.
 *
 * Used by scripts/setup.mjs, to give a fresh checkout a working database driver,
 * and by after-pack.cjs, to put the right one in a package built for another
 * platform.
 */
const fs = require('node:fs')
const path = require('node:path')
const https = require('node:https')
const zlib = require('node:zlib')

/** Electron 33 ships Node 20's ABI; bump this alongside the Electron major. */
const ABI_BY_ELECTRON_MAJOR = { 30: 123, 31: 125, 32: 128, 33: 130, 34: 132, 35: 133 }

const PE_MAGIC = 'MZ'
const ELF_MAGIC = '\x7fELF'
const MACHO_MAGICS = ['\xcf\xfa\xed\xfe', '\xca\xfe\xba\xbe']

function detectFormat(file) {
  const head = fs.readFileSync(file).subarray(0, 4).toString('latin1')
  if (head.startsWith(PE_MAGIC)) return 'windows'
  if (head.startsWith(ELF_MAGIC)) return 'linux'
  if (MACHO_MAGICS.some((m) => head.startsWith(m))) return 'mac'
  return 'unknown'
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const get = (target, redirects = 0) => {
      if (redirects > 5) return reject(new Error('Too many redirects'))
      https
        .get(target, { headers: { 'User-Agent': 'school-system-build' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume()
            return get(res.headers.location, redirects + 1)
          }
          if (res.statusCode !== 200) {
            res.resume()
            return reject(new Error(`HTTP ${res.statusCode} for ${target}`))
          }
          const out = fs.createWriteStream(dest)
          res.pipe(out)
          out.on('finish', () => out.close(() => resolve(dest)))
          out.on('error', reject)
        })
        .on('error', reject)
    }
    get(url)
  })
}

/** Minimal tar reader — enough to pull one known file out of a .tar.gz. */
function extractFromTarGz(archive, wantedSuffix) {
  const tar = zlib.gunzipSync(fs.readFileSync(archive))
  let offset = 0
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '')
    if (!name) break
    const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim(), 8) || 0
    const body = tar.subarray(offset + 512, offset + 512 + size)
    if (name.endsWith(wantedSuffix)) return Buffer.from(body)
    offset += 512 + Math.ceil(size / 512) * 512
  }
  throw new Error(`${wantedSuffix} not found inside ${archive}`)
}

/** better-sqlite3's prebuild for this repo's Electron, written to `dest`. */
async function installPrebuild(dest, platform, arch) {
  const root = path.join(__dirname, '..')
  const version = require(path.join(root, 'node_modules/better-sqlite3/package.json')).version
  const electronMajor = Number(require(path.join(root, 'node_modules/electron/package.json')).version.split('.')[0])
  const abi = ABI_BY_ELECTRON_MAJOR[electronMajor]
  if (!abi) {
    throw new Error(
      `No known Node ABI for Electron ${electronMajor}. Add it to ABI_BY_ELECTRON_MAJOR in build/native-prebuild.cjs.`
    )
  }

  const asset = `better-sqlite3-v${version}-electron-v${abi}-${platform}-${arch}.tar.gz`
  const url = `https://github.com/WiseLibs/better-sqlite3/releases/download/v${version}/${asset}`
  const cacheDir = path.join(root, '.electron-cache', 'prebuilds')
  fs.mkdirSync(cacheDir, { recursive: true })
  const archive = path.join(cacheDir, asset)

  if (!fs.existsSync(archive)) {
    // Downloaded beside its final name and moved into place, so a connection
    // that drops halfway never leaves a broken archive in the cache.
    // GitHub's download servers do drop the odd request (502/504), so a
    // failure is tried twice more before it stops the build.
    for (let attempt = 1; ; attempt++) {
      try {
        await download(url, archive + '.part')
        break
      } catch (e) {
        if (attempt === 3) throw e
        console.log(`  • download failed (${e.message}), trying again`)
        await new Promise((r) => setTimeout(r, attempt * 3000))
      }
    }
    fs.renameSync(archive + '.part', archive)
  }

  const binary = extractFromTarGz(archive, 'better_sqlite3.node')
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  // electron-builder hard-links node_modules into the package where it can.
  // Writing through such a link would replace the build tools' own copy too
  // (a Windows driver in node_modules breaks the next build on Linux), so the
  // link is removed first and a separate file written in its place.
  fs.rmSync(dest, { force: true })
  fs.writeFileSync(dest, binary)
  return binary
}

module.exports = { detectFormat, installPrebuild }
