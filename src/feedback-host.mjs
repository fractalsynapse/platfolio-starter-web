import { captureHost, captureSupported, previewCapture } from './feedback-capture.js';

const layout = document.querySelector('.starter-layout');
const pane = document.querySelector('.starter-pane');
const host = document.querySelector('.starter-viewport');
const panel = document.getElementById('feedback');
const toggle = document.querySelector('[data-feedback-toggle]');
const frame = panel?.querySelector('iframe');

if (layout && pane && host && panel && toggle && frame) {
  const source = new URL(frame.dataset.src);
  if (location.origin === source.searchParams.get('host')) mount(source);
}

function mount(source) {
  const close = panel.querySelector('[data-feedback-close]');
  const capture = panel.querySelector('[data-feedback-capture]');
  const preview = panel.querySelector('[data-feedback-preview]');
  const status = panel.querySelector('[role=status]');
  const fallback = 'You can still attach a file or send text.';
  let capturing = false;
  let ready = false;
  let connected = false;
  let approved;
  let discard;

  toggle.hidden = false;
  function setOpen(open) {
    if (open === !panel.hidden) return;
    if (open) host.style.setProperty('--host-width', host.getBoundingClientRect().width + 'px');
    panel.hidden = !open;
    layout.toggleAttribute('data-feedback-open', open);
    if (!open) host.style.removeProperty('--host-width');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close feedback' : 'Open feedback');
    if (open && !frame.hasAttribute('src')) frame.src = source.href;
    if (open) sendScreenshot();
  }

  const notify = message => { status.textContent = message; };
  function sendScreenshot() {
    if (!approved || !ready || !connected || panel.hidden) return;
    frame.contentWindow.postMessage({ type: 'platfolio-feedback-screenshot', image: approved }, source.origin);
    approved = undefined;
    notify('Redacted screenshot attached to your report.');
  }

  async function takeScreenshot() {
    if (capturing) return;
    if (!captureSupported()) {
      setOpen(true);
      notify('Current-tab capture is unavailable in this browser. ' + fallback);
      return;
    }
    capturing = true;
    discard?.();
    const panelScroll = panel.scrollTop;
    const paneScroll = pane.scrollLeft;
    const pageScroll = { left: scrollX, top: scrollY };
    setOpen(false);
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
    try {
      const image = await captureHost(host);
      setOpen(true);
      discard = previewCapture(preview, image, blob => {
        approved = blob;
        notify('Screenshot approved. Connect in Feedback to attach it to your report.');
        sendScreenshot();
      }, notify);
    } catch {
      setOpen(true);
      notify('Could not verify an unchanged capture. Select this tab and try again. ' + fallback);
    } finally {
      pane.scrollLeft = paneScroll;
      panel.scrollTop = panelScroll;
      window.scrollTo({ ...pageScroll, behavior: 'instant' });
      capturing = false;
    }
  }

  for (const button of [toggle, close, capture]) {
    // Pointer use must leave host input focus, selection and scroll alone.
    button.addEventListener('pointerdown', event => event.preventDefault());
  }
  function toggleFeedback() {
    if (capturing) return;
    const returnFocus = panel.contains(document.activeElement);
    setOpen(panel.hidden);
    if (panel.hidden && returnFocus) toggle.focus({ preventScroll: true });
    if (!panel.hidden && document.activeElement === toggle) close.focus({ preventScroll: true });
  }
  toggle.addEventListener('click', toggleFeedback);
  close.addEventListener('click', toggleFeedback);
  capture.addEventListener('click', () => void takeScreenshot());

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || !event.altKey || !event.shiftKey) return;
    if (event.code === 'KeyF') {
      event.preventDefault();
      toggleFeedback();
    } else if (event.code === 'KeyS') {
      event.preventDefault();
      void takeScreenshot();
    }
  });
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== source.origin) return;
    switch (event.data?.type) {
      case 'platfolio-feedback:ready':
        if (!/^[a-f0-9-]{36}$/.test(event.data.nonce)) return;
        ready = true;
        connected = false;
        frame.contentWindow.postMessage({ type: 'platfolio-feedback:host', path: location.pathname.slice(0, 512) }, source.origin);
        break;
      case 'platfolio-feedback-connected':
        connected = true;
        sendScreenshot();
        break;
      case 'platfolio-feedback-retry':
        connected = false;
        break;
    }
  });
}
