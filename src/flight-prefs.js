// Nevil's flight preferences (D-35). The one file he edits; no other file holds them.
// A value that is null is owed: the code then makes no guess.

export const PREFS = {
  // Home airport. A landing here is the one the traffic mark is about.
  home: 'BLR',
  // Airline order, best first, by the two-letter code in the flight number.
  // A row is one step; airlines in the same row are equal.
  // '*' is every airline not named in any row.
  airlines: [['AI'], ['IX', 'QP'], ['*'], ['6E']],
  // An airline in `gapAirlines` moves up to sit right after the first row when
  // it is at least `gap` rupees cheaper than the cheapest flight of the rows above it.
  gapAirlines: ['6E'],
  gap: null, // owed · Nevil's number, in rupees
  // Hours at home when a landing means traffic, as [from, to] in 24h local time,
  // like [[8, 11], [17, 21]]. null shows the traffic mark as owed.
  trafficHours: null, // owed · an automatic source, or Nevil's hours
};
