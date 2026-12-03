import 'dotenv/config'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/client.js'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  throw new Error('DATABASE_URL is not set; see catalog-api/.env')
}

// All catalogue tables live in the `catalog` schema.
const adapter = new PrismaPg({ connectionString }, { schema: 'catalog' })

// One client (and connection pool) per process.
export const prisma = new PrismaClient({ adapter })
