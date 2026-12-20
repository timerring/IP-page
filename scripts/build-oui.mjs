// Builds the MAC vendor database from the IEEE registries into public/oui/<xx>.json shards,
// keyed by a hash of the assignment so every lookup downloads a few small files.
// Usage: node scripts/build-oui.mjs [dir-with-csvs]
// Without a directory the CSVs are downloaded from standards-oui.ieee.org.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const SOURCES = [
  ['MA-L', 'oui/oui.csv'],
  ['MA-M', 'oui28/mam.csv'],
  ['MA-S', 'oui36/oui36.csv'],
  ['CID', 'cid/cid.csv'],
]
// IEEE rejects requests without a browser-like user agent
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const OUT = new URL('../public/oui/', import.meta.url).pathname

function parseCsv(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') (field += '"'), i++
        else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') row.push(field), (field = '')
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field), rows.push(row), (row = []), (field = '')
    } else field += c
  }
  if (field || row.length) row.push(field), rows.push(row)
  return rows
}

const clean = (s) => s.replace(/\s+/g, ' ').trim()

/**
 * FNV-1a of the whole assignment (6, 7 or 9 hex digits), mod 256. Hashing the full key keeps the
 * thousands of MA-S blocks under the same IEEE OUI from piling into one shard; a lookup fetches
 * the shards for the 6-, 7- and 9-digit prefixes. Keep in sync with src/lib/mac.ts.
 */
export function shardOf(key) {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193)
  return ((h >>> 0) & 0xff).toString(16).padStart(2, '0')
}

async function load(path) {
  const dir = process.argv[2]
  if (dir) return readFile(join(dir, path.split('/').pop()), 'utf8')
  const res = await fetch(`https://standards-oui.ieee.org/${path}`, { headers: { 'user-agent': UA } })
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return res.text()
}

const shards = {}
const counts = {}
for (const [registry, path] of SOURCES) {
  const rows = parseCsv(await load(path))
  if (rows[0]?.[1] !== 'Assignment') throw new Error(`${path}: unexpected header ${rows[0]}`)
  let n = 0
  for (const [reg, assignment, name, address = ''] of rows.slice(1)) {
    if (!assignment || reg !== registry) continue
    const key = assignment.toUpperCase()
    if (!/^[0-9A-F]{6,9}$/.test(key)) continue
    const addr = clean(address)
    // Addresses end with "<country code> <postal code>"
    const cc = addr.match(/\b([A-Z]{2})(?: [\w-]+)?$/)?.[1] ?? ''
    const shard = (shards[shardOf(key)] ??= {})
    shard[key] = [registry, clean(name), addr, cc]
    n++
  }
  counts[registry] = n
  if (n < 100) throw new Error(`${path}: only ${n} entries`)
}

await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
for (const [prefix, entries] of Object.entries(shards)) {
  const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)))
  await writeFile(join(OUT, `${prefix}.json`), JSON.stringify(sorted))
}
const meta = { updated: new Date().toISOString().slice(0, 10), counts }
await writeFile(join(OUT, 'meta.json'), JSON.stringify(meta))
console.log(meta, Object.keys(shards).length, 'shards')
