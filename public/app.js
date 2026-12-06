// Nothing here is saved: no localStorage, no cookies set from script.
'use strict';

const $ = (id) => document.getElementById(id);
const IST = 'Asia/Kolkata';

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// A refusal or a state shows as a mark: a short status and a flagged field.
const MARKS = {
  NOT_CONFIGURED: 'unset',
  ACCESS_REQUIRED: 'locked',
  BAD_TRAIN: 'invalid',
  BAD_DATE: 'invalid',
  TOO_OLD: 'too old',
  TRAIN_NOT_FOUND: 'not found',
  NO_LIVE_DATA: 'no data',
  TRAIN_NOT_RUNNING: 'not running',
  QUOTA_EXHAUSTED: 'quota 0',
  RATE_LIMITED: 'throttled',
  UPSTREAM_DOWN: 'railradar down',
  UPSTREAM_BROKEN: 'railradar down',
  KEY_REJECTED: 'key rejected',
  // watch: the trip is over
  PAST: 'past',
};
const FLAGS = {
  BAD_TRAIN: 'train',
  TRAIN_NOT_FOUND: 'train',
  BAD_DATE: 'date',
  TOO_OLD: 'date',
  TRAIN_NOT_RUNNING: 'date',
};

function markFor(error, status) {
  const word = MARKS[error?.code] || `error ${status}`;
  if (error?.missing) return `${word} · ${error.missing}`;
  return error?.upstream ? `${word} · ${error.upstream}` : word;
}

// flag(null) clears every flag; flag(id, word) adds one. The word sits at the
// end of the field's label and the box goes 2px. unflag(root) clears only
// the flags inside root (the ticket form), so the check form keeps its own.
function flag(id, word) {
  if (id) {
    $(id).setAttribute('aria-invalid', 'true');
    const label = document.querySelector(`label[for="${id}"]`);
    if (label && word) label.dataset.mark = word;
    return;
  }
  unflag(document);
}

function unflag(root) {
  for (const node of root.querySelectorAll('[aria-invalid]')) node.removeAttribute('aria-invalid');
  for (const node of root.querySelectorAll('label[data-mark]')) delete node.dataset.mark;
}

// A refusal: when a field is at fault the mark goes on the field and the alert
// keeps the word for screen readers only; otherwise the word shows in the alert.
function refuse(target, error, status) {
  const word = markFor(error, status);
  const field = FLAGS[error?.code];
  target.replaceChildren(field ? el('span', word, 'sr') : word);
  flag(field, word);
}

function hideResult() {
  $('result').hidden = true;
  $('quota').hidden = true;
}

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(new Date());
}

// Two states: the app, or locked. Cloudflare Access does the signing in, so
// locked only offers a reload, which goes back through Access. In the app,
// setView (passport.js) picks trips, check, passport or one trip.
function show(view, word) {
  $('loading').hidden = true;
  $('locked').hidden = view !== 'locked';
  $('lock-mark').hidden = view !== 'locked';
  if (view === 'locked') {
    $('tabs').hidden = true;
    $('dock').hidden = true;
    for (const id of ['check-view', 'passport', 'trips', 'trip']) $(id).hidden = true;
    hideResult();
    $('lock-word').textContent = word || 'locked';
    $('sign-in').focus();
  }
}

// An expired Access session answers a fetch with a redirect to the sign-in
// page. redirect: 'manual' turns that into an opaque answer instead of a
// cross-site error that would look like offline.
function lockedOut(res) {
  return res.type === 'opaqueredirect' || res.status === 401 || res.status === 403;
}

// ---------- Access ----------

