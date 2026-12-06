// RailRadar live status: one upstream request, turned into the answer the page
// and the trip watch both use. Shared by src/worker.js and src/watch.js.

export const CACHE_TTL_SECONDS = 180;
// Failures RailRadar still bills (timeouts, 5xx, per-minute limit) are remembered
// briefly so that tapping again straight away does not spend another request.
export const FAILURE_TTL_SECONDS = 60;
const UPSTREAM_TIMEOUT_MS = 12000;

function headerNumber(headers, name) {
  const raw = headers.get(name);
  if (raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

// Returns { status, body, quota, fetchedAt, ttl, edge }.
// RailRadar counts every request made with a valid key, whatever the status,
// so "not found" and "not running" answers are cached as well.
export async function fetchUpstream(env, train, date) {
  const base = env.RAILRADAR_BASE || 'https://api.railradar.in';
  const upstreamUrl = `${base}/v1/trains/${encodeURIComponent(train)}/live?date=${date}&haltsOnly=true`;
  return request(env, upstreamUrl, train, date, trimLiveData);
}

// The timetable: halts, scheduled times and km, for any date (no date asked).
// Used for passport trips older than RailRadar's 30 live days (D-21). Same quota.
export async function fetchSchedule(env, train) {
  const base = env.RAILRADAR_BASE || 'https://api.railradar.in';
  const upstreamUrl = `${base}/v1/trains/${encodeURIComponent(train)}?haltsOnly=true`;
  return request(env, upstreamUrl, train, '', trimSchedule);
}

async function request(env, upstreamUrl, train, date, trim) {
  const fetchedAt = Date.now();
  const KEEP = { ttl: CACHE_TTL_SECONDS, edge: true };
  const BRIEF = { ttl: FAILURE_TTL_SECONDS, edge: false };
  const NEVER = { ttl: 0, edge: false };

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: { Authorization: `Bearer ${String(env.RAILRADAR_API_KEY).trim()}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return {
      status: 502,
      body: { error: { code: 'UPSTREAM_DOWN', message: 'RailRadar did not respond. Try again in a minute.' } },
      quota: null,
      fetchedAt,
      ...BRIEF,
    };
  }

  const quota = {
    monthRemaining: headerNumber(upstream.headers, 'X-RateLimit-Remaining-Month'),
    monthLimit: headerNumber(upstream.headers, 'X-RateLimit-Limit-Month'),
    minuteRemaining: headerNumber(upstream.headers, 'X-RateLimit-Remaining-Min'),
  };
  let payload = null;
  try {
    payload = await upstream.json();
  } catch {
    // leave payload null; handled per status below
  }
  const upstreamCode = payload?.error?.code || '';
  const upstreamMessage = payload?.error?.message || '';
  const details = payload?.error?.details || {};
  const result = (status, body, keep) => ({ status, body, quota, fetchedAt, ...keep });
  const error = (status, code, message, keep, extra = {}) =>
    result(status, { error: { code, message, ...extra } }, keep);

  if (upstream.ok && payload?.success && payload.data) {
    return result(200, { ok: true, data: trim(payload.data) }, KEEP);
  }
  switch (upstream.status) {
    case 400:
      return error(400, 'BAD_REQUEST', upstreamMessage || 'RailRadar rejected that train number or date.', KEEP);
    case 401:
      return error(502, 'KEY_REJECTED', 'RailRadar rejected the API key. Check the RAILRADAR_API_KEY secret.', NEVER, { upstream: 401 });
    case 403:
      if (upstreamCode === 'HISTORICAL_NOT_INCLUDED') {
        return error(400, 'TOO_OLD', 'That date is more than 30 days ago. Live status is not available.', KEEP);
      }
      return error(502, 'KEY_REJECTED', 'RailRadar says the API key is revoked or inactive.', NEVER, { upstream: 403 });
    case 404:
      if (upstreamCode === 'TRAIN_NOT_FOUND') {
        return error(404, 'TRAIN_NOT_FOUND', `No train with number ${train}. Check the number.`, KEEP);
      }
      return error(404, 'NO_LIVE_DATA', 'No live data for this train on this date.', KEEP);
    case 422: {
      const candidates = Array.isArray(details.candidates)
        ? details.candidates.map((c) => c?.journeyDate).filter((d) => typeof d === 'string').slice(0, 5)
        : [];
      const runDays = Array.isArray(details.runDays) ? details.runDays.filter((d) => typeof d === 'string') : [];
      return error(422, 'TRAIN_NOT_RUNNING', `Train ${train} does not start its journey on ${date}.`, KEEP, {
        candidates,
        runDays,
      });
    }
    case 429:
      if (quota.monthRemaining === 0) {
        return error(429, 'QUOTA_EXHAUSTED', 'Monthly RailRadar quota is used up. It resets when the billing period renews.', BRIEF);
      }
      return error(429, 'RATE_LIMITED', 'Too many requests this minute. Wait a minute and try again.', BRIEF);
    default:
      if (upstreamCode === 'DB_SCHEMA_ERROR') {
        return error(502, 'UPSTREAM_BROKEN', 'RailRadar has a fault that retrying will not fix. Try much later.', KEEP);
      }
      return error(502, 'UPSTREAM_DOWN', 'RailRadar is having problems. Try again in a minute.', BRIEF);
  }
}

// Keep only what the page shows.
function trimLiveData(data) {
  const halt = (h) =>
    h && typeof h === 'object'
      ? { stationCode: h.stationCode ?? null, stationName: h.stationName ?? null }
      : null;
  const location = data.currentLocation;
  return {
    trainNumber: data.trainNumber ?? data.train?.number ?? null,
    trainName: data.trainName ?? data.train?.name ?? null,
    startDate: data.startDate ?? null,
    status: data.status ?? null,
    isLive: data.isLive ?? null,
    trackingMode: data.trackingMode ?? null,
    delayMinutes: typeof data.delayMinutes === 'number' ? data.delayMinutes : null,
    lastUpdatedAt: data.lastUpdatedAt ?? null,
    currentLocation:
      location && typeof location === 'object'
        ? {
            stationCode: location.stationCode ?? null,
            stationName: location.stationName ?? null,
            status: location.status ?? null,
          }
        : null,
    previousHalt: halt(data.previousHalt),
    nextHalt: halt(data.nextHalt),
    route: Array.isArray(data.route)
      ? data.route.map((stop) => ({
          stationCode: stop.stationCode ?? null,
          stationName: stop.stationName ?? null,
          status: stop.status ?? null,
          scheduledArrival: stop.scheduledArrival ?? null,
          scheduledDeparture: stop.scheduledDeparture ?? null,
          actualArrival: stop.actualArrival ?? null,
          actualDeparture: stop.actualDeparture ?? null,
          provenance: stop.provenance ?? null,
          platform: stop.platform ?? null,
          // km from the train's first station, for the passport (D-14).
          distance: typeof stop.distance === 'number' ? stop.distance : null,
        }))
      : [],
    exceptions: Array.isArray(data.exceptions)
      ? data.exceptions
          .map((e) => (typeof e === 'string' ? e : e?.message || e?.type || null))
          .filter(Boolean)
          .slice(0, 5)
      : [],
  };
}

// Keep only what a passport trip uses. The field names follow RailRadar's
// schedule docs (29 nov 2026); anything missing becomes null, never a guess.
function trimSchedule(data) {
  const train = data?.train && typeof data.train === 'object' ? data.train : {};
  const route = Array.isArray(data?.route) ? data.route : [];
  return {
    number: train.number ?? data?.trainNumber ?? null,
    name: train.name ?? data?.trainName ?? null,
    route: route
      .filter((stop) => stop && stop.isHalt !== false)
      .map((stop) => ({
        code: stop.station?.code ?? stop.stationCode ?? null,
        name: stop.station?.name ?? stop.stationName ?? null,
        arrival: typeof stop.arrival === 'string' ? stop.arrival : null,
        arrivalDay: typeof stop.arrivalDay === 'number' ? stop.arrivalDay : null,
        departure: typeof stop.departure === 'string' ? stop.departure : null,
        departureDay: typeof stop.departureDay === 'number' ? stop.departureDay : null,
        distance: typeof stop.distance === 'number' ? stop.distance : null,
      })),
  };
}
