# trainly

One page for checking where one Indian Railways train is and how late it is, with a list of your own trips, ticket paste, a passport of past trips and push alerts.
A single Cloudflare Worker serves the page and proxies the
[RailRadar](https://railradar.in/docs/live-train-status) live status API.

- `src/worker.js`: Cloudflare Access check, cached proxy (`/api/session`, `/api/live`), watch and push routes
- `src/railradar.js`: one RailRadar request, shared by the page proxy and the watch
- `src/watch.js`: the trip watch (one Durable Object) · `src/push.js`: web push, no library
- `public/`: the page (plain HTML, CSS and JS)
- `test/`: a mock of the RailRadar API and an end-to-end check

No browser storage. Cloudflare Access keeps the sign-in. One Durable Object
keeps the push subscriptions, the push key pair and the trips (D-08, D-16).

D-numbers point to [DECISIONS.md](DECISIONS.md). Who made what, and every
licence: [CREDITS.md](CREDITS.md).

## What it needs

- A RailRadar API key (free plan).
- A Cloudflare account (free plan) with a domain of your own for Access.
- Node 22.12 or newer to deploy. Python 3 only to run the browser tests.

```sh
git clone https://github.com/fluffyorangutan/trainly.git
```

Put your own hostname in place of `trainly.example.com` in `wrangler.jsonc`
and in `PUSH_SUBJECT` in `src/watch.js`.

## Release stamp

[VERSION](VERSION) holds the version and release date, one line. wrangler
bundles it as text (the `rules` entry in `wrangler.jsonc`), the Worker answers
`/api/version` with it, and `public/version.js` writes it as the last footer
line of every page. Bump it in the release commit.

## Licence

Code: MIT ([LICENSE](LICENSE)). Words, briefs and screen images: CC-BY-4.0
([LICENSES/CC-BY-4.0.txt](LICENSES/CC-BY-4.0.txt)). Fonts, data and libraries
keep their own licences, listed in [CREDITS.md](CREDITS.md).

## What you do by hand

1. **RailRadar key.** Sign up at <https://railradar.in>, open the developer
   dashboard and copy the API key (it starts with `rg_`). The free plan gives
   100 requests a month and 10 a minute.
2. **Cloudflare account.** A free account at <https://dash.cloudflare.com> is enough.
3. **Cloudflare Access.** Zero Trust, Free plan (up to 50 users). See Access below.

## Deploy

From a computer with Node 22.12 or newer:

```sh
npm install
npx wrangler login          # opens a browser to authorise Cloudflare
npx wrangler deploy         # serves on the custom domain set in wrangler.jsonc
```

No browser on that machine? Use an API token instead. The smallest token that
works: Cloudflare dashboard → My Profile → API Tokens → Create Token →
Create Custom Token, with the single permission **Account → Workers Scripts →
Edit**, limited to your one account. Then:

```sh
CLOUDFLARE_API_TOKEN=<token> CLOUDFLARE_ACCOUNT_ID=<account id> npx wrangler deploy
```

The account ID is the 32-character string in the dashboard URL. The custom
domain in `wrangler.jsonc` (`routes`) must be a hostname on a zone in this
account. `workers.dev` is off, so the Worker answers only there.

## Set the three secrets

| name | value |
|---|---|
| `RAILRADAR_API_KEY` | the `rg_` key |
| `ACCESS_TEAM_DOMAIN` | `<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | the Access application's AUD tag |

```sh
npx wrangler secret put RAILRADAR_API_KEY
npx wrangler secret put ACCESS_TEAM_DOMAIN
npx wrangler secret put ACCESS_AUD
```

Or in the dashboard: Workers & Pages → `train-tracker` → Settings →
Variables and Secrets → Add → type **Secret** → Deploy. Use type Secret for
all three: a deploy replaces plain-text variables that are not in
`wrangler.jsonc`, but keeps secrets.

Until all three are set, `/api/*` refuses every request and the page shows
`unset` and the missing name.

Flights (D-35) need a fourth secret, `SERPAPI_KEY`, the key from a SerpApi
account. Without it only `/api/flights` refuses; trains keep working.

```sh
npx wrangler secret put SERPAPI_KEY
```

## How the quota is protected

- The page calls the API only when you tap **Check** or **Refresh**. The
  button is disabled while a request is running.
- Each train + date answer is cached for 3 minutes (Cloudflare edge cache,
  plus the Worker's memory). The line under the result says whether the answer
  was fetched or reused, and how many requests are left this month.
- RailRadar counts every request made with a valid key, including "train not
  found" and "not running that date", so those answers are cached too.
- Timeouts, RailRadar errors and "too many requests this minute" are also
  counted, so the Worker remembers them for a minute and a second tap does
  not spend again.
- Two taps at the same moment share one request, and a request keeps going
  if the phone drops the connection, so its answer is still cached.
- The Worker only ever sends `date` and `haltsOnly=true`. `authoritative` is
  never forwarded.
- A malformed train number or date, or a date more than a month old, is
  rejected by the Worker before it costs a request. A well-formed but wrong
  train number or date still costs one.

Cloudflare documents the edge cache as working on custom domains and does not
say whether it works on `workers.dev` addresses. There the Worker's own memory
still covers quick repeat taps, but it can be discarded at any time. To check:
tap Check, wait a minute, tap Refresh, and confirm the line under the result
says "Same answer as" and the requests-left count has not dropped. If it has,
put the Worker on a custom domain.

The edge cache is per Cloudflare data centre. If your phone switches between
two data centres inside three minutes, a refresh can cost a second request.

## Access

Cloudflare Access guards `trainly.example.com`. Set it up once:

1. dash.cloudflare.com → Zero Trust. First time: pick a team name and the Free plan. owed · whether it asks for a payment method.
2. Access controls (older dashboards: Access) → Applications → Add an application → Self-hosted.
3. Name `trainly`. Domain `trainly.example.com`, the whole hostname, no path. Session duration: your pick.
4. Policy: action Allow, include Emails, your email. Login method: One-time PIN.
5. Save. Open the application and copy its **Application Audience (AUD) Tag**.
6. Settings → Team name and domain shows `<team>.cloudflareaccess.com`.
7. Put both into the Worker as secrets (above).

Access signs every request it lets through with a token in the
`Cf-Access-Jwt-Assertion` header. The Worker checks that token on every
`/api` call: RS256 signature from the team's keys, `aud` is `ACCESS_AUD`,
`iss` is the team domain, not expired. No token or a bad token gets 401 and
costs no RailRadar request. So the API stays shut even if Access is turned off.

`workers_dev` and `preview_urls` are off in `wrangler.jsonc`, and the custom
domain is a route there, so the only way in is `trainly.example.com`. When the Access session runs out, the page shows
`locked` and a sign-in button that reloads through Access.

Never add a Bypass policy for `/api/*`: the page then gets no token and
every check is `locked`.

To take someone's access away: remove their email from the policy, then
Zero Trust → My Team → Users → revoke their session. A token already issued
stays valid to the Worker until it expires, but Access in front refuses it.

## Home screen and trip pings

1. On the iPhone, open trainly.example.com in Safari · Share · Add to Home Screen.
2. Open trainly from the home screen icon. Sign in through Access there once: the home screen app keeps its own cookies, apart from Safari.
3. Copy the IRCTC booking SMS. On **trips**, tap **paste ticket**, then **add**. Allow notifications. Open the new trip and tap **test ping**. A `trainly · test` ping arrives.
4. Tap **watch** if it is not on. The button turns solid (`watching`). The first ping (`watching`) comes within a minute.
5. Tap **watching** to stop.

Web push on iPhone works only from the home screen icon (iOS 16.4 or newer), not from a Safari tab. Set the Access session duration long (a month), so a tap on a ping opens the page without a new email code.

**What a watch costs.** The Worker checks RailRadar only at these points, set against the expected times (the delay moves them):

| when | why |
|---|---|
| start | first answer · `watching` ping |
| boarding -24h · -2h · -30m | delay · platform |
| boarding +5m | `departed` |
| destination -2h · -30m | delay · `next` stop · platform |
| destination +5m | `arrived` · watch ends |

About 8 requests a trip. Checkpoints less than 15 min apart share one check. If the train has not left or arrived by then, it looks again every 20 min, 3 times at most. No live data before the start date: it waits for that day. Errors: again in 30 min; 5 in a row end the watch. If the first answer has no times for your stops, the watch ends (`stops ?`). Hard ceilings: 15 requests a watch, and the watch stops at 10 requests left this month, to keep some for checks by hand.

**Pings** carry data only: the title is `12301 · +18 min`, the body is lines like `was on time` · `pf 3 · NDLS` · `departed NDLS · 16:20` · `next HWH · exp 09:15 · pf 5` · `arrived HWH · 09:15`.

The page reads the watch's last answer when it opens: free, no RailRadar request. The footer then starts with `watch` and ends with `next` and the time of the next check. **refresh** still costs 1 request.

The push key pair is made by the Durable Object on first use and never leaves it. Nothing to set by hand. `npm test` cannot check push; open `test/push-vector.html` and `test/watch-logic.html` through `python3 -m http.server 8790` from the repo root (they say PASS or FAIL).

## Local development

```sh
cat > .dev.vars <<'VARS'
RAILRADAR_API_KEY=test-key-do-not-leak
RAILRADAR_BASE=http://127.0.0.1:8799
ACCESS_TEAM_DOMAIN=http://127.0.0.1:8799
ACCESS_AUD=test-aud
SERPAPI_KEY=test-flight-key-do-not-leak
SERPAPI_BASE=http://127.0.0.1:8799
VARS

node test/mock-upstream.mjs &     # fake RailRadar on port 8799
npx wrangler dev --port 8787 &    # the Worker
npm test                          # end-to-end checks against both
```

`RAILRADAR_BASE` exists only for this: it points the Worker at the mock so
tests spend no real quota. Leave it unset in production. The mock also plays
the Access team domain: it serves a test signing key, and the test signs its
own tokens.

## Tabs and the add flow

The tabs are `trips · check · passport`. **trips** is home (`/` and `#trips`). **check** is `#check`. One trip is `#trip/<id>`.

The main action sits in a dock at the bottom of the screen. On trips it is **paste ticket**, with **type** beside it. **paste ticket** reads the clipboard inside the tap (iOS shows its own Paste bubble). When the text gives train, date, from and to, the ticket shows as a read-out (`edit` opens the fields). Otherwise the fields open with the `no ticket` mark, filled with what was found. **add** saves the trip and goes back to the trips list, with the new row marked `new`. Every field is 16px or more, so iOS does not zoom the page.

**check** has the train and the start date only. Under them is one chip for each upcoming trip. A chip fills the train, the date and the trip's stops, class and seat, so the result still shows "my stops" and the seat.

## What a trip keeps

A trip keeps train, date, from, to, and the seat: **pnr** (exactly 10 digits, or empty), **class**, **coach**, **berth** and the booking **status** (`CNF`, `RAC 12`, `RLWL 1`). The Worker and the Durable Object both check each field. A typed pnr that is not 10 digits is refused with the `invalid` mark; any other field that does not fit is dropped. The pnr lives in the Durable Object and comes back from `/api/trips` and `/api/trips/<id>` only. It never goes into a URL, a log line, a ping or an error.

The same trip: when the stored trip and the new ticket both have a pnr, the pnr decides (same pnr, same trip; another pnr, another trip). Otherwise it is the same train, the same destination and the same date (or the date the trip was moved from). The boarding station is not part of it.

Adding a ticket that is already stored updates that trip: each seat field takes the new value when it is not empty, and from takes the new boarding station. The answer is `{ trip, existed: true, changed }`, and the row is marked `updated` (or `added before` when nothing changed). A new boarding station is cut from the stored halts, or from the watch's last answer, with no request; only when neither has the station is one fill queued (a trip the timetable filled asks the timetable; a trip with live times keeps them, and the timetable only adds the halts it lacks). A watched trip whose new station is in neither drops its old stops until the next check. A trip with no halts whose fill found nothing gets one more fill for a corrected station. A pnr match never takes a from that equals its to. A coach and berth with no status clear a stored waiting-list or RAC status (status `owed ·` until a ticket says it). Stored trips are never merged or removed: duplicates are removed by hand.

A trip page opens with the seat: the pnr in large type, then coach, berth, status and class (`owed ·` when missing). An upcoming row in the trips list shows the seat after the class and the pnr at the right end; when a live delay holds the right end, the pnr ends the left line. A status that is not `CNF` shows as one dotted mark.

## SMS parsing

`public/sms.js` runs in the browser and the pasted message never leaves the
phone and never shows on screen. It reads the IRCTC booking message, the
IR-CRIS "Chart Prepared" message, the running-late alert and the
boarding-station-change message. It gives train, date, from, to, class, pnr,
coach, berth, the departure time and the booking status with its number
(`CNF`, `RAC 12`, `RLWL 40`), each only when the message has it. A
waiting-list or RAC place is a status, never a berth: coach and berth stay
empty until a seat is given. A message with a pnr but not a whole ticket (the
boarding change, say) whose pnr is a stored trip takes the missing fields from
that trip and shows the read-out; add then updates that trip. The cases are in
`test/sms-cases.js`. `node test/sms.test.mjs` checks them in Node, and
`test/sms.html` checks them in a browser. `test/add-flow.html` runs the whole
paste, add and check flow on the real page with a fake API and clipboard.

A ticket shows the date you board, but the API wants the date the train left
its first station. When the two differ, the result shows a note with a button
that sets the earlier start date.
