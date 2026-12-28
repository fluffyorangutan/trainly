# trainly · decisions

Append-only. Number goes up. Never edit an old entry; add a new one that changes it.

This is the public cut of the record (7 dec 2026). Live addresses, private links, commit ids of the old history, real trips and the train food reader are taken out. Code comments that name a D-number point here.

## D-01 · project created (27 nov 2026)
**Decision:** trainly is its own git repo.

## D-02 · the first build is merged in (27 nov 2026)
**Decision:** the first build of the app is merged into `main`.
**How to apply:** secrets go into Cloudflare by hand, never into a chat, a file or a session environment.

## D-03 · no sentences on the trainly screen (27 nov 2026)
**Decision:** every sentence on the page became a mark (`not found`, `offline`, `locked`, a red border on the field at fault), a label, or data. Hints and placeholders are gone. The Worker's JSON still carries its English `message`; the page never shows it.
**Why:** the no-words law (26 sep 2026): a screen carries only names, data, labels, buttons and the footer. Nevil asked: "yes fix them all".
**How to apply:** new states get a short word in `MARKS` in public/app.js and, when a field is at fault, an entry in `FLAGS`.

## D-04 · no boxes around groups (27 nov 2026)
**Decision:** the stop groups lose their border and round corners. A group is 20px of air above it.
**Why:** Nevil: "Yes, remove boxes".

## D-05 · the page takes the some chords look (27 nov 2026)
**Decision:** public/ is restyled in some chords v0.1.0: two inks on one paper, hairlines, no fill, no radius, lowercase labels, numbers in the mono. The delay is one big number. My stops is a line: a solid node has happened, a dotted node has not. A field at fault shows its mark at the end of its label and a 2px ink border. A `credits` link in the footer opens public/credits.html. Light only: the dark scheme is gone.
**Why:** Nevil picked the redesign and the some chords look, then said "Yes, build it".
**How to apply:** the tokens are copied into public/style.css, because a path outside the repo does not deploy. Run some chords `gates.sh public` before each commit; it must print PASS. Archivo is owed; the CSP blocks outside fonts.

## D-06 · Archivo, served by trainly (27 nov 2026)
**Decision:** Archivo (latin, OFL 1.1) lives in `public/fonts/`. The CSP gains `font-src 'self'`. The licence text is in `LICENSES/OFL-1.1-Archivo.txt`. Dark mode stays gone; the credits page stays public under Access.
**Why:** Nevil: "use archivo", "that's okay", "keep it".
**How to apply:** no outside font calls. A new weight or script needs its file in `public/fonts/` and a CREDITS row.

