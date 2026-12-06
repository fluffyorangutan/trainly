// The passport (D-14 to D-20): stats, the map, the trips list and one trip.
// Loaded after app.js and uses its helpers ($, el, api, flag, markFor, show).
// Reading trips costs no RailRadar request: the Worker only reads its own store.
'use strict';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// On time: arrival 15 minutes late or less (D-21).
const ON_TIME_MIN = 15;
const SVG = 'http://www.w3.org/2000/svg';

let tripsCache = null;
let stationsCache = null;
let year = 'all';

// ---------- formatting ----------

function dayText(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}

function clockText(iso) {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at)) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at));
}

function shortDay(iso) {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at)) return '';
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(new Date(at));
  return dayText(d).slice(0, 6);
}

function hm(minutes) {
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

function delayText(minutes) {
  if (typeof minutes !== 'number') return '';
  if (Math.round(minutes) === 0) return '0m';
  return `${minutes < 0 ? '−' : '+'}${hm(minutes)}`;
}

const tripDate = (t) => t.boardDate || t.date;
const pair = (a, b) => (a < b ? `${a} ↔ ${b}` : `${b} ↔ ${a}`);

function owedSpan(text = 'owed ·') {
  return el('span', text, 'owed');
}

// ---------- data ----------

async function loadTrips(force) {
  if (!tripsCache || force) tripsCache = await api('GET', '/api/trips');
  return tripsCache;
}

async function loadStations() {
  if (stationsCache) return stationsCache;
  try {
    const res = await fetch('/stations.json', { credentials: 'same-origin', redirect: 'manual' });
    stationsCache = res.ok ? await res.json() : {};
  } catch {
    stationsCache = {};
  }
  return stationsCache;
}

// Straight-line km along the halts, for a trip RailRadar gave no km for (D-17).
function approxKm(trip, stations) {
  const codes = trip.path?.length ? trip.path : [trip.from, trip.to];
  const points = codes.map((c) => stations[c]).filter(Array.isArray);
  if (points.length < 2) return null;
  let km = 0;
  for (let i = 1; i < points.length; i++) km += kmBetween(points[i - 1], points[i]);
  return Math.round(km);
}

function kmBetween(a, b) {
  const rad = Math.PI / 180;
  const p1 = a[0] * rad;
  const p2 = b[0] * rad;
  const dl = (b[1] - a[1]) * rad;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function topOf(counts) {
  let best = null;
  for (const [key, value] of counts) {
    if (!best || value.n > best.n || (value.n === best.n && key < best.key)) best = { key, ...value };
  }
  return best;
}

function bump(map, key, extra) {
  if (!key) return;
  const value = map.get(key) || { n: 0, ...extra };
  value.n++;
  map.set(key, value);
}

// Every number on the passport, from the past trips of one year (or all). Pure.
function stats(trips, which, stations) {
  const past = trips.filter((t) => t.past && (which === 'all' || tripDate(t).slice(0, 4) === which));
  const trains = new Map();
  const stationCounts = new Map();
  const routes = new Map();
  const classes = new Map();
  let minutes = 0;
  let minutesOwed = 0;
  let km = 0;
  let kmApprox = false;
  let kmOwed = 0;
  let delay = 0;
  let delayKnown = 0;
  let onTime = 0;
  let late = null;
  let longest = null;
  for (const t of past) {
    bump(trains, t.train, { name: t.name });
    bump(stationCounts, t.from);
    bump(stationCounts, t.to);
    bump(routes, pair(t.from, t.to));
    bump(classes, t.cls);
    if (typeof t.minutes === 'number') {
      minutes += t.minutes;
      if (!longest || t.minutes > longest.minutes) longest = t;
    } else minutesOwed++;
    if (typeof t.km === 'number') km += t.km;
    else {
      const guess = approxKm(t, stations);
      if (guess === null) kmOwed++;
      else {
        km += guess;
        kmApprox = true;
      }
    }
    if (typeof t.delay === 'number') {
      delayKnown++;
      delay += Math.max(0, t.delay);
      if (t.delay <= ON_TIME_MIN) onTime++;
      if (!late || t.delay > late.delay) late = t;
    }
  }
  return {
    trips: past.length,
    trains: trains.size,
    stations: stationCounts.size,
    routes: routes.size,
    minutes,
    minutesOwed,
    km,
    kmApprox,
    kmOwed,
    delay,
    delayOwed: past.length - delayKnown,
    onTime: delayKnown ? Math.round((onTime / delayKnown) * 100) : null,
    late,
    longest,
    fav: {
      station: topOf(stationCounts),
      train: topOf(trains),
      route: topOf(routes),
      cls: topOf(classes),
    },
  };
}

// ---------- the views ----------

// The check result stays as it was when you leave the check tab and come back.
let checkKept = { result: true, quota: true };
let currentView = null;

function setView(name) {
  $('tabs').hidden = false;
  const prev = currentView;
  currentView = name;
  const wasCheck = prev === 'check';
  if (name !== 'check' && wasCheck) checkKept = { result: $('result').hidden, quota: $('quota').hidden };
  $('check-view').hidden = name !== 'check';
  if (name !== 'check') {
    $('result').hidden = true;
    $('quota').hidden = true;
  } else if (!wasCheck) {
    $('result').hidden = checkKept.result;
    $('quota').hidden = checkKept.quota;
  }
  for (const v of ['passport', 'trips', 'trip']) $(v).hidden = v !== name;
  // Leaving trips closes the ticket and drops the new mark.
  if (prev === 'trips' && name !== 'trips') {
    closeTicket();
    newMark = null;
  }
  if (name === 'trips') setDock(ticketOpen() ? 'ticket' : 'trips');
  else setDock(name === 'check' ? 'check' : null);
  const tab = name === 'trip' ? 'trips' : name;
  for (const a of $('tabs').querySelectorAll('a')) {
    if (a.dataset.view === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

async function route() {
  if (!$('locked').hidden) return;
  const hash = window.location.hash.replace(/^#/, '');
  const [name, id] = hash.split('/');
  try {
    // trips is home: the empty hash and #trips both open it (any unknown hash too).
    if (name === 'check') {
      setView('check');
      await renderCheckChips();
    } else if (name === 'passport') {
      setView('passport');
      await renderPassport();
    } else if (name === 'trip' && /^[a-f0-9]{12}$/.test(id || '')) {
      setView('trip');
      await renderTrip(id);
    } else {
      setView('trips');
      await renderTrips();
    }
  } catch (err) {
    if (err.message === 'locked') return;
    const target = $(name === 'trip' || name === 'passport' ? name : 'trip-lists');
    target.replaceChildren(el('span', err.body?.error ? markFor(err.body.error, err.status) : 'offline', 'mark'));
  }
}

window.addEventListener('hashchange', () => route());

// Back to the page: the trips may have moved on. Free, no RailRadar request.
// On check only the chips are drawn again: the form and the result stay.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !$('tabs') || $('tabs').hidden) return;
  tripsCache = null;
  if (window.location.hash.startsWith('#check')) renderCheckChips();
  else route();
});

// A tap on a ping opens that trip.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== 'open') return;
    try {
      const url = new URL(event.data.url, window.location.origin);
      if (url.origin === window.location.origin) {
        tripsCache = null;
        if (window.location.hash === url.hash) route();
        else window.location.hash = url.hash;
      }
    } catch {
      // ignore a bad url
    }
  });
}

// ---------- passport ----------

function big(label, value, wide) {
  const box = el('div', null, wide ? 'big wide' : 'big');
  box.append(el('span', label, 'dim'));
  const v = el('span', null, 'v');
  if (value === null || value === undefined || value === '') v.append(owedSpan());
  else v.append(value);
  box.append(v);
  return box;
}

// "163h" with "owed · 2" after it when some trips have no hours.
function withOwed(text, owed) {
  const frag = document.createDocumentFragment();
  frag.append(text);
  if (owed) frag.append(' ', owedSpan(`owed · ${owed}`));
  return frag;
}

// head: the column labels, or null for none (the first row then takes the solid rule).
function table(head, rows) {
  const t = el('table', null, head ? 'grid-table' : 'grid-table headless');
  const thead = el('thead');
  if (head) {
    const tr = el('tr');
    head.forEach((h, i) => tr.append(el('th', h, i === head.length - 1 ? 'num' : '')));
    thead.append(tr);
  }
  const tbody = el('tbody');
  for (const row of rows) {
    const r = el('tr');
    row.forEach((cell, i) => {
      const td = el('td', null, i === 0 ? 'dim' : i === row.length - 1 ? 'num' : '');
      if (cell instanceof Node) td.append(cell);
      else if (cell === null) td.append(owedSpan());
      else td.textContent = cell;
      r.append(td);
    });
    tbody.append(r);
  }
  if (head) t.append(thead);
  t.append(tbody);
  return t;
}

function codeSpan(text) {
  return el('span', text, 'code');
}

function trainCell(t) {
  if (!t) return null;
  const frag = document.createDocumentFragment();
  frag.append(codeSpan(t.train || t.key));
  const name = t.name;
  if (name) frag.append(' ', name);
  return frag;
}

async function renderPassport() {
  const [{ trips }, stations] = await Promise.all([loadTrips(), loadStations()]);
  const root = $('passport');
  root.replaceChildren();

  const years = [...new Set(trips.filter((t) => t.past).map((t) => tripDate(t).slice(0, 4)))].sort().reverse();
  if (year !== 'all' && !years.includes(year)) year = 'all';
  const chips = el('div', null, 'chips');
  for (const y of ['all', ...years]) {
    const b = el('button', y);
    b.type = 'button';
    b.setAttribute('aria-pressed', y === year ? 'true' : 'false');
    b.addEventListener('click', () => {
      year = y;
      renderPassport();
    });
    chips.append(b);
  }
  root.append(chips);

  const s = stats(trips, year, stations);
  const bigs = el('div', null, 'bigs');
  bigs.append(
    big('trips', String(s.trips)),
    big('trains', String(s.trains)),
    big('stations', String(s.stations)),
    big('routes', String(s.routes)),
    big('hours on trains', s.trips ? withOwed(`${Math.round(s.minutes / 60)}h`, s.minutesOwed) : '0h'),
    big('km', s.trips ? withOwed(`${s.kmApprox ? '~' : ''}${s.km.toLocaleString('en-IN')}`, s.kmOwed) : '0'),
    big('total delay', s.trips ? withOwed(hm(s.delay), s.delayOwed) : '0m', true),
  );
  root.append(bigs);

  const fav = el('section', null, 'group');
  fav.append(el('h2', 'favourites'));
  const f = s.fav;
  fav.append(table(['kind', 'most used', 'count'], [
    ['station', f.station ? codeSpan(f.station.key) : null, f.station ? String(f.station.n) : ''],
    ['train', f.train ? trainCell({ train: f.train.key, name: f.train.name }) : null, f.train ? String(f.train.n) : ''],
    ['route', f.route ? codeSpan(f.route.key) : null, f.route ? String(f.route.n) : ''],
    ['class', f.cls ? codeSpan(f.cls.key) : null, f.cls ? String(f.cls.n) : ''],
  ]));
  root.append(fav);

  const time = el('section', null, 'group');
  time.append(el('h2', 'time and delay'));
  time.append(table(['kind', '', 'value'], [
    ['hours on trains', '', s.trips ? `${Math.round(s.minutes / 60)}h` : '0h'],
    ['total delay', '', s.trips ? hm(s.delay) : '0m'],
    ['most late', s.late ? trainCell(s.late) : null, s.late ? delayText(s.late.delay) : ''],
    ['on time', `≤ ${ON_TIME_MIN}m`, s.onTime === null ? null : `${s.onTime}%`],
    ['longest trip', s.longest ? codeSpan(`${s.longest.train} ${s.longest.from} → ${s.longest.to}`) : null, s.longest ? hm(s.longest.minutes) : ''],
  ]));
  root.append(time);

  const map = el('section', null, 'group');
  map.append(el('h2', 'map'));
  map.append(drawMap(trips.filter((t) => !t.past || year === 'all' || tripDate(t).slice(0, 4) === year), stations));
  root.append(map);
}

// ---------- the map ----------

// A stop node, as the design draws it: r 3.2, solid when done, dotted when not.
function dot(on) {
  const svg = svgEl('svg', { width: 8, height: 8, viewBox: '0 0 8 8', class: 'dot', 'aria-hidden': 'true' });
  svg.append(svgEl('circle', on
    ? { cx: 4, cy: 4, r: 3.2, fill: '#1c1b18' }
    : { cx: 4, cy: 4, r: 3.2, fill: '#fdfcf8', stroke: '#1c1b18', 'stroke-width': 1.2, 'stroke-dasharray': '1.6 1.8' }));
  return svg;
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// Stations as nodes, routes as hairlines; a route taken more is thicker, an upcoming one dotted.
function drawMap(trips, stations) {
  const lines = new Map();
  const ends = new Map();
  for (const t of trips) {
    const codes = (t.path?.length ? t.path : [t.from, t.to]).filter((c) => Array.isArray(stations[c]));
    if (codes.length < 2) continue;
    const key = pair(t.from, t.to);
    const line = lines.get(key) || { codes, n: 0, upcoming: true };
    if (t.past) {
      line.n++;
      line.upcoming = false;
      line.codes = codes;
    }
    lines.set(key, line);
    for (const c of [t.from, t.to]) {
      if (!Array.isArray(stations[c])) continue;
      const end = ends.get(c) || { past: false };
      if (t.past) end.past = true;
      ends.set(c, end);
    }
  }
  if (!lines.size) return owedSpan();

  const points = [...lines.values()].flatMap((l) => l.codes.map((c) => stations[c]));
  const lats = points.map((p) => p[0]);
  const lngs = points.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const spanX = Math.max((maxLng - minLng) * k, 0.2);
  const spanY = Math.max(maxLat - minLat, 0.2);
  const W = 358;
  const pad = 28;
  const scale = Math.min((W - 2 * pad) / spanX, (440 - 2 * pad) / spanY);
  const H = Math.round(Math.max(160, spanY * scale + 2 * pad));
  const ox = (W - spanX * scale) / 2;
  const oy = (H - spanY * scale) / 2;
  const xy = (p) => [ox + (p[1] - minLng) * k * scale, oy + (maxLat - p[0]) * scale];

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'map', role: 'img', 'aria-label': `map · ${ends.size} stations · ${lines.size} routes` });
  for (const line of lines.values()) {
    const width = line.upcoming ? 1 : line.n >= 5 ? 3 : line.n >= 2 ? 2 : 1;
    const attrs = { points: line.codes.map((c) => xy(stations[c]).map((v) => v.toFixed(1)).join(',')).join(' '), fill: 'none', stroke: '#1c1b18', 'stroke-width': width, 'stroke-linejoin': 'round' };
    if (line.upcoming) attrs['stroke-dasharray'] = '2 3';
    svg.append(svgEl('polyline', attrs));
  }
  // Past stations last, so a solid node sits on top of a dotted one; their labels go first.
  const order = [...ends].sort((a, b) => Number(a[1].past) - Number(b[1].past));
  const placed = [];
  for (const [c, end] of [...order].reverse()) {
    const [x, y] = xy(stations[c]);
    end.label = !placed.some(([px, py]) => Math.abs(px - x) < 34 && Math.abs(py - y) < 13);
    if (end.label) placed.push([x, y]);
  }
  for (const [c, end] of order) {
    const [x, y] = xy(stations[c]);
    svg.append(svgEl('circle', end.past
      ? { cx: x.toFixed(1), cy: y.toFixed(1), r: 3.2, fill: '#1c1b18' }
      : { cx: x.toFixed(1), cy: y.toFixed(1), r: 3.2, fill: '#fdfcf8', stroke: '#1c1b18', 'stroke-width': 1.2, 'stroke-dasharray': '1.6 1.8' }));
    if (!end.label) continue;
    const label = svgEl('text', { x: (x + 6).toFixed(1), y: (y + 4).toFixed(1), 'font-size': 11, fill: '#1c1b18', class: 'map-code' });
    label.textContent = c;
    svg.append(label);
  }
  const wrap = el('div');
  wrap.append(svg);
  const legend = el('div', null, 'legend dim');
  for (const [text, cls] of [['×1', 'l1'], ['×2-4', 'l2'], ['×5+', 'l3'], ['upcoming', 'ld']]) {
    const item = el('span');
    item.append(el('i', null, cls), text);
    legend.append(item);
  }
  wrap.append(legend);
  return wrap;
}