async function checkSession() {
  try {
    const res = await fetch('/api/session', { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' });
    if (res.type === 'opaqueredirect') return show('locked');
    const body = await res.json().catch(() => ({}));
    if (body.ok) {
      show('app');
      return route();
    }
    show('locked', body.error ? markFor(body.error, res.status) : 'locked');
  } catch {
    $('loading').textContent = 'offline';
  }
}

$('sign-in').addEventListener('click', () => window.location.reload());

// ---------- formatting ----------

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short' }).format(date);
  return `${time}, ${day}`;
}

function formatDuration(minutes) {
  const abs = Math.abs(minutes);
  if (abs < 60) return `${abs} min`;
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// The delay as a big number and its unit: 18 · min late, 2:05 · h late.
function delayParts(minutes) {
  if (typeof minutes !== 'number') return { n: '', u: 'delay unknown' };
  if (minutes === 0) return { n: '0', u: 'on time' };
  const abs = Math.abs(minutes);
  const side = minutes > 0 ? 'late' : 'early';
  if (abs < 60) return { n: String(abs), u: `min ${side}` };
  return { n: `${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`, u: `h ${side}` };
}

function formatAgo(iso) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  return `${formatDuration(minutes)} ago`;
}

const STATUS_TEXT = {
  running: 'running',
  'not-started': 'not started',
  completed: 'completed',
  cancelled: 'cancelled',
};

const STOP_STATUS_TEXT = {
  departed: 'departed',
  'at-station': 'at station',
  upcoming: 'upcoming',
  diverted: 'diverted',
  cancelled: 'cancelled',
};

function stationLabel(station) {
  if (!station) return '';
  const name = station.stationName || '';
  const code = station.stationCode || '';
  return name && code ? `${name} (${code})` : name || code;
}

// ---------- my stops ----------

// kind: 'departure' for the boarding stop, 'arrival' for the destination.
// Returns the scheduled time, the expected time with a label ('actual' or
// 'estimate'), or a note explaining why there is no expected time.
function stopTimes(stop, kind, data) {
  const scheduled = kind === 'departure'
    ? stop.scheduledDeparture || stop.scheduledArrival
    : stop.scheduledArrival || stop.scheduledDeparture;
  const actual = kind === 'departure' ? stop.actualDeparture : stop.actualArrival;
  const none = (note) => ({ scheduled, expected: null, label: '', note });

  // Never print a time for a stop the train will not serve.
  if (data.status === 'cancelled') return none('cancelled');
  if (stop.status === 'cancelled' || stop.status === 'diverted') return none(STOP_STATUS_TEXT[stop.status]);

  if (actual) {
    // "actual" only once it has happened: the train has left (departure) or
    // has reached the station (arrival), and the time was reported, not forecast.
    const happened = kind === 'departure'
      ? stop.status === 'departed'
      : stop.status === 'departed' || stop.status === 'at-station';
    const observed = stop.provenance !== 'predicted' && happened;
    return { scheduled, expected: actual, label: observed ? 'actual' : 'estimate' };
  }
  // The train has already left and no time was recorded: today's delay says
  // nothing about when it passed here.
  if (stop.status === 'departed') return none('not recorded');
  if (scheduled && typeof data.delayMinutes === 'number') {
    // A train running early still does not leave before its scheduled departure.
    const delay = kind === 'departure' ? Math.max(0, data.delayMinutes) : data.delayMinutes;
    const expected = new Date(new Date(scheduled).getTime() + delay * 60000).toISOString();
    return { scheduled, expected, label: 'estimate' };
  }
  return none('unknown');
}

// One stop on the line: [rail, stop]. A solid node has happened, a dotted one has not.
// extra: nodes appended under the stop (the earlier start date hint).
function renderStop(title, code, kind, data, last, extra) {
  const rail = el('div', null, 'rail');
  const box = el('div', null, 'stop');
  const head = el('div', null, 'head');
  const stop = data.route.find((s) => (s.stationCode || '').toUpperCase() === code);
  const happened = stop && (stop.status === 'departed' || stop.status === 'at-station');
  rail.append(el('span', null, happened ? 'node on' : 'node'));
  if (!last) rail.append(el('span', null, 'run'));
  head.append(el('span', stop ? stationLabel(stop) : code, 'code'), el('span', title, 'dim'));
  box.append(head);
  if (!stop) {
    box.append(el('span', 'not a halt', 'mark'));
    flag(title === 'boarding' ? 'from' : 'to', 'not a halt');
    return [rail, box];
  }
  const times = stopTimes(stop, kind, data);
  const list = el('dl', null, 'times');
  list.append(el('dt', 'scheduled'), el('dd', times.scheduled ? formatTime(times.scheduled) : 'unknown'));
  const term = el('dt', times.label === 'actual' ? 'actual' : 'expected');
  if (times.expected && times.label === 'estimate') term.append(' ', el('i', 'estimate'));
  list.append(term, el('dd', times.expected ? formatTime(times.expected) : times.note));
  list.append(el('dt', 'platform'), el('dd', stop.platform || 'not announced'));
  box.append(list);
  if (STOP_STATUS_TEXT[stop.status]) {
    box.append(el('span', STOP_STATUS_TEXT[stop.status], happened ? 'mark on' : 'mark'));
  }
  if (extra) box.append(extra);
  return [rail, box];
}

// A ticket shows the date you board. The API wants the date the train left its
// first station, which is earlier when the train reaches you after midnight.
function istDate(iso) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(new Date(iso));
}