## D-07 · Cloudflare Access replaces the passcode (27 nov 2026)
**Decision:** the passcode, its cookie, `/api/login` and the login rate limits are gone. Cloudflare Access guards the custom domain (`trainly.example.com` in this cut). The Worker checks the `Cf-Access-Jwt-Assertion` token on every `/api` call (RS256, team keys, `aud`, `iss`, `exp`) and fails closed when `RAILRADAR_API_KEY`, `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is missing. `workers_dev` and `preview_urls` are off; the custom domain is a route in `wrangler.jsonc`.
**Why:** Nevil: "secure it with cloudflare zerotrust instead of password".
**How to apply:** set Access up before a deploy (README `Access`). The two Access values go in as type Secret, because a deploy replaces dashboard plain-text vars. Never add a Bypass policy on `/api/*`.

## D-08 · trip watch with web push, kept in one Durable Object (28 nov 2026)
**Decision:** trainly can watch one trip and ping the phone, Flighty style. Pings use Web Push, sent by the Worker with no library (VAPID + aes128gcm, checked against the RFC 8291 vector). One SQLite Durable Object `Trainly` keeps the push subscriptions, its own push key pair and the trip; its alarm runs the checks. This replaces "no database". No Live Activity and no widget.
**Why:** Nevil asked for live updates "like flighty", then picked web push over ntfy: a train ping says where he is, so it stays private. A Live Activity needs a native app and a paid Apple account. A widget refreshes on its own and burns quota. A Durable Object needs no id pasted into the config (KV does) and gives an alarm, so no cron ticks.
**How to apply:** one watch at a time. The key pair never leaves the Durable Object. Push only goes to Apple, Google, Mozilla and Microsoft push hosts.

## D-09 · the watch checks at checkpoints, not on a timer (28 nov 2026)
**Decision:** the watch checks at start, boarding -24h, -2h, -30m, +5m and destination -2h, -30m, +5m, against expected times. About 8 requests a trip. Never more than 15 a watch, 3 extra looks after the last checkpoint, and it stops at 10 requests left this month. A fresh reviewer found a loop that could spend about 90 requests; the ceilings close it.
**Why:** Nevil: "be super smart about each API call · keep it to a minimum". The quota is 100 a month.
**How to apply:** a new checkpoint goes into `CHECKPOINTS` in src/watch.js, and `test/watch-logic.html` must still say PASS with 10 calls or fewer.

## D-10 · home screen app (28 nov 2026)
**Decision:** trainly installs to the home screen: a manifest, icons and a service worker with no fetch handler. The icon is the my stops mark: a solid stop, a hairline, a dotted stop.
**Why:** iPhone web push works only from a home screen app. No fetch handler means nothing is cached and Access sees every request.


## D-11 · "not running" offers the start day (28 nov 2026)
**Decision:** when RailRadar answers "not running" and gives run days, the page offers `use <date>`: the closest run day 1 to 3 days before the date asked. It sits above RailRadar's own suggested dates.
**Why:** a ticket said not running. Its train starts in its first city the day before it reaches the boarding station, so the API wants the earlier date. RailRadar's own suggested dates did not help. The SMS paste itself was right.

## D-12 · the start day is found by itself (28 nov 2026)
**Decision:** when the date asked gets "not running" and a run day 1 to 3 days earlier exists, the page moves the date there and checks once more, by itself. The date label shows `moved`. This costs 1 extra request, once. The `use <date>` button (D-11) stays for when the move fails. iOS date box: text left and centred in height.
**Why:** Nevil: "not fixed still". The D-11 button showed only after a check and was easy to miss.

## D-13 · release stamp in every footer (29 nov 2026)
**Decision:** the last footer line on every page shows `v<number> · <date>`. Both values live in [public/version.js](public/version.js) only. Bump both in the release commit, before the push. v1 is the first stamped release; earlier pushes are not counted.
**Why:** Nevil's rule for every project (29 nov 2026; the stamp now lives in `VERSION`, see the public cut note at the end): the version and the day it went live sit at the very bottom.

## D-14 · passport: every trip kept, stats built from them (29 nov 2026)
**Decision:** trainly gains a passport, Flighty style. It keeps past and upcoming trips and shows counts, favourites, time and delay, and a route map. Past trips come in by SMS paste or by typing (no Gmail import). The trips live in the same Durable Object as the watch (D-08).
**Why:** Nevil asked for it on 29 nov 2026 and picked each option in the interview.
**How to apply:** design first in Claude Design (brief: `briefs/2026-11-29_passport_claude_design.md`), then build from the PDF and tokens.

## D-15 · a past trip costs 1 call, and live trips win the quota (29 nov 2026)
**Decision:** each past trip spends 1 RailRadar call to fill halts, times and delay. These fills wait in a queue and run only while more than 30 calls are left this month. Live watches keep their floor of 10 (D-09). If RailRadar has no data for an old date, the trip keeps what was typed and shows `owed ·` for the rest.
**Why:** Nevil: "Yes, 1 call each" and "live trips win". The quota is 100 a month.

## D-16 · every upcoming trip gets its own watch (29 nov 2026)
**Decision:** the one-watch limit of D-08 goes. trainly keeps a list of upcoming trips. Each one starts its own checkpoint watch (D-09) by itself, 1 call per update. A finished trip moves into the passport by itself.
**Why:** Nevil picked "list all, watch each".
**How to apply:** the ceilings of D-09 stay per watch. Two trips on one day must not double the calls for one train and date.

## D-17 · distance is approximate, from station positions (29 nov 2026)
**Decision:** RailRadar gives no km. The passport adds the straight lines between halts and shows `~` before the number. The same station list draws the map.
**Why:** Nevil: "Yes, marked approx".
**How to apply:** the station position list is `owed ·` (source and licence). It gets a CREDITS row before it ships.

## D-18 · station positions: OpenStreetMap first, datameet fills gaps (29 nov 2026)
**Decision:** the map and the `~` km (D-17) use OpenStreetMap stations (ODbL) matched by station code. datameet/railways (CC0, 2016) fills codes OSM lacks. Together they cover 9,994 codes. Google Maps is not used. The list is built once into the repo, not fetched at run time.
**Why:** Nevil: "find a station position list with a licence". OSM is current (it has `SMVB`, `MMCT`); datameet adds 1,760 codes OSM lacks. On 6,937 shared codes the median gap is 0.09 km.
**How to apply:** facts and the query are in [reference/station_positions.md](reference/station_positions.md). The built file is ODbL, because it holds OSM data. CREDITS gets two rows (OSM ODbL, datameet CC0) in the build commit. This closes the `owed ·` in D-17.

## D-19 · on the passport map, taken routes are solid (30 nov 2026)
**Decision:** a route taken is a solid hairline (1px, 2px, 3px by count). An upcoming route is dotted. This goes against the some chords rule that draws every edge dotted.
**Why:** Nevil: "Keep solid". Dotted then carries one fact on the map: not yet.
**How to apply:** the passport canvas already draws it this way. Build the map the same.

## D-19 · passport design gate (30 nov 2026)
**Decision:** the Claude Design canvas passes as the passport design. Five frames: passport · trips · add · one trip past · one trip upcoming. Its export is not in the public cut. It adds no token: every value is the some chords kit.
**Passed:** no sentences on any frame · no em dash · two inks, no fill · `sample`, `owed ·` and `~` marks · footer with credits and the stamp · checkpoints match D-09 (5 at departure, 3 at arrival).
**Fix in the build, not in the design:** (1) the stop nodes are `data:` SVGs in CSS; trainly's CSP (`img-src 'self'`) blocks them, so they become inline SVG. (2) the canvas links kit v0.1.1 at 13px; trainly keeps its own style.css at 15px and takes only the parts it needs. (3) the sample numbers do not agree with each other (stations 5, map 7); the build shows real data only.
**Open, for Nevil:** how the passport sits next to the live check screen, and the `coach type` stat (the SMS gives a coach like `C4`, which only repeats the class; `LHB` is not in any data we have).

## D-20 · one form, and no coach type (30 nov 2026)
**Decision:** the tabs are `check` · `passport` · `trips`. The check form gets an `add` button beside `check`; the design's own add screen is not built. Favourites are station · train · route · class. `coach type` is dropped.
**Why:** Nevil picked both recommended options. One place to paste the SMS. No data gives the coach build.

## D-21 · passport build choices (30 nov 2026)
**Decision:** how the passport build keeps D-14 to D-20.
- **Old trips use the timetable.** RailRadar's live call refuses start dates over 30 days back (403, billed). Those trips spend 1 request on `/v1/trains/{n}` instead: halts, scheduled hours and real km. Their delay stays `owed ·`. Trips in the last 30 days spend 1 live request and get actual times and delay. A "not running" answer moves the date back to the start day once (D-12), so that case costs 2.
- **Km is real where RailRadar gives it** (its per-stop `distance`). The `~` straight-line km of D-17 is only the fallback.
- **Add right after check costs nothing.** The Worker hands the cached answer (3 minutes) to the trip.
- **Each upcoming trip's watch** first looks at 00:00 IST the day before its start date, then runs the D-09 checkpoints. It runs without push too, so the trip still fills itself from its last answer. A watch on the same train and date due within 30 minutes rides on the same request: one trip costs 9 requests, two on one train 11 in the test.
- **On time** means arrival 15 minutes late or less. The label on screen shows `≤ 15m`.
- **Routes:** `/api/watch` is gone; `/api/trips` (list, add, one trip, remove, watch on or off) replaces it. The single watch of D-08 becomes a trip on first read.
- **Station file:** `public/stations.json` (9,991 codes) is built by `tools/build_stations.py`. It is ODbL, credited on the credits page.
- **Fill limits, after a fresh review:** one old trip may spend 3 requests in its life, never more (1 normally; 2 when the date moves back or the live answer is empty). Fills run one at a time, 15 s apart. After a failed fill every fill waits 30 minutes, doubling up to a day. At 30 or fewer left, fills wait for a real count above 30 (any check or watch gives one); there is no blind retry, because RailRadar's month starts on a billing day trainly does not know.
- **Watch limits, after the same review:** a stored count of 10 or fewer, under 3 days old, stops a watch before it asks. A watch reads its trip again before it counts a request, so a removed trip or a stopped watch stays that way. An upcoming ticket date that is the boarding day moves the watch to the start day once (D-12). The same ticket added again, on its first date, is no double.
**Why:** Nevil: "Yes, build it" after D-19 and D-20. The timetable call was found in RailRadar's docs during the build.
**How to apply:** `test/trips-do.html` must say PASS (one request per old trip, the 30 floor, the budgets) before any change to src/watch.js or src/trips.js ships.

## D-22 · two entries carry D-19; v2 is the passport release (30 nov 2026)
**Decision:** D-19 names two entries, written by two sessions on the same day: the map rule (taken routes solid, upcoming dotted) and, below it, the passport design gate. Both stand. A reference to D-19 means the design gate unless it says map. The build follows the map rule. The passport goes live as v2 · 30 nov 2026.
**Why:** the log is append-only, so the numbers stay; this entry tells them apart. Nevil: "Yes, push v2".

## D-23 · trips is home; paste, then add; check stands alone (30 nov 2026)
**Decision:** this reverses D-20's one form. The tabs are `trips` · `check` · `passport`, and trips is the home view. A ticket comes in by one `paste ticket` button that reads the clipboard; the sms box is gone. The ticket shows as data, then `add` lands on trips with a `new` mark. A clipboard with no full ticket opens a typed form with a `no ticket` mark. `check` keeps train and start date only, with one chip per upcoming trip. The main action sits in a dock at the bottom of the screen and changes its label by step. Every field is 16px or more.
**Why:** Nevil on v2 on a phone: the sms box zoomed the page, the form filled above and below the box, `add` did not land on trips, and `check` was not clear. Then: "Yes, build it".
**How to apply:** the design is a Claude Design canvas; its export is not in the public cut. `test/add-flow.html` and `test/sms.html` must say PASS before a change to the page ships. pnr and berth are not stored on the server; that stays open until Nevil rules.

## D-24 · v3 is the add flow release (30 nov 2026)
**Decision:** the paste, add, trips flow (D-23) goes live as v3 · 30 nov 2026.
**Why:** Nevil: "Yes, push v3".
**How to apply:** pnr and berth stay unsaved until Nevil rules.

## D-25 · one PNR is one trip; the PNR and the seat are stored and shown on the trip (30 nov 2026)
**Decision:** a trip keeps pnr, coach, berth and booking status on the server. When both trips have a pnr, the pnr alone says they are the same trip; otherwise train, destination and date do. The boarding station is not part of identity. The same ticket pasted again updates its trip in place (mark `updated`, or `added before` when nothing changed); a boarding change sms moves `from` with no request when the stored stops hold the new station. One trip opens with a seat block: pnr in large mono, then coach, berth, status, class. An upcoming row shows the pnr at its right end. A waiting-list or RAC place is a status (`RLWL 1`), never a berth.
**Why:** Nevil on v3 on a phone: one ticket pasted three times made three rows, and "the pnr should be outside because that will be the main thing that I will need to show". This closes the open point of D-23 and D-24 on storing the pnr. A fresh design refute found the rest (17 faults stood, 5 fell).
**How to apply:** the pnr goes only in the POST body and the `/api/trips` answer: never a URL, a log, a push message or an error. Stored trips are never merged or deleted by code; Nevil removes his own duplicates. Still open, his call: `CNF` or `owed ·` after a chart sms clears a waiting status · the extra fill a boarding change can spend past D-21's cap of 3 · the `watching` button that stops the watch in one tap · a waitlisted ticket counted in the passport sums.

## D-26 · a ticket can come in as a screenshot, read on the phone (30 nov 2026)
**Decision:** `paste ticket` also takes a copied image, and a new `photo` button in the dock picks one from Photos. The image is read by Tesseract.js 5.1.1 in the page (OCR: reading text off a picture). It is served from `public/ocr/` (about 7 MB, loaded on the first image only, cached after). No cloud API. The text goes to `parseSms`, which has a new reader for the IRCTC booked-ticket card (`parseScreen`). The card has no year: the printed weekday picks the year within 200 days of today, else the nearest date wins. The boarding station wins over the card's start station. Text with a PNR wins over an image copied with it. CSP gets `'wasm-unsafe-eval'`. While the image is read, the dock shows the one-word mark `reading`.
**Why:** Nevil: "B" (read the image inside trainly) over Live Text plus a parser shape. A cloud vision API was ruled out: paid, a key, and a name and PNR would leave the phone.
**How to apply:** `test/sms.html` and `test/add-flow.html` must say PASS. Real screenshots stay out of git (`test/private/` is gitignored).


## D-27 · RailRadar terms are credited; v5 (30 nov 2026)
**Decision:** the `owed · terms of use` slot is closed in CREDITS.md and on the credits page. The credit links https://railradar.in/terms, dated 16 nov 2026, read 30 nov 2026. It goes live as v5 · 30 nov 2026.
**Why:** Nevil: "collect everything and then push".
**How to apply:** section 7 of those terms (developer API): keep the key secret · use it only in own apps · stay inside the plan limits · showing the data in own apps is allowed · no resale, bulk redistribution or competing data service without written agreement.

## D-28 · versions have two numbers; the v5 build is v4.1 (30 nov 2026)
**Decision:** the stamp is `vX.Y`. Y is a count that goes up by one at every release (`v4.9` → `v4.10`). X goes up only when Nevil says. The build pushed as v5 (D-27) is renamed v4.1. The next release is v4.2. Earlier entries and commit messages keep their old numbers.
**Why:** Nevil: v5 is "only like much later", so this build is "like a v 4.1 let's say for now".
**How to apply:** `public/version.js` holds the version as text. The new stamp is live only after the next push.

## D-29 · the photo read takes the cover (30 nov 2026)
**Decision:** while a photo or a pasted screenshot is read, the cover from some chords v0.1.2 takes the whole screen: opaque paper, every sibling of it inert, the word `reading`, 14 ruled lines and one live control, `cancel`. The number shows only while Tesseract reports `recognizing text` with a progress value (`NN%`, floor, never 100 before the end); before that the run walks the page (`data-walk`). `cancel` ends the OCR workers, brings the cover down, opens nothing and gives focus back to `paste ticket` or `photo`; a result that lands after it is dropped. When the read ends the flow is as before: a whole ticket opens the read-out, anything else the form, a failed read or the 90 s limit the empty form with `no ticket`. The dock's `reading` mark is gone; the cover carries the word. The clipboard read and the photo picker show nothing. No other wait changes.
**Why:** Nevil, 30 nov 2026: the whole screen must be disabled while a photo is read, only the loading shows. He locked the cover ("Yes, lock it"), then "Yes, trainly next".
**How to apply:** the cover rules are copied into `public/style.css` with the kit's class names (D-05: nothing outside the repo deploys); a change to the kit's cover is copied by hand. Markup is static in `public/index.html`, a direct child of body, `hidden` by default; states are attributes only (CSP `style-src 'self'`). `test/add-flow.html` must say PASS.
**The refute (30 nov 2026):** three fresh readers, 15 findings, 13 fixed. Fixed: a progress log counts only while its own read is live · focus goes back to the opener, or the current tab, when the view is left under the cover or the open step throws · `cancel` is described by the word (`aria-describedby`), so focus on it says `reading` · the number is written only when the percent changes · the page under the cover does not scroll (`html:has`, css only) · Escape cancels as `cancel` does · a cancel during the reader's script load is tested · a hung test run shows its FAIL lines. Not fixed: inert on iOS 15.0 to 15.4 (push already needs iOS 16.4) · the focus ring round `cancel` after a programmatic focus (the global rule, some chords rule 21; look on the phone first).

## D-30 to D-33 · train food (1 dec 2026)
**Decision:** the food reader is not part of the public repo. Its routes, its trip view group and its tests are taken out.

## D-34 · the public cut (7 dec 2026)
**Decision:** a clean copy becomes a new public repo with one first commit. The live hostname becomes `trainly.example.com`. Test tickets carry sample names (Spider-Man set), sample PNRs, sample fares and made-up trips. The Claude Design exports, the screenshots with real trips, STATE.md and the food reader are out. Code is MIT, words and screens CC-BY-4.0.
**Release stamp:** `VERSION` at the repo root is the one source. wrangler bundles it as text, the Worker answers `/api/version`, `public/version.js` writes it as the last footer line. The stamp `v1.1 · 7 dec 2026` is proposed; owed · Nevil's word on the first number.

## D-35 · trainly gains flights; the search comes first, with no screen yet (28 dec 2026)
**Decision:** flights live inside trainly. The Worker answers `GET /api/flights?from=&to=&date=` (one way, one adult, prices in ₹). It spends one SerpApi Google Flights search per route and date and reuses the answer for 15 minutes. Each option carries price, flight number, aircraft type, legroom, Google's `often late` mark, stops and CO2. The list comes back in Nevil's order: Air India · then Air India Express and Akasa · then every other airline · then IndiGo. Inside a step: fewer stops, then price. An option with mixed airlines takes the step of its worst leg. The order and the home airport live in one file, `src/flight-prefs.js`. No screen is built in this step.
**Why:** Nevil, 28 dec 2026: he finds flights on Cleartrip and sends a screenshot to the person who books, and wants the plane and route facts too. He picked his own search page over a flight number lookup, picked "inside" trainly, and said "can use paid for now". Amadeus Self-Service closed on 17 jul 2026; Skyscanner and Kiwi take partners only; Google has no flights API. The open source readers of Google Flights found (fast-flights) are Python, so they do not run in the Worker.
**Owed, each shown as null in the answer, never guessed:**
- the rupee gap that lifts IndiGo (`gap`) · Nevil's number. Until then IndiGo is always last.
- the traffic mark for a landing in Bangalore (`trafficHours`) · Nevil asked for an automatic check. TomTom lists India and 20K free routing calls a month, but needs a new account and a key, and whether it predicts a future hour is not checked.
- terminals · SerpApi gives none. A second source is not picked.
- where "every other airline" sits · placed above IndiGo by Claude, not said by Nevil.
- prices in ₹ and IndiGo and Air India Express coverage · not seen from a real key yet.
- preferred seats per aircraft · Nevil: "later".
- SerpApi terms of use · not read. SerpApi reads Google Flights without an official Google API; it can break.
**How to apply:** `SERPAPI_KEY` goes into Cloudflare by hand as type Secret (D-02). Without it only `/api/flights` answers `NOT_CONFIGURED`; trains keep working. `npm test` must pass: `test/flights.test.mjs` checks the order, `test/smoke.mjs` checks that one route and date costs one search and that the key never leaves the Worker. Test flights are made up (flight numbers 9xxx, a 2037 date). Nevil's Flighty export holds real trips and PNRs; it stays out of this repo. The screen and the card to send are the next step and need Nevil's design word first.
