// Keep the boot mark independent of module loading. The in-app version uses the same geometry.
// SVG nodes are decorative. Announce the operation once, never the individual animation frames.
import { h } from './dom.js';
import { serviceMark } from './service-marks.js';

function shape(name, attributes) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  return el;
}

export function loadingMark(kind = false) {
  if (!document.createElementNS) return h('img', { class: 'jr-loader', src: 'assets/logo.svg', alt: '' });
  if (kind === 'food' || kind === 'kala') return serviceMark(kind, { waiting: true });
  const route = kind === true || kind === 'route';
  const svg = shape('svg', { class: route ? 'jr-loader jr-loader--route' : 'jr-loader',
    'aria-hidden': 'true', viewBox: '0 0 100 100', fill: 'none', width: 48, height: 48 });
  const line = { d: 'M71 26L68 55C66 72 48 78 37 67L28 58', stroke: '#69F2C1',
    'stroke-width': 16, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 100 };
  const dot = { cx: 30, cy: 36, r: 10 };
  if (route) {
    // Follow the actual mark, then bridge only the gap to the centre of its dot.
    // In the stem's 100 units the gap measures 28.41 (23.859 / 83.981).
    const gap = 'M28 58Q21 48 30 36';
    const track = { ...line, stroke: 'currentColor' };
    const cursor = { ...line, d: line.d + gap.slice(gap.indexOf('Q')), pathLength: 128.41,
      'stroke-dasharray': '0.01 200' };
    const trail = shape('g', { class: 'jr-trail' });
    trail.append(shape('path', { ...track, class: 'jr-line' }),
      shape('path', { ...track, class: 'jr-approach', 'stroke-width': 5, d: gap }));
    // Two round dash caps share one animated offset, including through the bend.
    const head = shape('g', { class: 'jr-cursor' });
    head.append(shape('path', { ...cursor, stroke: 'currentColor', 'stroke-width': 18 }),
      shape('path', { ...cursor, class: 'jr-core', 'stroke-width': 10 }));
    svg.append(shape('path', { ...track, opacity: .16 }),
      shape('path', { ...track, 'stroke-width': 2.4, 'stroke-dasharray': '3 10', opacity: .48 }),
      trail, head, shape('circle', { ...dot, class: 'jr-ripple', 'stroke-width': 2.5 }));
  } else {
    svg.append(shape('rect', { width: 100, height: 100, rx: 23, fill: '#062A2B' }),
      shape('path', { ...line, class: 'jr-line' }));
  }
  svg.append(shape('circle', { ...dot, class: 'jr-dot', fill: '#FFB55B' }));
  return svg;
}

export function loading(label, kind = false) {
  return h('div', { class: 'jr-wait', role: 'status' }, loadingMark(kind), h('span', { text: label }));
}

// Leave the status outside the busy region so assistive technology can announce it immediately.
export function skeletonCards(count) {
  return h('div', { class: 'fd-skeleton', 'aria-busy': 'true', 'aria-hidden': 'true' },
    Array.from({ length: count }, () => h('div', { class: 'cm-skel fd-skeleton__card' })));
}

export function loadingCards(label, kind) {
  return h('div', { class: 'fd-skeleton' }, loading(label, kind), skeletonCards(3));
}
