# trainly passport · brief for Claude Design (29 nov 2026)

Paste everything under the line into a new Claude Design chat.
After: export the PDF to `trainly/designs/`, and ask the chat to print its `:root` tokens as plain text.

---

Design one new section for trainly, a personal web app (home screen app on an iPhone) that tracks Indian Railways trains for one person. The section is called **passport**. It keeps every train he has taken and every train he will take, and builds stats from them. Think of Flighty's Passport, rebuilt for Indian trains, in a strict wireframe style.

## the look · some chords, no exceptions

- Two inks on one paper. `--paper: #fdfcf8` · `--ink: #1c1b18` · `--ink-light: #6b675c`. No other colour.
- Hairlines only (1px). No fill, no radius, no shadow, no gradient.
- State is dotted against solid. Solid = happened. Dotted = not yet. One channel carries one fact.
- Face: Archivo (variable 100 to 900, plus italic 400). Numbers in `ui-monospace, SFMono-Regular, Menlo`, tabular, flush right.
- Lowercase labels. Targets 44px and up; 56px where a miss costs.
- No boxes around groups. A group is 20px of air above it.
- Width: phone first, max 34rem, 16px side gutter.
- The existing "my stops" mark: a vertical line with nodes. Solid node = passed, dotted node = not yet. Reuse it.

## the hard rule · no sentences on screen

The screen carries only names, data (numbers, dates, train numbers, station codes), field labels, button labels and the footer. No intro, no tagline, no helper text, no empty-state sentence, no error sentence. A state is a mark: a one-word status, a dotted line, an underline, a 2px border. A missing value is `owed ·`. An approximate value starts with `~`.

## what to draw · 4 screens

**1 · passport home (the stats)**
- Top: the big numbers. trips · trains · stations · routes · hours on trains · km (`~` approx) · total delay.
- A year switch: `all` · `2026` · `2025` · …
- favourites: most used station · train · route · class · coach type. Each with its count.
- time and delay: hours on trains · total delay · most late train · on-time share · longest trip.
- The map: India as nodes and lines only, no base map fill. A station is a node, a route is a hairline between nodes. A route taken more often is a thicker line (1px, 2px, 3px). Upcoming routes are dotted.

**2 · trips list**
- Two groups: `upcoming` and `past`. Upcoming on top.
- One row per trip: date · train number · train name · from → to (station codes) · class · delay. Upcoming rows show a `watching` mark when a watch runs on it, or the date its watch starts.
- A past trip whose details are still waiting for data shows a `queued` mark.

**3 · add a trip**
- Two ways in: paste the IRCTC SMS (one textarea, a `fill` button), or type it: train · date · from · to · class · coach.
- One `add` button. Past or upcoming is decided by the date, not by the person.

**4 · one trip**
- Header: train number, name, date, from → to.
- The stops line (solid passed, dotted not yet) with scheduled and actual times and delay per halt.
- For a past trip: hours, `~` km, delay at arrival.
- For an upcoming trip: the watch plan as a row of checkpoints (start · -24h · -2h · -30m · +5m · arrival -2h · -30m · +5m), each solid when done, dotted when not.

## footer, on every screen

`credits` link · last line: `v1 · 29 nov 2026`.

## data

Use clearly sample data, and put a small `sample` mark in the top right of each frame. Indian train numbers are 5 digits. Station codes are 2 to 4 capital letters (HWH, NDLS, PURI, LKO, BSB).

## do not add

No icons beyond the my-stops mark and the map nodes. No badges, achievements, share cards, avatars or colour. No dark mode. Nothing not listed here.
