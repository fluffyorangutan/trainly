// Train tracker Worker: Cloudflare Access check + cached proxy to the RailRadar live API.
// Static files in ./public are served by the assets binding; only /api/* runs here.

import { fetchUpstream } from './railradar.js';
import { AIRPORT, FURTHEST_DATE_DAYS, searchFlights } from './flights.js';
import { PREFS } from './flight-prefs.js';
import { Trainly, validSubscription } from './watch.js';
import { PNR, STATION, authFor, cleanSeat, validDate } from './trips.js';
// The release stamp, one line (a Text module, see rules in wrangler.jsonc).
import RELEASE from '../VERSION';

export { Trainly };

// How long a second request waits for one already on its way upstream.
const IN_FLIGHT_WAIT_MS = 14000;
// RailRadar refuses dates more than 30 days back, and bills the refusal.
const OLDEST_DATE_DAYS = 31;
// A flight search is slower than a train lookup; a second tap waits this long for the first.
const FLIGHTS_WAIT_MS = 27000;
const encoder = new TextEncoder();

// Second cache layer: lives as long as this isolate does. Backs up the edge
// cache so a quick double refresh never costs two upstream requests.
const memoryCache = new Map();
// Train+date lookups currently on their way upstream, keyed like the cache.
const inFlight = new Map();

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/version') {
        return new Response(RELEASE.trim(), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      if (url.pathname === '/api/session') return await handleSession(request, env);
      if (url.pathname === '/api/live') return await handleLive(request, env, ctx, url);
      if (url.pathname === '/api/flights') return await handleFlights(request, env, ctx, url);
      if (url.pathname.startsWith('/api/trips') || url.pathname.startsWith('/api/push/')) return await handleTrips(request, env, ctx, url);
      if (url.pathname.startsWith('/api/')) {
        return json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, 404);
      }
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(err);
      return json({ error: { code: 'INTERNAL', message: 'Something went wrong in the Worker.' } }, 500);
    }
  },
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

// ---------- Cloudflare Access ----------

// Cloudflare Access stands in front of the whole site. Every request it lets
// through carries a signed token (a JWT) in the Cf-Access-Jwt-Assertion header.
// The Worker checks that token itself, so the API stays shut even if Access is
// switched off or the Worker is reached by another address.
// ACCESS_TEAM_DOMAIN: <team>.cloudflareaccess.com  ·  ACCESS_AUD: the application's AUD tag.

const CERTS_TTL_MS = 60 * 60 * 1000;
let certs = { origin: '', keys: [], at: 0 };

function missingConfig(env) {
  for (const name of ['RAILRADAR_API_KEY', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD']) {
    if (!String(env[name] || '').trim()) return name;
  }
  return null;
}

// Always https, except a local test server (the mock in test/).
function teamOrigin(env) {
  const domain = String(env.ACCESS_TEAM_DOMAIN).trim().replace(/\/+$/, '');
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(domain)) return domain;
  return `https://${domain.replace(/^https?:\/\//, '')}`;
}

