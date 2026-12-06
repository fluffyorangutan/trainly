// The trips and their watches: one Durable Object holds the push
// subscriptions, the push key pair and every passport trip (D-14 to D-16).
// Each upcoming trip has its own watch. One alarm runs every due watch and
// fills old trips, and pings the phone when something changes.
// Pings carry data and labels only: no sentences (D-03).

import { DurableObject } from 'cloudflare:workers';
import { fetchUpstream, fetchSchedule } from './railradar.js';
import { FILL_FLOOR, LIVE_DAYS, SEAT_KEYS, cleanSeat, daysBack, firstLook, fromLive, fromSchedule, isPast, keepLive, reslice, runDayBefore, startOfDay } from './trips.js';
import { newVapidKeys, sendPush } from './push.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
// RailRadar requests kept back for checks by hand. At or below this the watch stops.
const QUOTA_RESERVE = 10;
// Failed checks in a row before the watch stops.
const MAX_ERRORS = 5;
// A delay change smaller than this is not worth a ping.
const DELAY_STEP = 5;
const MAX_SUBS = 5;
// Hard ceiling of RailRadar requests for one watch, whatever happens.
const MAX_CALLS = 15;
// Looks after the last checkpoint, waiting for departed or arrived.
const MAX_RETRIES = 3;
// The VAPID contact: put your own domain here (the one in wrangler.jsonc).
const PUSH_SUBJECT = 'https://trainly.example.com';
// Only real browser push services, so a forged subscription cannot make the Worker call anywhere else.
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const IST = 'Asia/Kolkata';

export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    return (
      url.protocol === 'https:' &&
      PUSH_HOSTS.some((re) => re.test(url.hostname)) &&
      typeof sub.keys?.p256dh === 'string' &&
      typeof sub.keys?.auth === 'string' &&
      sub.keys.p256dh.length < 200 &&
      sub.keys.auth.length < 100
    );
  } catch {
    return false;
  }
}

function hhmm(ms) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

function delayText(minutes) {
  if (typeof minutes !== 'number') return 'delay ?';
  if (minutes === 0) return 'on time';
  return `${minutes > 0 ? '+' : '−'}${Math.abs(minutes)} min`;
}

const ms = (iso) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
const code = (s) => String(s?.stationCode || '').toUpperCase();

// When the train is expected to leave the boarding stop and reach the destination.
export function tripTimes(data, from, to) {
  const delay = typeof data.delayMinutes === 'number' ? data.delayMinutes : 0;
  const board = data.route.find((s) => code(s) === from);
  const dest = data.route.find((s) => code(s) === to);
  const boardSched = ms(board?.scheduledDeparture || board?.scheduledArrival);
  const destSched = ms(dest?.scheduledArrival || dest?.scheduledDeparture);
  return {
    board,
    dest,
    destSched,
    boardAt: ms(board?.actualDeparture) ?? (boardSched === null ? null : boardSched + Math.max(0, delay) * MIN),
    destAt: ms(dest?.actualArrival) ?? (destSched === null ? null : destSched + delay * MIN),
  };
}

