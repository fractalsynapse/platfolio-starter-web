import * as oidc from 'openid-client';
import { randomBytes } from 'node:crypto';
import { applicationAccounts, successorCheck } from './identity-successor.mjs';
import { starterAppAccess } from './app-access-authority.mjs';
import { appInvitations } from './app-invitations.mjs';
import { invitationId } from './app-grant-values.mjs';
import { invitationPage, registrationPage } from './app-invitation-page.mjs';

const successorPath = '/auth/verify-successor';
const proofPath = '/api/identity-transition';

async function identityClient({ issuer, clientId, jwks, callback, secret }) {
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
  return { client, issuer, callback, supportsIssuer: metadata.authorization_response_iss_parameter_supported === true };
}

export async function starterIdentity(env) {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_JWKS_URI: jwks, OIDC_REDIRECT_URI: callback, OIDC_CLIENT_SECRET: secret } = env;
  if (!issuer && !clientId && !callback && !jwks && !secret) return;
  const active = await identityClient({ issuer, clientId, jwks, callback, secret });
  const redirect = new URL(callback);
  const accounts = applicationAccounts(env.OIDC_APP_ACCOUNTS);
  const binding = { issuer, clientId, callback, secret };
  const registrationAvailable = async () => {
    try {
      const fresh = await identityClient({ ...binding, jwks });
      const metadata = fresh.client.serverMetadata();
      return fresh.supportsIssuer && metadata.prompt_values_supported?.includes('create') === true &&
        metadata.scopes_supported?.includes('email') === true && metadata.code_challenge_methods_supported?.includes('S256') === true;
    } catch { return false; }
  };
  const enrollment = await appInvitations(env, binding, registrationAvailable);
  const issuerOrigin = new URL(issuer).origin;
  const brand = env.UI_BRAND ?? 'Starter Web';
  const appAccess = starterAppAccess(binding, accounts?.role, enrollment);
  // A failing candidate must leave the original sign-in path available.
  let check;
  let successor;
  let checkActive = false;
  if (active.supportsIssuer) {
    const attempt = successorCheck(env.OIDC_SUCCESSOR_CHECK, accounts);
    if (attempt?.activeClient?.issuer === issuer && attempt?.activeClient?.clientId === clientId) {
      check = attempt;
      checkActive = true;
    } else if (attempt && !attempt.activeClient) check = attempt;
  }
  if (check && !checkActive && env.OIDC_SUCCESSOR_CLIENT && env.OIDC_SUCCESSOR_CLIENT.length <= 4096) {
    try {
      const input = JSON.parse(env.OIDC_SUCCESSOR_CLIENT);
      if (input.callback === callback && input.secret && (input.issuer !== issuer || input.clientId !== clientId)) {
        const candidate = await identityClient(input);
        if (candidate.supportsIssuer) successor = candidate;
      }
    } catch { /* Preserve the live application when the candidate is unavailable. */ }
  }

  const pending = new Map();
  const sessions = new Map();
  const confirmations = new Map();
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
  const readSession = async (req) => {
    const id = readCookie(req, 'starter_session');
    const session = sessions.get(id);
    if (session?.expires > Date.now() && (!session.grant || await enrollment.active(session.subject) === session.grant)) return { id, ...session };
  };
  const end = (res, status, message) => {
    res.writeHead(status, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-type': 'text/plain; charset=utf-8' }).end(message);
  };
  function signedIn(res, subject, account, grant, location, clear) {
    const session = randomBytes(32).toString('base64url');
    clean(sessions);
    sessions.set(session, { subject, account, grant, expires: Date.now() + 3600_000 });
    res.writeHead(302, { location, 'set-cookie': [cookie(clear, '', 0), cookie('starter_session', session, 3600)],
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end();
  }
  async function begin(res, selected, extra) {
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const location = oidc.buildAuthorizationUrl(selected.client, {
      redirect_uri: callback, scope: enrollment ? 'openid email' : 'openid', state, nonce,
      code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      ...(extra?.create ? { prompt: 'create' } : extra?.sequence !== undefined || extra?.invitation || extra?.registration ? { prompt: 'login' } : {}),
    });
    clean(pending);
    pending.set(state, { verifier, nonce, selected, expires: Date.now() + 300_000, ...extra });
    res.writeHead(302, { location: location.href, 'set-cookie': cookie('starter_oidc', state, 300),
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end();
  }

  async function handle(req, res, path) {
    if (appAccess && await appAccess(req, res, path)) return true;
    if (enrollment && path === '/register') {
      const { policy, revision } = await enrollment.inspect_enrollment();
      if (policy.mode !== 'public' || !await registrationAvailable()) end(res, 404, 'This app requires an invitation. Ask the app owner for access.');
      else if (req.method === 'GET' && req.url === path) registrationPage(res, brand, issuerOrigin, policy.defaultRole);
      else if (req.method === 'POST' && req.headers.origin === redirect.origin && [path, path + '?existing=1'].includes(req.url)) {
        await begin(res, active, { registration: revision, create: req.url === path });
      } else end(res, 403, 'Open the registration page in this app to continue.');
      return true;
    }
    if (enrollment && path.startsWith('/invite/')) {
      const invitation = path.slice('/invite/'.length);
      const confirmationId = readCookie(req, 'starter_invite');
      const record = confirmations.get(confirmationId);
      const verified = record?.id === invitation && record.expires > Date.now() ? record : undefined;
      const create = req.method === 'POST' && req.url === path + '?create=1';
      const { policy } = await enrollment.inspect_enrollment();
      if (!invitationId(invitation) || !create && req.url !== path || policy.mode === 'closed') end(res, 404, 'This invitation is unavailable.');
      else if (req.method === 'GET') {
        const offer = await enrollment.inspect_grant({ id: invitation });
        const available = offer.grant?.status === 'pending' && await registrationAvailable();
        invitationPage(res, brand, issuerOrigin, verified?.details, available ? offer.grant.role : undefined);
      }
      else if (req.method !== 'POST' || req.headers.origin !== redirect.origin) end(res, 403, 'Open the invitation in this app to continue.');
      else if (create) {
        const offer = await enrollment.inspect_grant({ id: invitation });
        if (offer.grant?.status === 'pending' && await registrationAvailable()) await begin(res, active, { invitation, create });
        else end(res, 403, 'Account creation is unavailable for this invitation. Sign in with an existing account or contact the app owner.');
      } else if (!verified) await begin(res, active, { invitation });
      else {
        confirmations.delete(confirmationId);
        if (await enrollment.accept(invitation, verified.identity)) signedIn(res, verified.identity.sub, undefined, invitation, '/app', 'starter_invite');
        else end(res, 403, 'This invitation is unavailable. Ask the app owner for a new invitation.');
      }
      return true;
    }
    if (req.method !== 'GET') return false;
    if (path === '/login') {
      await begin(res, active);
      return true;
    }
    if (path === successorPath && (successor || checkActive) && check) {
      const session = await readSession(req);
      if (!check.current()) end(res, 410, 'This verification expired. Return to Platfolio to request a new test.');
      else if (checkActive) await begin(res, active, { sequence: check.begin() });
      else if (!session) await begin(res, active, { returnToSuccessor: true });
      else if (session.account !== check.account) end(res, 403, 'Use the app account selected for this verification.');
      else await begin(res, successor, { sequence: check.begin(), sessionId: session.id });
      return true;
    }
    if (path === proofPath && (successor || checkActive) && check) {
      const result = check.read(req.headers.authorization);
      if (!result) end(res, 404, 'not found');
      else res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result));
      return true;
    }
    if (path === '/auth/callback') {
      const current = new URL(redirect);
      current.search = new URL(req.url, redirect).search;
      const state = readCookie(req, 'starter_oidc');
      const attempt = pending.get(state);
      pending.delete(state);
      if (!attempt || attempt.expires <= Date.now() || current.searchParams.get('state') !== state ||
          (successor || checkActive || enrollment && active.supportsIssuer) &&
          (current.searchParams.getAll('iss').length !== 1 || current.searchParams.get('iss') !== attempt.selected.issuer)) {
        end(res, 401, 'Sign-in could not be verified. Start again.');
        return true;
      }
      const verifying = attempt.sequence !== undefined;
      const candidateTest = verifying && attempt.selected === successor;
      if (verifying && (!check.current() || candidateTest && (await readSession(req))?.id !== attempt.sessionId)) {
        end(res, 403, 'Start the successor test again from the selected app account.');
        return true;
      }
      const tokens = await oidc.authorizationCodeGrant(attempt.selected.client, current,
        { expectedState: state, expectedNonce: attempt.nonce, pkceCodeVerifier: attempt.verifier });
      const claims = tokens.claims();
      if (!claims?.sub) throw new Error('The application identity was missing');
      const account = accounts?.account(claims);
      const permits = accounts?.permits(claims);
      if (verifying) {
        const result = account !== check.account ? 'account_mismatch' : !permits ? 'role_mismatch' : 'verified';
        if (candidateTest || result !== 'verified') {
          check.observe(attempt.sequence, result);
          res.setHeader('set-cookie', cookie('starter_oidc', '', 0));
          end(res, result === 'verified' ? 200 : 403, result === 'verified' ? 'Successor sign-in and app role verified. Return to Platfolio.'
            : 'The successor did not grant the reviewed account and role. Check the app account and try again.');
          return true;
        }
      }
      if (attempt.invitation) {
        const details = await enrollment.eligible(attempt.invitation, claims);
        if (!details) end(res, 403, 'Use the verified email on the invitation, or ask the app owner for a new invitation.');
        else {
          const id = randomBytes(32).toString('base64url');
          const { iss, sub, email, email_verified } = claims;
          clean(confirmations);
          confirmations.set(id, { id: attempt.invitation, details, identity: { iss, sub, email, email_verified }, expires: Date.now() + 300_000 });
          res.writeHead(302, { location: '/invite/' + attempt.invitation, 'set-cookie': [cookie('starter_oidc', '', 0), cookie('starter_invite', id, 300)],
            'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end();
        }
        return true;
      }
      if (attempt.registration) {
        if (!await registrationAvailable() || claims.email_verified !== true) {
          end(res, 403, 'Verify your email with the app’s identity provider, then start registration again.');
          return true;
        }
        const admitted = await enrollment.register(attempt.registration, claims) ?? await enrollment.active(claims.sub);
        if (admitted) signedIn(res, claims.sub, undefined, admitted, '/app', 'starter_oidc');
        else end(res, 403, 'This registration could not grant app access. Ask the app owner for help.');
        return true;
      }
      const grant = enrollment ? await enrollment.active(claims.sub) : undefined;
      if ((enrollment || accounts) && !grant && (!account || !permits)) {
        end(res, 403, 'This identity has no access to the app.');
        return true;
      }
      if (verifying) check.observe(attempt.sequence, 'verified');
      signedIn(res, claims.sub, account, grant, attempt.returnToSuccessor ? successorPath : grant ? '/app' : '/', 'starter_oidc');
      return true;
    }
    if (path === '/api/session') {
      const session = await readSession(req);
      const signedIn = Boolean(session);
      res.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify(signedIn ? { signedIn, subject: session.subject, ...(session.grant ? { role: enrollment.role } : {}) } : { signedIn }));
      return true;
    }
    if (path === '/app' && enrollment) {
      const session = await readSession(req);
      end(res, session ? 200 : 403, session ? 'You have access to this app.' : 'Sign in with an account that has app access.');
      return true;
    }
    return false;
  }
  return Object.assign(handle, { registrationOpen: async () => enrollment && (await enrollment.inspect_enrollment()).policy.mode === 'public' });
}
