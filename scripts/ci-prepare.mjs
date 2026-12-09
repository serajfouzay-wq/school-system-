/**
 * On GitHub's build machine: turns a school the factory committed under
 * clients/<id>/ into a brand file the build reads, and tells the next steps
 * where the factory's public key and any advance licence are.
 *
 *   node scripts/ci-prepare.mjs <id>
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const id = process.argv[2]
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id ?? '') || id.length > 60) {
  console.error('::error::invalid school id')
  process.exit(1)
}
const dir = path.join(ROOT, 'clients', id)
const brandFile = path.join(dir, 'brand.json')
if (!fs.existsSync(brandFile)) {
  console.error(`::error::clients/${id}/brand.json is not in the repository`)
  process.exit(1)
}
const brand = JSON.parse(fs.readFileSync(brandFile, 'utf8'))
if (brand.id !== id) {
  console.error('::error::the brand file names a different school')
  process.exit(1)
}
// Never anything with data in it: the children's data does not come here.
delete brand.data
fs.mkdirSync(path.join(ROOT, 'brands'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'brands', `${id}.json`), JSON.stringify(brand, null, 2))

const env = []
const pub = path.join(dir, 'license-public.pem')
if (brand.license !== false) {
  if (!fs.existsSync(pub)) {
    console.error('::error::a locked school needs the factory\'s public key (license-public.pem)')
    process.exit(1)
  }
  env.push(`SCHOOL_LICENSE_PUBLIC_KEY_FILE=${pub}`)
  const lic = path.join(dir, 'license.key')
  if (fs.existsSync(lic)) env.push(`SCHOOL_BUNDLED_LICENSE=${lic}`)
}
if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, env.map((l) => l + '\n').join(''))
console.log(`prepared ${brand.appName} (${id})${env.length ? '\n' + env.join('\n') : ''}`)