// Compares a fresh answer with what was last pinged. Returns the ping lines,
// whether the watch is over, and the updated memory. Pure, so it can be tested.
export function diffTrip(watch, data) {
  const last = { ...watch.last };
  const lines = [];
  let done = false;
  const { board, dest, destAt } = tripTimes(data, watch.from, watch.to);
  const first = last.delay === undefined;
  const departed = board?.status === 'departed';
  const delay = data.delayMinutes;

  if (data.status === 'cancelled') return { lines: ['cancelled'], done: true, last };
  for (const [stop, name] of [[board, watch.from], [dest, watch.to]]) {
    if (stop?.status === 'cancelled' || stop?.status === 'diverted') {
      return { lines: [`${name} ${stop.status}`], done: true, last };
    }
  }

  // The first answer always pings, so you know the watch works.
  if (first) {
    lines.push('watching');
    if (data.nextHalt) lines.push(`next ${code(data.nextHalt)}`);
  }
  const moved = typeof delay === 'number' && (typeof last.delay !== 'number' || Math.abs(delay - last.delay) >= DELAY_STEP);
  if (moved && !first && typeof last.delay === 'number') lines.push(`was ${delayText(last.delay)}`);
  if (moved) last.delay = delay;
  else if (first) last.delay = null;

  if (!departed && board?.platform && board.platform !== last.platform) {
    lines.push(`pf ${board.platform} · ${watch.from}`);
    last.platform = board.platform;
  }
  if (departed && !last.departed) {
    const at = ms(board.actualDeparture);
    lines.push(`departed ${watch.from}${at ? ` · ${hhmm(at)}` : ''}`);
    last.departed = true;
  }
  const arrived = dest?.status === 'at-station' || dest?.status === 'departed';
  if (arrived) {
    const at = ms(dest.actualArrival);
    lines.push(`arrived ${watch.to}${at ? ` · ${hhmm(at)}` : ''}`);
    done = true;
  } else if (departed && code(data.nextHalt) === watch.to && !last.near) {
    lines.push(`next ${watch.to}${destAt ? ` · exp ${hhmm(destAt)}` : ''}${dest?.platform ? ` · pf ${dest.platform}` : ''}`);
    last.near = true;
  }
  if (data.status === 'completed' && !done) {
    lines.push('completed');
    done = true;
  }
  return { lines, done, last };
}

// Checkpoints, against the expected times (the delay moves them). Each runs once.
// A normal trip costs about 8 requests: the first check, these 7, and a retry or two.
export const CHECKPOINTS = [
  ['board -24h', 'board', -24 * HOUR],
  ['board -2h', 'board', -2 * HOUR],
  ['board -30m', 'board', -30 * MIN],
  ['board +5m', 'board', 5 * MIN],
  ['dest -2h', 'dest', -2 * HOUR],
  ['dest -30m', 'dest', -30 * MIN],
  ['dest +5m', 'dest', 5 * MIN],
];
// A check now also counts for any checkpoint due within this window.
const COVER = 15 * MIN;
// No checkpoint left but the trip is not over: look again this often.
const RETRY = 20 * MIN;

// Returns { at, done }: when to look next, and the checkpoints this check covered.
export function nextCheck(data, watch, now) {
  const { board, boardAt, destAt } = tripTimes(data, watch.from, watch.to);
  const departed = board?.status === 'departed';
  const done = new Set(watch.done || []);
  let at = null;
  for (const [id, stop, offset] of CHECKPOINTS) {
    if (done.has(id)) continue;
    if (stop === 'board' && departed) {
      done.add(id);
      continue;
    }
    const base = stop === 'board' ? boardAt : destAt;
    if (base === null) continue;
    const due = base + offset;
    if (due <= now + COVER) {
      done.add(id);
      continue;
    }
    if (at === null || due < at) at = due;
  }
  let spent = false;
  // Past every boarding checkpoint but not departed yet (later than expected):
  // look again soon for the departure, not only at the next destination checkpoint.
  const boardLeft = CHECKPOINTS.some(([id, stop]) => stop === 'board' && !done.has(id));
  if (!departed && !boardLeft && boardAt !== null) {
    const wait = Math.max(now + RETRY, boardAt + 5 * MIN);
    if (at === null || wait < at) {
      at = wait;
      spent = true;
    }
  }
  if (at === null) {
    // Every checkpoint is spent: wait for the departure or the arrival to show.
    const base = departed ? destAt : boardAt;
    at = Math.max(now + RETRY, base === null ? 0 : base + 5 * MIN);
    spent = true;
  }
  return { at, done: [...done], spent };
}

// Passport limits.
const MAX_TRIPS = 2000;
// Seconds between two fill requests: RailRadar allows 10 a minute.
const FILL_GAP = 15 * 1000;
// A second watch on the same train and date takes the same answer when due this soon (D-16).
const SHARE = 30 * MIN;
// Requests one old trip may ever spend: 1 normally, 2 when the date moves or
// the live answer is empty and the timetable is asked, never more than 3.
const FILL_MAX = 3;
// After a failed fill every fill waits this long, doubling up to a day.
const FILL_PAUSE = 30 * MIN;
// A stored low count stops a watch before it asks; older than this, one ask refreshes it.
const QUOTA_TRUST = 3 * 24 * HOUR;
const ID = /^[a-f0-9]{12}$/;

