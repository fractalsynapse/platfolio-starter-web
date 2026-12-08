import { createHmac, timingSafeEqual } from 'node:crypto';

const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const namePattern = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,159}$/;
const maxWindow = 15 * 60_000;

export function applicationAccounts(raw) {
  if (!raw) return;
  if (raw.length > 65_536) throw new Error('Application account mapping is too large');
  const config = JSON.parse(raw);
  if (!config || typeof config.role !== 'string' || !namePattern.test(config.role) ||
      !Array.isArray(config.accounts) || config.accounts.length > 250) throw new Error('Application account mapping is invalid');
  const accounts = new Set();
  const identities = new Map();
  const identityKey = (issuer, subject) => JSON.stringify([issuer, subject]);
  for (const entry of config.accounts) {
    if (!entry || typeof entry.id !== 'string' || !namePattern.test(entry.id) || accounts.has(entry.id) ||
        !Array.isArray(entry.identities) || !entry.identities.length || entry.identities.length > 10) throw new Error('Duplicate or invalid application account');
    accounts.add(entry.id);
    for (const identity of entry.identities) {
      if (!identity || typeof identity.issuer !== 'string' || !URL.canParse(identity.issuer) ||
          typeof identity.subject !== 'string' || !identity.subject.length || identity.subject.length > 255) throw new Error('Invalid identity link');
      const key = identityKey(identity.issuer, identity.subject);
      if (identities.has(key)) throw new Error('An identity belongs to more than one application account');
      identities.set(key, entry.id);
    }
  }
  return {
    role: config.role,
    verificationAccount: accounts.has(config.verificationAccount) ? config.verificationAccount : undefined,
    verificationTag: (key) => createHmac('sha256', Buffer.from(key, 'base64url'))
      .update(JSON.stringify([config.verificationAccount, config.role])).digest('base64url'),
    account: (claims) => identities.get(identityKey(claims.iss, claims.sub)),
    permits: (claims) => Array.isArray(claims.app_roles) && claims.app_roles.length === 1 && claims.app_roles[0] === config.role,
  };
}

export function successorCheck(raw, accounts, now = Date.now) {
  if (!raw || raw.length > 2048 || !accounts?.verificationAccount) return;
  let config;
  try { config = JSON.parse(raw); } catch { return; }
  if (!config || typeof config.challenge !== 'string' || !keyPattern.test(config.challenge) ||
      typeof config.readKey !== 'string' || !keyPattern.test(config.readKey) ||
      typeof config.policyKey !== 'string' || !keyPattern.test(config.policyKey)) return;
  const { activeClient } = config;
  if (activeClient !== undefined && (!activeClient || typeof activeClient.issuer !== 'string' || typeof activeClient.clientId !== 'string' ||
      !activeClient.clientId || !URL.canParse(activeClient.issuer))) return;
  const deadline = Date.parse(config.expiresAt);
  if (!Number.isFinite(deadline) || deadline <= now() || deadline - now() > maxWindow) return;
  const expected = Buffer.from('Bearer ' + config.readKey);
  const policyTag = accounts.verificationTag(config.policyKey);
  let sequence = 0;
  let verdict = 'pending';
  let observedAt = new Date(now()).toISOString();
  return {
    account: accounts.verificationAccount,
    activeClient,
    current: () => now() < deadline,
    begin() {
      verdict = 'pending';
      observedAt = new Date(now()).toISOString();
      return ++sequence;
    },
    observe(attempt, result) {
      if (attempt === sequence && now() < deadline) {
        verdict = result;
        observedAt = new Date(now()).toISOString();
      }
    },
    read(authorization) {
      const supplied = Buffer.from(authorization ?? '');
      if (now() >= deadline || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return;
      return { challenge: config.challenge, observedAt, verdict, policyTag };
    },
  };
}
