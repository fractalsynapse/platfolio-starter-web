const page = document.querySelector('.starter-content');
const panel = document.getElementById('feedback');
const toggle = page?.querySelector('[data-feedback-toggle]');
const close = panel?.querySelector('button');
const frame = panel?.querySelector('iframe');

if (page && panel && toggle && close && frame) {
  const source = new URL(frame.dataset.src);
  const content = page.querySelector('main');
  let preview;
  let previous;
  let overflow;

  function show(open) {
    if (open) {
      previous = document.activeElement;
      preview = redact(page);
      overflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      if (!frame.getAttribute('src')) frame.src = source.href;
    } else {
      document.documentElement.style.overflow = overflow ?? '';
    }
    panel.hidden = !open;
    content.inert = open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close feedback' : 'Open feedback');
    (open ? close : previous ?? toggle).focus({ preventScroll: true });
  }
  toggle.addEventListener('pointerdown', event => event.preventDefault());
  toggle.addEventListener('click', () => show(panel.hidden));
  close.addEventListener('click', () => show(false));
  window.addEventListener('message', event => {
    if (panel.hidden || event.source !== frame.contentWindow || event.origin !== source.origin) return;
    if (event.data?.type === 'platfolio-feedback:ready') frame.contentWindow.postMessage({
      type: 'platfolio-feedback:host', path: window.location.pathname.slice(0, 512), capture: true,
    }, source.origin);
    if (event.data?.type === 'platfolio-feedback:capture') void preview?.then(blob => {
      frame.contentWindow.postMessage({ type: 'platfolio-feedback:preview', preview: blob }, source.origin);
    });
  });
}

/** This starter includes a minimal host bridge. The feedback application runs in the shared iframe. */
function redact(root) {
  const canvas = document.createElement('canvas');
  const anchor = root.getBoundingClientRect();
  const x = Math.max(0, anchor.left);
  const y = Math.max(0, anchor.top);
  canvas.width = Math.max(1, Math.min(1100, Math.floor(Math.min(innerWidth, anchor.right) - x)));
  canvas.height = Math.max(1, Math.min(850, Math.floor(Math.min(innerHeight, anchor.bottom) - y)));
  const painter = canvas.getContext('2d');
  painter.fillStyle = '#f4f6fa';
  painter.fillRect(0, 0, canvas.width, canvas.height);
  const draw = (box, h, offset = 0) => painter.fillRect(box.left - x, box.top - y + offset, box.width, h);
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const host = text.parentElement;
    if (!text.data.trim() || !host || host.closest('script,style,template,iframe,svg,[hidden]')) continue;
    const style = getComputedStyle(host);
    if (style.visibility !== 'visible' || style.display === 'none') continue;
    painter.fillStyle = style.color;
    range.selectNodeContents(text);
    for (const line of range.getClientRects()) draw(line, line.height * 0.54, line.height * 0.23);
  }
  painter.fillStyle = '#ccd6df';
  for (const media of root.querySelectorAll('img,video,canvas,input,textarea,select,iframe')) {
    const box = media.getBoundingClientRect();
    draw(box, box.height);
  }
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
