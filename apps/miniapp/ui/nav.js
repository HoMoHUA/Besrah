// Turn-by-turn model for following a trip, the way navigation apps show it: the next maneuver and the distance to it,
// what comes after, the time and distance left and the arrival clock. Pure: it reads the planner's option and the
// person's position on the line (snapToRoute) and never invents a step the provider did not give.
import { decodePolyline, snapToRoute, metersBetween } from './polyline.js';

const ARROW = { 'uturn': '↶', 'sharp right': '↱', 'right': '↱', 'slight right': '↗', 'straight': '↑', 'slight left': '↖', 'left': '↰', 'sharp left': '↰' };
// The banner's marks are drawn with the app's own icon font (HMSymbol): [icon name, mirrored?].
const GLYPH = { '↑': ['arrow_up'], '↗': ['arrow_up_left', true], '↖': ['arrow_up_left'], '↱': ['arrow_right'], '↰': ['arrow_left'], '↶': ['arrow_uturn_down'], '⚑': ['flag_checkered'], '⟳': ['arrow_clockwise'],
  '🚌': ['bus_fill'], 'Ⓜ': ['tram_fill'], '🚶': ['figure_walk'], '🚗': ['car_fill'], '!': ['exclamationmark_triangle_fill'], '⤺': ['arrow_uturn_down'], '◌': ['arrow_clockwise'] };
export const arrowGlyph = arrow => GLYPH[arrow] ?? GLYPH['↑'];
/** The arrow for a maneuver; roundabouts and arrival have their own marks. */
export function arrowFor(step) {
  if (!step) return '↑';
  if (step.kind === 'arrive') return '⚑';
  if (/roundabout|rotary/.test(step.kind)) return '⟳';
  return ARROW[step.modifier] ?? '↑';
}

const FA = d => String(d).replace(/[0-9]/g, x => '۰۱۲۳۴۵۶۷۸۹'[x]);
/** Distance the way Neshan reads it out: 10 m steps under a kilometre, one decimal above. */
export function distanceText(m) {
  if (!Number.isFinite(m)) return '';
  if (m < 1000) return `${FA(Math.max(10, Math.round(m / 10) * 10))} متر`;
  return `${FA((m / 1000).toFixed(1).replace(/\.0$/, ''))} کیلومتر`.replace('.', '٫');
}

// What to say for a leg that has no provider steps (metro, bus, or a walk the router did not describe).
function legInstruction(leg) {
  switch (leg?.type) {
    case 'bus': return { text: `سوار اتوبوس خط ${FA(leg.line)} به سمت ${leg.toward} شوید؛ در ایستگاه ${leg.to} پیاده شوید`, arrow: '🚌' };
    case 'metro': return { text: `مترو خط ${FA(leg.line)} به سمت ${leg.toward}؛ در ایستگاه ${leg.to} پیاده شوید`, arrow: 'Ⓜ' };
    case 'walk': return { text: `پیاده تا ${leg.to}`, arrow: '🚶' };
    case 'car': return { text: 'با خودرو در مسیر ادامه دهید', arrow: '🚗' };
    default: return { text: 'در مسیر ادامه دهید', arrow: '↑' };
  }
}

/**
 * The option prepared for following: legs that have a line, their places on the whole line, and every provider step
 * placed on it (a step is searched for only inside its own leg, so a loop in the route cannot move it).
 */
export function navModel(option) {
  const legs = [], points = [];
  let start = 0;
  for (const leg of option?.legs ?? []) {
    const pts = typeof leg.path === 'string' ? decodePolyline(leg.path) : [];
    if (pts.length < 2) continue;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += metersBetween(pts[i - 1], pts[i]);
    const steps = (Array.isArray(leg.steps) ? leg.steps : []).map(s => {
      const at = snapToRoute(pts, s);
      return at && at.offM < 60 ? { ...s, text: FA(s.text), alongM: start + at.alongM } : null;
    }).filter(Boolean).sort((a, b) => a.alongM - b.alongM);
    legs.push({ leg, start, end: start + len, steps });
    points.push(...pts);
    start += len;
  }
  return { legs, points, totalM: start };
}

/**
 * Where the person is in the trip. `alongM` is their distance along the whole line (from snapToRoute on model.points).
 * remainingS sums the legs still ahead (the current one in proportion to what is left of it); any unknown leg duration
 * makes it unknown, never a partial number. Bus waits are not added: they belong to the stop, not to the line.
 */
export function navState(model, alongM, nowMs = Date.now()) {
  if (!model?.legs?.length || !Number.isFinite(alongM)) return null;
  const i = Math.max(0, model.legs.findIndex(l => alongM < l.end - 1));
  const cur = model.legs[i] ?? model.legs.at(-1);
  const next = cur.steps.find(s => s.alongM > alongM + 8);
  const after = next ? cur.steps.find(s => s.alongM > next.alongM + 1) : null;
  let banner;
  if (next) banner = { text: next.text, arrow: arrowFor(next), distM: next.alongM - alongM, then: after && after.alongM - next.alongM < 400 ? { text: after.text, arrow: arrowFor(after) } : null };
  else {
    const li = legInstruction(cur.leg), nextLeg = model.legs[i + 1];
    banner = { ...li, distM: cur.end - alongM, then: nextLeg ? legInstruction(nextLeg.leg) : null };
  }
  let remainingS = 0;
  for (let k = i; k < model.legs.length; k++) {
    const l = model.legs[k], d = l.leg.durationS;
    if (!Number.isFinite(d)) { remainingS = null; break; }
    remainingS += k === i ? d * Math.max(0, Math.min(1, (l.end - alongM) / Math.max(1, l.end - l.start))) : d;
  }
  const remainingM = Math.max(0, model.totalM - alongM);
  const arrive = remainingS === null ? null : new Date(nowMs + remainingS * 1000);
  return { legIndex: i, leg: cur.leg, banner, remainingM, remainingS: remainingS === null ? null : Math.round(remainingS), arriveAt: arrive };
}

/** Direction of travel in degrees (0 = north): the device's own heading when moving, else the bearing of the last move. */
export function headingOf(fixes) {
  const last = fixes.at(-1);
  if (Number.isFinite(last?.heading) && (last.speed ?? 0) > 0.7) return last.heading;
  for (let k = fixes.length - 2; k >= 0; k--) {
    const a = fixes[k];
    if (metersBetween(a, last) >= 8) {
      const y = Math.sin((last.lon - a.lon) * Math.PI / 180) * Math.cos(last.lat * Math.PI / 180);
      const x = Math.cos(a.lat * Math.PI / 180) * Math.sin(last.lat * Math.PI / 180) - Math.sin(a.lat * Math.PI / 180) * Math.cos(last.lat * Math.PI / 180) * Math.cos((last.lon - a.lon) * Math.PI / 180);
      return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    }
  }
  return null;
}
