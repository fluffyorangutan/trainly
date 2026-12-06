// Railway booking SMS parser. Runs only in the browser; the text never leaves the phone.
//
// Built against real messages in these layouts:
//   IRCTC booking:   PNR:1234567890,TRN:12555,DOJ:05-03-30,3A,GKP-BE,DP:17:20,Boarding at GKP only,
//                    NAME,B1 1,   (or NAME+1,E1 2,E1 1,   or NAME,RLWL 10,)
//   IR-CRIS chart:   PNR-1234567890 / Trn:22435 / Dt:08-03-30 / Frm AGC to SPN / Cls:CC / P1-C1,1
//   Delay alert:     PNR:1234567890,Trn: 13151 is running late by ...
//   Boarding change: Boarding Station for PNR 1234567890 has been changed ... PATNA JN - PNBE.
//   IRCTC screen:    the booked-ticket card, read off a screenshot (public/ocr.js) or Live Text:
//                    GAYA HW AC EXP (12369) PNR: 1234567890
//                    03:15 | (ANVT) - 05h 50m - 09:05 | (HW)   (the dashes are long ones)
//                    Thu, 15 Apr Fri, 16 Apr
//                    STATUS: BOOKED Boarding Station: Anand Vihar Trm (ANVT)
//                    1 Adult | 0 Child | AC 3 Tier (3A) | General
//                    Passenger Information ... Booking Status Current CNF Status CNF
//                    The card has no year: it is the year that gives the printed weekday,
//                    nearest to today (parseSms's second argument, YYYY-MM-DD; IST today if left out).
//
// parseSms(text) returns any of { pnr, train, date (YYYY-MM-DD), dep (HH:MM), cls, from, to,
// coach, berth, status } and leaves out whatever it cannot find. status keeps its
// number ("CNF", "RAC 12", "RLWL 1"); a waiting-list or RAC place is a status, never a berth.
// Every field is looked for on its own, so an unfamiliar layout still fills what it can.
'use strict';

const SMS_CLASSES = ['1A', '2A', '3A', '3E', 'SL', 'CC', 'EC', '2S', 'FC', 'EA', 'EV', 'VS', 'VC'];
const SMS_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
// Waiting-list and RAC markers that take the place of a coach and berth: a status.
const SMS_QUEUE = /^((?:GN|RL|RQ|PQ|TQ|RS|CK|RL|LD|DP|SS)?WL|RAC|CNF)\s*[-/ ]?\s*(\d{0,4})$/;
const SMS_SEAT = /^([A-Z]{1,3}\d{1,2})\s*[-/ ]\s*(\d{1,3})$/;

function smsDate(day, month, year) {
  const d = Number(day);
  let m = Number(month);
  if (Number.isNaN(m)) m = SMS_MONTHS.indexOf(String(month).slice(0, 3).toUpperCase()) + 1;
  let y = Number(String(year).replace(/\s/g, ''));
  if (y < 100) y += 2000;
  if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12 && y >= 2000 && y <= 2099)) return null;
  // 29 Feb in a common year, 31 Feb, 31 Apr: no such day.
  if (new Date(Date.UTC(y, m - 1, d)).getUTCDate() !== d) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return `${y}-${pad(m)}-${pad(d)}`;
}

function smsSeats(text) {
  const seats = [];
  const queue = [];
  const add = (coach, berth) => {
    const c = coach.toUpperCase();
    const q = `${c} ${berth}`.match(SMS_QUEUE);
    if (q) queue.push(q[2] ? `${q[1]} ${q[2]}` : q[1]);
    else seats.push({ coach: c, berth: String(berth) });
  };

  // IR-CRIS layout: "P1-C4,26" (one line per passenger).
  for (const m of text.matchAll(/\bP\d{1,2}\s*-\s*([A-Z]{1,4}\d{0,2})\s*,\s*(\d{1,4})/gi)) add(m[1], m[2]);

  // IRCTC layout: comma-separated pieces such as "B5 23" or "RLWL 40".
  if (!seats.length && !queue.length) {
    for (const piece of text.split(/[,\n]/)) {
      const part = piece.trim().toUpperCase();
      const seat = part.match(SMS_SEAT);
      const wait = part.match(SMS_QUEUE);
      if (wait && (wait[2] || wait[1] !== 'CNF')) queue.push(wait[2] ? `${wait[1]} ${wait[2]}` : wait[1]);
      else if (seat && !SMS_CLASSES.includes(part)) seats.push({ coach: seat[1], berth: seat[2] });
    }
  }

  if (seats.length) {
    // A place read beside the seats (one passenger on RAC or waiting) is still the status.
    const place = queue.length ? { queue: queue[0] } : {};
    const coaches = [...new Set(seats.map((s) => s.coach))];
    if (coaches.length === 1) {
      return { coach: coaches[0], berth: seats.map((s) => s.berth).join(', '), ...place };
    }
    return { coach: coaches.join('/'), berth: seats.map((s) => `${s.coach}-${s.berth}`).join(', '), ...place };
  }
  // No seat yet: coach and berth stay empty, the place goes to the status.
  if (queue.length) return { queue: queue[0] };
  return {};
}

