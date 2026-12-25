import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { appEnrollment } from './app-enrollment.mjs';
import { invitationId, mailbox } from './app-grant-values.mjs';

const roleSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const requestKey = /^[A-Za-z0-9][A-Za-z0-9._~:-]{15,159}$/;

function grant(row) {
  return {
    id: row.id, address: row.address, role: row.role, status: row.status,
    delivery: row.delivery, expiresAt: row.expires_at.toISOString(),
  };
}

const projection = "id, address, role, revision, revoked_by, CASE WHEN delivery = 'queued' AND delivery_claimed_at < now() - interval '2 minutes' " +
  "THEN 'unknown' ELSE delivery END AS delivery, expires_at, CASE WHEN revoked THEN 'revoked' WHEN subject IS NOT NULL THEN 'active' " +
  "WHEN expires_at <= now() THEN 'expired' ELSE 'pending' END AS status";
const canAccept = 'scope = $1 AND id = $2 AND address = $3 AND role = $4 AND NOT revoked ' +
  'AND (subject = $5 OR subject IS NULL AND expires_at > now())';
const invitationsOpen = "EXISTS (SELECT 1 FROM starter_web_app_policy WHERE scope = $1 AND mode <> 'closed' FOR SHARE)";
const observation = (row) => ({ grant: grant(row), revision: row.revision, ...(row.revoked_by ? { revocationId: row.revoked_by } : {}) });

