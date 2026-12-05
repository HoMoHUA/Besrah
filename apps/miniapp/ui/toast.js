// Besrah toasts in the spirit of Sileo (sileo.aaryan.design, MIT): a small pill (icon and title) that grows into a card
// with a spring once it has something to say, joined to the pill like a drop of liquid (an SVG "gooey" filter), folds back
// into the pill before it leaves and leaves with a blur. Plain DOM and CSS (no React, no runtime library), Besrah's colours.
// The API is the one the app already uses: toast({ title, text, icon, life, action, onAction }) → a handle with
// update(options) and dismiss().
import { h } from './dom.js';

const MAX_SHOWN = 3;
const EXPAND_AFTER_MS = 150;   // the pill shows on its own for a moment, then opens
const EXIT_MS = 420;
const SWIPE_PX = 64;

const TONE_BY_ICON = [['checkmark', 'success'], ['heart', 'success'], ['xmark', 'error'], ['exclamation', 'warning'],
  ['ellipsis', 'loading'], ['info', 'info'], ['questionmark', 'info']];
/** The colour family of a toast from its icon, unless the caller names one. */
export const toneOf = icon => TONE_BY_ICON.find(([prefix]) => String(icon ?? '').startsWith(prefix))?.[1] ?? 'info';
/** When the card folds back into the pill: a while before the end, never sooner than 1.8 s. */
export const collapseAt = life => (life > 0 ? Math.max(1800, life - Math.min(1400, life * 0.35)) : 0);

let host = null;
export function setToastHost(el) { host = el; }

