# trainly · project anchor

**What it is:** a personal page to check where one Indian Railways train is and how late it is, and to keep your own trips.
**Owner:** Nevil
**Stamp:** in [VERSION](VERSION), the one source.

## read first
1. This file (anchor).
2. [DECISIONS.md](DECISIONS.md) · append-only log of choices. Code comments that name a D-number point here.
3. [README.md](README.md) · setup, deploy, how it works.

## files in this folder
- [DECISIONS.md](DECISIONS.md) · numbered, append-only
- [CREDITS.md](CREDITS.md) · who, fonts, data, libraries, what AI wrote
- [reference/](reference/) · facts on demand
- [briefs/](briefs/) · design briefs

## working rules
- Update DECISIONS before every commit.
- Commit at the end of every task, with a plain message.
- No words on any screen. Only names, data, labels, buttons, footer.
- Every new font, asset or library gets a row in `CREDITS.md`.
- Never em dashes. En dash only in date ranges. Middle dot (·) as separator.
- Facts are sacred. A missing fact gets a visible `owed ·` slot.
- Test tickets carry sample data only (Spider-Man names, PNRs from 1000000000).

## stack
One Cloudflare Worker (`src/worker.js`) + static page (`public/`). Proxies the RailRadar API. One Durable Object (`src/watch.js`) holds push and every passport trip, each upcoming trip with its own watch (D-08, D-14 to D-21). Pure trip logic in `src/trips.js`; the passport page in `public/passport.js`. Flight search (D-35): `src/flights.js` proxies SerpApi Google Flights at `/api/flights`; Nevil's airline order lives in `src/flight-prefs.js`. No flights screen yet.

## commands
Needs Node 22.12+. `npm install` · `npm test` · `npx wrangler deploy`. Details in README.md.
Browser tests, no Node: `python3 -m http.server 8790` from the repo root, open `test/watch-logic.html`, `test/trips-do.html`, `test/auth.html`, `test/add-flow.html`, `test/sms.html` and `test/push-vector.html`; each must say PASS.