const SMS_DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function smsToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

// "Thu, 15 Apr" with no year. A trip is booked at most a few months ahead, and
// a card is mostly read near its trip: the printed weekday picks the year only
// within SCREEN_NEAR_DAYS of today. A weekday read wrong, or none, gives the nearest.
const SCREEN_NEAR_DAYS = 200;

function screenDate(weekday, day, month, today) {
  const [ty] = today.split('-').map(Number);
  const base = Date.parse(`${today}T00:00:00Z`);
  const want = weekday ? SMS_DAYS.indexOf(String(weekday).slice(0, 3).toUpperCase()) : -1;
  const years = [ty - 1, ty, ty + 1]
    .map((y) => smsDate(day, month, y))
    .filter(Boolean)
    .map((iso) => ({ iso, gap: Math.abs(Date.parse(`${iso}T00:00:00Z`) - base) / 86400000, weekday: new Date(`${iso}T00:00:00Z`).getUTCDay() }))
    .sort((a, b) => a.gap - b.gap);
  const match = years.find((y) => y.weekday === want && y.gap <= SCREEN_NEAR_DAYS);
  return (match || years[0] || {}).iso || null;
}

// The IRCTC booked-ticket card (see the top of this file). Only what the card
// shows; parseSms lets the sms layouts win where both find a field.
function parseScreen(text, today) {
  const out = {};
  const train = text.match(/\((\d{5})\)/);
  if (train) out.train = train[1];

  // The first "15 Apr" is the start; the weekday before it, if read, picks the year.
  const date = text.match(/(?:\b([A-Za-z]{3})[a-z]*\.?,?\s*)?\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:,?\s+(\d{4}))?(?![a-z])/i);
  if (date) {
    const weekday = date[1] && SMS_DAYS.includes(date[1].toUpperCase()) ? date[1] : null;
    const iso = date[4] ? smsDate(date[2], date[3], date[4]) : screenDate(weekday, date[2], date[3], today);
    if (iso) out.date = iso;
  }

  // "03:15 | (ANVT)" then "09:15 | (HW)": a separator OCR may read as | I l 1 or !.
  const ends = [...text.matchAll(/(?<!\d)(\d{1,2}):(\d{2})\d?\s*[|Il1!]?\s*\(([A-Z]{2,5})\)/g)];
  if (ends.length >= 2) {
    out.from = ends[0][3];
    out.to = ends[1][3];
    if (Number(ends[0][1]) < 24 && Number(ends[0][2]) < 60) out.dep = `${ends[0][1].padStart(2, '0')}:${ends[0][2]}`;
  }
  const boarding = text.match(/\bBoarding Station\s*:?[^(\n]*\(([A-Z]{2,5})\)/i);
  if (boarding) out.from = boarding[1].toUpperCase();

  const cls = text.match(new RegExp(`\\((${SMS_CLASSES.join('|')})\\)`));
  if (cls) out.cls = cls[1];

  // Status: the last place under the passengers is the current one. Forms:
  // CNF · CNF/B1/23 · CNF/B1/23/LOWER · RAC/12 · RAC 12 · RAC/S5/40 · RLWL/7 · RLWL 7 · CAN.
  const people = text.split(/Passenger Information/i)[1] || '';
  let last = null;
  for (const m of people.matchAll(/\b(CNF|RAC|CAN|(?:GN|RL|RQ|PQ|TQ|RS|CK|LD|DP|SS)?WL)\b((?:\s*\/\s*[A-Z0-9]+)*)(?:\s+(\d{1,4})(?![\d/]))?/g)) last = m;
  if (last) {
    const word = last[1];
    const parts = last[2].split('/').map((p) => p.trim()).filter(Boolean);
    const seat = parts.length >= 2 && /^[A-Z]{1,3}\d{1,2}$/.test(parts[0]) && /^\d{1,3}$/.test(parts[1]);
    const place = parts.length === 1 && /^\d{1,4}$/.test(parts[0]) ? parts[0] : last[3];
    if (seat && (word === 'CNF' || word === 'RAC')) {
      out.status = word;
      out.coach = parts[0];
      out.berth = parts[1];
    } else if (word !== 'CNF' && word !== 'CAN' && place) out.status = `${word} ${place}`;
    else out.status = word;
  }
  return out;
}

