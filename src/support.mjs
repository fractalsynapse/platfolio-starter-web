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
    button: '<button type="button" aria-label="Open feedback" aria-expanded="false" aria-controls="feedback" data-feedback-toggle hidden aria-keyshortcuts="Alt+Shift+F"><span class="feedback-icon" aria-hidden="true"></span></button>',
    sidebar: `<aside id="feedback" aria-label="Feedback" hidden>
      <header><strong>Feedback</strong><button type="button" aria-label="Close feedback" data-feedback-close>×</button></header>
      <div class="feedback-capture-tools">
        <button type="button" data-feedback-capture aria-keyshortcuts="Alt+Shift+S">Capture current page</button>
        <p role="status"></p>
        <section data-feedback-preview aria-label="Review redacted screenshot" hidden>
          <p>Private fields are covered. Drag over anything else you want to hide.</p>
          <canvas aria-label="Redacted screenshot preview"></canvas>
          <div class="feedback-capture-actions">
            <button type="button" data-feedback-undo>Undo last mask</button>
            <button type="button" data-feedback-discard>Discard</button>
            <button type="button" data-feedback-approve>Use redacted screenshot</button>
          </div>
        </section>
      </div>
      <iframe title="Platfolio feedback" data-src="${embed.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"
        referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"></iframe>
    </aside><script type="module" src="/feedback-host.js"></script>`,
    style: `
      .starter-layout {--host-height:100dvh; background:Canvas;color:CanvasText;color-scheme:light dark}
      .starter-pane {min-width:0;block-size:var(--host-height);overflow:auto;scrollbar-width:none}
      .starter-viewport {position:relative;isolation:isolate;contain:layout paint;display:flow-root;overflow:auto;
        block-size:100%;inline-size:var(--host-width,100%);background:Canvas}
      .starter-content {max-width:60ch;margin:4rem auto;padding:0 1rem}
      .starter-content code {background:color-mix(in srgb,CanvasText 9%,Canvas)}
      .starter-content header,#feedback header {display:flex;align-items:center;justify-content:space-between;gap:1rem}
      #feedback {min-width:0;background:Canvas;border:1px solid color-mix(in srgb,CanvasText 20%,Canvas)}
      #feedback header,.feedback-capture-tools {padding:.5rem 1rem}
      .feedback-capture-tools p:empty {display:none}
      .feedback-capture-actions {display:flex;flex-wrap:wrap;gap:.5rem}
      [data-feedback-preview] canvas {display:block;width:100%;height:auto;cursor:crosshair;touch-action:none}
      #feedback iframe {display:block;width:100%;height:max(32rem,85dvh);border:0}
      .feedback-icon {display:inline-block;position:relative;width:1rem;height:.75rem;border:2px solid currentColor;border-radius:.25rem}
      .feedback-icon::after {content:"";position:absolute;right:.14rem;bottom:-.25rem;width:.3rem;height:.3rem;border-right:2px solid currentColor;transform:skewY(-35deg)}
      #feedback button,[data-feedback-toggle] {min-width:2.75rem;min-height:2.75rem}
      @media (min-width:64rem) {
        .starter-layout[data-feedback-open] {display:grid;grid-template-columns:minmax(0,1fr) minmax(22rem,25rem)}
        #feedback {max-block-size:var(--host-height);overflow:auto}
      }`,
  };
}