function shiftDate(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function startDateHint(inputs, data) {
  const stop = data.route.find((s) => (s.stationCode || '').toUpperCase() === inputs.from);
  const scheduled = stop && (stop.scheduledDeparture || stop.scheduledArrival);
  if (!scheduled || Number.isNaN(new Date(scheduled).getTime())) return null;
  const boardingDate = istDate(scheduled);
  const days = Math.round((new Date(`${boardingDate}T00:00:00Z`) - new Date(`${inputs.date}T00:00:00Z`)) / 86400000);
  if (!(days >= 1 && days <= 5)) return null;
  const earlier = shiftDate(inputs.date, -days);
  const box = el('div', null, 'hint');
  const list = el('dl', null, 'times');
  list.append(el('dt', `reaches ${inputs.from}`), el('dd', boardingDate));
  list.append(el('dt', 'earlier start'), el('dd', earlier));
  box.append(list);
  const button = el('button', `use ${earlier}`);
  button.type = 'button';
  button.addEventListener('click', () => {
    $('date').value = earlier;
    hideResult();
    $('message').replaceChildren();
    flag(null);
    $('date').scrollIntoView({ block: 'center' });
  });
  box.append(button);
  return box;
}

// The closest of the 3 days before `isoDate` that falls on a run day, or null.
// Run days come as names (mon, Tue, Wednesday); only the first 3 letters count.
function runDayBefore(isoDate, runDays) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate || '') || !Array.isArray(runDays)) return null;
  const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const runs = new Set(runDays.map((d) => String(d).slice(0, 3).toLowerCase()));
  if (!names.some((n) => runs.has(n))) return null;
  for (let back = 1; back <= 3; back++) {
    const day = shiftDate(isoDate, -back);
    if (runs.has(names[new Date(`${day}T00:00:00Z`).getUTCDay()])) return day;
  }
  return null;
}

// ---------- result ----------

function renderResult(body, inputs, scroll = true) {
  const data = body.data;
  const result = $('result');
  result.replaceChildren();
  result.hidden = false;

  // the train: number big, start date flush right, name under it
  const train = el('div', null, 'train');
  const top = el('div', null, 'top');
  top.append(el('span', data.trainNumber || inputs.train, 'num'), el('span', data.startDate || inputs.date, 'dim mono'));
  train.append(top);
  if (data.trainName) train.append(el('span', data.trainName, 'dim'));
  result.append(train);

  // the state: a node and a word, then the delay as one big number
  const status = el('div', null, 'status');
  const state = el('div', null, 'state');
  state.append(el('span', null, data.status === 'running' ? 'node on' : 'node'));
  state.append(el('span', STATUS_TEXT[data.status] || data.status || 'unknown'));
  status.append(state);
  if (data.status !== 'cancelled' && data.status !== 'not-started') {
    const parts = delayParts(data.delayMinutes);
    const delay = el('div', null, 'delay');
    if (parts.n) delay.append(el('span', parts.n, 'n'));
    delay.append(el('span', parts.u, 'u'));
    status.append(delay);
  }
  const tags = el('div', null, 'tags');
  const notLive = data.isLive === false || (data.trackingMode && data.trackingMode !== 'real-time');
  if (notLive && data.status === 'running') tags.append(el('span', 'not live', 'mark'));
  for (const notice of data.exceptions) tags.append(el('span', notice, 'mark'));
  if (tags.childElementCount) status.append(tags);
  result.append(status);

  const list = el('dl', null, 'facts');
  const location = data.currentLocation;
  if (location && stationLabel(location)) {
    list.append(el('dt', location.status === 'at-station' ? 'at' : 'near'), el('dd', stationLabel(location)));
  }
  if (data.previousHalt) list.append(el('dt', 'last halt'), el('dd', stationLabel(data.previousHalt)));
  if (data.nextHalt) list.append(el('dt', 'next halt'), el('dd', stationLabel(data.nextHalt)));
  list.append(
    el('dt', 'updated'),
    el('dd', data.lastUpdatedAt ? `${formatTime(data.lastUpdatedAt)} · ${formatAgo(data.lastUpdatedAt)}` : 'none'),
  );
  result.append(list);

  if (inputs.from || inputs.to) {
    const section = el('section');
    section.append(el('h2', 'my stops'));
    const line = el('div', null, 'stops');
    if (inputs.from) {
      line.append(...renderStop('boarding', inputs.from, 'departure', data, !inputs.to, startDateHint(inputs, data)));
    }
    if (inputs.to) line.append(...renderStop('destination', inputs.to, 'arrival', data, true));
    section.append(line);
    result.append(section);
  }

  const seat = [['coach', inputs.coach], ['berth', inputs.berth], ['class', inputs.cls], ['pnr', inputs.pnr]]
    .filter(([, value]) => value);
  if (seat.length) {
    const seats = el('dl', null, 'seat');
    for (const [name, value] of seat) {
      const cell = el('div');
      cell.append(el('dt', name), el('dd', value));
      seats.append(cell);
    }
    result.append(seats);
  }


  const refresh = el('button', 'refresh', 'main');
  refresh.type = 'button';
  refresh.id = 'refresh-button';
  // The same train, date, stops and seat as this result. A keystroke in the
  // train field clears the chip's hidden fields, so they are not read again.
  refresh.addEventListener('click', () => check({ ...inputs, movedFrom: undefined }));
  result.append(refresh);

  $('quota').textContent = footText(body);
  $('quota').hidden = false;
  if (scroll) result.scrollIntoView({ block: 'start' });
}

