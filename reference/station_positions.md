# station positions · sources (checked 29 nov 2026)

| source | stations with a position | data date | licence | link |
|---|---|---|---|---|
| OpenStreetMap, `railway=station` with `ref` = station code, India | 8,234 codes | live, read 29 nov 2026 | ODbL 1.0 · credit "© OpenStreetMap contributors" | https://www.openstreetmap.org/copyright |
| datameet/railways `stations.json` | 8,697 of 8,990 | 2016 | CC0 | https://github.com/datameet/railways |

**together:** 9,994 codes. 6,937 codes are in both.
**agreement on the 6,937:** 6,049 within 1 km · 6,436 within 2 km · 6,758 within 5 km · median 0.09 km. About 65 are more than 20 km apart: a code that means a different station in each (example: `KSR` is Kasturi in both, while the new Bengaluru station is `SMVB`).
**only in OSM:** new codes, such as `SMVB` (Sir M Visvesvaraya Terminal) and `MMCT` (Mumbai Central).

**rule (D-18):** OSM first, datameet fills the gaps. A code in neither shows `owed ·`.
**Google Maps:** not used. Its terms do not let us keep coordinates in our own list.

## the OSM query (Overpass, one call, about 3 MB)
```
[out:json][timeout:180];
area["ISO3166-1"="IN"]->.in;
node["railway"="station"]["ref"](area.in);
out qt;
```
The public server is often busy. Retry with waits of 20 s, 60 s, 120 s.
