// Flight search (D-35): one SerpApi Google Flights request, turned into the
// short list the page shows, in Nevil's order. The pure parts (shape, rank)
// are tested by test/flights.test.mjs; only searchFlights talks to the network.

export const FLIGHTS_TTL_SECONDS = 900;
const FAILURE_TTL_SECONDS = 60;
const UPSTREAM_TIMEOUT_MS = 25000;
// Google Flights sells about 11 months ahead.
export const FURTHEST_DATE_DAYS = 330;

export const AIRPORT = /^[A-Z]{3}$/;

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const number = (value) => (Number.isFinite(value) ? value : null);
// "2026-12-30 17:35" → "2026-12-30T17:35". Local airport time, no zone given.
const localTime = (value) => {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(text(value));
  return match ? `${match[1]}T${match[2]}` : null;
};
// "AI 2484" → { code: "AI", number: "AI 2484" }
const carrier = (flightNumber) => {
  const match = /^([A-Z0-9]{2})\s*(\d{1,4}[A-Z]?)$/.exec(text(flightNumber).toUpperCase());
  return match ? { code: match[1], number: `${match[1]} ${match[2]}` } : { code: '', number: text(flightNumber, 12) };
};

function leg(raw) {
  const { code, number: flight } = carrier(raw?.flight_number);
  return {
    flight,
    airlineCode: code,
    airline: text(raw?.airline),
    from: text(raw?.departure_airport?.id, 3).toUpperCase(),
    to: text(raw?.arrival_airport?.id, 3).toUpperCase(),
    departs: localTime(raw?.departure_airport?.time),
    arrives: localTime(raw?.arrival_airport?.time),
    minutes: number(raw?.duration),
    aircraft: text(raw?.airplane) || null,
    legroom: text(raw?.legroom, 20) || null,
    cabin: text(raw?.travel_class, 30) || null,
    // Google's own mark. Absent means Google did not say so, not "on time".
    oftenLate: raw?.often_delayed_by_over_30_min === true,
    overnight: raw?.overnight === true,
    // SerpApi gives no terminal. Owed until a second source is picked.
    fromTerminal: null,
    toTerminal: null,
  };
}

// One SerpApi itinerary → one option, or null when it cannot be shown.
export function shapeOption(raw) {
  const legs = Array.isArray(raw?.flights) ? raw.flights.map(leg) : [];
  if (!legs.length || legs.some((l) => !l.flight || !l.departs || !l.arrives)) return null;
  const first = legs[0];
  const last = legs[legs.length - 1];
  return {
    legs,
    airlineCode: first.airlineCode,
    // One airline for the whole way, or null when the legs differ.
    oneAirline: legs.every((l) => l.airlineCode === first.airlineCode),
    from: first.from,
    to: last.to,
    departs: first.departs,
    arrives: last.arrives,
    stops: legs.length - 1,
    via: (Array.isArray(raw?.layovers) ? raw.layovers : [])
      .map((l) => ({ airport: text(l?.id, 3).toUpperCase(), minutes: number(l?.duration) }))
      .slice(0, 4),
    minutes: number(raw?.total_duration),
    price: number(raw?.price),
    oftenLate: legs.some((l) => l.oftenLate),
    co2Grams: number(raw?.carbon_emissions?.this_flight),
  };
}

function step(prefs, code) {
  const rows = prefs.airlines;
  const named = rows.findIndex((row) => row.includes(code));
  return named >= 0 ? named : Math.max(0, rows.findIndex((row) => row.includes('*')));
}

// 'yes' · 'no' · 'owed'. Only a landing at home counts; elsewhere it is 'no'.
export function trafficMark(prefs, option) {
  if (option.to !== prefs.home) return 'no';
  if (!Array.isArray(prefs.trafficHours)) return 'owed';
  const hour = Number(option.arrives.slice(11, 13)) + Number(option.arrives.slice(14, 16)) / 60;
  return prefs.trafficHours.some(([from, to]) => hour >= from && hour < to) ? 'yes' : 'no';
}

// Adds `step` (airline step, 0 is best), `lifted` and `traffic` to each option
// and sorts: airline step · fewer stops · price · earlier departure.
// A mixed-airline option takes the worst step of its legs.
export function rank(options, prefs) {
  const ranked = options.map((option) => ({
    ...option,
    step: Math.max(...option.legs.map((l) => step(prefs, l.airlineCode))),
    lifted: false,
    traffic: trafficMark(prefs, option),
  }));
  if (Number.isFinite(prefs.gap) && prefs.gap > 0) {
    for (const option of ranked) {
      if (!option.oneAirline || !prefs.gapAirlines.includes(option.airlineCode) || option.price === null) continue;
      const above = ranked.filter((o) => o.step < option.step && o.price !== null).map((o) => o.price);
      if (above.length && Math.min(...above) - option.price >= prefs.gap) {
        option.step = 0.5;
        option.lifted = true;
      }
    }
  }
  const price = (o) => (o.price === null ? Infinity : o.price);
  return ranked.sort(
    (a, b) => a.step - b.step || a.stops - b.stops || price(a) - price(b) || a.departs.localeCompare(b.departs),
  );
}

export function shapeSearch(payload, prefs) {
  const raw = [...(Array.isArray(payload?.best_flights) ? payload.best_flights : []),
    ...(Array.isArray(payload?.other_flights) ? payload.other_flights : [])];
  return rank(raw.map(shapeOption).filter(Boolean), prefs).slice(0, 60);
}

// Returns { status, body, quota, fetchedAt, ttl, edge }, the shape src/worker.js caches.
// One call is one SerpApi search, whatever the answer.
export async function searchFlights(env, prefs, from, to, date) {
  const fetchedAt = Date.now();
  const KEEP = { ttl: FLIGHTS_TTL_SECONDS, edge: true };
  const BRIEF = { ttl: FAILURE_TTL_SECONDS, edge: false };
  const NEVER = { ttl: 0, edge: false };
  const result = (status, body, keep) => ({ status, body, quota: null, fetchedAt, ...keep });
  const error = (status, code, message, keep) => result(status, { error: { code, message } }, keep);

  const base = env.SERPAPI_BASE || 'https://serpapi.com';
  const query = new URLSearchParams({
    engine: 'google_flights', type: '2', departure_id: from, arrival_id: to, outbound_date: date,
    currency: 'INR', gl: 'in', hl: 'en', adults: '1', api_key: String(env.SERPAPI_KEY).trim(),
  });
  let upstream;
  let payload = null;
  try {
    upstream = await fetch(`${base}/search.json?${query}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    payload = await upstream.json();
  } catch {
    if (!upstream) return error(502, 'UPSTREAM_DOWN', 'SerpApi did not respond. Try again in a minute.', BRIEF);
  }
  if (upstream.status === 401 || upstream.status === 403) {
    return error(502, 'KEY_REJECTED', 'SerpApi rejected the API key. Check the SERPAPI_KEY secret.', NEVER);
  }
  if (upstream.status === 429) {
    return error(429, 'QUOTA_EXHAUSTED', 'The SerpApi searches for this period are used up, or too many were asked this hour.', BRIEF);
  }
  if (!upstream.ok || !payload) {
    return error(502, 'UPSTREAM_ERROR', 'SerpApi answered with an error.', BRIEF);
  }
  const options = shapeSearch(payload, prefs);
  // SerpApi answers 200 with an `error` text when Google has no flights.
  if (!options.length) return error(404, 'NO_FLIGHTS', 'No flights for that route and date.', KEEP);
  return result(200, { ok: true, data: { from, to, date, currency: 'INR', options } }, KEEP);
}
