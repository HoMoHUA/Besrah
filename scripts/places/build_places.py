#!/usr/bin/env python3
"""Named places of Iran from OpenStreetMap, for Besrah's place search and the place icons on the map.

Output (deterministic, one gzipped JSON, ~tens of MB):
  {"schema": 1, "builtAt", "source", "classes": [[code, fa label, icon]...],
   "p": [[name, alt name or "", class, lat*1e5, lon*1e5, area index or -1], ...],   sorted by class then name
   "areas": [name, ...]}                                                             city / district names

A place is an OSM node, way (centre of its nodes) or multipolygon (centre of its outer ring) with a name and one of the
classes below. `area` is the nearest city, town, suburb or neighbourhood point within a few km, for telling two
«دانشگاه آزاد» apart. Usage: build_places.py <iran.osm.pbf> <out.json.gz> [--work DIR]
Needs the `osmium` Python package (pip install osmium).
"""
import re, argparse, gzip, json, math, os, time
from datetime import datetime, timezone
import osmium
from osmium.filter import KeyFilter

# code: (Persian label, icon id for the map). The order is the order of importance on the map.
CLASSES = [
    ('hospital', 'بیمارستان', 'H'), ('clinic', 'درمانگاه', 'clinic'), ('pharmacy', 'داروخانه', 'pharmacy'),
    ('university', 'دانشگاه', 'university'), ('school', 'مدرسه', 'school'), ('police', 'پلیس', 'police'),
    ('fire', 'آتش‌نشانی', 'fire'), ('gov', 'اداره', 'gov'), ('mosque', 'مسجد و زیارتگاه', 'mosque'),
    ('station', 'ایستگاه قطار و مترو', 'rail'), ('bus_station', 'پایانهٔ اتوبوس', 'bus'), ('airport', 'فرودگاه', 'airport'),
    ('mall', 'مرکز خرید', 'mall'), ('market', 'فروشگاه بزرگ', 'cart'), ('bank', 'بانک', 'bank'), ('fuel', 'جایگاه سوخت', 'fuel'),
    ('hotel', 'هتل', 'hotel'), ('museum', 'موزه و جاذبه', 'museum'), ('park', 'پارک', 'park'), ('sport', 'ورزشگاه و باشگاه', 'sport'),
    ('food', 'رستوران و کافه', 'food'), ('cinema', 'سینما و فرهنگسرا', 'cinema'), ('library', 'کتابخانه', 'library'),
    ('post', 'پست', 'post'), ('parking', 'پارکینگ', 'parking'), ('shop', 'فروشگاه', 'shop'), ('office', 'شرکت و دفتر', 'office'),
    ('place', 'محله و شهر', 'place'),
]
CODE = {c[0]: i for i, c in enumerate(CLASSES)}
AMENITY = {'hospital': 'hospital', 'clinic': 'clinic', 'doctors': 'clinic', 'dentist': 'clinic', 'pharmacy': 'pharmacy',
           'university': 'university', 'college': 'university', 'school': 'school', 'kindergarten': 'school', 'police': 'police',
           'fire_station': 'fire', 'townhall': 'gov', 'courthouse': 'gov', 'place_of_worship': 'mosque', 'bus_station': 'bus_station',
           'marketplace': 'market', 'bank': 'bank', 'fuel': 'fuel', 'restaurant': 'food', 'fast_food': 'food', 'cafe': 'food',
           'cinema': 'cinema', 'theatre': 'cinema', 'arts_centre': 'cinema', 'community_centre': 'cinema', 'library': 'library',
           'post_office': 'post', 'parking': 'parking'}
