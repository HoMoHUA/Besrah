import gzip
import json
from pathlib import Path
import tempfile
import unittest

from scripts.food.inspect_food_refresh import compare, TTL

NOW = 1800000000


def vendor(ident, n, cap=NOW):
    return dict(id=ident, s=ident[0], n="private", cap=cap,
                i=[['private dish', '', 112233, None, 'food', 'private picture']] * n)


class InspectionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def write(self, name, shops):
        path = self.root / name
        path.write_bytes(gzip.compress(json.dumps(dict(v=1, vendors=shops)).encode()))
        return path

    def test_four_newly_empty_menus_are_distinct_from_missing_and_already_empty(self):
        a = self.write('a.gz', [vendor('s:private'+str(i), 2) for i in range(4)] +
                       [vendor('s:x', 0), vendor('s:y', 1), vendor('t:z', 3)])
        b = self.write('b.gz', [vendor('s:private'+str(i), 0) for i in range(4)] +
                       [vendor('s:x', 0), vendor('s:new', 0), vendor('t:z', 2, NOW-1)])
        before = {p: p.read_bytes() for p in self.root.iterdir()}
        report = compare(a, b, NOW)['sources']
        self.assertEqual(before, {p: p.read_bytes() for p in self.root.iterdir()})
        self.assertNotIn('private', json.dumps(report))
        self.assertNotIn('112233', json.dumps(report))
        s, t = report['snappfood'], report['tapsifood']
        self.assertEqual((s['emptiedMenus'], s['itemsInEmptiedMenus'], s['candidate']['emptyMenus']), (4, 8, 6))
        self.assertEqual((s['missingVendors'], s['addedVendors']), (1, 1))
        self.assertEqual((t['emptiedMenus'], t['shrunkNonemptyMenus'], t['olderOrLostCapture']), (0, 1, 1))

    def test_expiry_boundary_and_untrusted_clocks(self):
        a = self.write('a.gz', [vendor('t:'+str(i), 1, cap) for i, cap in
                                 enumerate([NOW-TTL, NOW-TTL+1, NOW+1, None])])
        s = compare(a, a, NOW)['sources']['tapsifood']['baseline']
        for field in ('expiredMenus', 'recentNonemptyMenus', 'futureDates', 'missingDates'):
            self.assertEqual(s[field], 1)

    def test_reject_duplicates_missing_menus_and_mismatched_origins(self):
        a = self.write('a.gz', [vendor('s:a', 1)])
        for rows in ([vendor('s:x', 1)] * 2, [dict(id='s:x', s='s')], [dict(vendor('s:x', 1), s='t')]):
            with self.assertRaises(ValueError):
                compare(a, self.write('b.gz', rows), NOW)