function footText(body) {
  const parts = [];
  const free = typeof body.freeForSeconds === 'number' ? body.freeForSeconds : 0;
  const freeText = free >= 60 ? `${Math.floor(free / 60)} min` : `${free} s`;
  parts.push(body.cached ? `cached ${formatAgo(body.fetchedAt)}` : 'fetched just now');
  parts.push(free > 5 ? `free refresh ${freeText}` : 'refresh 1 request');
  const remaining = body.quota?.monthRemaining;
  if (typeof remaining === 'number') {
    const limit = body.quota.monthLimit;
    parts.push(`${remaining}${typeof limit === 'number' ? ` / ${limit}` : ''} left this month`);
  }
  return parts.join(' · ');
}

function renderError(body, status) {
  const message = $('message');
  const error = body?.error || {};
  refuse(message, error, status);
  if (error.code === 'TRAIN_NOT_RUNNING' && (error.runDays?.length || error.candidates?.length)) {
    const choices = el('div', null, 'choices');
    if (error.runDays?.length) {
      choices.append(el('span', 'runs', 'dim'), el('span', error.runDays.join(' · '), 'runs'));
    }
    // A ticket shows the day you board. A train that reaches you a day or more
    // after it starts wants the start day: the last run day before your date.
    const asked = $('date').value;
    const earlier = runDayBefore(asked, error.runDays);
    if (earlier) {
      const button = el('button', `use ${earlier}`);
      button.type = 'button';
      button.addEventListener('click', () => {
        $('date').value = earlier;
        message.replaceChildren();
        flag(null);
        $('date').scrollIntoView({ block: 'center' });
      });
      choices.append(el('span', 'earlier start', 'dim'), button);
    }
    if (error.candidates?.length) {
      const dates = el('div', null, 'dates');
      for (const date of error.candidates) {
        const button = el('button', date);
        button.type = 'button';
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', () => {
          $('date').value = date;
          message.replaceChildren();
          flag(null);
        });
        dates.append(button);
      }
      choices.append(el('span', 'start date', 'dim'), dates);
    }
    message.append(choices);
  }
}

// ---------- check / refresh ----------

let inFlight = false;

function setBusy(busy) {
  inFlight = busy;
  $('check-button').disabled = busy;
  $('check-button').textContent = busy ? 'checking…' : 'check';
  const refresh = $('refresh-button');
  if (refresh) {
    refresh.disabled = busy;
    refresh.textContent = busy ? 'refreshing…' : 'refresh';
  }
}

function readInputs() {
  const value = (id) => $(id).value.trim();
  return {
    train: value('train').toUpperCase(),
    date: value('date'),
    from: value('from').toUpperCase(),
    to: value('to').toUpperCase(),
    pnr: value('pnr'),
    cls: value('cls').toUpperCase(),
    coach: value('coach').toUpperCase(),
    berth: value('berth'),
  };
}

