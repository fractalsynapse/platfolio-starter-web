import { createHmac, timingSafeEqual } from 'node:crypto';

const path = '/api/platfolio/app-access';
const proofHeader = 'Platfolio-App-Access-Proof';
const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const rolePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function boundedText(stream) {
  const parts = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > 1024) return;
    parts.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts));
}

const parameters = {
  read: [], list: ['limit', 'after'], invite: ['idempotencyKey', 'address', 'role'],
  claim_delivery: ['id', 'attempt'], record_delivery: ['id', 'attempt', 'delivery'],
  inspect_grant: ['id'], revoke_grant: ['id', 'revision', 'operationId', 'approvedUntil'],
  inspect_enrollment: [], change_enrollment: ['mode', 'defaultRole', 'revision', 'operationId', 'approvedUntil'],
};

export function starterAppAccess({ issuer, clientId, callback, secret }, role, enrollment) {
  if (!secret) return;
  const key = createHmac('sha256', secret).update('platfolio-app-access-key-v1').digest();
  const sign = (attempt, purpose, body) => createHmac('sha256', key)
    .update(JSON.stringify(['platfolio-app-access-v1', purpose, path, issuer, clientId, callback, attempt.nonce, attempt.expiresAt, body]))
    .digest('base64url');
  const refuse = (res) => res.writeHead(404, { 'cache-control': 'no-store' }).end();

  return async function handleAppAccess(req, res, requestPath) {
    if (requestPath !== path) return false;
    const proof = req.headers[proofHeader.toLowerCase()];
    if (req.method !== 'POST' || req.url !== path || !keyPattern.test(proof ?? '')) {
      refuse(res);
      return true;
    }
    let body;
    let attempt;
    try {
      body = await boundedText(req);
      attempt = JSON.parse(body);
    } catch { refuse(res); return true; }
    const remaining = Date.parse(attempt?.expiresAt) - Date.now();
    if (!attempt || !Object.hasOwn(parameters, attempt.action) || Object.keys(attempt).some((key) =>
      !['action', 'nonce', 'expiresAt', ...parameters[attempt.action]].includes(key)) ||
        !keyPattern.test(attempt.nonce ?? '') || !(remaining > 0 && remaining <= 60_000) ||
        !timingSafeEqual(Buffer.from(proof), Buffer.from(sign(attempt, 'request', body)))) {
      refuse(res);
      return true;
    }
    const allowedRole = enrollment?.role ?? role;
    const roles = typeof allowedRole === 'string' && allowedRole.length <= 100 && rolePattern.test(allowedRole) ? [allowedRole] : [];
    let result;
    if (attempt.action === 'read') result = enrollment ? (await enrollment.inspect_enrollment()).policy : { mode: 'closed', roles, enrollment: 'unverified' };
    else if (!enrollment) result = { error: 'unsupported' };
    else result = await enrollment[attempt.action](attempt);
    const payload = JSON.stringify(result);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', [proofHeader]: sign(attempt, 'response', payload) }).end(payload);
    return true;
  };
}
