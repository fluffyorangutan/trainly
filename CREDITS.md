# trainly · credits

## who

| who | what | licence |
|---|---|---|
| Nevil Hitesh | owner · designer | MIT (code) · CC-BY-4.0 (words, briefs, screens) |
| Claude Code (Anthropic) | wrote the app and its tests · see the ai table | same as the repo |
| Claude Design (Anthropic) | the passport design canvas, from `briefs/2026-11-29_passport_claude_design.md` (29 nov 2026) · the canvas export is not in this repo | · |

## fonts

| font | maker | licence | link | where |
|---|---|---|---|---|
| Archivo (latin subset, from Google Fonts) | The Archivo Project Authors (Omnibus-Type) | SIL OFL 1.1 · `LICENSES/OFL-1.1-Archivo.txt` | https://github.com/Omnibus-Type/Archivo | `public/fonts/` |

## design system

| name | maker | licence | link | where |
|---|---|---|---|---|
| some chords v0.1.0 · v0.1.2 (tokens, the cover) | Nevil Hitesh | MIT | owed · public link of the some chords repo | copied into `public/style.css` |

## assets and data

| asset | maker | licence | link | where |
|---|---|---|---|---|
| app icons | drawn by Claude Code from the my stops mark (28 nov 2026) | MIT, as this repo | · | `public/apple-touch-icon.png` · `public/icon-192.png` · `public/icon-512.png` |
| live train data and timetables | RailRadar API | RailRadar terms of service, last updated 16 nov 2026, read 30 nov 2026 | https://railradar.in · https://railradar.in/terms | fetched at run time, not in this repo |
| flight search results: price, aircraft type, legroom, delay mark (D-35) | SerpApi Google Flights API · the data is Google Flights' | owed · SerpApi terms of use, not read | https://serpapi.com/google-flights-api | fetched at run time, not in this repo |
| station positions | © OpenStreetMap contributors | ODbL 1.0 · owed · `LICENSES/ODbL-1.0.txt` text | https://www.openstreetmap.org/copyright | `public/stations.json` (read 29 nov 2026) |
| station positions, gaps only | datameet/railways (2016 data) | CC0 1.0 · `LICENSES/CC0-1.0.txt` | https://github.com/datameet/railways | `public/stations.json` |

## libraries and code taken in

| name | maker | licence | link | where |
|---|---|---|---|---|
| Tesseract.js 5.1.1 | naptha · owed · the upstream copyright line | Apache-2.0 · `LICENSES/Apache-2.0-tesseract.js.txt` | https://github.com/naptha/tesseract.js | `public/ocr/tesseract.min.js` · `public/ocr/worker.min.js` |
| tesseract.js-core, the range ^5.1.1 named in `worker.min.js` · owed · the exact version | naptha · owed · the upstream copyright line | Apache-2.0 | https://github.com/naptha/tesseract.js-core | `public/ocr/tesseract-core-*.wasm.js` |
| Tesseract OCR (built into tesseract.js-core) | owed · the upstream copyright line | Apache-2.0 | https://github.com/tesseract-ocr/tesseract | `public/ocr/` |
| Leptonica (built into tesseract.js-core) | Leptonica (as its licence names it) | BSD 2-clause style · `LICENSES/BSD-2-Leptonica.txt` | http://www.leptonica.org | `public/ocr/` |
| English OCR data · tessdata · owed · the tessdata release and the package it came from | Tesseract OCR authors · owed · the upstream copyright line | Apache-2.0 | https://github.com/tesseract-ocr/tessdata | `public/ocr/eng.traineddata.gz` |
| code bundled inside `tesseract.min.js` and `worker.min.js` (one name seen: regeneratorRuntime) | owed · makers, from `tesseract.min.js.LICENSE.txt` and `worker.min.js.LICENSE.txt` | owed · licences · owed · the two LICENSE.txt files, not in this repo | https://www.npmjs.com/package/tesseract.js | `public/ocr/tesseract.min.js` · `public/ocr/worker.min.js` |
| libraries linked into the tesseract.js-core Emscripten build, other than Tesseract and Leptonica | owed · not checked | owed · licences | https://github.com/naptha/tesseract.js-core | `public/ocr/tesseract-core-*.wasm.js` |
| RFC 8291 section 5 test vector | IETF | IETF Trust | https://www.rfc-editor.org/rfc/rfc8291 | `test/push-vector.html` |
| missing notices: `public/ocr/tesseract.min.js.LICENSE.txt` · `public/ocr/worker.min.js.LICENSE.txt`, named by the first line of each bundle | owed · from the tesseract.js 5.1.1 npm package | owed · the two notice files, not in this repo | https://www.npmjs.com/package/tesseract.js | owed · `public/ocr/` |
| wrangler (dev tool, not shipped) | Cloudflare | MIT or Apache-2.0 | https://github.com/cloudflare/workers-sdk | `package.json` |

## what ai wrote

| part | who | when |
|---|---|---|
| the app: `src/` · `public/` · `test/` · `wrangler.jsonc` · `README.md` | Claude Code | 27 nov 2026 |
| the some chords redesign: `public/style.css` · `public/index.html` · `public/credits.html` · the render code in `public/app.js` | Claude Code | 27 nov 2026 |
| the Cloudflare Access check in `src/worker.js` and its tests | Claude Code | 27 nov 2026 |
| the trip watch and web push: `src/watch.js` · `src/push.js` · `src/railradar.js` · `public/sw.js` · `public/manifest.webmanifest` · `test/push-vector.html` · `test/watch-logic.html` | Claude Code | 28 nov 2026 |
| the passport: `src/trips.js` · `public/passport.js` · `tools/build_stations.py` · `test/trips-do.html` | Claude Code | 30 nov 2026 |
| the passport design canvas | Claude Design | 29 nov 2026 |
| the screenshot reader: `public/ocr.js` · `parseScreen` in `public/sms.js` · the image tests | Claude Code | 30 nov 2026 |
| the cover on the photo read | Claude Code | 30 nov 2026 |
| the public cut: placeholders, sample data, `VERSION` and `/api/version`, these credits · the made-up test trips · `test/auth.html` | Claude Code | 7 dec 2026 |
| the flight search: `src/flights.js` · `src/flight-prefs.js` · `/api/flights` in `src/worker.js` · `test/flights.test.mjs` · `test/flights-sample.mjs` | Claude Code | 28 dec 2026 |

## on screen

| label | opens |
|---|---|
| `credits` (page footer) | `public/credits.html` · the same names, licences, links |