// ---------- trips ----------

function tripMark(t) {
  if (t.watch) {
    if (t.watch.checked) return el('span', 'watching', 'mark on');
    return el('span', `watch ${shortDay(t.watch.firstAt)}`, 'mark');
  }
  if (t.fill === 'queued') return el('span', 'queued', 'mark');
  if (!t.past) return el('span', 'upcoming', 'mark');
  return null;
}

function tripRow(t) {
  const li = el('li');
  const a = el('a', null, 'trip-row');
  a.href = `#trip/${t.id}`;
  const top = el('span', null, 'line');
  const when = el('span', null, 'marks');
  when.append(el('span', dayText(tripDate(t)), 'dim mono'));
  // A booking not yet confirmed: its status as one dotted mark (RLWL 1, RAC 12).
  if (!t.past && t.status && t.status !== 'CNF') when.append(el('span', t.status, 'mark booking'));
  if (newMark && newMark.id === t.id) {
    when.append(el('span', newMark.word, 'mark on new'));
    a.classList.add('is-new');
  }
  top.append(when);
  const mark = tripMark(t);
  top.append(mark || el('span'));
  const mid = el('span', null, 'line');
  const who = el('span', null, 'who');
  who.append(el('span', t.train, 'n'));
  if (t.name) who.append(' ', el('b', t.name));
  mid.append(who);
  const bottom = el('span', null, 'line');
  const left = [`${t.from} → ${t.to}`];
  if (t.cls) left.push(t.cls);
  const right = el('span', null, 'mono');
  if (t.past) {
    // No delay yet: owed · delay, except while the fill is still queued.
    if (typeof t.delay === 'number') right.textContent = delayText(t.delay);
    else if (t.fill !== 'queued') right.append(owedSpan('owed · delay'));
  } else {
    // Upcoming: the seat after the class. The right end holds the live delay
    // when there is one, else the pnr; with a delay there, the pnr ends the left line.
    const seat = [t.coach, t.berth].filter(Boolean).join(' · ');
    if (seat) left.push(seat);
    const live = typeof t.liveDelay === 'number';
    if (live) right.textContent = delayText(t.liveDelay);
    if (t.pnr) {
      if (live) left.push(t.pnr);
      else {
        right.textContent = t.pnr;
        right.classList.add('pnr');
      }
    }
  }
  bottom.append(el('span', left.join(' · '), 'mono'), right);
  a.append(top, mid, bottom);
  li.append(a);
  return li;
}

