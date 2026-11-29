import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { env } from '@/lib/env';

const globalForPrisma = globalThis as unknown as {
  newPrisma: PrismaClient | undefined;
  newPool: Pool | undefined;
};

const isTestEnv =
  process.env.NODE_ENV === 'test' ||
  Boolean(process.env.VITEST) ||
  Boolean(process.env.PLAYWRIGHT_TEST);

if (isTestEnv) {
  const testUrl = process.env.DATABASE_URL_TEST;
  // Test runners deliberately redirect APP_DATABASE_URL to DATABASE_URL_TEST.
  // Only compare against the preserved production URL captured before that redirect.
  const prodUrl = process.env.PROD_DATABASE_URL;
  if (!testUrl) {
    throw new Error('DATABASE_URL_TEST must be defined in test environment');
  }
  if (!testUrl.includes('schema=test')) {
    throw new Error('DATABASE_URL_TEST must explicitly target schema=test');
  }
  if (prodUrl && testUrl === prodUrl) {
    throw new Error(
      'DATABASE_URL_TEST cannot equal production APP_DATABASE_URL! Tests must never write to production database.'
    );
  }
}

export function resolveConnectionString(rawUrl?: string): string {
  if (!rawUrl) {
    throw new Error("Database URL is missing in environment");
  }
  let url = rawUrl;
  if (url.includes(':6543')) {
    if (!url.includes('pgbouncer=true')) {
      url += url.includes('?') ? '&pgbouncer=true' : '?pgbouncer=true';
    }
    if (!url.includes('connection_limit=')) {
      url += url.includes('?') ? '&connection_limit=1' : '?connection_limit=1';
    }
  }
  if (!url.includes('connect_timeout=')) {
    url += url.includes('?') ? '&connect_timeout=30' : '?connect_timeout=30';
  }
  return url;
}

const rawTargetUrl = isTestEnv
  ? (process.env.DATABASE_URL_TEST || env.APP_DATABASE_URL || process.env.DATABASE_URL)
  : (env.APP_DATABASE_URL || process.env.DATABASE_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL);

const connectionString = resolveConnectionString(rawTargetUrl);

/**
 * Pool sizing. Serverless instances each hold their own pool, so production keeps exactly one
 * connection per instance (overridable with DB_POOL_MAX) and releases it quickly when idle; the
 * Supabase pooler multiplexes instances. Tests run many queries in one process and get more.
 */
export function buildPoolConfig(opts: { isTest: boolean; poolMax?: string }) {
  const parsedMax = Number(opts.poolMax);
  const max = opts.isTest ? 10 : Number.isInteger(parsedMax) && parsedMax > 0 ? parsedMax : 1;
  return {
    max,
    idleTimeoutMillis: opts.isTest ? 10000 : 5000,
    connectionTimeoutMillis: 10000,
  };
}

function getOrCreatePool(): Pool {
  if (globalForPrisma.newPool) {
    return globalForPrisma.newPool;
  }

  const pool = new Pool({
    connectionString,
    options: isTestEnv ? '-c search_path=test,public' : '-c search_path=public',
    ...buildPoolConfig({ isTest: isTestEnv, poolMax: process.env.DB_POOL_MAX }),
  });

  pool.on('error', (err) => {
    // Prevent unhandled error events on idle clients when PgBouncer drops connections
    console.warn('PostgreSQL pool idle client notice:', err.message);
  });

  // Cache on globalThis in production too so warm serverless instances reuse it
  globalForPrisma.newPool = pool;

  return pool;
}

const pool = getOrCreatePool();
const adapter = new PrismaPg(
  pool,
  { schema: isTestEnv ? 'test' : 'public' }
);

export const prisma =
  globalForPrisma.newPrisma ??
  new PrismaClient({
    adapter,
    // With one connection per instance, interactive transactions may queue behind another request.
    transactionOptions: { maxWait: 10000, timeout: 15000 },
  });

// Cache on globalThis in production too so warm serverless instances reuse it
globalForPrisma.newPrisma = prisma;

