import { createApp } from './app.js'
import { prisma } from './db.js'

const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 3000)

const server = createApp().listen(port, host, () => {
  console.log(`Capability catalogue API on http://${host}:${port}`)
})

function shutdown() {
  server.close(() => {
    void prisma.$disconnect().then(() => process.exit(0))
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
