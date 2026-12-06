import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { fold, parsePlaces, placesInTile, registerPlaceTiles, searchPlaces, tileOf } from '../../src/places/index.js';

const classes = [['hospital', 'بیمارستان', 'H'], ['university', 'دانشگاه', 'university'], ['place', 'محله و شهر', 'place'], ['shop', 'فروشگاه', 'shop']];
const doc = { schema: 1, builtAt: '2026-12-06', source: 'osm', classes, areas: ['قاسم آباد', 'سراب', 'شریعتی'],
  p: [
    ['دانشگاه آزاد اسلامی مشهد', '', 1, 3635810, 5951626, 0],
    ['دانشکده پزشکی دانشگاه آزاد مشهد', '', 1, 3629500, 5960500, 1],
    ['فروشگاه آزاد', '', 3, 3629700, 5960600, 2],
    ['بیمارستان امام رضا', 'Imam Reza Hospital', 0, 3628640, 5958500, 2],
    ['شریعتی', '', 2, 3629400, 5960700, -1],
  ] };
const index = parsePlaces(doc);
const centre = { lat: 36.297, lon: 59.6062 };

describe('named places search', () => {
  it('folds Arabic letters, diacritics, Persian digits and ZWNJ', () => {
    expect(fold('دانشگاه‌ آزاد ي ك ۱۲')).toBe('دانشگاه ازاد ی ک 12');
  });
  it('«دانشگاه آزاد» finds the main campus first, with category and area, never a square', () => {
    const r = searchPlaces(index, 'دانشگاه آزاد', centre);
    expect(r[0]).toMatchObject({ name: 'دانشگاه آزاد اسلامی مشهد', category: 'دانشگاه', area: 'قاسم آباد' });
    expect(r.some(h => h.name === 'شریعتی')).toBe(false);
    expect(r[0]!.lat).toBeCloseTo(36.3581, 4);
  });
  it('matches the other name and word starts only; «مشهد» alone is not a filter word', () => {
    expect(searchPlaces(index, 'imam reza', centre)[0]?.name).toBe('بیمارستان امام رضا');
    expect(searchPlaces(index, 'ستان', centre)).toEqual([]);
    expect(searchPlaces(index, 'مشهد', centre)).toEqual([]);
  });
  it('a radius around the map view drops far places', () => {
    expect(searchPlaces(index, 'دانشگاه آزاد', centre, { radiusM: 2000 }).map(h => h.name)).toEqual(['دانشکده پزشکی دانشگاه آزاد مشهد']);
  });
  it('map icons: the places of one z13 tile, without neighbourhood names', async () => {
    const [z, x, y] = tileOf(36.2864, 59.585).split('/').map(Number) as [number, number, number];
    const here = placesInTile(index, z, x, y);
    expect(here.some(p => p[0] === 'H')).toBe(true); expect(here.some(p => p[0] === 'place')).toBe(false);
    const app = Fastify();
    registerPlaceTiles(app, { get: async () => index });
    expect((await app.inject({ url: `/app/api/map/places/13/${x}/${y}` })).json().p.length).toBe(here.length);
    expect((await app.inject({ url: '/app/api/map/places/12/1/1' })).statusCode).toBe(404);
    registerPlaceTiles(Fastify(), { get: async () => null });
    await app.close();
  });
  it('rejects a malformed index', () => { expect(() => parsePlaces({ schema: 2 })).toThrow(); });
});
