"""Builds public/stations.json: station code -> [lat, lng] (D-18).

OpenStreetMap first (ODbL), datameet/railways fills the gaps (CC0).
Run by hand, rarely:
  python3 -I tools/build_stations.py <osm.json> <datameet stations.json>
osm.json is the Overpass answer for the query in reference/station_positions.md.
The output holds OSM data, so it is ODbL (© OpenStreetMap contributors).
"""
import json
import re
import sys

CODE = re.compile(r'^[A-Z0-9]{1,6}$')


def main(osm_path, dm_path, out_path):
    out = {}
    for f in json.load(open(dm_path))['features']:
        code = str(f['properties'].get('code') or '').strip().upper()
        geo = f.get('geometry')
        if CODE.match(code) and geo and geo.get('coordinates'):
            lng, lat = geo['coordinates'][:2]
            out[code] = [round(lat, 4), round(lng, 4)]
    osm = 0
    seen = set()
    for e in json.load(open(osm_path))['elements']:
        code = str(e.get('tags', {}).get('ref') or '').strip().upper()
        if not CODE.match(code) or code in seen or 'lat' not in e:
            continue
        seen.add(code)
        out[code] = [round(e['lat'], 4), round(e['lon'], 4)]
        osm += 1
    body = {
        '_': 'code: [lat, lng] · © OpenStreetMap contributors, ODbL 1.0 · datameet/railways, CC0',
        **dict(sorted(out.items())),
    }
    with open(out_path, 'w') as fh:
        json.dump(body, fh, separators=(',', ':'))
    print(f'{len(out)} codes · {osm} from osm · {len(out) - osm} from datameet')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else 'public/stations.json')
