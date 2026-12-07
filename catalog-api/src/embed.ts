// Fills catalog.capability_embedding for the stored capabilities. The embedding
// server (../embedding-server) builds each text and vector; this sends the
// capabilities and stores what comes back. Safe to re-run: a capability whose
// text has not changed is skipped.
//   --check  show the text that would be embedded; nothing is embedded or stored
//   --force  embed everything again
// Every run is recorded in logs/embed.log (one JSON object per line).
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prisma } from './db.js'
import { isObject } from './manifest/types.js'
import { capabilityNames, listForEmbedding, saveEmbedding } from './repository.js'

const EMBEDDING_URL = (process.env.EMBEDDING_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '')
const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL ?? 'microsoft/harrier-oss-v1-0.6b'
// Must match vector(1024) in db/002_embedding.sql.
const DIMENSIONS = 1024
// Capabilities per request, so that no single request runs for long.
const BATCH_SIZE = 8
// Default: the repository's logs/ folder.
const LOG_DIR = process.env.LOG_DIR ? resolve(process.env.LOG_DIR) : fileURLToPath(new URL('../../logs/', import.meta.url))

interface Result {
  id: string
  contentHash: string
  unchanged: boolean
  content: string
  embedding: number[] | null
}

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const force = args.includes('--force')

// Sent to the embedding server as X-Run-Id, so its log lines can be matched to these.
const runId = randomUUID()
const started = Date.now()
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Appends one line to logs/embed.log. Vectors are never logged.
mkdirSync(LOG_DIR, { recursive: true })
function log(event: string, fields: Record<string, unknown> = {}) {
  const line = { time: new Date().toISOString(), service: 'embed', event, runId, ...fields }
  appendFileSync(join(LOG_DIR, 'embed.log'), `${JSON.stringify(line)}\n`)
}

async function request(batch: number, ids: unknown[], body: unknown): Promise<{ model: string; data: Result[] }> {
  const start = Date.now()
  let httpStatus: number | undefined
  try {
    let response: Response
    try {
      response = await fetch(`${EMBEDDING_URL}/v1/capability-embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-run-id': runId },
        body: JSON.stringify(body),
      })
    } catch (cause) {
      throw new Error(`The embedding server at ${EMBEDDING_URL} could not be reached; see embedding-server/README.md`, { cause })
    }
    httpStatus = response.status
    if (!response.ok) throw new Error(`The embedding server answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
    const result = (await response.json()) as { model: string; data: Result[] }
    log('post', { batch, ids, httpStatus, durationMs: Date.now() - start, status: 'ok' })
    return result
  } catch (error) {
    log('post', { batch, ids, httpStatus, durationMs: Date.now() - start, status: 'failed', error: message(error) })
    throw error
  }
}

let embedded = 0
let unchanged = 0
let failed = 0
let runError: string | undefined
try {
  const capabilities = await listForEmbedding()
  log('run_start', { flags: { check: checkOnly, force }, embeddingUrl: EMBEDDING_URL, model: EMBEDDING_MODEL, capabilities: capabilities.length })
  const dependencyIds = capabilities.flatMap((c) => (Array.isArray(c.manifest.dependencies) ? c.manifest.dependencies : []))
    .map((d) => (isObject(d) ? d.id : undefined))
    .filter((id): id is string => typeof id === 'string')
  const dependencyNames = await capabilityNames([...new Set(dependencyIds)])

  for (let start = 0; start < capabilities.length; start += BATCH_SIZE) {
    const batch = capabilities.slice(start, start + BATCH_SIZE)
    const result = await request(start / BATCH_SIZE + 1, batch.map((c) => c.manifest.id), {
      capabilities: batch.map((c) => ({ manifest: c.manifest, contentHash: c.contentHash })),
      dependencyNames,
      force,
      dryRun: checkOnly,
    })
    if (result.model !== EMBEDDING_MODEL) {
      throw new Error(`The embedding server runs ${result.model}, but EMBEDDING_MODEL is ${EMBEDDING_MODEL}`)
    }
    if (result.data.length !== batch.length) {
      throw new Error(`The embedding server returned ${result.data.length} results for ${batch.length} capabilities`)
    }

    for (const [i, r] of result.data.entries()) {
      const { pk } = batch[i]
      const status = r.unchanged ? 'unchanged' : checkOnly ? 'would_embed' : 'to_insert'
      log('capability', { id: r.id, contentHash: r.contentHash, content: r.content, status })
      if (checkOnly) {
        console.log(`${r.id}: ${r.unchanged ? 'unchanged' : 'would be embedded'}\n${r.content.replace(/^/gm, '    ')}\n`)
        continue
      }
      if (r.unchanged) {
        unchanged++
        console.log(`${r.id}: unchanged, skipped`)
        continue
      }
      // A failed insert is recorded and the run carries on with the next capability.
      const insertStart = Date.now()
      const insert = { id: r.id, contentHash: r.contentHash, model: result.model, dimensions: r.embedding?.length ?? 0 }
      try {
        if (r.embedding?.length !== DIMENSIONS) {
          throw new Error(`expected a vector of ${DIMENSIONS} numbers, got ${r.embedding?.length ?? 'none'}`)
        }
        await saveEmbedding(pk, result.model, r.contentHash, r.embedding)
        embedded++
        log('insert', { ...insert, durationMs: Date.now() - insertStart, status: 'ok' })
        console.log(`${r.id}: embedded`)
      } catch (error) {
        failed++
        log('insert', { ...insert, durationMs: Date.now() - insertStart, status: 'failed', error: message(error) })
        console.error(`${r.id}: not stored — ${message(error)}`)
      }
    }
  }
  if (!checkOnly) console.log(`\n${embedded} embedded, ${unchanged} unchanged, ${failed} failed`)
} catch (error) {
  runError = message(error)
  console.error(runError)
} finally {
  const ok = !runError && failed === 0
  log('run_end', { embedded, unchanged, failed, durationMs: Date.now() - started, status: ok ? 'ok' : 'failed', error: runError })
  if (!ok) process.exitCode = 1
  await prisma.$disconnect()
}