function parseSms(input, today) {
  const out = {};
  if (typeof input !== 'string') return out;
  const text = input.replace(/\r/g, '').replace(/[   ]/g, ' ').replace(/[‐-―]/g, '-');
  if (!text.trim()) return out;
  // The booked-ticket card: its own reader, with the pnr found below.
  // A card has the passengers' head, or its two "03:15 | (ANVT)" ends; an sms has neither.
  if (/Passenger Information/i.test(text) || (text.match(/\d{1,2}:\d{2}\d?\s*[|Il1!]?\s*\([A-Z]{2,5}\)/g) || []).length >= 2) {
    const pnr = text.match(/\bPNR\s*(?:NO\.?|NUMBER)?\s*[:\-]?\s*(\d{10})\b/i);
    if (pnr) out.pnr = pnr[1];
    return Object.assign(out, parseScreen(text, today || smsToday()));
  }

  const pnr = text.match(/\bPNR\s*(?:NO\.?|NUMBER)?\s*[:\-]?\s*(\d{10})\b/i) || text.match(/(?<!\d)(\d{10})(?!\d)/);
  if (pnr) out.pnr = pnr[1];

  const train = text.match(/\bTR(?:AI)?N\s*(?:NO\.?|NUMBER)?\s*[:\-]?\s*(\d{4,5})\b/i);
  if (train) out.train = train[1];

  const date =
    text.match(/\b(?:DOJ|Dt|Date)\s*[:\-]?\s*(\d{1,2})\s*[-/.]\s*(\d{1,2}|[A-Za-z]{3,9})\s*[-/.]\s*(\d{4}|\d\s?\d)(?!\d)/i) ||
    text.match(/\bBoarding Date\s*[:\-]?\s*(\d{1,2})\s*[-/. ]\s*(\d{1,2}|[A-Za-z]{3,9})\s*[-/. ]\s*(\d{4}|\d{2})(?!\d)/i);
  if (date) {
    const iso = smsDate(date[1], date[2], date[3]);
    if (iso) out.date = iso;
  }

  const cls =
    text.match(/\bCl(?:as)?s\s*[:\-]\s*([A-Z0-9]{2})\b/i) ||
    text.match(new RegExp(`(?:^|,)\\s*(${SMS_CLASSES.join('|')})\\s*(?=,)`, 'im'));
  if (cls) out.cls = cls[1].toUpperCase();

  const pair =
    text.match(/\bFr(?:o)?m\s*:?\s*([A-Z]{2,5})\s+to\s*:?\s*([A-Z]{2,5})\b/i) ||
    text.match(/(?:^|,)\s*([A-Z]{2,5})\s*-\s*([A-Z]{2,5})\s*(?=,)/m);
  if (pair) {
    out.from = pair[1].toUpperCase();
    out.to = pair[2].toUpperCase();
  }
  // The boarding point wins over the ticket's "from" station when they differ.
  const boarding =
    text.match(/\bBoarding\s+(?:allowed\s+from|at|from)\s+([A-Z]{2,5})\s+only\b/i) ||
    text.match(/\bnew Boarding Station\b[^.]*?-\s*([A-Z]{2,5})\b/i);
  if (boarding) out.from = boarding[1].toUpperCase();

  // Departure time: "DP:00:35" (IRCTC) or "Dep.Time-16:20" (IR-CRIS).
  const dep = text.match(/\bDP\s*:\s*(\d{1,2})\s*:\s*(\d{2})(?!\d)/i) || text.match(/\bDep\.?\s*Time\s*[-:]?\s*(\d{1,2})\s*:\s*(\d{2})(?!\d)/i);
  if (dep && Number(dep[1]) < 24 && Number(dep[2]) < 60) out.dep = `${dep[1].padStart(2, '0')}:${dep[2]}`;

  // Only look for seats in the part after the header, so "DP:17:20" and the
  // fare never look like a berth.
  const body = text.replace(/\bFare\b[\s\S]*$/i, '');
  const { queue, ...seat } = smsSeats(body);
  Object.assign(out, seat);

  // Booking status with its number: the first CNF, RAC or waiting-list place
  // ("CNF", "RLWL 40", "P1-RAC,12" is "RAC 12").
  if (queue) out.status = queue;
  else {
    for (const piece of body.split(/[,\n]/)) {
      const part = piece.trim().toUpperCase().replace(/^P\d{1,2}\s*-\s*/, '');
      const word = part.match(SMS_QUEUE);
      if (word) {
        out.status = word[2] ? `${word[1]} ${word[2]}` : word[1];
        break;
      }
    }
  }
  return out;
}
