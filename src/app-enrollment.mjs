import { createHash, randomUUID } from 'node:crypto';
import { invitationId, mailbox } from './app-grant-values.mjs';

const modes = new Set(['closed', 'invite_only', 'public']);

export function appEnrollment(pool, scope, issuer, role, registrationAvailable) {
  const view = (row) => ({ policy: { mode: row.mode, roles: [role], enrollment: 'verified',
    ...(row.mode === 'public' ? { defaultRole: role } : {}) }, revision: row.revision,
  ...(row.operation_id ? { operationId: row.operation_id } : {}), admission: 'verified_email_scoped_role' });
  const read = async () => (await pool.query('SELECT mode, revision, operation_id FROM starter_web_app_policy WHERE scope = $1', [scope])).rows[0];

  return {
    async inspect_enrollment() { return view(await read()); },
    async change_enrollment({ mode, defaultRole, revision, operationId, approvedUntil }) {
      if (!modes.has(mode) || (mode === 'public' ? defaultRole !== role : defaultRole !== undefined) ||
          !invitationId(revision) || !invitationId(operationId) || !Number.isFinite(Date.parse(approvedUntil))) return { error: 'invalid' };
      const prior = await read();
      if (prior.operation_id === operationId && prior.mode === mode) return view(prior);
      if (mode === 'public' && !await registrationAvailable()) return { error: 'unsupported' };
      const { rows } = await pool.query(`UPDATE starter_web_app_policy SET mode = $2, revision = gen_random_uuid(), operation_id = $4
        WHERE scope = $1 AND revision = $3 AND $5::timestamptz > clock_timestamp()
        RETURNING mode, revision, operation_id`, [scope, mode, revision, operationId, new Date(approvedUntil)]);
      const row = rows[0] ?? await read();
      return row.operation_id === operationId && row.mode === mode ? view(row) : { error: 'conflict' };
    },
    async register(revision, claims) {
      const address = claims.email_verified === true && mailbox(claims.email);
      if (!invitationId(revision) || claims.iss !== issuer || !address || !claims.sub) return;
      const key = 'public:' + createHash('sha256').update(claims.sub).digest('hex');
      const { rows } = await pool.query(`INSERT INTO starter_web_app_grant (scope, id, request_key, address, role, subject)
        SELECT $1, $2, $3, $4, $5, $6 FROM starter_web_app_policy p WHERE p.scope = $1 AND p.revision = $7 AND p.mode = 'public'
          AND NOT EXISTS (SELECT 1 FROM starter_web_app_grant g WHERE g.scope = $1 AND (g.subject = $6 OR g.revoked AND g.address = $4))
        FOR SHARE OF p ON CONFLICT DO NOTHING RETURNING id`, [scope, randomUUID(), key, address, role, claims.sub, revision]);
      return rows[0]?.id;
    },
  };
}
