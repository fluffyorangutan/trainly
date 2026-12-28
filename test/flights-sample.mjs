// A made-up SerpApi Google Flights answer: sample flight numbers (9xxx), sample
// prices, a far date. Used by test/flights.test.mjs and test/mock-upstream.mjs.
const seg = (flight, airline, from, to, dep, arr, airplane, extra = {}) => ({
  departure_airport: { name: `${from} sample`, id: from, time: `2037-03-04 ${dep}` },
  arrival_airport: { name: `${to} sample`, id: to, time: `2037-03-04 ${arr}` },
  duration: 115, airplane, airline, airline_logo: 'https://example.test/logo.png',
  travel_class: 'Economy', flight_number: flight, legroom: '30 in', extensions: ['Average legroom (30 in)'], ...extra,
});
const one = (price, ...flights) => ({ flights, total_duration: 115 * flights.length, price, type: 'One way',
  carbon_emissions: { this_flight: 95000, typical_for_this_route: 90000, difference_percent: 6 }, booking_token: 'sample-token' });

export const SAMPLE = {
  search_metadata: { status: 'Success' },
  best_flights: [
    one(4100, seg('6E 9401', 'IndiGo', 'BOM', 'BLR', '07:00', '08:50', 'Airbus A321neo', { often_delayed_by_over_30_min: true })),
    one(6400, seg('AI 9001', 'Air India', 'BOM', 'BLR', '06:10', '08:05', 'Airbus A320neo')),
  ],
  other_flights: [
    one(5600, seg('IX 9201', 'Air India Express', 'BOM', 'BLR', '13:00', '14:45', 'Boeing 737MAX 8 Passenger')),
    one(5200, seg('QP 9101', 'Akasa Air', 'BOM', 'BLR', '21:10', '22:55', 'Boeing 737MAX 8 Passenger')),
    { ...one(5900, seg('AI 9002', 'Air India', 'BOM', 'HYD', '09:00', '10:30', 'Airbus A320neo'), seg('AI 9003', 'Air India', 'HYD', 'BLR', '12:00', '13:10', 'Airbus A319')),
      layovers: [{ duration: 90, name: 'HYD sample', id: 'HYD' }] },
    one(4900, seg('SG 9301', 'SpiceJet', 'BOM', 'BLR', '15:00', '16:50', 'Boeing 737')),
    one(5000, seg('6E 9402', 'IndiGo', 'BOM', 'BLR', '18:00', '19:50', 'Airbus A320neo')),
    { ...one(3900, seg('AI 9004', 'Air India', 'BOM', 'GOI', '05:00', '06:10', 'Airbus A320neo'), seg('6E 9403', 'IndiGo', 'GOI', 'BLR', '08:00', '09:10', 'ATR 72')),
      layovers: [{ duration: 110, name: 'GOI sample', id: 'GOI' }] },
    { flights: [{ flight_number: 'AI 9999' }], price: 1 },
  ],
};
