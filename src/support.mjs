export function starterSupport(value) {
  if (!value) return;
  let embed;
  try {
    embed = new URL(value);
    const host = new URL(embed.searchParams.get('host') ?? '');
    const webOrigin = url => url.protocol === 'https:' ||
      url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if (!webOrigin(embed) || !webOrigin(host) || embed.pathname !== '/support/' ||
        embed.username || embed.password || embed.hash || host.origin !== embed.searchParams.get('host') ||
        Array.from(embed.searchParams).length !== 1) throw new Error();
  } catch {
    throw new Error('PLATFOLIO_FEEDBACK_IFRAME must be the iframe URL from your Platfolio feedback project.');
  }

  return {
    origin: embed.origin,
    button: '<button type="button" aria-label="Open feedback" aria-expanded="false" aria-controls="feedback" data-feedback-toggle><span class="feedback-icon" aria-hidden="true"></span></button>',
    sidebar: `<aside id="feedback" aria-label="Feedback" hidden>
      <header><strong>Feedback</strong><button type="button" aria-label="Close feedback">×</button></header>
      <iframe title="Platfolio feedback" data-src="${embed.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"
        referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"></iframe>
    </aside><script type="module" src="/feedback-host.js"></script>`,
    style: `
      .starter-layout {container-type:inline-size}
      .starter-content {max-width:60ch;margin:4rem auto;padding:0 1rem}
      .starter-content header,#feedback header {display:flex;align-items:center;justify-content:space-between}
      #feedback {position:fixed;inset:0 0 0 auto;width:min(100%,25rem);height:100dvh;background:white;border-left:1px solid #ddd}
      #feedback header {padding:.5rem 1rem}
      #feedback iframe {display:block;width:100%;height:calc(100% - 3.2rem);border:0}
      .feedback-icon {display:inline-block;position:relative;width:1rem;height:.75rem;border:2px solid currentColor;border-radius:.25rem}
      .feedback-icon::after {content:"";position:absolute;right:.14rem;bottom:-.25rem;width:.3rem;height:.3rem;border-right:2px solid currentColor;transform:skewY(-35deg)}
      button {min-width:2.75rem;min-height:2.75rem}
      @container (min-width:64rem) {
        .starter-layout:has(#feedback:not([hidden])) .starter-content {margin-inline:calc((100% - 25rem - min(60ch,100% - 25rem))/2) auto;max-width:min(60ch,100% - 25rem)}
      }`,
  };
}
