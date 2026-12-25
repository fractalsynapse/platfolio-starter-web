const privateElements = '[data-feedback-redact], [data-private], input, textarea, select, [contenteditable], iframe, object, embed, video, canvas';

export function captureSupported() {
  const devices = navigator.mediaDevices;
  return typeof devices?.setCaptureHandleConfig === 'function' && typeof devices.getDisplayMedia === 'function' &&
    typeof globalThis.CropTarget?.fromElement === 'function' &&
    typeof globalThis.MediaStreamTrackProcessor === 'function';
}

function measure(host) {
  const bounds = host.getBoundingClientRect();
  const ratio = devicePixelRatio;
  const viewport = visualViewport;
  if (!viewport || viewport.scale !== 1 || viewport.offsetLeft || viewport.offsetTop ||
      bounds.left !== 0 || bounds.top !== 0 || bounds.width < 1 || bounds.height < 1 ||
      bounds.right !== innerWidth || bounds.bottom !== innerHeight) {
    throw new Error('Unverified capture geometry');
  }
  const masks = [];
  for (const element of host.querySelectorAll(privateElements)) {
    for (const rect of element.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      // Round out and include the antialiased edges of private controls.
      const left = Math.floor((rect.left - bounds.left) * ratio) - 3;
      const top = Math.floor((rect.top - bounds.top) * ratio) - 3;
      const right = Math.ceil((rect.right - bounds.left) * ratio) + 3;
      const bottom = Math.ceil((rect.bottom - bounds.top) * ratio) + 3;
      masks.push({ left, top, right, bottom });
    }
  }
  const open = [...host.querySelectorAll('dialog[open], details[open], :popover-open')];
  const state = JSON.stringify([bounds, ratio, masks, host.scrollTop, host.scrollLeft, open.map(el => el.getBoundingClientRect())]);
  return { state, masks, width: Math.round(bounds.width * ratio), height: Math.round(bounds.height * ratio) };
}

function paintMasks(context, masks) {
  context.fillStyle = '#202632';
  for (const { left, top, right, bottom } of masks) context.fillRect(left, top, right - left, bottom - top);
}

export async function captureHost(host) {
  const original = measure(host);
  if (original.width * original.height > 16_000_000) throw new Error('Capture too large');
  const devices = navigator.mediaDevices;
  const handle = crypto.randomUUID();
  const focus = document.activeElement;
  const observer = new MutationObserver(() => { changed = true; });
  let changed = false;
  let stream;
  let timer;
  let reader;
  let frame;
  observer.observe(host, { attributes: true, childList: true, subtree: true, characterData: true });
  try {
    devices.setCaptureHandleConfig({ exposeOrigin: true, permittedOrigins: [location.origin], handle });
    // Let the closed dock paint before the chooser can start sampling the tab.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!navigator.userActivation.isActive) throw new Error('Capture gesture expired');
    stream = await devices.getDisplayMedia({
      video: { displaySurface: 'browser', width: { ideal: screen.width * devicePixelRatio },
        height: { ideal: screen.height * devicePixelRatio } },
      audio: false, preferCurrentTab: true, surfaceSwitching: 'exclude',
    });
    const track = stream.getVideoTracks()[0];
    const matchesHost = () => {
      const selected = track?.getCaptureHandle?.();
      return selected?.origin === location.origin && selected.handle === handle && track.getSettings().displaySurface === 'browser';
    };
    if (!track?.cropTo || !matchesHost()) throw new Error('Select this tab');
    track.addEventListener('capturehandlechange', () => { changed = true; });
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Capture timed out')), 3000);
    });
    // Subscribe early so static pages have a consumer for the first frame. The
    // geometry check guarantees that the initial tab frame has the same bounds.
    reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
    await Promise.race([CropTarget.fromElement(host).then(target => track.cropTo(target)), deadline]);
    ({ value: frame } = await Promise.race([reader.read(), deadline]));
    if (!frame || observer.takeRecords().length || changed || !matchesHost() || document.activeElement !== focus ||
        original.state !== measure(host).state || frame.displayWidth !== original.width || frame.displayHeight !== original.height ||
        frame.visibleRect.width !== original.width || frame.visibleRect.height !== original.height) {
      throw new Error('The selected tab or host state changed');
    }
    const canvas = document.createElement('canvas');
    canvas.width = original.width;
    canvas.height = original.height;
    const context = canvas.getContext('2d', { alpha: false });
    context.drawImage(frame, 0, 0);
    paintMasks(context, original.masks);
    return canvas;
  } finally {
    clearTimeout(timer);
    observer.disconnect();
    frame?.close();
    void reader?.cancel().catch(() => {});
    for (const track of stream?.getTracks() ?? []) track.stop();
    devices.setCaptureHandleConfig({ exposeOrigin: false, permittedOrigins: [], handle: '' });
  }
}

export function previewCapture(root, captured, accept, notify) {
  const preview = root.querySelector('canvas');
  const context = preview.getContext('2d', { alpha: false });
  const masks = [];
  const controller = new AbortController();
  const { signal } = controller;
  const undo = root.querySelector('[data-feedback-undo]');
  const approve = root.querySelector('[data-feedback-approve]');
  let start;
  preview.width = captured.width;
  preview.height = captured.height;
  const draw = () => {
    context.drawImage(captured, 0, 0);
    paintMasks(context, masks);
    undo.disabled = masks.length === 0;
  };
  function discard() {
    controller.abort();
    root.hidden = true;
    preview.width = 0;
    captured.width = 0;
  }
  draw();
  root.hidden = false;
  const point = event => {
    const bounds = preview.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(preview.width, (event.clientX - bounds.left) * preview.width / bounds.width)),
      y: Math.max(0, Math.min(preview.height, (event.clientY - bounds.top) * preview.height / bounds.height)),
    };
  };
  preview.addEventListener('pointerdown', event => {
    if (approve.disabled || !event.isPrimary || event.button !== 0) return;
    start = point(event);
    preview.setPointerCapture(event.pointerId);
  }, { signal });
  preview.addEventListener('pointerup', event => {
    if (!start || !event.isPrimary) return;
    const end = point(event);
    masks.push({ left: Math.floor(Math.min(start.x, end.x)), top: Math.floor(Math.min(start.y, end.y)),
      right: Math.ceil(Math.max(start.x, end.x)), bottom: Math.ceil(Math.max(start.y, end.y)) });
    start = undefined;
    draw();
  }, { signal });
  preview.addEventListener('pointercancel', () => { start = undefined; }, { signal });
  undo.addEventListener('click', () => { masks.pop(); draw(); }, { signal });
  root.querySelector('[data-feedback-discard]').addEventListener('click', discard, { signal });
  approve.disabled = false;
  approve.addEventListener('click', () => {
    approve.disabled = true;
    undo.disabled = true;
    start = undefined;
    preview.toBlob(blob => {
      if (signal.aborted) return;
      if (!blob || blob.size > 8 * 1024 * 1024) {
        approve.disabled = false;
        undo.disabled = masks.length === 0;
        notify('This screenshot exceeds the attachment limit. Discard it or attach another file.');
        return;
      }
      accept(blob);
      discard();
    }, 'image/png');
  }, { signal });
  return discard;
}
