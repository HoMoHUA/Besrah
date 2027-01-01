// Only the three Jorin products use these brand marks. UI controls remain HM7.
// On the 100-unit grid, all three outlines share the same J hook and 18-unit stem.
// The dot becomes a destination, the stem becomes a fork, or an arch closes the bag.
const hook = tip =>
  'M17.64 68.36A9 9 0 0 1 30.36 55.64L39 64.28C46.2 71.48 57.9 67.1 59 55' +
  tip +
  'L76.92 56.8C74.28 83.2 44.1 94.84 26.27 76.99Z';

const arrow = 'L61 35H56.6C52.7 35 50.7 30.4 53.5 27.6L68.8 12.2Q72 9 75.2 12.5L89 27.9C91.5 30.7 89.5 35 86 35H79.1';
const pin = 'M26 19C19.1 19 13.5 24.5 13.5 31.6C13.5 38.2 19.4 43.7 24 48.2Q26 50.1 28 48.2C32.6 43.7 38.5 38.2 38.5 31.6C38.5 24.5 32.9 19 26 19Z' +
  'M20.3 31.5a5.7 5.7 0 1 0 11.4 0a5.7 5.7 0 1 0 -11.4 0Z';
const fork = 'L60 45C60.8 37.7 54.2 37.2 55.2 26.4' +
  'L56.4 13.4A3.45 3.45 0 0 1 63.3 14L62 27A2.5 2.5 0 0 0 67 27.5' +
  'L68.4 12.5A3.45 3.45 0 0 1 75.3 13.2L73.8 28.2A2.5 2.5 0 0 0 78.8 28.7' +
  'L80.1 15.7A3.45 3.45 0 0 1 87 16.4L85.7 29.4C84.6 40.2 78.7 39.4 78 46';
const stem = 'L61.2 33A9 9 0 0 1 79.12 34.8';
const handle = 'M22.3 24.2C24.4 0 60 0 66.2 20Q61.6 21.3 58.9 25.1C56.5 10.1 33.1 9.9 30.5 24.1Q26.5 23 22.3 24.2Z';

// These holes are transparent on every surface. Omit the dashes in compact search results.
const dashes = [
  'M22.74 63.26l5.5 5.5a1.8 1.8 0 0 0 2.55-2.55l-5.5-5.5a1.8 1.8 0 0 0-2.55 2.55Z',
  'M36.1 74.85q4.1 2.23 8.35 2.55a1.8 1.8 0 0 0 .3-3.6q-3.65-.32-6.93-2.12a1.8 1.8 0 0 0-1.72 3.17Z',
  'M54.1 76.37q4.45-1.38 7.5-4.2a1.8 1.8 0 0 0-2.4-2.69q-2.59 2.25-6.2 3.47a1.8 1.8 0 0 0 1.1 3.42Z',
  'M68.14 63.8q1.47-3.19 1.84-8.03a1.8 1.8 0 0 0-3.58-.35q-.36 4.18-1.59 7a1.8 1.8 0 0 0 3.33 1.38Z',
].join('');

const marks = {
  rah: { body: hook(arrow), detail: dashes, dot: { d: pin } },
  food: { body: hook(fork), dot: { cx: 26, cy: 35, r: 11.3 } },
  kala: { body: hook(stem) + handle, dot: { cx: 26, cy: 38.3, r: 10.8 } },
};

function shape(name, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

export function serviceMark(key, { compact = false } = {}) {
  if (!Object.prototype.hasOwnProperty.call(marks, key) || !document.createElementNS) return null;
  const { body, detail, dot } = marks[key];
  const svg = shape('svg', {
    class: compact ? 'service-logo service-logo--compact' : 'service-logo', 'data-mark': key, 'aria-hidden': 'true', focusable: 'false',
    viewBox: '0 0 100 100', 'fill-rule': 'evenodd', fill: 'currentColor', width: 76, height: 76,
  });
  const outline = compact || !detail ? body : body + detail;
  svg.append(shape('path', { d: outline }),
    shape(dot.d ? 'path' : 'circle', { ...dot, class: 'service-logo__dot' }));
  return svg;
}