// One shared filter: a blur whose alpha is sharpened again, so two touching shapes melt into one with a smooth neck.
function ensureGoo() {
  const doc = globalThis.document;
  if (!doc?.createElementNS || doc.getElementById?.('bt-goo')) return;
  const NS = 'http://www.w3.org/2000/svg';
  const node = (name, attrs) => { const n = doc.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const svg = node('svg', { class: 'bt-goo-defs', 'aria-hidden': 'true', focusable: 'false', width: '0', height: '0' });
  const filter = node('filter', { id: 'bt-goo', x: '-20%', y: '-40%', width: '140%', height: '180%', 'color-interpolation-filters': 'sRGB' });
  filter.append(
    node('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: '6', result: 'blur' }),
    node('feColorMatrix', { in: 'blur', type: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -10', result: 'goo' }),
    node('feComposite', { in: 'SourceGraphic', in2: 'goo', operator: 'atop' }));
  svg.append(filter);
  doc.body?.append(svg);
}

/** A timer that can be paused (finger on the toast, keyboard focus) and resumed with the time it had left. */
function pausable(fn, ms) {
  let left = ms, started = 0, id = 0;
  const api = {
    run() { if (left <= 0 || id) return; started = Date.now(); id = setTimeout(() => { id = 0; left = 0; fn(); }, left); },
    pause() { if (!id) return; clearTimeout(id); id = 0; left = Math.max(0, left - (Date.now() - started)); },
    stop() { clearTimeout(id); id = 0; left = 0; },
  };
  return api;
}

export function toast(options = {}) {
  if (!host) return null;
  ensureGoo();
  const pill = h('span', { class: 'bt-toast__pill' });
  const card = h('span', { class: 'bt-toast__card' });
  const badge = h('span', { class: 'bt-toast__badge', 'aria-hidden': 'true' });
  const titles = h('span', { class: 'bt-toast__titles' });
  const head = h('div', { class: 'bt-toast__head' }, badge, titles);
  const text = h('p', { class: 'bt-toast__text' });
  const actions = h('div', { class: 'bt-toast__actions' });
  const body = h('div', { class: 'bt-toast__body' }, text, actions);
  const el = h('div', { class: 'bt-toast', role: 'status', tabindex: '0' },
    h('span', { class: 'bt-toast__shape', 'aria-hidden': 'true' }, pill, card), head, body);

  let o = {}, timers = [], expanded = false, gone = false, hovering = false;
  const set = (name, value) => el.style?.setProperty?.(name, value);

  function measure() {
    const headW = Math.ceil(head.scrollWidth || head.getBoundingClientRect?.().width || 160);
    const fullW = Math.ceil(el.clientWidth || 340);
    set('--bt-pill-w', `${Math.min(fullW, headW + 6)}px`);
    set('--bt-body-h', `${Math.ceil(body.scrollHeight || 0)}px`);
  }
  function setExpanded(open) {
    expanded = Boolean(open) && Boolean(o.text || o.action) && !gone;
    measure();
    el.dataset.expanded = String(expanded);
  }
  function restartTimers() {
    for (const t of timers) t.stop();
    timers = [];
    if (o.life > 0) {
      timers.push(pausable(() => setExpanded(true), EXPAND_AFTER_MS), pausable(() => setExpanded(false), collapseAt(o.life)), pausable(dismiss, o.life));
    } else timers.push(pausable(() => setExpanded(true), EXPAND_AFTER_MS));
    if (!hovering) for (const t of timers) t.run();
  }

  function fill(next, swap) {
    o = { icon: 'checkmark_circle_fill', life: 3600, text: '', ...o, ...next };
    if (next.tone === undefined && next.icon !== undefined) o.tone = undefined;
    el.dataset.tone = o.tone ?? toneOf(o.icon);
    badge.replaceChildren(h('i', { class: ['hms', `hms-${o.icon}`] }));
    // A new title fades in through a blur while the old one fades out through it, as in Sileo.
    const title = h('b', { class: 'bt-toast__title', text: o.title ?? '' });
    if (swap) for (const old of [...titles.children]) { old.classList?.add('is-leaving'); setTimeout(() => old.remove?.(), 420); }
    else titles.replaceChildren();
    titles.append(title);
    text.textContent = o.text ?? '';
    actions.replaceChildren(...(o.action ? [h('button', { type: 'button', class: 'bt-toast__action', onClick: event => {
      event?.stopPropagation?.();
      try { o.onAction?.(); } finally { dismiss(); }
    } }, o.action)] : []));
  }

  function dismiss(direction) {
    if (gone) return;
    gone = true;
    for (const t of timers) t.stop();
    if (direction) el.dataset.swipe = direction;
    el.dataset.expanded = 'false';
    el.dataset.exiting = 'true';
    setTimeout(() => el.remove?.(), EXIT_MS);
  }

  const handle = {
    el,
    dismiss: () => dismiss(),
    /** Changes the toast in place (e.g. «در حال…» → the answer): the title swaps with a blur and the card re-opens. */
    update(next = {}) {
      if (gone) return handle;
      fill(next, true);
      setExpanded(expanded);
      restartTimers();
      return handle;
    },
  };

  // A finger or the keyboard on the toast holds it open; letting go lets it finish its time.
  const hold = () => { hovering = true; for (const t of timers) t.pause(); setExpanded(true); };
  const release = () => { hovering = false; for (const t of timers) t.run(); };
  el.addEventListener('pointerenter', hold);
  el.addEventListener('pointerleave', release);
  el.addEventListener('focusin', hold);
  el.addEventListener('focusout', release);
  el.addEventListener('keydown', event => { if (event.key === 'Escape') dismiss(); });

  // Swipe sideways or up to throw it away.
  let drag = null;
  el.addEventListener('pointerdown', event => {
    if (event.target?.closest?.('button')) return;
    drag = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
  });
  el.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = Math.min(0, event.clientY - drag.y);
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved) { drag.moved = true; el.setPointerCapture?.(event.pointerId); el.dataset.dragging = 'true'; }
    set('--bt-dx', `${dx}px`); set('--bt-dy', `${dy}px`);
    drag.dx = dx; drag.dy = dy;
  });
  const endDrag = () => {
    if (!drag) return;
    const { moved, dx = 0, dy = 0 } = drag;
    drag = null;
    el.dataset.dragging = 'false';
    if (moved && (Math.abs(dx) > SWIPE_PX || dy < -SWIPE_PX / 2)) return dismiss(Math.abs(dx) > -dy ? (dx > 0 ? 'right' : 'left') : 'up');
    set('--bt-dx', '0px'); set('--bt-dy', '0px');
    if (!moved) setExpanded(!expanded);
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);

  fill(options, false);
  el.dataset.expanded = 'false';
  el.btDismiss = () => dismiss();
  host.append(el);
  const shown = [...(host.children ?? [])].filter(n => n.btDismiss && n.dataset?.exiting !== 'true');
  for (const old of shown.slice(0, Math.max(0, shown.length - MAX_SHOWN))) old.btDismiss();
  measure();
  // The first frame lays the pill out small; the next one lets it spring in.
  const raf = globalThis.requestAnimationFrame ?? (fn => setTimeout(fn, 16));
  raf(() => raf(() => { el.dataset.ready = 'true'; restartTimers(); }));
  return handle;
}