function base64urlBytes(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function base64urlJson(text) {
  return JSON.parse(new TextDecoder().decode(base64urlBytes(text)));
}

// The team's signing keys, kept for an hour. A token signed by a key we have
// not seen fetches them again once, so a key rotation does not lock anyone out.
// A forced refresh happens at most once a minute, so made-up key ids cannot
// make every request fetch the keys again.
async function accessKeys(origin, refresh) {
  const fresh = certs.origin === origin && Date.now() - certs.at < (refresh ? 60 * 1000 : CERTS_TTL_MS);
  if (fresh) return certs.keys;
  const res = await fetch(`${origin}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`access certs ${res.status}`);
  const body = await res.json();
  certs = { origin, keys: Array.isArray(body.keys) ? body.keys : [], at: Date.now() };
  return certs.keys;
}

// The checked token's payload, or null. Who it is, is authFor's call (src/trips.js).
async function accessPayload(request, env) {
  if (missingConfig(env)) return null;
  const token = request.headers.get('Cf-Access-Jwt-Assertion') || '';
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header;
  let payload;
  try {
    header = base64urlJson(parts[0]);
    payload = base64urlJson(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

  const origin = teamOrigin(env);
  const now = Date.now() / 1000;
  const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (payload.iss !== origin) return null;
  if (!audience.includes(String(env.ACCESS_AUD).trim())) return null;
  if (typeof payload.exp !== 'number' || payload.exp < now) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > now + 60) return null;

  let jwk;
  try {
    jwk = (await accessKeys(origin, false)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await accessKeys(origin, true)).find((k) => k.kid === header.kid);
  } catch (err) {
    console.error(err);
    return null;
  }
  if (!jwk) return null;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, base64urlBytes(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
    return good ? payload : null;
  } catch {
    return null;
  }
}

// True only for a person.
async function isAuthed(request, env) {
  const payload = await accessPayload(request, env);
  return authFor(payload) === 'person';
}

function notConfigured(missing) {
  return json({ error: { code: 'NOT_CONFIGURED', missing, message: `${missing} is not set on the Worker.` } }, 500);
}

async function handleSession(request, env) {
  const missing = missingConfig(env);
  if (missing) return notConfigured(missing);
  if (!(await isAuthed(request, env))) {
    return json({ ok: false, error: { code: 'ACCESS_REQUIRED', message: 'Sign in through Cloudflare Access.' } }, 401);
  }
  return json({ ok: true });
}

// ---------- live status proxy ----------

async function handleLive(request, env, ctx, url) {
  if (request.method !== 'GET') {
    return json({ error: { code: 'METHOD', message: 'Use GET.' } }, 405);
  }
  const missing = missingConfig(env);
  if (missing) return notConfigured(missing);
  if (!(await isAuthed(request, env))) {
    return json({ error: { code: 'ACCESS_REQUIRED', message: 'Sign in through Cloudflare Access.' } }, 401);
  }

  const train = (url.searchParams.get('train') || '').trim().toUpperCase();
  const date = (url.searchParams.get('date') || '').trim();
  // Same character set the RailRadar docs allow; checked here so a typo never costs a request.
  if (!/^[0-9A-Z][0-9A-Z _/-]{0,19}$/.test(train)) {
    return json({ error: { code: 'BAD_TRAIN', message: 'Enter a train number (usually 5 digits).' } }, 400);
  }
  if (!validDate(date)) {
    return json({ error: { code: 'BAD_DATE', message: 'Enter the journey start date.' } }, 400);
  }

  // RailRadar bills its "more than 30 days ago" refusal, so refuse it here.
  // One day of slack, so this never blocks a date RailRadar would accept.
  const todayIST = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const daysBack = (Date.parse(`${todayIST}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000;
  if (daysBack > OLDEST_DATE_DAYS) {
    return json({ error: { code: 'TOO_OLD', message: 'That date is more than 30 days ago. Check the year and month.' } }, 400);
  }

  // The cache key sits under /api/, which always runs this Worker, so a cached
  // entry can never be served straight to a visitor.
  const cacheKey = `${url.origin}/api/__cache/live/${encodeURIComponent(train)}/${date}`;
  let cached = await readCache(cacheKey);
  if (cached) return respond(cached, true);

  // Another request for the same train and date is already on its way
  // upstream: wait for its answer instead of spending a second request.
  const started = inFlight.get(cacheKey);
  if (started && Date.now() - started < IN_FLIGHT_WAIT_MS) {
    while (inFlight.has(cacheKey) && Date.now() - started < IN_FLIGHT_WAIT_MS) {
      await scheduler.wait(250);
    }
    cached = await readCache(cacheKey);
    if (cached) return respond(cached, true);
  }

  // waitUntil keeps the lookup running even if the phone drops the
  // connection, so a request RailRadar has already counted still fills the cache.
  inFlight.set(cacheKey, Date.now());
  const lookup = (async () => {
    try {
      const entry = await fetchUpstream(env, train, date);
      await writeCache(cacheKey, entry);
      // The trips keep the latest month count, so old-trip fills know when to wait (D-15).
      if (entry.quota) ctx.waitUntil(watcher(env).noteQuota(entry.quota).catch(() => {}));
      return entry;
    } finally {
      inFlight.delete(cacheKey);
    }
  })();
  ctx.waitUntil(lookup.catch(() => {}));
  return respond(await lookup, false);
}

// ---------- flight search (D-35) ----------

// GET /api/flights?from=BLR&to=BOM&date=2027-01-02 · one way, one adult.
// One SerpApi search per route and date, reused for 15 minutes.
async function handleFlights(request, env, ctx, url) {
  if (request.method !== 'GET') {
    return json({ error: { code: 'METHOD', message: 'Use GET.' } }, 405);
  }
  const missing = missingConfig(env);
  if (missing) return notConfigured(missing);
  if (!(await isAuthed(request, env))) {
    return json({ error: { code: 'ACCESS_REQUIRED', message: 'Sign in through Cloudflare Access.' } }, 401);
  }
  // Flights have their own key, so trains keep working without it.
  if (!String(env.SERPAPI_KEY || '').trim()) return notConfigured('SERPAPI_KEY');

  const from = (url.searchParams.get('from') || '').trim().toUpperCase();
  const to = (url.searchParams.get('to') || '').trim().toUpperCase();
  const date = (url.searchParams.get('date') || '').trim();
  // Checked here so a typo never costs a search.
  if (!AIRPORT.test(from) || !AIRPORT.test(to) || from === to) {
    return json({ error: { code: 'BAD_AIRPORT', message: 'Enter two different three-letter airport codes.' } }, 400);
  }
  if (!validDate(date)) {
    return json({ error: { code: 'BAD_DATE', message: 'Enter the flight date.' } }, 400);
  }
  const todayIST = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const daysAhead = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${todayIST}T00:00:00Z`)) / 86400000;
  // One day of slack behind, for airports west of India.
  if (daysAhead < -1 || daysAhead > FURTHEST_DATE_DAYS) {
    return json({ error: { code: 'BAD_DATE', message: 'That date is in the past or too far ahead.' } }, 400);
  }

  const cacheKey = `${url.origin}/api/__cache/flights/${from}/${to}/${date}`;
  let cached = await readCache(cacheKey);
  if (cached) return respond(cached, true);
  const started = inFlight.get(cacheKey);
  if (started && Date.now() - started < FLIGHTS_WAIT_MS) {
    while (inFlight.has(cacheKey) && Date.now() - started < FLIGHTS_WAIT_MS) {
      await scheduler.wait(250);
    }
    cached = await readCache(cacheKey);
    if (cached) return respond(cached, true);
  }
  inFlight.set(cacheKey, Date.now());
  const lookup = (async () => {
    try {
      const entry = await searchFlights(env, PREFS, from, to, date);
      await writeCache(cacheKey, entry);
      return entry;
    } finally {
      inFlight.delete(cacheKey);
    }
  })();
  ctx.waitUntil(lookup.catch(() => {}));
  return respond(await lookup, false);
}

function respond(entry, cached) {
  const ageSeconds = Math.max(0, Math.round((Date.now() - entry.fetchedAt) / 1000));
  return json(
    {
      ...entry.body,
      fetchedAt: new Date(entry.fetchedAt).toISOString(),
      cached,
      ageSeconds,
      // How much longer asking again is answered without a new upstream request.
      freeForSeconds: Math.max(0, entry.ttl - ageSeconds),
      quota: entry.quota,
    },
    entry.status,
    { 'X-Cache': cached ? 'HIT' : 'MISS' },
  );
}

async function readCache(cacheKey) {
  const inMemory = memoryCache.get(cacheKey);
  if (inMemory) {
    if (inMemory.expires > Date.now()) return inMemory.entry;
    memoryCache.delete(cacheKey);
  }
  let entry;
  try {
    const hit = await caches.default.match(cacheKey);
    if (!hit) return null;
    entry = await hit.json();
  } catch {
    return null;
  }
  // The edge cache honours max-age, but check the age ourselves too.
  if (!entry || Date.now() - entry.fetchedAt > entry.ttl * 1000) return null;
  return entry;
}

// entry.ttl is how long the answer may be reused; entry.edge says whether it
// also goes to the edge cache or only lives in this isolate's memory.
async function writeCache(cacheKey, entry) {
  if (!entry.ttl) return;
  for (const [key, value] of memoryCache) {
    if (value.expires <= Date.now()) memoryCache.delete(key);
  }
  memoryCache.set(cacheKey, { expires: entry.fetchedAt + entry.ttl * 1000, entry });
  if (!entry.edge) return;
  try {
    await caches.default.put(
      cacheKey,
      new Response(JSON.stringify(entry), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${entry.ttl}` },
      }),
    );
  } catch (err) {
    console.error('edge cache write failed', err);
  }
}

