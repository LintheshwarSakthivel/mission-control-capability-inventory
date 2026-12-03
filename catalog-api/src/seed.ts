// Loads manifests through the same validation as POST /capabilities.
// Records that already exist are skipped. Folder: the first argument,
// default examples/ (the examples from the standard, 1.4).
// With --check, manifests are only validated, not stored.
import { readdir, readFile } from 'node:fs/promises'
import { prisma } from './db.js'
import { parseManifest } from './manifest/parse.js'
import type { Finding } from './manifest/types.js'
import { validateManifest } from './manifest/validate.js'
import { catalogue, createCapability } from './repository.js'

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const examples = new URL(`../${args.find((a) => !a.startsWith('--')) ?? 'examples'}/`, import.meta.url)

function print(findings: Finding[]) {
  for (const f of findings) {
    console.log(`    [${f.severity}] ${f.code}${f.location ? ` at ${f.location}` : ''} — ${f.message}`)
  }
}

for (const file of (await readdir(examples)).filter((f) => f.endsWith('.capability.yaml')).sort()) {
  const parsed = parseManifest(await readFile(new URL(file, examples), 'utf8'))
  if (!parsed.manifest) {
    console.log(`${file}: could not be read`)
    print(parsed.findings)
    process.exitCode = 1
    continue
  }
  const id = String(parsed.manifest.id)
  if (await catalogue.exists(id)) {
    console.log(`${file}: ${id} already loaded, skipped`)
    continue
  }
  const result = await validateManifest(parsed.manifest, catalogue, { mode: 'create' }, parsed.findings)
  if (!result.valid) {
    console.log(`${file}: ${id} is not valid, not loaded`)
    print(result.findings)
    process.exitCode = 1
    continue
  }
  if (!checkOnly) await createCapability(parsed.manifest)
  console.log(`${file}: ${checkOnly ? 'valid' : 'loaded'} ${id} (completeness: ${result.completeness?.level})`)
  print(result.findings)
}

await prisma.$disconnect()
