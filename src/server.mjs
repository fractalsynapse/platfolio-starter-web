import { readFile } from 'node:fs/promises';
import { starterSupport } from './support.mjs';
import { createServer } from 'node:http';
import { starterIdentity } from './identity.mjs';
import { recoveryProbe } from './recovery.mjs';

// A starter, not a framework: three routes that prove the wiring is real, and nothing that has to be
// deleted before it becomes your application.
const port = Number(process.env.PORT ?? 8080);
const brand = process.env.UI_BRAND ?? 'Starter';
const support = starterSupport(process.env.PLATFOLIO_FEEDBACK_IFRAME);
const feedbackAssets = new Map();
if (support) {
  for (const name of ['feedback-host', 'feedback-capture']) {
    feedbackAssets.set('/' + name + '.js', await readFile(new URL('./' + name + '.mjs', import.meta.url)));
  }
}
const label = brand.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const started = new Date().toISOString();
const db = process.env.DATABASE_URL ? 'configured' : 'absent';
const identity = await starterIdentity(process.env).catch(() => { throw new Error('Starter Web could not verify its application identity configuration'); });
const recover = await recoveryProbe(process.env).catch(() => { throw new Error('Starter Web could not open its recovery schema'); });

const page = registration => `<!doctype html><html lang="en"><meta charset=utf-8><meta name="viewport" content="width=device-width, initial-scale=1"><title>${label}</title>
<style>body{font:16px/1.5 system-ui;margin:0} .starter-content{max-width:60ch;margin:4rem auto;padding:0 1rem}code{background:#eee;padding:.15em .35em;border-radius:4px}${support?.style ?? ''}</style>
<div class="starter-layout"><div class="starter-pane"><div class="starter-viewport"><div class="starter-content">
<header><h1>${label}</h1>${support?.button ?? ''}</header><main>
<p>Running on platfolio. This page and the JSON API below are served by the same process.</p>
${identity ? '<p><a href="/login">Sign in</a><br><a href="/api/session">Check your session</a></p>' : ''}
${registration ? '<p><a href="/register">Create an app account</a></p>' : ''}
${recover?.seed ? '<form action="/api/recovery-probe" method="post"><button>Write recovery test record</button></form>' : ''}
${recover ? '<p><a href="/api/recovery-probe">Read recovery test record</a></p>' : ''}
<ul>
  <li><code>GET /api/ping</code> — liveness plus what the app can see</li>
  <li><code>GET /healthz</code> — the route platfolio's healthcheck calls</li>
</ul>
<p>Replace <code>src/server.mjs</code> and keep <code>/healthz</code>.</p>
</main></div></div></div>${support?.sidebar ?? ''}</div></html>`;

async function handle(req, res) {
  const path = (req.url ?? '/').split('?')[0];
  if (identity && await identity(req, res, path)) return;
  if (recover && path === '/api/recovery-probe' && (req.method === 'GET' || req.method === 'POST' && recover.seed)) {
    try {
      if (req.method === 'POST') await recover.seed();
      const evidence = await recover.read();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(evidence));
    } catch {
      res.writeHead(503, { 'cache-control': 'no-store' }).end('The recovery probe is unavailable.');
    }
    return;
  }
  if (path === '/healthz') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, database: db, started })); return; }
  if (path === '/api/ping') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ pong: Date.now(), service: 'starter-web', brand, database: db })); return; }
  const feedbackAsset = feedbackAssets.get(path);
  if (feedbackAsset) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(feedbackAsset);
    return;
  }
  if (path === '/') {
    const registration = await identity?.registrationOpen();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8',
      ...(support ? { 'content-security-policy': 'frame-src ' + support.origin,
        'permissions-policy': 'display-capture=(self)' } : {}) }).end(page(registration));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' }).end('not found\n');
}

const server = createServer((req, res) => {
  void handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(401, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    res.end('Sign-in could not be verified. Try again.');
  });
});

server.listen(port, process.env.HOST, () => console.log(`starter-web listening on ${port}`));
