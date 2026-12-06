// End-to-end check of the Worker against the mock upstream.
// Terminal 1: node test/mock-upstream.mjs
// Terminal 2: npx wrangler dev --port 8787   (with the .dev.vars from the README)
// Terminal 3: npm test
import assert from 'node:assert/strict';

const APP = process.env.APP_URL || 'http://127.0.0.1:8787';
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:8799';
const KEY = 'test-key-do-not-leak';
const hits = async () => Number(await (await fetch(`${MOCK}/__hits`)).text());
// The mock is also the Access team domain (ACCESS_TEAM_DOMAIN in .dev.vars).
const AUD = 'test-aud';
const { createSign, generateKeyPairSync } = await import('node:crypto');
const accessKey = await (await fetch(`${MOCK}/__access-key`)).text();
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const KID = (await (await fetch(`${MOCK}/cdn-cgi/access/certs`)).json()).keys[0].kid;
const jwt = (claims = {}, { key = accessKey, kid = KID, alg = 'RS256' } = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg, kid, typ: 'JWT' })}.${b64({ iss: MOCK, aud: [AUD], iat: now, nbf: now, exp: now + 600, email: 't@example.test', ...claims })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(key).toString('base64url')}`;
};
const asUser = (token) => ({ 'Cf-Access-Jwt-Assertion': token });
let auth = asUser(jwt());
// A random future date per run, so reruns never meet the previous run's cached answers.
const DATE = new Date(Date.now() + (1 + Math.floor(Math.random() * 3000)) * 86400000).toISOString().slice(0, 10);
const OLD_DATE = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
const live = async (train, date = DATE, headers = auth) => {
  const res = await fetch(`${APP}/api/live?train=${encodeURIComponent(train)}&date=${date}&authoritative=true`, { headers });
  const text = await res.text();
  assert.ok(!text.includes(KEY), 'API key leaked in a response');
  return { res, body: JSON.parse(text) };
};

// No token, and every kind of bad token: refused, and nothing reaches the upstream.
let before = await hits();
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const bad = {
  none: {},
  junk: asUser('not.a.token'),
  'other key': asUser(jwt({}, { key: stranger })),
  'unknown kid': asUser(jwt({}, { kid: 'nope' })),
  'wrong aud': asUser(jwt({ aud: ['someone-else'] })),
  'wrong iss': asUser(jwt({ iss: 'https://evil.cloudflareaccess.com' })),
  expired: asUser(jwt({ exp: Math.floor(Date.now() / 1000) - 10 })),
  'alg none': asUser(jwt({}, { alg: 'none' }).split('.').slice(0, 2).join('.') + '.'),
  'alg HS256': asUser(jwt({}, { alg: 'HS256' })),
};
for (const [name, headers] of Object.entries(bad)) {
  assert.equal((await live('18101', DATE, headers)).res.status, 401, name);
  const session = await fetch(`${APP}/api/session`, { headers });
  assert.equal(session.status, 401, `session ${name}`);
}
assert.equal(await hits(), before);

// The old passcode routes are gone.
assert.equal((await fetch(`${APP}/api/login`, { method: 'POST' })).status, 404);

// A good token opens the session.
const session = await fetch(`${APP}/api/session`, { headers: auth });
assert.equal(session.status, 200);
assert.equal((await session.json()).ok, true);

// First call hits the upstream, the second within 3 minutes does not.
const first = await live('18101');
assert.equal(first.res.status, 200);
assert.equal(first.body.cached, false);
assert.equal(first.body.data.trainName, 'Muri Express');
assert.equal(first.body.data.secretInternalField, undefined);
assert.equal(first.body.quota.monthRemaining, 100 - (await hits()));
assert.equal(first.body.quota.monthLimit, 100);
assert.equal(first.res.headers.get('cache-control'), 'no-store');
const second = await live('18101');
assert.equal(second.body.cached, true);
assert.equal(second.res.headers.get('x-cache'), 'HIT');
assert.ok(second.body.freeForSeconds > 170 && second.body.freeForSeconds <= 180);
assert.equal(await hits(), before + 1, 'two refreshes must cost one upstream request');

// Two taps landing at the same moment share one upstream request.
before = await hits();
const pair = await Promise.all([live('22222'), live('22222')]);
assert.deepEqual(pair.map((r) => r.res.status), [200, 200]);
assert.equal(await hits(), before + 1, 'simultaneous requests must cost one upstream request');

// Errors that still cost quota are cached too.
before = await hits();
const notRunning = await live('12839');
assert.equal(notRunning.res.status, 422);
assert.deepEqual(notRunning.body.error.candidates, ['2037-11-22', '2037-11-24']);
assert.equal((await live('12839')).body.cached, true);
assert.equal((await live('00000')).res.status, 404);
assert.equal((await live('00000')).body.error.code, 'TRAIN_NOT_FOUND');
assert.equal(await hits(), before + 2);

// Rate limit and outage are reported, and an immediate retry does not spend again.
before = await hits();
const limited = await live('42900');
assert.equal(limited.res.status, 429);
assert.equal(limited.body.error.code, 'RATE_LIMITED');
assert.equal((await live('42900')).body.cached, true);
assert.equal((await live('50000')).body.error.code, 'UPSTREAM_DOWN');
assert.equal((await live('50000')).body.cached, true);
assert.equal(await hits(), before + 2);

// Bad input is rejected before it can cost a request.
before = await hits();
assert.equal((await live('12 919; drop')).res.status, 400);
assert.equal((await live('18101', '2026-13-45')).res.status, 400);
assert.equal((await live('18101', OLD_DATE)).body.error.code, 'TOO_OLD');
assert.equal(await hits(), before);

// Static files never contain the key.
for (const path of ['/', '/app.js', '/sms.js', '/style.css', '/credits.html']) {
  assert.ok(!(await (await fetch(APP + path)).text()).includes(KEY), path);
}

console.log('all checks passed');