export async function appInvitations(env, binding, registrationAvailable) {
  const role = env.OIDC_APP_INVITE_ROLE;
  if (!role) return;
  if (role.length > 100 || !roleSlug.test(role) || !env.DATABASE_URL || !binding.secret) {
    throw new Error('App invitations require an app role, a confidential identity binding, and PostgreSQL');
  }
  const { issuer, clientId, callback } = binding;
  const scope = createHash('sha256').update(JSON.stringify([issuer, clientId, callback])).digest('hex');
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
  pool.on('error', () => console.error('Starter Web lost an app invitation database connection'));
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    await connection.query('SELECT pg_advisory_xact_lock(381033)');
    await connection.query(`CREATE TABLE IF NOT EXISTS starter_web_app_grant (
      scope text NOT NULL,
      id uuid NOT NULL,
      request_key text NOT NULL,
      address text NOT NULL,
      role text NOT NULL,
      expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
      subject text,
      revoked boolean NOT NULL DEFAULT false,
      revision uuid NOT NULL DEFAULT gen_random_uuid(),
      revoked_by uuid,
      delivery text NOT NULL DEFAULT 'unknown',
      delivery_attempt uuid,
      delivery_claimed_at timestamptz,
      PRIMARY KEY (scope, id),
      UNIQUE (scope, request_key)
    )`);
    await connection.query(`CREATE UNIQUE INDEX IF NOT EXISTS starter_web_active_app_subject
      ON starter_web_app_grant (scope, subject) WHERE subject IS NOT NULL AND NOT revoked`);
    await connection.query(`CREATE TABLE IF NOT EXISTS starter_web_app_policy (
      scope text PRIMARY KEY, mode text NOT NULL CHECK (mode IN ('closed', 'invite_only', 'public')),
      revision uuid NOT NULL DEFAULT gen_random_uuid(), operation_id uuid
    )`);
    await connection.query("INSERT INTO starter_web_app_policy (scope, mode) VALUES ($1, 'invite_only') ON CONFLICT DO NOTHING", [scope]);
    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally { connection.release(); }

  function candidate(id, claims) {
    const address = claims.email_verified === true && mailbox(claims.email);
    if (invitationId(id) && claims.iss === issuer && address && claims.sub) return [scope, id, address, role, claims.sub];
  }
  const read = async (id) => (await pool.query(`SELECT ${projection} FROM starter_web_app_grant WHERE scope = $1 AND id = $2`, [scope, id])).rows[0];

  return {
    role,
    ...appEnrollment(pool, scope, issuer, role, registrationAvailable),
    async invite(input) {
      const address = mailbox(input.address);
      if (!address || input.role !== role || typeof input.idempotencyKey !== 'string' || !requestKey.test(input.idempotencyKey)) return { error: 'invalid' };
      const inserted = await pool.query(`INSERT INTO starter_web_app_grant (scope, id, request_key, address, role)
        SELECT $1, $2, $3, $4, $5 WHERE ${invitationsOpen} ON CONFLICT (scope, request_key) DO NOTHING RETURNING ${projection}`,
        [scope, randomUUID(), input.idempotencyKey, address, role]);
      const row = inserted.rows[0] ?? (await pool.query(`SELECT ${projection} FROM starter_web_app_grant
        WHERE scope = $1 AND request_key = $2`, [scope, input.idempotencyKey])).rows[0];
      return row?.address === address && row.role === role ? { grant: grant(row) } : { error: 'conflict' };
    },
    async list({ after = null, limit }) {
      if (after !== null && !invitationId(after) || !Number.isInteger(limit) || limit < 1 || limit > 25) return { error: 'invalid' };
      const { rows } = await pool.query(`SELECT ${projection} FROM starter_web_app_grant
        WHERE scope = $1 AND ($2::uuid IS NULL OR id > $2) ORDER BY id LIMIT $3`, [scope, after, limit + 1]);
      const items = rows.slice(0, limit).map(grant);
      return { items, ...(rows.length > limit ? { nextCursor: items.at(-1).id } : {}) };
    },
    async claim_delivery({ id, attempt }) {
      if (!invitationId(id) || !invitationId(attempt)) return { error: 'invalid' };
      const { rows } = await pool.query(`UPDATE starter_web_app_grant SET delivery = 'queued', delivery_attempt = $3, delivery_claimed_at = now()
        WHERE scope = $1 AND id = $2 AND delivery_attempt IS NULL AND subject IS NULL AND expires_at > now() AND NOT revoked
        AND ${invitationsOpen}
        RETURNING ${projection}`, [scope, id, attempt]);
      const row = rows[0] ?? await read(id);
      return row ? { grant: grant(row), claimed: Boolean(rows[0]) } : { error: 'conflict' };
    },
    async record_delivery({ id, attempt, delivery }) {
      if (!invitationId(id) || !invitationId(attempt) || !['sent', 'failed'].includes(delivery)) return { error: 'invalid' };
      const { rows } = await pool.query(`UPDATE starter_web_app_grant SET delivery = $4
        WHERE scope = $1 AND id = $2 AND delivery_attempt = $3 AND (delivery = 'queued' OR delivery = $4)
        RETURNING ${projection}`, [scope, id, attempt, delivery]);
      return rows[0] ? { grant: grant(rows[0]) } : { error: 'conflict' };
    },
    async inspect_grant({ id }) {
      if (!invitationId(id)) return { error: 'invalid' };
      const row = await read(id);
      return row ? observation(row) : { error: 'not_found' };
    },
    async revoke_grant({ id, revision, operationId, approvedUntil }) {
      if (![id, revision, operationId].every(invitationId) || !Number.isFinite(Date.parse(approvedUntil))) return { error: 'invalid' };
      const { rows } = await pool.query(`UPDATE starter_web_app_grant SET revoked = true, revoked_by = $4, revision = gen_random_uuid()
        WHERE scope = $1 AND id = $2 AND revision = $3 AND role = $6 AND NOT revoked
        AND (subject IS NOT NULL OR expires_at > clock_timestamp()) AND $5::timestamptz > clock_timestamp()
        RETURNING ${projection}`, [scope, id, revision, operationId, new Date(approvedUntil), role]);
      const row = rows[0] ?? await read(id);
      return row?.revoked_by === operationId ? observation(row) : { error: row ? 'conflict' : 'not_found' };
    },
    async eligible(id, claims) {
      const values = candidate(id, claims);
      if (!values) return;
      const { rows } = await pool.query(`SELECT address, role FROM starter_web_app_grant WHERE ${canAccept} AND ${invitationsOpen}`, values);
      return rows[0];
    },
    async accept(id, claims) {
      const values = candidate(id, claims);
      if (!values) return false;
      try {
        const result = await pool.query(`UPDATE starter_web_app_grant SET subject = $5,
          revision = CASE WHEN subject IS NULL THEN gen_random_uuid() ELSE revision END WHERE ${canAccept} AND ${invitationsOpen} RETURNING id`, values);
        return result.rowCount === 1;
      } catch (error) {
        if (error.code === '23505') return false;
        throw error;
      }
    },
    async active(subject) {
      const { rows } = await pool.query(`SELECT id FROM starter_web_app_grant
        WHERE scope = $1 AND subject = $2 AND role = $3 AND NOT revoked`, [scope, subject, role]);
      return rows[0]?.id;
    },
  };
}