async function check(inputs) {
  if (inFlight) return;
  setBusy(true);
  let retry = null;
  $('message').replaceChildren();
  flag(null);
  try {
    const query = new URLSearchParams({ train: inputs.train, date: inputs.date });
    const res = await fetch(`/api/live?${query}`, { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' });
    if (lockedOut(res)) {
      // The Access session ran out. show('locked') also hides the old result.
      show('locked');
      return;
    }
    const body = await res.json().catch(() => null);
    if (res.ok && body?.data) {
      renderResult(body, inputs);
      // Moved from the ticket's date to the start day: say so on the date label.
      if (inputs.movedFrom) document.querySelector('label[for="date"]').dataset.mark = 'moved';
    } else if (body?.error?.code === 'TRAIN_NOT_RUNNING' && !inputs.movedFrom && runDayBefore(inputs.date, body.error.runDays)) {
      // A ticket shows the day you board; the train started a day or more before.
      // Move to that start day and check once more, by itself.
      const earlier = runDayBefore(inputs.date, body.error.runDays);
      $('date').value = earlier;
      retry = { ...inputs, date: earlier, movedFrom: inputs.date };
    } else {
      hideResult();
      renderError(body, res.status);
      $('message').scrollIntoView({ block: 'nearest' });
    }
  } catch {
    $('message').textContent = 'offline';
    // Keep the earlier answer (useful when offline) but stop calling it fresh.
    const foot = $('quota');
    if (!$('result').hidden && !foot.textContent.startsWith('stale')) {
      foot.textContent = `stale · ${foot.textContent}`;
    }
    $('message').scrollIntoView({ block: 'nearest' });
  } finally {
    setBusy(false);
  }
  if (retry) await check(retry);
}

$('check').addEventListener('submit', (event) => {
  event.preventDefault();
  check(readInputs());
});

// The date defaults to today in IST. If the tab is left open overnight and the
// date was never changed by hand, move it forward so "today" stays true.
let autoDate = todayIST();
$('date').value = autoDate;
function refreshDefaultDate() {
  const today = todayIST();
  if (document.visibilityState !== 'visible' || today === autoDate) return;
  if ($('date').value === autoDate && $('result').hidden) $('date').value = today;
  autoDate = today;
}
document.addEventListener('visibilitychange', refreshDefaultDate);
window.addEventListener('pageshow', refreshDefaultDate);
// ---------- api and push ----------

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'manual',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (lockedOut(res)) {
    show('locked');
    throw new Error('locked');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error('refused'), { body: json, status: res.status });
  return json;
}

function keyBytes(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function sameKey(a, b) {
  if (!a || a.byteLength !== b.length) return false;
  const view = new Uint8Array(a);
  return b.every((v, i) => v === view[i]);
}

// Returns null when push works, or the mark to show. Call it inside a tap (iOS).
async function ensurePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'no push';
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') return 'push blocked';
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const key = keyBytes((await api('GET', '/api/push/key')).key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('POST', '/api/push/subscribe', sub.toJSON());
  return null;
}

// ---------- paste, type, add ----------
// trips is home. The dock's "paste ticket" reads the clipboard inside the tap
// (iOS shows its own Paste bubble), parses it here and shows the ticket. The
// text is never shown and never sent. "type" opens the same fields empty.
// The form's inputs hold the ticket in both cases; the read-out only shows them.

const TICKET = { train: 't-train', date: 't-date', from: 't-from', to: 't-to', cls: 't-cls', pnr: 't-pnr', coach: 't-coach', berth: 't-berth' };
// What the sms gives beyond the fields: departure time and booking status.
let ticketExtra = {};
// The trip just added, marked on its row until the view is left: { id, word }.
let newMark = null;
// A clipboard read or an add is waiting: the dock buttons are off till it ends.
let ticketBusy = false;

function setTicketBusy(busy) {
  ticketBusy = busy;
  for (const id of ['type-button', 'photo-button', 'paste-button', 'cancel-button', 'add-button']) $(id).disabled = busy;
}

// The one place the clipboard is read, so a test can swap it. Gives the text,
// or an image Blob (a copied screenshot), which public/ocr.js reads.
async function readClipboard() {
  if (!navigator.clipboard.read) return navigator.clipboard.readText();
  const items = await navigator.clipboard.read();
  // Text with a pnr wins over an image copied with it.
  let text = '';
  for (const item of items) {
    if (item.types.includes('text/plain')) {
      text = await (await item.getType('text/plain')).text();
      break;
    }
  }
  if (text && parseSms(text).pnr) return text;
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith('image/'));
    if (type) return item.getType(type);
  }
  return text;
}

function ticketOpen() {
  return !$('ticket').hidden || !$('ticket-form').hidden;
}

// name: 'trips' · 'ticket' · 'check' · null (no dock)
function setDock(name) {
  $('dock').hidden = !name;
  $('dock-trips').hidden = name !== 'trips';
  $('dock-ticket').hidden = name !== 'ticket';
  $('dock-check').hidden = name !== 'check';
}

