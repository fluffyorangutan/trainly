// Trips for the passport (D-14 to D-18). Pure helpers: no storage, no network,
// so the Durable Object and the browser tests share them.

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const IST = 'Asia/Kolkata';

// Old-trip fills run only while more than this many requests are left (D-15).
export const FILL_FLOOR = 30;
// RailRadar's live call refuses start dates further back than this.
export const LIVE_DAYS = 30;

const ms = (iso) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
const upper = (s) => String(s || '').trim().toUpperCase();
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function istDate(at) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(new Date(at));
}

export function startOfDay(isoDate) {
  return Date.parse(`${isoDate}T00:00:00+05:30`);
}

// Whole days from the start date to today, both in IST. Negative for a future date.
export function daysBack(isoDate, now) {
  const today = Date.parse(`${istDate(now)}T00:00:00Z`);
  return Math.round((today - Date.parse(`${isoDate}T00:00:00Z`)) / DAY);
}

export function shiftDate(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The closest of the 3 days before isoDate that is a run day, or null (D-11, D-12).
export function runDayBefore(isoDate, runDays) {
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

// The stops from boarding to destination, both kept. Null when either is missing.
function slice(halts, from, to) {
  const a = halts.findIndex((h) => h.code === from);
  if (a < 0) return null;
  const b = halts.findIndex((h, i) => i > a && h.code === to);
  if (b < 0) return null;
  return halts.slice(a, b + 1);
}

// What a trip keeps from its halts: hours, km, arrival delay, and when it ends.
function summarise(halts, source) {
  const board = halts[0];
  const dest = halts[halts.length - 1];
  const startA = ms(board.ad);
  const endA = dest.arrived ? ms(dest.aa) : null;
  const startS = ms(board.sd || board.sa);
  const endS = ms(dest.sa || dest.sd);
  const actual = startA !== null && endA !== null;
  const start = actual ? startA : startS;
  const end = actual ? endA : endS;
  const minutes = start !== null && end !== null && end > start ? Math.round((end - start) / MIN) : null;
  const delay = endA !== null && endS !== null ? Math.round((endA - endS) / MIN) : null;
  const km = num(board.km) !== null && num(dest.km) !== null && dest.km > board.km ? Math.round(dest.km - board.km) : null;
  return {
    halts,
    path: halts.map((h) => h.code),
    minutes,
    minutesKind: minutes === null ? null : actual ? 'actual' : 'scheduled',
    delay,
    km,
    boardDate: start !== null ? istDate(start) : null,
    // When the trip is over: the arrival, else the timetable, plus any delay seen.
    endAt: endA ?? (endS === null ? null : endS + Math.max(0, delay ?? 0) * MIN),
    source,
  };
}

// From a live answer (src/railradar.js trimLiveData).
export function fromLive(data, from, to) {
  const route = Array.isArray(data?.route) ? data.route : [];
  const halts = route.map((s) => ({
    code: upper(s.stationCode),
    name: s.stationName || null,
    sa: s.scheduledArrival || null,
    sd: s.scheduledDeparture || null,
    aa: s.actualArrival || null,
    ad: s.status === 'departed' ? s.actualDeparture || null : null,
    km: num(s.distance),
    // Reached: the train is there or has left, and the time was seen, not forecast.
    arrived: (s.status === 'at-station' || s.status === 'departed') && s.provenance !== 'predicted',
  }));
  const part = slice(halts, from, to);
  if (!part) return { name: data?.trainName || null, ok: false };
  // A delay on the line for a trip still running: keep the live figure.
  const out = { name: data?.trainName || null, ok: true, ...summarise(part, 'live') };
  if (out.delay === null && data?.status === 'running' && typeof data.delayMinutes === 'number') out.liveDelay = data.delayMinutes;
  return out;
}

// The same stored halts from a new boarding station: no request. Null when the
// trip has no halts, or the new station is not one of them before the end.
export function reslice(trip, from) {
  const halts = Array.isArray(trip?.halts) ? trip.halts : null;
  if (!halts) return null;
  const a = halts.findIndex((h) => h.code === from);
  if (a < 0 || a >= halts.length - 1) return null;
  return summarise(halts.slice(a), trip.source || null);
}

// A timetable cut for a trip that holds live halts: each halt both have keeps
// its live times, so the recorded arrival and delay stay. No request.
export function keepLive(stored, halts) {
  const live = new Map((Array.isArray(stored) ? stored : []).map((h) => [h.code, h]));
  return summarise(halts.map((h) => live.get(h.code) || h), 'live');
}

// "HH:MM" on day n (1 = the start date) as an ISO time in IST.
function clock(isoDate, hhmm, day) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  const d = num(day);
  if (!m || d === null || d < 1 || d > 7) return null;
  const at = startOfDay(isoDate) + (d - 1) * DAY + (Number(m[1]) * 60 + Number(m[2])) * MIN;
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

// From a timetable answer (src/railradar.js trimSchedule). Times only: no delay.
export function fromSchedule(data, isoDate, from, to) {
  const route = Array.isArray(data?.route) ? data.route : [];
  const halts = route.map((s) => ({
    code: upper(s.code),
    name: s.name || null,
    sa: clock(isoDate, s.arrival, s.arrivalDay),
    sd: clock(isoDate, s.departure, s.departureDay),
    aa: null,
    ad: null,
    km: num(s.distance),
    arrived: false,
  }));
  const part = slice(halts, from, to);
  if (!part) return { name: data?.name || null, ok: false };
  return { name: data?.name || null, ok: true, ...summarise(part, 'schedule') };
}

// The seat fields a trip keeps, as the ticket gives them. A value that does not
// fit its rule is dropped, never guessed. The PNR is for the owner only: never
// in a URL, a log line, a ping or an error.
export const PNR = /^\d{10}$/;
const SEAT_RULES = {
  pnr: PNR,
  cls: /^[A-Z0-9]{1,4}$/,
  coach: /^[A-Z0-9 -]{1,16}$/,
  berth: /^[A-Z0-9 ,/-]{1,40}$/,
  status: /^[A-Z0-9 /]{1,16}$/,
};
export const SEAT_KEYS = Object.keys(SEAT_RULES);

// { pnr, cls, coach, berth, status }: each trimmed, one space inside, upper case, or ''.
export function cleanSeat(input) {
  const out = {};
  for (const [key, rule] of Object.entries(SEAT_RULES)) {
    const value = String(input?.[key] ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
    out[key] = rule.test(value) ? value : '';
  }
  return out;
}

// A trip is past once it has ended, or two days after its start date when no times are known.
export function isPast(trip, now) {
  if (trip.watch) return false;
  if (typeof trip.endAt === 'number') return now > trip.endAt + 2 * HOUR;
  return now > startOfDay(trip.date) + 2 * DAY;
}

// The first look of an upcoming trip's watch: the day before its start date (D-16).
export function firstLook(trip, now) {
  return Math.max(now + 1000, startOfDay(trip.date) - DAY);
}

// ---------- checks ----------

export const STATION = /^[A-Z0-9]{1,6}$/;

export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// Who a checked Access token is: 'person' or null. Nothing else decides.
// The signature is checked before this, in the Worker.
export function authFor(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (typeof payload.email === 'string' && payload.email !== '') return 'person';
  return null;
}
