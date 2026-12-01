import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

/** The rehearsal image opts in at build time. The normal starter has no probe or migration. */
export async function recoveryProbe(env) {
  const schema = env.STARTER_WEB_RECOVERY_SCHEMA;
  if (!schema) return;
  if (!['1', '2'].includes(schema) || !env.DATABASE_URL) throw new Error('Recovery needs a supported schema and PostgreSQL');
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
  pool.on('error', () => console.error('Starter Web lost a recovery database connection'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(381032)');
    await client.query('CREATE TABLE IF NOT EXISTS starter_web_recovery_probe (id integer PRIMARY KEY, payload text NOT NULL)');
    const hasRevision = async (database) => (await database.query(
      "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'starter_web_recovery_probe' AND column_name = 'revision') AS present"
    )).rows[0].present;
    const migrated = await hasRevision(client);
    if (schema === '1' && migrated) throw new Error('Restore the original schema before starting this image');
    if (schema === '2') {
      const existing = await client.query('SELECT id FROM starter_web_recovery_probe WHERE id = 1');
      if (existing.rowCount !== 1) throw new Error('The pre-migration probe record is missing');
      if (!migrated) await client.query('ALTER TABLE starter_web_recovery_probe ADD COLUMN revision integer NOT NULL DEFAULT 2');
    }
    await client.query('COMMIT');
    return {
      async read() {
        const revision = await hasRevision(pool) ? '2' : '1';
        const { rows } = await pool.query('SELECT payload FROM starter_web_recovery_probe WHERE id = 1');
        if (revision !== schema || typeof rows[0]?.payload !== 'string') throw new Error('The saved recovery probe cannot be read');
        return { schema: 'starter-web-' + revision, recordDigest: createHash('sha256').update(rows[0].payload).digest('hex') };
      },
      ...(schema === '1' ? { async seed() {
        await pool.query('INSERT INTO starter_web_recovery_probe (id, payload) VALUES (1, $1) ON CONFLICT DO NOTHING',
          [randomBytes(32).toString('hex')]);
      } } : {}),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
