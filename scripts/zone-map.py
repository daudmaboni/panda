"""Turns Overture Maps roads (OpenStreetMap data) into the `roads` of a zone file.

  pip install pyarrow shapely
  python3 scripts/zone-map.py db/pilot/sumbawanga.json [segments.json]

The zone file supplies the boundary. A saved segments.json skips the download.
Each road is [class, lat, lng, dlat, dlng, ...] in units of 0.00001 degrees, about one metre.
"""
import json
import math
import os
import sys
from collections import defaultdict

RELEASE = '2026-12-16.0'
CLASSES = {'trunk': 0, 'primary': 0, 'secondary': 0, 'tertiary': 1, 'unclassified': 1, 'residential': 2, 'living_street': 2, 'service': 3, 'track': 3}
MARGIN = 0.003
TOLERANCE_M = 3


def download(west, south, east, north):
    import pyarrow.compute as pc
    import pyarrow.dataset as ds
    import pyarrow.fs as fs
    from shapely import wkb
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'))
    data = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/', filesystem=s3, format='parquet')
    box = lambda k: pc.field('bbox', k)
    rows = data.to_table(columns=['subtype', 'class', 'connectors', 'geometry'], filter=(box('xmax') >= west) & (box('xmin') <= east) & (box('ymax') >= south) & (box('ymin') <= north)).to_pylist()
    for r in rows:
        r['geometry'] = wkb.loads(r['geometry']).__geo_interface__
    return rows


def flat(p):
    return p[0] * 110_250, p[1] * 110_574


def simplify(pts):
    """Douglas-Peucker: drops points that lie within TOLERANCE_M of the line."""
    if len(pts) < 3:
        return pts
    (ax, ay), (bx, by) = flat(pts[0]), flat(pts[-1])
    dx, dy = bx - ax, by - ay
    worst, at = 0, 0
    for i in range(1, len(pts) - 1):
        x, y = flat(pts[i])
        t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1)))
        d = math.hypot(x - ax - t * dx, y - ay - t * dy)
        if d > worst:
            worst, at = d, i
    return simplify(pts[:at + 1])[:-1] + simplify(pts[at:]) if worst > TOLERANCE_M else [pts[0], pts[-1]]


def split(points, connectors):
    """Cuts a road at its junctions, so that simplifying never removes one."""
    along = [0]
    for a, b in zip(points, points[1:]):
        (ax, ay), (bx, by) = flat(a), flat(b)
        along.append(along[-1] + math.hypot(bx - ax, by - ay))
    cuts = {0, len(points) - 1}
    for c in connectors or []:
        want = c['at'] * along[-1]
        cuts.add(min(range(len(points)), key=lambda i: abs(along[i] - want)))
    cuts = sorted(cuts)
    return [points[a:b + 1] for a, b in zip(cuts, cuts[1:])]


def main():
    path = sys.argv[1]
    zone = json.load(open(path))
    lngs, lats = zip(*zone['boundary'])
    west, east, south, north = min(lngs) - MARGIN, max(lngs) + MARGIN, min(lats) - MARGIN, max(lats) + MARGIN
    rows = json.load(open(sys.argv[2])) if len(sys.argv) > 2 else download(west, south, east, north)

    lines = []
    for r in rows:
        if r['subtype'] != 'road' or r['class'] not in CLASSES:
            continue
        for part in split(r['geometry']['coordinates'], r['connectors']):
            if any(west <= x <= east and south <= y <= north for x, y in part):
                pts = [(round(y * 1e5), round(x * 1e5)) for x, y in simplify(part)]
                pts = [p for i, p in enumerate(pts) if i == 0 or p != pts[i - 1]]
                if len(pts) > 1:
                    lines.append((CLASSES[r['class']], pts))

    # A trip can only use roads that connect to each other, so islands are left out.
    touching = defaultdict(list)
    for i, (_, pts) in enumerate(lines):
        for p in pts:
            touching[p].append(i)
    seen, best = set(), []
    for first in range(len(lines)):
        if first in seen:
            continue
        group, todo = [], [first]
        seen.add(first)
        while todo:
            i = todo.pop()
            group.append(i)
            for p in lines[i][1]:
                for j in touching[p]:
                    if j not in seen:
                        seen.add(j)
                        todo.append(j)
        best = max(best, group, key=len)
    keep = [lines[i] for i in sorted(best)]
    zone['roads'] = [[c, *pts[0], *(v for a, b in zip(pts, pts[1:]) for v in (b[0] - a[0], b[1] - a[1]))] for c, pts in keep]
    head = {k: v for k, v in zone.items() if k != 'roads'}
    text = json.dumps(head, ensure_ascii=False, indent=1)
    roads = ',\n'.join(json.dumps(r, separators=(',', ':')) for r in zone['roads'])
    open(path, 'w').write(f'{text[:-2]},\n "roads": [\n{roads}\n ]\n}}\n')
    print(f'{len(keep)} of {len(lines)} road pieces kept, {sum(len(p) for _, p in keep)} points')


main()