function putMark(word) {
  $('put-mark').textContent = word || '';
}

function readTicket() {
  const value = (key) => $(TICKET[key]).value.trim();
  return {
    train: value('train').toUpperCase(),
    date: value('date'),
    from: value('from').toUpperCase(),
    to: value('to').toUpperCase(),
    pnr: value('pnr'),
    cls: value('cls').toUpperCase(),
    coach: value('coach').toUpperCase(),
    berth: value('berth'),
    // From the sms only: there is no field for it.
    status: ticketExtra.status || '',
  };
}

function fillTicket(parsed) {
  for (const [key, id] of Object.entries(TICKET)) {
    $(id).value = typeof parsed[key] === 'string' ? parsed[key] : '';
  }
  ticketExtra = { dep: parsed.dep || '', status: parsed.status || '' };
}

function renderReadout() {
  const t = readTicket();
  $('ticket-when').textContent = [dayText(t.date), ticketExtra.dep].filter(Boolean).join(' · ');
  $('ticket-train').textContent = t.train;
  $('ticket-upcoming').hidden = !(t.date >= todayIST());
  $('ticket-stops').textContent = `${t.from} → ${t.to}`;
  const rows = [['pnr', t.pnr], ['status', t.status], ['coach', t.coach], ['berth', t.berth], ['class', t.cls]];
  const list = $('ticket-facts');
  list.replaceChildren();
  for (const [name, value] of rows) {
    const row = el('div');
    const dd = el('dd');
    dd.append(value ? value : el('span', 'owed ·', 'owed'));
    row.append(el('dt', name), dd);
    list.append(row);
  }
}

// mode: 'read' (the read-out) or 'form'. noTicket: the clipboard gave no ticket.
function openTicket(mode, noTicket) {
  unflag($('ticket-form'));
  putMark('');
  $('trip-lists').hidden = true;
  $('ticket').hidden = mode !== 'read';
  $('ticket-form').hidden = mode !== 'form';
  $('no-ticket').hidden = !noTicket;
  if (mode === 'read') renderReadout();
  setDock('ticket');
  window.scrollTo(0, 0);
}

function closeTicket() {
  $('ticket').hidden = true;
  $('ticket-form').hidden = true;
  $('trip-lists').hidden = false;
  fillTicket({});
  unflag($('ticket-form'));
  putMark('');
}

function wholeTicket(t) {
  return Boolean(t.train && t.date && t.from && t.to);
}

// The stored trip with this pnr, or null. Free: no RailRadar request.
async function storedByPnr(pnr) {
  try {
    const { trips } = await loadTrips(true);
    return trips.find((t) => t.pnr === pnr) || null;
  } catch {
    return null;
  }
}

// What the sms says wins; the stored trip fills the rest. The date is the
// ticket's own (the one it was moved from, if it moved).
function withStored(parsed, trip) {
  const out = { ...parsed };
  const stored = { train: trip.train, date: trip.moved || trip.date, from: trip.from, to: trip.to, cls: trip.cls, coach: trip.coach, berth: trip.berth, status: trip.status };
  for (const [key, value] of Object.entries(stored)) {
    if (!out[key] && value) out[key] = value;
  }
  return out;
}

// --- the cover (some chords v0.1.2) · up only while a photo is read -------
// The page under it is inert. The number is Tesseract's own, only while it
// reports 'recognizing text' with a progress value; before that the run walks.
const COVER_LINES = 14;
// The siblings this cover made inert, so only those lose it again.
let coverInert = [];
// The read under the cover: its AbortController, or null.
let coverRead = null;

function coverUp() {
  const cover = $('cover');
  coverNumber(null);
  coverInert = [];
  for (const node of document.body.children) {
    if (node === cover || node.inert) continue;
    node.inert = true;
    coverInert.push(node);
  }
  cover.hidden = false;
  $('cover-out').focus();
}

function coverDown() {
  $('cover').hidden = true;
  for (const node of coverInert) node.inert = false;
  coverInert = [];
  coverNumber(null);
}

