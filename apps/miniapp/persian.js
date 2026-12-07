// The map and search speak Persian only (owner, 2026-12-07): a name with no Persian letter is not shown.
const FA_LETTER = /[؀-ۿﭐ-﷿ﹰ-﻿]/;
export const isPersian = s => typeof s === 'string' && FA_LETTER.test(s);
const keep = s => (isPersian(s) ? s : '');

/**
 * Search results with Persian names only. A place named only in Latin letters takes its Persian alternative name when it has
 * one and is otherwise left out; Latin-only details (area, category, gates) are dropped, a gate keeps a Persian «ورودی n».
 */
export function persianPlaces(places) {
  const out = [];
  for (const p of Array.isArray(places) ? places : []) {
    const name = isPersian(p?.name) ? p.name : isPersian(p?.alt) ? p.alt : isPersian(p?.altName) ? p.altName : '';
    if (!name) continue;
    const gates = Array.isArray(p.gates) ? p.gates.map((g, i) => ({ ...g, name: isPersian(g?.name) ? g.name : `ورودی ${(i + 1).toLocaleString('fa-IR')}` })) : p.gates;
    out.push({ ...p, name, ...(p.area !== undefined ? { area: keep(p.area) } : {}), ...(p.category !== undefined ? { category: keep(p.category) } : {}), ...(gates !== undefined ? { gates } : {}) });
  }
  return out;
}