SHOP_BIG = {'mall', 'department_store', 'supermarket', 'hypermarket'}
PLACE = {'city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'borough', 'hamlet'}
AREA_PLACE = {'city': 8000, 'town': 5000, 'suburb': 2500, 'quarter': 1500, 'neighbourhood': 1200, 'borough': 3000}


FA = re.compile('[\u0600-\u06FF]')


def name_of(t):
    # Search shows Persian names only (owner, 2026-12-07): a place named only in Latin letters is left out.
    for k in ('name:fa', 'name', 'alt_name:fa', 'official_name:fa'):
        v = t.get(k)
        if v and v.strip() and FA.search(v):
            return ' '.join(v.split())[:80]
    return ''


def alt_of(t, name):
    for k in ('alt_name:fa', 'alt_name', 'official_name:fa', 'official_name', 'name:en', 'short_name'):
        v = t.get(k)
        if v and v.strip() and v.strip() != name:
            return ' '.join(v.split())[:80]
    return ''


def classify(t):
    a = t.get('amenity')
    if a in AMENITY:
        return AMENITY[a]
    if t.get('healthcare') in ('hospital',):
        return 'hospital'
    if t.get('healthcare') in ('clinic', 'doctor', 'centre'):
        return 'clinic'
    if t.get('building') == 'university':
        return 'university'
    if t.get('shop') == 'mall' or t.get('shop') == 'department_store':
        return 'mall'
    if t.get('shop') in SHOP_BIG:
        return 'market'
    if t.get('shop'):
        return 'shop'
    if t.get('railway') in ('station', 'halt') or t.get('station') == 'subway':
        return 'station'
    if t.get('aeroway') in ('aerodrome', 'terminal'):
        return 'airport'
    tour = t.get('tourism')
    if tour in ('hotel', 'motel', 'hostel', 'guest_house'):
        return 'hotel'
    if tour in ('museum', 'attraction', 'gallery', 'zoo', 'theme_park') or t.get('historic') in ('monument', 'castle', 'memorial', 'archaeological_site', 'tomb'):
        return 'museum'
    le = t.get('leisure')
    if le in ('park', 'garden'):
        return 'park'
    if le in ('stadium', 'sports_centre', 'fitness_centre', 'swimming_pool', 'pitch') and le != 'pitch' or le == 'stadium':
        return 'sport'
    if t.get('office') in ('government', 'administrative'):
        return 'gov'
    if t.get('office'):
        return 'office'
    if t.get('place') in PLACE:
        return 'place'
    return None


def wanted(o):
    return bool(name_of(o.tags)) and classify(o.tags) is not None


KEYS = ('amenity', 'healthcare', 'building', 'shop', 'railway', 'station', 'aeroway', 'tourism', 'historic', 'leisure', 'office', 'place')


def filter_pbf(src, dst):
    if os.path.exists(dst) and os.path.getsize(dst) > 0:
        return
    t0 = time.time(); part = os.path.join(os.path.dirname(dst), '.places-part.osm.pbf')
    w = osmium.BackReferenceWriter(part, ref_src=src, overwrite=True); n = 0
    for o in osmium.FileProcessor(src).with_filter(KeyFilter(*KEYS)):
        if (o.is_node() or o.is_way() or (o.is_relation() and o.tags.get('type') == 'multipolygon')) and wanted(o):
            w.add(o); n += 1
    w.close(); os.replace(part, dst)
    print(f'filtered {n:,} objects ({time.time() - t0:.0f}s)', flush=True)


def centre(pts):
    if not pts:
        return None
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


def collect(filtered):
    rows, areas = [], []
    seen = set()
    for o in osmium.FileProcessor(filtered).with_locations('flex_mem').with_areas():
        if o.is_area():
            if o.from_way():
                continue           # closed ways are handled as ways
            t = o.tags; c = None
            for outer in o.outer_rings():
                c = centre([(n.lat, n.lon) for n in outer]); break
            key = ('r', o.orig_id())
        elif o.is_way():
            t = o.tags
            if not wanted(o):
                continue
            try:
                c = centre([(n.location.lat, n.location.lon) for n in o.nodes if n.location.valid()])
            except osmium.InvalidLocationError:
                c = None
            key = ('w', o.id)
        elif o.is_node():
            t = o.tags
            if not wanted(o) or not o.location.valid():
                continue
            c = (o.location.lat, o.location.lon); key = ('n', o.id)
        else:
            continue
        if c is None or key in seen or not wanted(o):
            continue
        seen.add(key)
        name = name_of(t); cls = classify(t)
        if not (24 <= c[0] <= 40.5 and 43.5 <= c[1] <= 64):
            continue
        rows.append([name, alt_of(t, name), CODE[cls], round(c[0] * 1e5), round(c[1] * 1e5)])
        if o.is_node() and t.get('place') in AREA_PLACE:
            areas.append((name, c[0], c[1], AREA_PLACE[t['place']]))
    return rows, areas


def attach_areas(rows, areas):
    """Nearest area point (inside its radius) for each place, by a 0.05° grid."""
    grid = {}
    for i, (_, la, lo, _r) in enumerate(areas):
        grid.setdefault((int(la * 20), int(lo * 20)), []).append(i)
    names = sorted({a[0] for a in areas}); index = {n: i for i, n in enumerate(names)}
    for r in rows:
        la, lo = r[3] / 1e5, r[4] / 1e5; best = None
        gx, gy = int(la * 20), int(lo * 20)
        for dx in (-2, -1, 0, 1, 2):
            for dy in (-2, -1, 0, 1, 2):
                for i in grid.get((gx + dx, gy + dy), ()):
                    n, ala, alo, rad = areas[i]
                    d = math.hypot((ala - la) * 111000, (alo - lo) * 111000 * math.cos(math.radians(la)))
                    # a smaller area (neighbourhood) wins over its city when the point is inside it
                    if d <= rad and (best is None or rad < best[1] or (rad == best[1] and d < best[2])):
                        best = (n, rad, d)
        r.append(index[best[0]] if best and best[0] != r[0] else -1)
    return names


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('pbf'); ap.add_argument('out'); ap.add_argument('--work', default=None)
    a = ap.parse_args()
    work = a.work or os.path.dirname(os.path.abspath(a.out)); os.makedirs(work, exist_ok=True)
    filtered = os.path.join(work, 'places-filtered.osm.pbf')
    filter_pbf(a.pbf, filtered)
    t0 = time.time(); rows, areas = collect(filtered)
    print(f'{len(rows):,} places, {len(areas):,} area points ({time.time() - t0:.0f}s)', flush=True)
    names = attach_areas(rows, areas)
    rows.sort(key=lambda r: (r[2], r[0], r[3], r[4]))
    doc = {'schema': 1, 'builtAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
           'source': 'OpenStreetMap contributors (ODbL-1.0) via Geofabrik iran-latest.osm.pbf',
           'classes': [list(c) for c in CLASSES], 'p': rows, 'areas': names}
    tmp = a.out + '.tmp'
    with gzip.open(tmp, 'wt', encoding='utf-8', compresslevel=9) as f:
        json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, a.out)
    per = {}
    for r in rows:
        per[CLASSES[r[2]][0]] = per.get(CLASSES[r[2]][0], 0) + 1
    print(json.dumps({'places': len(rows), 'areas': len(names), 'bytes': os.path.getsize(a.out), 'perClass': per}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