async function renderTrips() {
  const { trips } = await loadTrips(true);
  const root = $('trip-lists');
  root.replaceChildren();
  const sortKey = (t) => tripDate(t);
  const upcoming = trips.filter((t) => !t.past).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const past = trips.filter((t) => t.past).sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  for (const [name, list] of [['upcoming', upcoming], ['past', past]]) {
    const section = el('section', null, 'group');
    const h2 = el('h2', `${name} · `);
    h2.append(el('span', String(list.length), 'count'));
    section.append(h2);
    const ul = el('ul', null, 'trip-list');
    for (const t of list) ul.append(tripRow(t));
    section.append(ul);
    root.append(section);
  }
}

// ---------- one trip ----------

function haltTimes(h, last) {
  const sched = last ? h.sa || h.sd : h.sd || h.sa;
  const actual = last ? (h.arrived ? h.aa : null) : h.ad || (h.arrived ? h.aa : null);
  const delay = sched && actual ? Math.round((Date.parse(actual) - Date.parse(sched)) / 60000) : null;
  return { sched, actual, delay, happened: Boolean(h.ad || h.arrived) };
}

function stopsTable(trip) {
  const t = el('table', null, 'grid-table stops-table');
  const head = el('tr');
  for (const [h, c] of [['', 'rail'], ['halt', ''], ['sched', 'num'], ['actual', 'num'], ['delay', 'num']]) head.append(el('th', h, c));
  const thead = el('thead');
  thead.append(head);
  const tbody = el('tbody');
  trip.halts.forEach((h, i) => {
    const last = i === trip.halts.length - 1;
    const times = haltTimes(h, last);
    const tr = el('tr', null, [times.happened ? '' : 'todo', i === 0 ? 'first' : '', last ? 'last' : ''].join(' ').trim());
    const rail = el('td', null, 'rail');
    rail.append(dot(times.happened));
    tr.append(rail, el('td', h.code, 'code'), el('td', clockText(times.sched), 'num'), el('td', clockText(times.actual), 'num'), el('td', times.delay === null ? '' : delayText(times.delay), 'num'));
    tbody.append(tr);
  });
  t.append(thead, tbody);
  return t;
}

