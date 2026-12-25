const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function identityPage(res, name, issuerOrigin, title, description, form) {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self' " + issuerOrigin,
  }).end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title><style>
    :root{color-scheme:light dark;--ink:#172639;--muted:#526275;--line:#d8e0e9;--surface:#fff;--accent:#234994}
    @media(prefers-color-scheme:dark){:root{--ink:#e7eef8;--muted:#b5c4da;--line:#354559;--surface:#121c2b;--accent:#2852a0}}
    body{margin:0;background:var(--surface);color:var(--ink);font:15px/1.5 system-ui;min-height:100vh;display:flex;flex-direction:column}
    header,footer{padding:.85rem max(1rem,8vw);border-block-end:1px solid var(--line)}header{font-size:1.2rem;font-weight:700}
    footer{border-block:1px solid var(--line) 0;color:var(--muted);margin-top:auto}
    main{margin:2.5rem auto;padding:0 1rem;width:min(48rem,100%);box-sizing:border-box}h1{font-size:1.9rem;margin:0}p{color:var(--muted)}
    form,dl{border:1px solid var(--line);border-radius:.6rem;padding:.85rem;margin:1rem 0 0}dl{padding:0;margin:0 0 .7rem}
    dl div{padding:.65rem .8rem}dl div+div{border-block-start:1px solid var(--line)}dt{font-size:.88rem;font-weight:650}dd{margin:0;overflow-wrap:anywhere}
    button{border:none;border-radius:.4rem;background:var(--accent);color:white;cursor:pointer;font:inherit;font-weight:700;padding:.65rem .9rem}a{margin-inline-start:.75rem;color:var(--ink)}
    </style><header>${name}</header><main><h1>${title}</h1>
    <p>${description}</p><form method="post">${form}</form>
    </main><footer>${name}</footer></html>`);
}

export function invitationPage(res, brand, issuerOrigin, verified, newAccountRole) {
  const name = escape(brand);
  const title = verified ? 'Join ' + name : 'You’re invited to ' + name;
  const description = verified ? 'Your verified email matches this invitation.' : 'Use the email address that received the invitation.';
  const choices = newAccountRole ? `<dl><div><dt>App role</dt><dd>${escape(newAccountRole)}</dd></div></dl>
    <button formaction="?create=1">Create invited account</button> ` : '';
  const form = verified ? `<dl><div><dt>Invited as</dt><dd>${escape(verified.role)}</dd></div>
    <div><dt>Verified email</dt><dd>${escape(verified.address)}</dd></div><div><dt>Destination</dt><dd>${name}</dd></div></dl>
    <button>Accept invitation and open ${name}</button>` : choices + '<button>Sign in to accept</button>';
  identityPage(res, name, issuerOrigin, title, description, form + '<a href="/login">Back to sign-in</a>');
}

export function registrationPage(res, brand, issuerOrigin, role) {
  const name = escape(brand);
  identityPage(res, name, issuerOrigin, 'Create a ' + name + ' account', 'Verify your email to receive the app role shown below.',
    `<dl><div><dt>App role</dt><dd>${escape(role)}</dd></div></dl>
    <button>Create account</button> <button formaction="?existing=1">Join with an existing account</button>`);
}
