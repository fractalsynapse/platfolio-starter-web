import * as oidc from 'openid-client';
import { randomBytes } from 'node:crypto';

export async function starterIdentity(env) {
  const issuer = env.OIDC_ISSUER;
  const clientId = env.OIDC_CLIENT_ID;
  const jwks = env.OIDC_JWKS_URI;
  const callback = env.OIDC_REDIRECT_URI;
  const secret = env.OIDC_CLIENT_SECRET;
  if (!issuer && !clientId && !callback && !jwks && !secret) return;
  const idp = new URL(issuer);
  const redirect = new URL(callback);
  const loopback = (url) => url.protocol === 'http:' && url.hostname === '127.0.0.1';
  const allowed = (url) => (url.protocol === 'https:' || loopback(url)) &&
    !url.hostname.includes('*') && !url.username && !url.password && !url.search && !url.hash;
  if (!allowed(idp) || !allowed(redirect) || issuer !== idp.href || callback !== redirect.href ||
      redirect.pathname !== '/auth/callback' || idp.origin === redirect.origin || !clientId) {
    throw new Error('Set the application issuer, client, and exact callback from the identity binding');
  }
  const extensions = [oidc.enableNonRepudiationChecks];
  if (loopback(idp)) extensions.push(oidc.allowInsecureRequests);
  const client = await oidc.discovery(idp, clientId, secret,
    secret ? oidc.ClientSecretPost(secret) : oidc.None(), { execute: extensions, timeout: 8 });
  const metadata = client.serverMetadata();
  if (metadata.issuer !== issuer || metadata.jwks_uri !== jwks ||
      jwks !== issuer + '/protocol/openid-connect/certs' ||
      metadata.authorization_endpoint !== issuer + '/protocol/openid-connect/auth' ||
      metadata.token_endpoint !== issuer + '/protocol/openid-connect/token') {
    throw new Error('The application realm did not match the identity binding');
  }

  const pending = new Map();
  const sessions = new Map();
  const clean = (entries) => {
    for (const [id, value] of entries) if (value.expires <= Date.now()) entries.delete(id);
    if (entries.size >= 1024) entries.delete(entries.keys().next().value);
  };
  const cookie = (name, value, age) => name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age +
    (redirect.protocol === 'https:' ? '; Secure' : '');
  const readCookie = (req, name) => {
    const field = (req.headers.cookie ?? '').split(';').map((value) => value.trim()).find((value) => value.startsWith(name + '='));
    return field?.slice(name.length + 1);
  };

  return async (req, res, path) => {
    if (req.method !== 'GET') return false;
    if (path === '/login') {
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const location = oidc.buildAuthorizationUrl(client, {
        redirect_uri: callback, scope: 'openid', state, nonce,
        code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      });
      clean(pending);
      pending.set(state, { verifier, nonce, expires: Date.now() + 300_000 });
      res.writeHead(302, { location: location.href, 'set-cookie': cookie('starter_oidc', state, 300), 'cache-control': 'no-store' }).end();
      return true;
    }
    if (path === '/auth/callback') {
      const current = new URL(redirect);
      current.search = new URL(req.url, redirect).search;
      const state = readCookie(req, 'starter_oidc');
      const attempt = pending.get(state);
      pending.delete(state);
      if (!attempt || attempt.expires <= Date.now()) {
        res.writeHead(401, { 'cache-control': 'no-store' }).end('Sign-in expired. Try again.');
        return true;
      }
      const tokens = await oidc.authorizationCodeGrant(client, current,
        { expectedState: state, expectedNonce: attempt.nonce, pkceCodeVerifier: attempt.verifier });
      const subject = tokens.claims()?.sub;
      if (!subject) throw new Error('The application identity was missing');
      const session = randomBytes(32).toString('base64url');
      clean(sessions);
      sessions.set(session, { subject, expires: Date.now() + 3600_000 });
      res.writeHead(302, { location: '/', 'set-cookie': [cookie('starter_oidc', '', 0), cookie('starter_session', session, 3600)],
        'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end();
      return true;
    }
    if (path === '/api/session') {
      const session = sessions.get(readCookie(req, 'starter_session'));
      const signedIn = Boolean(session && session.expires > Date.now());
      res.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify(signedIn ? { signedIn, subject: session.subject } : { signedIn }));
      return true;
    }
    return false;
  };
}
