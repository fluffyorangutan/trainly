// Pure checks of the flight list (D-35): shape and order. No network.
// The flights are made up; the field names follow SerpApi's Google Flights answer.
import assert from 'node:assert/strict';
import { rank, shapeOption, shapeSearch, trafficMark } from '../src/flights.js';
import { PREFS } from '../src/flight-prefs.js';
import { SAMPLE } from './flights-sample.mjs';

const prefs = { ...PREFS, gap: null, trafficHours: null };
const list = shapeSearch(SAMPLE, prefs);
const flights = (l) => l.map((o) => o.legs.map((x) => x.flight).join('+'));

// Air India first · Air India Express and Akasa next (nonstop, then price) · others · IndiGo last.
// The one-stop Air India option still beats every other airline; a mixed AI + 6E option sinks to IndiGo's step.
assert.deepEqual(flights(list), ['AI 9001', 'AI 9002+AI 9003', 'QP 9101', 'IX 9201', 'SG 9301', '6E 9401', '6E 9402', 'AI 9004+6E 9403']);

const first = list[0];
assert.equal(first.price, 6400);
assert.equal(first.departs, '2037-03-04T06:10');
assert.equal(first.arrives, '2037-03-04T08:05');
assert.equal(first.stops, 0);
assert.equal(first.legs[0].aircraft, 'Airbus A320neo');
assert.equal(first.legs[0].legroom, '30 in');
assert.equal(first.legs[0].fromTerminal, null, 'terminals are owed, never guessed');
assert.equal(first.oftenLate, false);
assert.equal(list[1].via[0].airport, 'HYD');
assert.equal(list.find((o) => o.legs[0].flight === '6E 9401').oftenLate, true);
assert.equal(JSON.stringify(list).includes('booking_token'), false, 'only named fields pass through');

// No traffic hours set: a landing at home is owed, a landing elsewhere is no.
assert.equal(first.traffic, 'owed');
assert.equal(trafficMark(prefs, { ...first, to: 'BOM' }), 'no');
const hours = { ...prefs, trafficHours: [[8, 11], [17, 21]] };
assert.equal(trafficMark(hours, first), 'yes'); // lands 08:05
assert.equal(trafficMark(hours, { ...first, arrives: '2037-03-04T11:00' }), 'no');
assert.equal(trafficMark(hours, { ...first, arrives: '2037-03-04T20:59' }), 'yes');

// With a gap set, an IndiGo flight that much cheaper than the cheapest flight above it moves up, right after Air India.
// 6E 9401 is 4100; the cheapest above it is SG 9301 at 4900. 6E 9402 is 5000 and stays.
const lifted = rank(list, { ...prefs, gap: 800 });
assert.deepEqual(flights(lifted).slice(0, 4), ['AI 9001', 'AI 9002+AI 9003', '6E 9401', 'QP 9101']);
assert.equal(lifted[2].lifted, true);
assert.equal(lifted.filter((o) => o.lifted).length, 1);
assert.equal(flights(rank(list, { ...prefs, gap: 801 }))[2], 'QP 9101');

// Broken itineraries are dropped, not shown half empty.
assert.equal(shapeOption({ flights: [] }), null);
assert.equal(shapeOption({ flights: [{ flight_number: 'AI 1' }] }), null);
assert.deepEqual(shapeSearch({ error: 'Google Flights hasn\'t returned any results for this query.' }, prefs), []);

console.log('flights: all checks passed');
