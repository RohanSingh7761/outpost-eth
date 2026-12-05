import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { getEnv } from '../config.js';

let pooledPool: Pool | null = null;
let directPool: Pool | null = null;

function createPool(connectionString: string, max: number): Pool {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured in .env');
  }
  const useSsl = connectionString.includes('neon.tech') || connectionString.includes('sslmode=require');
  return new Pool({
    connectionString,
    max,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  });
}

export function getPool(): Pool {
  if (!pooledPool) {
    pooledPool = createPool(getEnv().databaseUrl, 10);
  }
  return pooledPool;
}

/** Direct (unpooled) connection for migrations, LISTEN/NOTIFY, and advisory locks. */
export function getDirectPool(): Pool {
  if (!directPool) {
    directPool = createPool(getEnv().databaseUrlUnpooled, 5);
  }
  return directPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<{ rows: T[]; rowCount: number | null }> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>, useDirect = false): Promise<T> {
  const pool = useDirect ? getDirectPool() : getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function closePools(): Promise<void> {
  await Promise.all([pooledPool?.end(), directPool?.end()]);
  pooledPool = null;
  directPool = null;
}