// ---------- trip watch and push ----------

// One Durable Object holds the push subscriptions and the watched trip (src/watch.js).
function watcher(env) {
  return env.TRAINLY.get(env.TRAINLY.idFromName('main'));
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > 4096) return null;
  try {
    return JSON.parse(text || '{}');
  } catch {
    return null;
  }
}

const ID = /^[a-f0-9]{12}$/;

async function handleTrips(request, env, ctx, url) {
  const missing = missingConfig(env);
  if (missing) return notConfigured(missing);
  if (!(await isAuthed(request, env))) {
    return json({ error: { code: 'ACCESS_REQUIRED', message: 'Sign in through Cloudflare Access.' } }, 401);
  }
  // The Access cookie rides along on a cross-site form post too, so a change
  // must come from this page itself.
  if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) {
    return json({ error: { code: 'BAD_ORIGIN', message: 'Changes must come from the page.' } }, 403);
  }
  const route = `${request.method} ${url.pathname}`;
  const stub = watcher(env);
  const answer = (result) => {
    if (result.error === 'NOT_FOUND') return json({ error: { code: 'NOT_FOUND', message: 'No such trip.' } }, 404);
    if (result.error) return json({ error: { code: result.error, message: result.error } }, 409);
    return json(result);
  };

  if (route === 'GET /api/push/key') return json({ key: await stub.publicKey() });
  if (route === 'POST /api/push/test') return json(await stub.test());
  if (route === 'POST /api/push/subscribe' || route === 'POST /api/push/unsubscribe') {
    const body = await readBody(request);
    if (route.endsWith('unsubscribe')) {
      if (typeof body?.endpoint !== 'string') return json({ error: { code: 'BAD_PUSH', message: 'No endpoint.' } }, 400);
      return json(await stub.unsubscribe(body.endpoint));
    }
    if (!body || !validSubscription(body)) {
      return json({ error: { code: 'BAD_PUSH', message: 'Not a push subscription this Worker accepts.' } }, 400);
    }
    return json(await stub.subscribe(body));
  }

  if (route === 'GET /api/trips') return json(await stub.listTrips());

  if (route === 'POST /api/trips') {
    const body = await readBody(request);
    const text = (key) => String(body?.[key] || '').trim().toUpperCase();
    // pnr, cls, coach, berth, status: trimmed and checked; a bad one is dropped,
    // except a typed pnr that is not 10 digits, which is refused.
    const pnr = String(body?.pnr || '').trim();
    if (pnr && !PNR.test(pnr)) return json({ error: { code: 'BAD_PNR', message: 'Bad pnr.' } }, 400);
    const trip = { train: text('train'), date: String(body?.date || '').trim(), from: text('from'), to: text('to'), ...cleanSeat(body) };
    if (!/^[0-9A-Z][0-9A-Z _/-]{0,19}$/.test(trip.train)) return json({ error: { code: 'BAD_TRAIN', message: 'Bad train.' } }, 400);
    if (!validDate(trip.date) || trip.date < '1950-01-01' || trip.date > '2099-12-31') return json({ error: { code: 'BAD_DATE', message: 'Bad date.' } }, 400);
    if (!STATION.test(trip.from) || !STATION.test(trip.to) || trip.from === trip.to) {
      return json({ error: { code: 'BAD_STOPS', message: 'Boarding and destination are both needed.' } }, 400);
    }
    // A check of this train and date a moment ago is still cached: the trip
    // takes it, and adding costs no RailRadar request.
    const cached = await readCache(`${url.origin}/api/__cache/live/${encodeURIComponent(trip.train)}/${trip.date}`);
    const live = cached?.status === 200 ? cached.body?.data : null;
    return answer(await stub.addTrip(trip, live || null));
  }

  const match = /^\/api\/trips\/([^/]+)(\/watch)?$/.exec(url.pathname);
  if (match && ID.test(match[1])) {
    const id = match[1];
    if (match[2] === '/watch') {
      if (request.method === 'POST') return answer(await stub.setWatch(id, true));
      if (request.method === 'DELETE') return answer(await stub.setWatch(id, false));
    } else if (!match[2]) {
      if (request.method === 'GET') return answer(await stub.tripDetail(id));
      if (request.method === 'DELETE') return answer(await stub.removeTrip(id));
    }
  }

  return json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, 404);
}