// The same trip. When both have a pnr, the pnr decides: same pnr, same trip;
// another pnr, another trip. Otherwise: same train, same destination, on its
// date or the date it was moved from. The boarding station is not part of it:
// a boarding change is the same ticket. (Watches that share one request group
// by train and date in alarm(), not by this.)
export function sameTrip(t, input) {
  if (t.pnr && input.pnr) return t.pnr === input.pnr;
  return t.train === input.train && t.to === input.to && (t.date === input.date || t.moved === input.date);
}

// The stored trip a new ticket is: a pnr match first, then the rule above.
export function findSame(trips, input) {
  return (input.pnr && trips.find((t) => t.pnr === input.pnr)) || trips.find((t) => sameTrip(t, input)) || null;
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newWatch(trip, now) {
  const at = firstLook(trip, now);
  // Until the first answer gives the timetable: four days after the start date.
  return { startedAt: now, firstAt: at, nextAt: at, endAt: startOfDay(trip.date) + 4 * 24 * HOUR, errors: 0, calls: 0, retries: 0, last: {}, done: [], snapshot: null };
}

// Copies what a live or timetable answer says into the trip. Pure.
function apply(trip, part) {
  if (part.name) trip.name = part.name;
  if (!part.ok) return trip;
  for (const key of ['halts', 'path', 'minutes', 'minutesKind', 'delay', 'km', 'boardDate', 'endAt', 'source']) trip[key] = part[key];
  trip.liveDelay = part.liveDelay ?? null;
  return trip;
}

// The watch plan for one trip page: each checkpoint, when it is due, and if it is done.
function plan(trip) {
  const w = trip.watch;
  if (!w) return null;
  const data = w.snapshot?.data;
  const times = data ? tripTimes(data, trip.from, trip.to) : { boardAt: null, destAt: null };
  const done = new Set(w.done || []);
  return [
    { id: 'start', at: w.firstAt, done: w.calls > 0 },
    ...CHECKPOINTS.map(([id, stop, offset]) => {
      const base = stop === 'board' ? times.boardAt : times.destAt;
      return { id, at: base === null ? null : base + offset, done: done.has(id) };
    }),
  ];
}

export function view(trip, now, full = false) {
  const out = {
    id: trip.id,
    train: trip.train,
    name: trip.name || null,
    date: trip.date,
    boardDate: trip.boardDate || null,
    moved: trip.moved || null,
    from: trip.from,
    to: trip.to,
    pnr: trip.pnr || null,
    cls: trip.cls || null,
    coach: trip.coach || null,
    berth: trip.berth || null,
    status: trip.status || null,
    path: trip.path || null,
    km: trip.km ?? null,
    minutes: trip.minutes ?? null,
    minutesKind: trip.minutesKind || null,
    delay: trip.delay ?? null,
    liveDelay: trip.liveDelay ?? null,
    source: trip.source || null,
    past: isPast(trip, now),
    fill: trip.fill?.state || null,
    watch: trip.watch ? { checked: trip.watch.calls > 0, firstAt: new Date(trip.watch.firstAt).toISOString(), nextAt: new Date(trip.watch.nextAt).toISOString() } : null,
  };
  if (full) {
    out.halts = trip.halts || null;
    out.plan = plan(trip)?.map((c) => ({ id: c.id, at: c.at === null ? null : new Date(c.at).toISOString(), done: c.done })) || null;
  }
  return out;
}

export class Trainly extends DurableObject {
  // Made once, on first use. blockConcurrencyWhile stops two first calls from making two pairs.
  async keys() {
    const stored = await this.ctx.storage.get('vapid');
    if (stored) return stored;
    return this.ctx.blockConcurrencyWhile(async () => {
      let keys = await this.ctx.storage.get('vapid');
      if (!keys) {
        keys = await newVapidKeys();
        await this.ctx.storage.put('vapid', keys);
      }
      return keys;
    });
  }

  async publicKey() {
    return (await this.keys()).publicKey;
  }

  async subscribe(sub) {
    const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
    const subs = ((await this.ctx.storage.get('subs')) || []).filter((s) => s.endpoint !== clean.endpoint);
    subs.push(clean);
    await this.ctx.storage.put('subs', subs.slice(-MAX_SUBS));
    return { subscribed: Math.min(subs.length, MAX_SUBS) };
  }

  async unsubscribe(endpoint) {
    const subs = ((await this.ctx.storage.get('subs')) || []).filter((s) => s.endpoint !== endpoint);
    await this.ctx.storage.put('subs', subs);
    return { subscribed: subs.length };
  }

  // Sends to every subscription and drops the ones the push service says are gone.
  async ping(message, urgency = 'high') {
    const subs = (await this.ctx.storage.get('subs')) || [];
    if (!subs.length) return 0;
    const keys = await this.keys();
    const keep = [];
    let sent = 0;
    for (const sub of subs) {
      let status = 0;
      try {
        status = await sendPush(sub, message, keys, PUSH_SUBJECT, { urgency, ttl: 1800 });
      } catch (err) {
        console.error('push failed', err);
      }
      if (status === 404 || status === 410) continue;
      if (status >= 200 && status < 300) sent++;
      keep.push(sub);
    }
    if (keep.length !== subs.length) await this.ctx.storage.put('subs', keep);
    return sent;
  }

  async test() {
    return { sent: await this.ping({ title: 'trainly', body: 'test', tag: 'trainly-test', url: '/' }, 'normal') };
  }

  // ---------- quota ----------

  // The latest month count RailRadar gave, from any request (the page's checks too).
  async noteQuota(quota) {
    if (typeof quota?.monthRemaining !== 'number') return;
    const before = await this.quota();
    await this.ctx.storage.put('quota', { remaining: quota.monthRemaining, limit: quota.monthLimit ?? null, at: Date.now() });
    // A new month: fills that waited on the floor can run again.
    if (before && before.remaining <= FILL_FLOOR && quota.monthRemaining > FILL_FLOOR) await this.schedule();
  }

  // Fills wait for a real count above the floor (D-15): no blind retry, since
  // RailRadar's month starts on the billing day, which trainly does not know.
  fillsLow(q) {
    return Boolean(q && q.remaining <= FILL_FLOOR);
  }

  // The earliest a fill may run: 15 s after the last one, and after any pause.
  async fillHold() {
    const f = (await this.ctx.storage.get('fills')) || {};
    return Math.max((f.last || 0) + FILL_GAP, f.pauseUntil || 0);
  }

  async quota() {
    return (await this.ctx.storage.get('quota')) || null;
  }

  // ---------- trips ----------

  // The single watch of D-08 becomes a trip, once.
  async migrate() {
    if (this.migrated) return;
    const old = await this.ctx.storage.get('watch');
    if (old) {
      const trip = { id: newId(), train: old.train, date: old.date, from: old.from, to: old.to, addedAt: old.startedAt || Date.now(), fill: null };
      trip.watch = { ...old, firstAt: old.startedAt || Date.now(), calls: old.calls || 0, retries: old.retries || 0, done: old.done || [], last: old.last || {} };
      delete trip.watch.train;
      delete trip.watch.date;
      delete trip.watch.from;
      delete trip.watch.to;
      await this.ctx.storage.put(`trip:${trip.id}`, trip);
      await this.ctx.storage.delete('watch');
    }
    this.migrated = true;
  }

  async allTrips() {
    await this.migrate();
    return [...(await this.ctx.storage.list({ prefix: 'trip:' })).values()];
  }

  async getTrip(id) {
    if (!ID.test(id || '')) return null;
    await this.migrate();
    return (await this.ctx.storage.get(`trip:${id}`)) || null;
  }

  async putTrip(trip) {
    await this.ctx.storage.put(`trip:${trip.id}`, trip);
  }

  async listTrips() {
    const now = Date.now();
    const subs = (await this.ctx.storage.get('subs')) || [];
    const trips = (await this.allTrips()).map((t) => view(t, now));
    return { trips, subscribed: subs.length, quota: await this.quota() };
  }

  // The trip page: the trip as read now. No request.
  async tripDetail(id) {
    const trip = await this.getTrip(id);
    if (!trip) return { error: 'NOT_FOUND' };
    return { trip: view(trip, Date.now(), true) };
  }

  // live: a live answer the Worker already had in its cache for this train and
  // date, so adding right after a check costs no request.
  async addTrip(raw, live) {
    // Checked here too: only these keys are kept, each to its rule.
    const input = { train: String(raw.train || ''), date: String(raw.date || ''), from: String(raw.from || ''), to: String(raw.to || ''), ...cleanSeat(raw) };
    const trips = await this.allTrips();
    const same = findSame(trips, input);
    const now = Date.now();
    if (same) return this.updateTrip(same, input, now);
    if (trips.length >= MAX_TRIPS) return { error: 'TOO_MANY' };
    const trip = { id: newId(), ...input, addedAt: now, fill: null };
    if (live) apply(trip, fromLive(live, trip.from, trip.to));
    if (!isPast(trip, now)) {
      trip.watch = newWatch(trip, now);
    } else if (trip.source === 'live' && trip.halts?.[trip.halts.length - 1]?.arrived) {
      trip.fill = { state: 'done', at: now };
    } else {
      trip.fill = { state: 'queued', at: now };
    }
    await this.putTrip(trip);
    await this.schedule();
    return { trip: view(trip, now) };
  }

  // The same ticket again: the seat fields take each new value that is not
  // empty, and from takes the new boarding station. Stored trips are never
  // merged or removed here.
  async updateTrip(trip, input, now) {
    let changed = false;
    // A seat (coach and berth) with no status ends a waiting or RAC place: the
    // old place goes, and the status is owed until a ticket says it.
    if (input.coach && input.berth && !input.status && /^([A-Z]{0,2}WL|RAC)\b/.test(trip.status || '')) {
      trip.status = '';
      changed = true;
    }
    for (const key of SEAT_KEYS) {
      if (input[key] && input[key] !== trip[key]) {
        trip[key] = input[key];
        changed = true;
      }
    }
    // A pnr match can carry another train's stations: never a from equal to the to.
    if (input.from && input.from !== trip.from && input.from !== trip.to) {
      trip.from = input.from;
      changed = true;
      this.reboard(trip, now);
    }
    if (changed) {
      await this.putTrip(trip);
      await this.schedule();
    }
    return { trip: view(trip, now), existed: true, changed };
  }

  // A new boarding station. First the stored halts, then the watch's last
  // answer, both with no request; only when neither has the station, one fill.
  // A watch stays as it is: its first look hangs on the date only, and each
  // later check reads the new station.
  reboard(trip, now) {
    const part = reslice(trip, trip.from);
    if (part) {
      Object.assign(trip, part);
      return;
    }
    const data = trip.watch?.snapshot?.data;
    if (data) {
      const live = fromLive(data, trip.from, trip.to);
      if (live.ok) {
        apply(trip, live);
        return;
      }
    }
    if (trip.watch) {
      // The stops cut from the old station would show until the next check: owed instead.
      if (trip.halts) Object.assign(trip, { halts: null, path: null, km: null, minutes: null, minutesKind: null, boardDate: null });
      return;
    }
    if (trip.fill?.state === 'queued') return;
    // No halts and a fill that already ran: only a fill that found nothing (a
    // station not on the route, or failed) is asked again for the new station.
    if (!trip.halts?.length && !['none', 'failed'].includes(trip.fill?.state)) return;
    // One more request, even when the trip has spent its fills before. A trip
    // the timetable filled asks the timetable again, so the one request can work.
    trip.fillCalls = Math.min(trip.fillCalls || 0, FILL_MAX - 1);
    const end = typeof trip.endAt === 'number' ? trip.endAt + 2 * HOUR : startOfDay(trip.date) + 2 * 24 * HOUR;
    trip.fill = { state: 'queued', at: Math.max(now, end), ...(trip.source === 'schedule' ? { schedule: true } : {}) };
  }

  async removeTrip(id) {
    const trip = await this.getTrip(id);
    if (!trip) return { error: 'NOT_FOUND' };
    await this.ctx.storage.delete(`trip:${id}`);
    await this.schedule();
    return { removed: id };
  }

  async setWatch(id, on) {
    const trip = await this.getTrip(id);
    if (!trip) return { error: 'NOT_FOUND' };
    const now = Date.now();
    if (on && !trip.watch) {
      if (isPast({ ...trip, watch: null }, now)) return { error: 'PAST' };
      trip.watch = newWatch(trip, now);
    } else if (!on && trip.watch) {
      delete trip.watch;
      this.afterWatch(trip, now);
    }
    await this.putTrip(trip);
    await this.schedule();
    return { trip: view(trip, now, true) };
  }

  // A watch is over: an arrival seen fills the trip; else one fill once it has ended.
  afterWatch(trip, now) {
    if (trip.fill?.state === 'done') return;
    if (trip.source === 'live' && trip.halts?.[trip.halts.length - 1]?.arrived) {
      trip.fill = { state: 'done', at: now };
      return;
    }
    const end = typeof trip.endAt === 'number' ? trip.endAt + 2 * HOUR : startOfDay(trip.date) + 2 * 24 * HOUR;
    trip.fill = { state: 'queued', at: Math.max(now, end) };
  }

  // One alarm for everything: the soonest watch check or fill.
  async schedule() {
    const trips = await this.allTrips();
    const now = Date.now();
    const low = this.fillsLow(await this.quota());
    const hold = await this.fillHold();
    let at = null;
    for (const t of trips) {
      if (t.watch) at = at === null ? t.watch.nextAt : Math.min(at, t.watch.nextAt);
      if (t.fill?.state === 'queued' && !low) {
        const due = Math.max(t.fill.at, hold);
        at = at === null ? due : Math.min(at, due);
      }
    }
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(at, now + 1000));
  }

  async alarm() {
    const now = Date.now();
    const trips = await this.allTrips();

    // Watches due now, grouped by train and date: one request serves them all (D-16).
    // A watch on the same train and date due within SHARE rides on that request.
    const dueKeys = new Set(trips.filter((t) => t.watch && t.watch.nextAt <= now + 1000).map((t) => `${t.train}|${t.date}`));
    const groups = new Map();
    for (const t of trips) {
      const key = `${t.train}|${t.date}`;
      if (!t.watch || !dueKeys.has(key) || t.watch.nextAt > now + SHARE) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    for (const group of groups.values()) {
      try {
        await this.checkGroup(group, now);
      } catch (err) {
        console.error('watch group failed', err);
      }
    }

    // Then at most one old-trip fill.
    try {
      await this.fillOne(now);
    } catch (err) {
      console.error('fill failed', err);
    }
    await this.schedule();
  }

  async checkGroup(group, now) {
    const live = [];
    for (const trip of group) {
      const w = trip.watch;
      if (now > w.endAt) await this.endWatch(trip, ['ended']);
      else if ((w.calls || 0) >= MAX_CALLS) await this.endWatch(trip, [`${MAX_CALLS} requests`]);
      else live.push(trip);
    }
    if (!live.length) return;
    // A recent count at or under the reserve stops the watches without asking.
    const q = await this.quota();
    if (q && q.remaining <= QUOTA_RESERVE && now - q.at < QUOTA_TRUST) {
      for (const trip of live) await this.endWatch(trip, [`quota ${q.remaining}`]);
      return;
    }
    // Count the request on every trip before it goes, so a crash cannot loop for
    // free. Read each trip again: it may have been removed or stopped meanwhile.
    const counted = [];
    for (const trip of live) {
      const fresh = await this.still(trip);
      if (!fresh) continue;
      fresh.watch.calls = (fresh.watch.calls || 0) + 1;
      await this.putTrip(fresh);
      counted.push(fresh);
    }
    if (!counted.length) return;
    live.splice(0, live.length, ...counted);
    let entry;
    try {
      entry = await fetchUpstream(this.env, live[0].train, live[0].date);
    } catch (err) {
      console.error('watch check failed', err);
      entry = { status: 500, body: { error: { code: 'ERROR' } }, quota: null };
    }
    await this.noteQuota(entry.quota);
    for (const trip of live) await this.stepWatch(trip, entry, now);
  }

  // The stored trip, if its watch is still the one this check started with.
  async still(trip) {
    const now = await this.ctx.storage.get(`trip:${trip.id}`);
    return now?.watch && now.watch.startedAt === trip.watch.startedAt ? now : null;
  }

  async endWatch(trip, lines) {
    const fresh = await this.still(trip);
    if (!fresh) return;
    if (lines?.length) {
      await this.ping({ title: `${fresh.train} · watch off`, body: lines.join(' · '), tag: `trainly-${fresh.id}`, url: `/#trip/${fresh.id}` });
    }
    delete fresh.watch;
    this.afterWatch(fresh, Date.now());
    await this.putTrip(fresh);
  }

  async later(trip, at) {
    trip.watch.nextAt = at;
    await this.putTrip(trip);
  }

  // One watch, one answer. The same steps as the single watch of D-08.
  async stepWatch(trip, entry, now) {
    const fresh = await this.still(trip);
    if (!fresh) return;
    const watch = { ...fresh.watch, calls: trip.watch.calls };
    trip = { ...fresh, watch };

    const remaining = entry.quota?.monthRemaining;
    const quotaLow = typeof remaining === 'number' && remaining <= QUOTA_RESERVE;
    if (entry.status !== 200) {
      const errCode = entry.body?.error?.code || 'ERROR';
      const word = errCode.toLowerCase().replace(/_/g, ' ');
      if (quotaLow) return this.endWatch(trip, [`quota ${remaining}`]);
      // A ticket date is the boarding day; the train started a day or more before (D-12).
      const earlier = errCode === 'TRAIN_NOT_RUNNING' && !trip.moved ? runDayBefore(trip.date, entry.body.error.runDays) : null;
      if (earlier) {
        trip.moved = trip.date;
        trip.date = earlier;
        watch.endAt = startOfDay(earlier) + 4 * 24 * HOUR;
        return this.later(trip, now + FILL_GAP);
      }
      if (['TRAIN_NOT_FOUND', 'TRAIN_NOT_RUNNING', 'BAD_REQUEST', 'KEY_REJECTED', 'TOO_OLD'].includes(errCode)) return this.endWatch(trip, [word]);
      // No live data before the start date is normal: wait for that day, no error counted.
      const startDay = startOfDay(trip.date);
      if (errCode === 'NO_LIVE_DATA' && now < startDay) return this.later(trip, Math.max(now + 6 * HOUR, startDay));
      watch.errors += 1;
      if (watch.errors >= MAX_ERRORS) return this.endWatch(trip, [word]);
      return this.later(trip, now + (errCode === 'NO_LIVE_DATA' ? 6 * HOUR : 30 * MIN));
    }

    const data = entry.body.data;
    watch.errors = 0;
    watch.snapshot = { ok: true, data, fetchedAt: new Date(entry.fetchedAt).toISOString(), quota: entry.quota };
    apply(trip, fromLive(data, trip.from, trip.to));
    const times = tripTimes(data, trip.from, trip.to);
    // Without both stops and their times there are no checkpoints: stop now, not later.
    if (!times.board || !times.dest || times.destSched === null) return this.endWatch(trip, ['stops ?']);
    // The end only ever moves earlier: a day after the timetable says you arrive.
    watch.endAt = Math.min(watch.endAt, times.destSched + 24 * HOUR);

    const { lines, done, last } = diffTrip({ from: trip.from, to: trip.to, last: watch.last }, data);
    watch.last = last;
    if (quotaLow && !done) lines.push(`watch off · quota ${remaining}`);
    if (lines.length) {
      await this.ping({ title: `${trip.train} · ${delayText(data.delayMinutes)}`, body: lines.join(' · '), tag: `trainly-${trip.id}`, url: `/#trip/${trip.id}` });
    }
    if (!(await this.still(trip))) return;
    if (done || quotaLow) {
      await this.putTrip(trip);
      return this.endWatch(trip, []);
    }
    const next = nextCheck(data, { ...trip, done: watch.done }, now);
    watch.done = next.done;
    if (next.spent) {
      // Every checkpoint is used up: a few more looks for departed or arrived, then stop.
      watch.retries = (watch.retries || 0) + 1;
      if (watch.retries > MAX_RETRIES) {
        await this.putTrip(trip);
        return this.endWatch(trip, ['ended']);
      }
    }
    return this.later(trip, next.at);
  }

  // ---------- fills ----------

  // One queued old trip, one request: live for the last 30 days, else the timetable (D-15, D-21).
  async fillOne(now) {
    if (this.fillsLow(await this.quota())) return;
    if ((await this.fillHold()) > now + 1000) return;
    const queued = (await this.allTrips())
      .filter((t) => t.fill?.state === 'queued' && t.fill.at <= now + 1000)
      .sort((a, b) => a.fill.at - b.fill.at || a.addedAt - b.addedAt);
    const trip = queued[0];
    if (!trip) return;
    // The lifetime cap, checked and counted before the request, so nothing can loop.
    if ((trip.fillCalls || 0) >= FILL_MAX) {
      trip.fill = { state: 'failed', at: now };
      await this.putTrip(trip);
      return;
    }
    const back = daysBack(trip.date, now);
    const useLive = !trip.fill.schedule && back >= 0 && back <= LIVE_DAYS;
    trip.fillCalls = (trip.fillCalls || 0) + 1;
    await this.putTrip(trip);
    const fills = (await this.ctx.storage.get('fills')) || {};
    fills.last = Date.now();
    await this.ctx.storage.put('fills', fills);

    let entry;
    try {
      entry = useLive ? await fetchUpstream(this.env, trip.train, trip.date) : await fetchSchedule(this.env, trip.train);
    } catch (err) {
      console.error('fill request failed', err);
      entry = { status: 500, body: { error: { code: 'ERROR' } }, quota: null };
    }
    await this.noteQuota(entry.quota);

    const fresh = await this.ctx.storage.get(`trip:${trip.id}`);
    if (!fresh || fresh.fill?.state !== 'queued') return;
    const code = entry.body?.error?.code || '';
    let failed = false;

    if (entry.status === 200) {
      let part = useLive ? fromLive(entry.body.data, fresh.from, fresh.to) : fromSchedule(entry.body.data, fresh.date, fresh.from, fresh.to);
      // A trip with live times (a boarding change asked again) keeps them: the
      // timetable adds the halts it lacks, never replaces a recorded delay.
      if (!useLive && part.ok && fresh.source === 'live' && fresh.halts?.length) part = { ...part, ...keepLive(fresh.halts, part.halts) };
      apply(fresh, part);
      fresh.fill = { state: part.ok ? 'done' : 'none', at: now };
    } else if (useLive && code === 'TRAIN_NOT_RUNNING' && !fresh.moved && runDayBefore(fresh.date, entry.body.error.runDays)) {
      // The ticket date is the boarding day; the train started a day or more before (D-12).
      fresh.moved = fresh.date;
      fresh.date = runDayBefore(fresh.date, entry.body.error.runDays);
      fresh.fill = { state: 'queued', at: now };
    } else if (useLive && ['TOO_OLD', 'NO_LIVE_DATA', 'TRAIN_NOT_RUNNING'].includes(code)) {
      // No live answer for that day: the timetable still gives halts, hours and km.
      fresh.fill = { state: 'queued', at: now, schedule: true };
    } else if (['TRAIN_NOT_FOUND', 'BAD_REQUEST', 'KEY_REJECTED', 'TRAIN_NOT_RUNNING', 'NO_LIVE_DATA'].includes(code)) {
      fresh.fill = { state: 'none', at: now };
    } else {
      // RailRadar down, throttled or out of quota: every fill waits, longer each time.
      failed = true;
      fresh.fill.at = now;
    }
    if ((fresh.fillCalls || 0) >= FILL_MAX && fresh.fill.state === 'queued') fresh.fill = { state: 'failed', at: now };
    await this.putTrip(fresh);
    const after = (await this.ctx.storage.get('fills')) || {};
    after.fails = failed ? (after.fails || 0) + 1 : 0;
    after.pauseUntil = failed ? Date.now() + Math.min(24 * HOUR, FILL_PAUSE * 2 ** (after.fails - 1)) : 0;
    await this.ctx.storage.put('fills', after);
  }
}
