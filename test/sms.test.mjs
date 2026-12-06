// Parser checks. The cases live in test/sms-cases.js; test/sms.html runs the same ones in a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../public/sms.js', import.meta.url), 'utf8');
const parseSms = new Function(`${source}; return parseSms;`)();

const casesSource = readFileSync(new URL('./sms-cases.js', import.meta.url), 'utf8');
const cases = new Function(`${casesSource}; return SMS_CASES;`)();

for (const [name, text, expected, today] of cases) {
  assert.deepEqual(parseSms(text, today), expected, name);
}
console.log(`${cases.length} SMS layouts parsed correctly`);
