"""Read-only comparison of two complete Besfood v1 gzip snapshots, one file in memory at a time.

python3 -B scripts/food/inspect_food_refresh.py --baseline CURRENT.json.gz --candidate STAGED.json.gz

Reports only aggregate counts, never IDs or prices. This cannot certify a refresh, infer
a failed fetch's cause or replace the publisher's validation. No writes or network calls.
"""
import argparse
import gzip
import json
from pathlib import Path
import re
import time
import zlib

SOURCES = {"s": "snappfood", "t": "tapsifood"}
TTL = 48 * 3600


def read_counts(path):
    with gzip.open(path, 'rt', encoding='utf-8') as stream:
        data = json.load(stream)
    if not isinstance(data, dict) or data.get('v') != 1 or not isinstance(data.get('vendors'), list):
        raise ValueError("Unsupported snapshot")
    counts = {key: {} for key in SOURCES}
    for shop in data['vendors']:
        if not isinstance(shop, dict):
            raise ValueError("Invalid vendor")
        key, ident, menu, cap = (shop.get(k) for k in ('s', 'id', 'i', 'cap'))
        if (key not in SOURCES or not isinstance(ident, str) or not re.fullmatch(key + r':[a-zA-Z0-9]{1,32}', ident)
                or ident in counts[key] or not isinstance(menu, list)):
            raise ValueError("Invalid vendor or menu")
        if cap is not None and (type(cap) is not int or cap < 0):
            raise ValueError("Invalid capture time")
        # A missing menu key is malformed input. Only an explicit empty list counts as empty.
        counts[key][ident] = (len(menu), cap or 0)
    return counts


def summarize(shops, now):
    return {
        "vendors": len(shops),
        "items": sum(n for n, _ in shops.values()),
        "emptyMenus": sum(n == 0 for n, _ in shops.values()),
        "missingDates": sum(t == 0 for _, t in shops.values()),
        "futureDates": sum(t > now for _, t in shops.values()),
        "expiredMenus": sum(0 < t <= now - TTL for _, t in shops.values()),
        "recentNonemptyMenus": sum(n > 0 and now - TTL < t <= now for n, t in shops.values()),
    }


def compare(baseline, candidate, now):
    old, new = read_counts(baseline), read_counts(candidate)
    output = {}
    for key, label in SOURCES.items():
        a, b = old[key], new[key]
        shared = a.keys() & b.keys()
        output[label] = {
            "baseline": summarize(a, now),
            "candidate": summarize(b, now),
            "missingVendors": len(a.keys() - b.keys()),
            "addedVendors": len(b.keys() - a.keys()),
            "emptiedMenus": sum(a[k][0] > 0 and b[k][0] == 0 for k in shared),
            "itemsInEmptiedMenus": sum(a[k][0] for k in shared if not b[k][0]),
            "shrunkNonemptyMenus": sum(0 < b[k][0] < a[k][0] for k in shared),
            "olderOrLostCapture": sum(b[k][1] < a[k][1] for k in shared),
        }
    return {"asOfEpoch": now, "menuTTLSeconds": TTL, "sources": output}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.baseline.samefile(args.candidate):
            parser.error("Provide two distinct snapshots")
        result = compare(args.baseline, args.candidate, int(time.time()))
    except (OSError, EOFError, ValueError, TypeError, RecursionError, zlib.error):
        parser.error("Cannot read two valid v1 gzip snapshots. Inspect the files locally.")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
