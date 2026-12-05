import fs from 'node:fs/promises';
import path from 'node:path';
import { getEnv } from '../config.js';
import { closePools, getDirectPool } from './index.js';

async function migrate() {
  const { repoRoot, epochSeconds } = getEnv();
  const migrationsDir = path.join(repoRoot, 'infra', 'migrations');
  const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

  const pool = getDirectPool();
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id serial PRIMARY KEY,
        name text UNIQUE NOT NULL,
        applied_at timestamptz DEFAULT now()
      );
    `);

    const appliedRes = await client.query<{ name: string }>('SELECT name FROM _migrations');
    const applied = new Set(appliedRes.rows.map((r) => r.name));

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`skip ${file} (already applied)`);
        continue;
      }
      const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
      console.log(`applying ${file}...`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
        await client.query(
          `INSERT INTO world_state (id, current_epoch, epoch_seconds) VALUES (1, 0, $1) ON CONFLICT (id) DO NOTHING`,
          [epochSeconds],
        );
        await client.query('COMMIT');
        console.log(`applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    client.release();
    await closePools();
  }
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