function planRow(title, items) {
  const section = el('section', null, 'group');
  section.append(el('h2', title));
  const row = el('div', null, 'plan');
  for (const c of items) {
    const cell = el('div', null, c.done ? 'cp on' : 'cp');
    cell.append(dot(c.done), el('span', c.label, 'mono'));
    // A time when there is one. No time: owed once the checkpoint has passed, nothing while it is ahead.
    if (c.at) cell.append(el('span', c.day ? shortDay(c.at) : clockText(c.at), 'dim mono'));
    else if (c.done) cell.append(owedSpan());
    row.append(cell);
  }
  section.append(row);
  return section;
}

// The seat, first on the trip: the pnr to show the ticket examiner, then
// coach, berth, status and class. Upcoming and past alike.
function seatBlock(trip) {
  const box = el('section', null, 'seat-block');
  box.setAttribute('aria-label', 'seat');
  const pnr = el('div', null, 'pnr');
  pnr.append(el('span', 'pnr', 'dim'), trip.pnr ? el('span', trip.pnr, 'num') : owedSpan());
  box.append(pnr);
  const rows = el('dl', null, 'rows');
  for (const [name, value] of [['coach', trip.coach], ['berth', trip.berth], ['status', trip.status], ['class', trip.cls]]) {
    const row = el('div');
    const dd = el('dd');
    dd.append(value ? value : owedSpan());
    row.append(el('dt', name), dd);
    rows.append(row);
  }
  box.append(rows);
  return box;
}