// share: 0 to 1 from Tesseract, or null for no real number (the walk).
function coverNumber(share) {
  const cover = $('cover');
  const num = $('cover-num');
  const lines = [...$('cover-lines').children];
  if (share === null) {
    cover.setAttribute('data-walk', '');
    num.hidden = true;
    num.textContent = '';
    for (const line of lines) {
      line.removeAttribute('data-done');
      line.removeAttribute('data-now');
    }
    return;
  }
  const part = Math.min(1, Math.max(0, share));
  cover.removeAttribute('data-walk');
  // Written only when it changes: role=status speaks every change.
  const word = `${Math.floor(part * 100)}%`;
  if (num.textContent !== word) num.textContent = word;
  if (num.hidden) num.hidden = false;
  const done = Math.floor(part * COVER_LINES);
  lines.forEach((line, i) => {
    line.toggleAttribute('data-done', i < done);
    line.toggleAttribute('data-now', i === done);
  });
}

function coverLog(message) {
  if (message && message.status === 'recognizing text' && typeof message.progress === 'number' && Number.isFinite(message.progress)) {
    coverNumber(message.progress);
  }
}

// The way out: the read ends, the cover comes down, nothing opens.
$('cover-out').addEventListener('click', () => {
  if (coverRead) coverRead.abort();
});
// Escape on the cover is the same way out.
$('cover').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && coverRead) coverRead.abort();
});

// Reads the image under the cover. Gives the text, '' when the read fails,
// or null when it was cancelled. A result after cancel is dropped.
async function readUnderCover(image) {
  const control = new AbortController();
  coverRead = control;
  coverUp();
  const stopped = new Promise((resolve) => {
    control.signal.addEventListener('abort', () => resolve(null), { once: true });
  });
  try {
    const read = Promise.resolve()
      // A log counts only while its own read is the live one.
      .then(() => readImageText(image, { progress: (m) => { if (coverRead === control) coverLog(m); }, signal: control.signal }))
      .catch(() => '');
    const text = await Promise.race([read, stopped]);
    return control.signal.aborted ? null : text;
  } finally {
    coverRead = null;
    coverDown();
  }
}

// read: gives the clipboard's text, or an image (a Blob) to read on the phone.
// opener: the button that started it; focus goes back there on cancel.
async function takeTicket(read, opener) {
  if (ticketBusy) return;
  // The read comes first, while the tap still counts (iOS).
  let text = '';
  let parsed = {};
  let cancelled = false;
  setTicketBusy(true);
  try {
    try {
      text = await read();
    } catch {
      text = '';
    }
    if (text instanceof Blob) {
      text = await readUnderCover(text);
      if (text === null) {
        cancelled = true;
        return;
      }
    }
    try {
      parsed = parseSms(typeof text === 'string' ? text : '') || {};
    } catch {
      parsed = {};
    }
    text = '';
    // Part of a ticket with a pnr already stored (a boarding change, say):
    // the stored trip fills what the sms lacks, and add updates that trip.
    if (!wholeTicket(parsed) && parsed.pnr && currentView === 'trips' && !ticketOpen()) {
      const known = await storedByPnr(parsed.pnr);
      if (known) parsed = withStored(parsed, known);
    }
  } finally {
    setTicketBusy(false);
    if (cancelled) focusBack(opener);
  }
  // The view was left, or a ticket opened, while the Paste bubble was up: drop it.
  if (currentView !== 'trips' || ticketOpen()) {
    focusBack(opener);
    return;
  }
  try {
    fillTicket(parsed);
    const whole = wholeTicket(parsed);
    openTicket(whole ? 'read' : 'form', !whole);
    $(whole ? 'ticket' : 'ticket-form').focus();
  } catch (err) {
    focusBack(opener);
    throw err;
  }
}

// After a read: focus goes back to the button that started it, or to the
// current tab when that button is gone with its view. Only when focus is lost
// (on the hidden cancel, or on body); a focus the page moved meanwhile stays.
function focusBack(opener) {
  const now = document.activeElement;
  if (now && now !== document.body && !$('cover').contains(now)) return;
  const seen = (node) => node && !node.disabled && node.getClientRects().length > 0;
  const target = seen(opener) ? opener : document.querySelector('#tabs a[aria-current="page"]');
  if (seen(target)) target.focus();
}

$('paste-button').addEventListener('click', () => takeTicket(() => readClipboard(), $('paste-button')));

// photo: a screenshot from Photos, read on the phone like a copied one.
$('photo-button').addEventListener('click', () => {
  if (ticketBusy) return;
  $('photo-input').value = '';
  $('photo-input').click();
});
$('photo-input').addEventListener('change', () => {
  const file = $('photo-input').files[0];
  $('photo-input').value = '';
  if (file) takeTicket(async () => file, $('photo-button'));
});

$('type-button').addEventListener('click', () => {
  fillTicket({});
  openTicket('form', false);
  $('t-train').focus();
});

