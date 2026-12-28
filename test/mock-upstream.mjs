// Stand-in for api.railradar.in, used by test/smoke.mjs. Counts requests so
// the test can prove the Worker's cache spares the real quota.
import http from 'node:http';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SAMPLE } from './flights-sample.mjs';

// Also stands in for the Cloudflare Access team domain: it serves the public
// signing key at /cdn-cgi/access/certs, and hands the private key to the test
// at /__access-key so the test can sign its own Access tokens. A new key id
// each start, so a Worker still holding the last run's keys fetches again.
const access = generateKeyPairSync('rsa', { modulusLength: 2048 });
const accessJwk = { ...access.publicKey.export({ format: 'jwk' }), kid: randomUUID(), alg: 'RS256', use: 'sig' };

let hits = 0;
let flightHits = 0;
let remaining = 100;
const iso = (offsetMin) => {
  const d = new Date(Date.now() + offsetMin * 60000 + 330 * 60000);
  return d.toISOString().slice(0, 19) + '+05:30';
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__hits') return res.end(String(hits));
  if (url.pathname === '/__access-key') return res.end(access.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  if (url.pathname === '/cdn-cgi/access/certs') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ keys: [accessJwk] }));
  }
  // Stand-in for serpapi.com (SERPAPI_BASE in .dev.vars). Counted on its own.
  if (url.pathname === '/__flight-hits') return res.end(String(flightHits));
  if (url.pathname === '/search.json') {
    flightHits++;
    const q = url.searchParams;
    const answer = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (q.get('api_key') !== 'test-flight-key-do-not-leak') return answer(401, { error: 'Invalid API key.' });
    if (q.get('engine') !== 'google_flights' || q.get('type') !== '2' || q.get('currency') !== 'INR') return answer(400, { error: 'bad query' });
    if (q.get('arrival_id') === 'XXX') return answer(200, { error: "Google Flights hasn't returned any results for this query." });
    if (q.get('arrival_id') === 'LIM') return answer(429, { error: 'Your account has run out of searches.' });
    return answer(200, SAMPLE);
  }
  hits++;
  remaining--;
  await new Promise((resolve) => setTimeout(resolve, 300)); // like a real network call
  const send = (status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'X-RateLimit-Limit-Month': '100',
      'X-RateLimit-Remaining-Month': String(remaining),
      'X-RateLimit-Limit-Min': '10',
      'X-RateLimit-Remaining-Min': '9',
    });
    res.end(JSON.stringify(body));
  };
  const fail = (status, code, message, details) => send(status, { success: false, error: { code, message, details } });
  if (req.headers.authorization !== 'Bearer test-key-do-not-leak') return fail(401, 'UNAUTHORIZED', 'Invalid API Key');
  if (url.searchParams.get('authoritative')) return fail(400, 'VALIDATION_ERROR', 'authoritative must never be sent');
  if (url.searchParams.get('haltsOnly') !== 'true') return fail(400, 'VALIDATION_ERROR', 'haltsOnly missing');
  const train = decodeURIComponent(url.pathname.split('/')[3]);
  const date = url.searchParams.get('date');
  if (train === '00000') return fail(404, 'TRAIN_NOT_FOUND', 'Train not found');
  if (train === '42900') return fail(429, 'TOO_MANY_REQUESTS', 'Too many requests');
  if (train === '50000') return fail(500, 'INTERNAL_ERROR', 'boom');
  if (train === '12839') {
    return fail(422, 'TRAIN_NOT_RUNNING', `Train 12839 does not run on ${date}`, {
      runDays: ['mon', 'tue'],
      candidates: [{ journeyDate: '2037-11-22' }, { journeyDate: '2037-11-24' }],
    });
  }
  send(200, {
    success: true,
    data: {
      trainNumber: train, trainName: 'Muri Express', startDate: date, lastUpdatedAt: iso(-4),
      status: 'running', isLive: true, delayMinutes: 14, secretInternalField: 'should be trimmed',
      previousHalt: { stationCode: 'RNC', stationName: 'Ranchi', sequence: 13 },
      nextHalt: { stationCode: 'GMO', stationName: 'Gomoh Jn', sequence: 24 },
      currentLocation: { stationCode: 'MGS', stationName: 'Pt. Deen Dayal Upadhyaya Jn', status: 'at-station' },
      route: [
        { stationCode: 'TATA', stationName: 'Tatanagar Jn', status: 'departed', scheduledDeparture: iso(-120),
          actualDeparture: iso(-112), provenance: 'observed', delayDeparture: 8, platform: '1' },
        { stationCode: 'GMO', stationName: 'Gomoh Jn', status: 'upcoming', scheduledArrival: iso(30), scheduledDeparture: iso(32) },
        { stationCode: 'JAT', stationName: 'Jammu Tawi', status: 'upcoming', scheduledArrival: iso(900),
          actualArrival: iso(920), provenance: 'predicted', platform: '3' },
      ],
      exceptions: [],
    },
    meta: {},
  });
});
server.listen(Number(process.env.PORT || 8799), '127.0.0.1');
