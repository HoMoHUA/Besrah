// The small animation libraries (self-hosted in vendor/libs, MIT): loaded on demand and never required. Each helper does
// nothing when the module is missing, the motion setting asks for less, or the page has no real DOM (tests).
import { reducedMotion } from './dom.js';

const loaded = new Map();
const load = (key, importer) => { if (!loaded.has(key)) loaded.set(key, importer().catch(() => null)); return loaded.get(key); };
const real = () => typeof globalThis.MutationObserver === 'function' && typeof globalThis.document?.createElementNS === 'function' && Boolean(globalThis.document?.body);

/** Children of `el` that appear, leave or move now animate (formkit/auto-animate, 9 KB). */
export async function animateList(el, options = {}) {
  if (!el || !real() || reducedMotion()) return;
  try { (await load('auto-animate', () => import('../vendor/libs/auto-animate.js')))?.default?.(el, { duration: 220, easing: 'ease-out', ...options }); } catch { /* plain list */ }
}

/** Elements come in one after the other, rising a little (anime.js v5, 44 KB). */
export async function enter(nodes, { delay = 55, from = 14 } = {}) {
  const list = [...(nodes ?? [])].filter(Boolean);
  if (!list.length || !real() || reducedMotion()) return;
  try {
    const m = await load('anime', () => import('../vendor/libs/anime.js'));
    if (!m?.animate) return;
    m.animate(list, { opacity: [0, 1], translateY: [from, 0], duration: 520, ease: 'outExpo', delay: m.stagger(delay) });
  } catch { for (const n of list) n.style?.removeProperty?.('opacity'); }
}

/** Defines <bottom-sheet> (pure-web-bottom-sheet) once; without it the card stays a plain scrolling card. */
export async function registerBottomSheet() {
  if (!globalThis.customElements || typeof globalThis.HTMLElement !== 'function' || !real()) return false;
  try {
    const m = await load('bottom-sheet', () => import('../vendor/libs/bottom-sheet.js'));
    if (!m?.BottomSheet) return false;
    if (!globalThis.customElements.get('bottom-sheet')) globalThis.customElements.define('bottom-sheet', m.BottomSheet);
    return true;
  } catch { return false; }
}