$('edit-button').addEventListener('click', () => {
  openTicket('form', false);
  $('t-train').focus();
});

$('cancel-button').addEventListener('click', () => {
  closeTicket();
  setDock('trips');
  $('paste-button').focus();
});

// add is the form's submit button (index.html), so the keyboard's go key adds
// too. A tap on add from the read-out submits the hidden form the same way.
$('ticket-form').addEventListener('submit', (event) => {
  event.preventDefault();
  addTrip();
});

// The trip goes to the passport (D-20). Upcoming trips get a watch by
// themselves; past ones are filled with one request later (D-15, D-16).
async function addTrip() {
  if (ticketBusy) return;
  const inputs = readTicket();
  unflag($('ticket-form'));
  putMark('');
  const toForm = () => {
    if ($('ticket-form').hidden) openTicket('form', false);
  };
  const missing = ['train', 'date', 'from', 'to'].filter((key) => !inputs[key]);
  if (missing.length) {
    toForm();
    for (const key of missing) flag(TICKET[key], 'needed');
    return;
  }
  setTicketBusy(true);
  try {
    // Asked while the tap still counts (iOS). A refusal only means no pings.
    let push = null;
    if (inputs.date >= todayIST()) push = await ensurePush().catch(() => 'no push');
    const body = await api('POST', '/api/trips', inputs);
    tripsCache = null;
    // The view was left while this was waiting: the trip is in, nothing opens.
    if (currentView !== 'trips') {
      if (currentView === 'check') renderCheckChips();
      return;
    }
    // The same ticket again: updated when a field changed, else added before.
    const word = !body.existed ? 'new' : body.changed ? 'updated' : 'added before';
    newMark = body.trip?.id ? { id: body.trip.id, word } : null;
    closeTicket();
    setDock('trips');
    putMark(push);
    await renderTrips();
    window.scrollTo(0, 0);
    document.querySelector('a.trip-row.is-new')?.focus();
  } catch (err) {
    if (err.message === 'locked' || currentView !== 'trips') return;
    const code = err.body?.error?.code;
    if (code === 'BAD_STOPS') {
      toForm();
      flag('t-from', 'needed');
      flag('t-to', 'needed');
    } else if (code === 'BAD_TRAIN') {
      toForm();
      flag('t-train', 'invalid');
    } else if (code === 'BAD_DATE') {
      toForm();
      flag('t-date', 'invalid');
    } else if (code === 'BAD_PNR') {
      toForm();
      flag('t-pnr', 'invalid');
    } else putMark(err.body?.error ? markFor(err.body.error, err.status) : 'offline');
  } finally {
    setTicketBusy(false);
  }
}

// ---------- check · one chip per upcoming trip ----------
// A chip fills the train, the start date and the trip's hidden stops and seat,
// so "my stops" and the seat line still work. Typing a train clears it.

const CHECK_HIDDEN = ['from', 'to', 'pnr', 'cls', 'coach', 'berth'];

function clearChip() {
  for (const b of $('trip-chips').querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
  for (const id of CHECK_HIDDEN) $(id).value = '';
}

$('train').addEventListener('input', clearChip);

async function renderCheckChips() {
  let trips = [];
  try {
    // Fresh each time: free, no RailRadar request. A trip may be over or removed.
    ({ trips } = await loadTrips(true));
  } catch {
    trips = [];
  }
  const upcoming = trips.filter((t) => !t.past).sort((a, b) => tripDate(a).localeCompare(tripDate(b)));
  const box = $('trip-chips');
  const pressed = box.querySelector('[aria-pressed="true"]')?.dataset.id;
  // The picked trip is gone: its hidden stops and seat go with it.
  if (pressed && !upcoming.some((t) => t.id === pressed)) clearChip();
  box.replaceChildren();
  for (const t of upcoming) {
    const b = el('button', `${t.train} · ${dayText(tripDate(t)).slice(0, 6)}`);
    b.type = 'button';
    b.dataset.id = t.id;
    b.setAttribute('aria-pressed', t.id === pressed ? 'true' : 'false');
    b.addEventListener('click', () => {
      clearChip();
      $('train').value = t.train || '';
      $('date').value = t.date || '';
      for (const id of CHECK_HIDDEN) $(id).value = t[id] || '';
      b.setAttribute('aria-pressed', 'true');
      hideResult();
      $('message').replaceChildren();
      flag(null);
    });
    box.append(b);
  }
  $('check-trips').hidden = !upcoming.length;
}