// Each draw of the trip view has a number; a draw that a later one passed stops at its next await.
let tripDraw = 0;

async function renderTrip(id) {
  const root = $('trip');
  let trip;
  try {
    ({ trip } = await api('GET', `/api/trips/${id}`));
  } catch (err) {
    // No signal: the same trip, already drawn, stays as it is with the mark offline.
    if (!err.body && err.message !== 'locked' && root.dataset.id === id && root.querySelector('.trip-head')) {
      markOffline();
      return;
    }
    throw err;
  }
  const draw = ++tripDraw;
  root.replaceChildren();
  root.dataset.id = id;
  root.append(seatBlock(trip));

  const head = el('header', null, 'trip-head');
  const no = el('div', null, 'no');
  no.append(el('span', trip.train, 'num'));
  const mark = trip.past ? el('span', 'past', 'mark on') : tripMark(trip);
  if (mark) no.append(mark);
  head.append(no);
  if (trip.name) head.append(el('b', trip.name));
  head.append(el('span', `${dayText(tripDate(trip))} · ${trip.from} → ${trip.to}${trip.cls ? ` · ${trip.cls}` : ''}${trip.coach ? ` · ${trip.coach}` : ''}`, 'dim mono'));
  if (trip.moved) head.append(el('span', `moved · ${trip.moved} → ${trip.date}`, 'dim mono'));
  root.append(head);

  if (trip.past) {
    const section = el('section', null, 'group');
    const km = typeof trip.km === 'number' ? trip.km.toLocaleString('en-IN') : null;
    const approx = km === null ? approxKm(trip, await loadStations()) : null;
    if (draw !== tripDraw) return;
    section.append(table(null, [
      [trip.minutesKind === 'scheduled' ? 'hours · sched' : 'hours', typeof trip.minutes === 'number' ? hm(trip.minutes) : null],
      ['km', km ?? (approx === null ? null : `~${approx.toLocaleString('en-IN')}`)],
      ['delay at arrival', typeof trip.delay === 'number' ? delayText(trip.delay) : null],
    ]));
    root.append(section);
  }

  const stops = el('section', null, 'group');
  stops.append(el('h2', 'stops'));
  stops.append(trip.halts?.length ? stopsTable(trip) : owedSpan());
  root.append(stops);

  if (trip.plan) {
    const labels = { start: 'start', 'board -24h': '-24h', 'board -2h': '-2h', 'board -30m': '-30m', 'board +5m': '+5m', 'dest -2h': '-2h', 'dest -30m': '-30m', 'dest +5m': '+5m' };
    const items = trip.plan.map((c) => ({ ...c, label: labels[c.id] || c.id, day: c.id === 'start' || c.id === 'board -24h' }));
    root.append(planRow('watch · departure', items.filter((c) => c.id === 'start' || c.id.startsWith('board'))));
    root.append(planRow('watch · arrival', items.filter((c) => c.id.startsWith('dest'))));
  }

  const actions = el('div', null, 'actions');
  const say = el('span', null, 'mark');
  say.hidden = true;
  const tell = (word) => {
    say.textContent = word;
    say.hidden = !word;
  };
  const run = (button, job) => button.addEventListener('click', async () => {
    button.disabled = true;
    tell('');
    try {
      await job();
    } catch (err) {
      if (err.message !== 'locked') tell(err.body?.error ? markFor(err.body.error, err.status) : 'offline');
    } finally {
      button.disabled = false;
    }
  });
  if (!trip.past) {
    const toggle = el('button', trip.watch ? 'watching' : 'watch');
    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', trip.watch ? 'true' : 'false');
    run(toggle, async () => {
      if (!trip.watch) {
        const word = await ensurePush().catch(() => 'no push');
        await api('POST', `/api/trips/${id}/watch`);
        tripsCache = null;
        await renderTrip(id);
        if (word) tell(word);
      } else {
        await api('DELETE', `/api/trips/${id}/watch`);
        tripsCache = null;
        await renderTrip(id);
      }
    });
    const test = el('button', 'test ping');
    test.type = 'button';
    run(test, async () => {
      const word = await ensurePush();
      if (word) return tell(word);
      const { sent } = await api('POST', '/api/push/test');
      tell(`sent ${sent}`);
    });
    actions.append(toggle, test);
  }
  const remove = el('button', 'remove');
  remove.type = 'button';
  run(remove, async () => {
    // Two taps: the first asks, the second removes.
    if (remove.dataset.armed !== 'true') {
      remove.dataset.armed = 'true';
      remove.textContent = 'confirm';
      return;
    }
    await api('DELETE', `/api/trips/${id}`);
    tripsCache = null;
    window.location.hash = '#trips';
  });
  actions.append(remove, say);
  root.append(actions);
}

function markOffline() {
  const at = $('trip').querySelector('.trip-head .no');
  if (!at || [...at.querySelectorAll('.mark')].some((m) => m.textContent === 'offline')) return;
  at.append(el('span', 'offline', 'mark'));
}

checkSession();
