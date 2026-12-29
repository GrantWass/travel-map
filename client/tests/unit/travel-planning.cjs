/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS loader compiles the actual TypeScript modules for node:test. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const libDir = path.join(__dirname, '../../lib');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/lib/')) {
    return resolveFilename.call(this, path.join(libDir, `${request.slice('@/lib/'.length)}.ts`), ...rest);
  }
  return resolveFilename.call(this, request, ...rest);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);

const { linkSiteName, parseBookingLink, describeParsedLink } = require('../../lib/booking-link.ts');
const { layoutPins, pinScale } = require('../../lib/marker-layout.ts');
const { placeDatedTravel, layoutLanes, findConflicts, quietOvernightHours, hourScale, withStart, withEnd, withValidEnd } = require('../../lib/itinerary-layout.ts');

test('links are labelled by site', () => {
  assert.equal(linkSiteName('https://www.google.com/travel/flights?q=x'), 'Google Flights');
  assert.equal(linkSiteName('amtrak.com/tickets'), 'Amtrak');
  assert.equal(linkSiteName('https://www.airbnb.com/rooms/1'), 'Airbnb');
  assert.equal(linkSiteName('https://tickets.example.org/x'), 'tickets.example.org');
  assert.equal(linkSiteName('not a url ::'), 'Website');
});

test('booking links pick the mode and read common query params', () => {
  const train = parseBookingLink('https://www.amtrak.com/tickets?from=NYP&to=WAS&departureDate=2026-09-12');
  assert.equal(train.mode, 'train');
  assert.equal(train.operator, 'Amtrak');
  assert.equal(train.origin_code, 'NYP');
  assert.equal(train.depart_date, '2026-09-12');
  assert.match(describeParsedLink(train), /NYP → WAS · 2026-09-12/);

  const bus = parseBookingLink('https://global.flixbus.com/search?departureCity=Berlin&arrivalCity=Prague&rideDate=20260914');
  assert.equal(bus.mode, 'bus');
  assert.equal(bus.depart_date, '2026-09-14');

  const flight = parseBookingLink('https://www.google.com/travel/flights?q=Flights%20from%20SFO%20to%20NRT%20on%202026-09-12');
  assert.equal(flight.mode, 'flight');
  assert.equal(flight.origin_code, 'SFO');
  assert.equal(flight.depart_date, '2026-09-12');

  assert.equal(parseBookingLink('https://example.com/').mode, undefined);
});

const draft = (key, day, start, end, extra = {}) => ({ key, dayDate: day, endDayDate: day, startTime: start, endTime: end, scheduleType: 'time', sourceType: null, sourceId: null, title: key, ...extra });
let n = 0;
const make = (fields) => ({ key: `new-${++n}`, ...fields });

test('dated travel is placed on its booked days, including the return', () => {
  const source = { sourceType: 'journey', sourceId: 7, title: 'SFO → NRT', defaultDate: '2026-09-12', defaultTime: '11:05', returnDate: '2026-09-20', defaultDurationMinutes: 120 };
  const { drafts, placed } = placeDatedTravel([], [source], make);
  assert.equal(placed.length, 2);
  assert.deepEqual(drafts.map((d) => [d.dayDate, d.startTime, d.endTime]), [['2026-09-12', '11:05', '13:05'], ['2026-09-20', '12:00', '14:00']]);

  // Booking moved a day: the block follows it and keeps its length.
  const moved = placeDatedTravel(drafts, [{ ...source, defaultDate: '2026-09-13' }], make);
  assert.equal(moved.drafts.find((d) => d.startTime === '11:05').dayDate, '2026-09-13');
  // Already in sync: nothing to do.
  assert.equal(placeDatedTravel(drafts, [source], make).placed.length, 0);
  // Undated travel is left for the user to place.
  assert.equal(placeDatedTravel([], [{ ...source, defaultDate: undefined, returnDate: undefined }], make).drafts.length, 0);
});

test('overlapping blocks share the column side by side', () => {
  const lanes = layoutLanes([
    { key: 'a', startMinute: 540, endMinute: 660 },
    { key: 'b', startMinute: 600, endMinute: 720 },
    { key: 'c', startMinute: 690, endMinute: 750 },
    { key: 'd', startMinute: 800, endMinute: 860 },
  ]);
  assert.deepEqual(lanes.get('a'), { lane: 0, lanes: 2 });
  assert.deepEqual(lanes.get('b'), { lane: 1, lanes: 2 });
  assert.deepEqual(lanes.get('c'), { lane: 0, lanes: 2 });
  assert.deepEqual(lanes.get('d'), { lane: 0, lanes: 1 });
});

test('overlapping plans conflict, but two pieces of travel at once do not', () => {
  const travel = (key, id, start, end) => draft(key, '2026-12-16', start, end, { sourceType: 'journey', sourceId: id });
  const items = [travel('AUS-BKK', 1, '08:00', '23:00'), travel('DAD-BKK', 2, '18:00', '21:00')];
  assert.deepEqual(findConflicts(items), []);
  const conflicts = findConflicts([...items, draft('dinner', '2026-12-16', '22:00', '23:00')]);
  assert.deepEqual(conflicts, [{ a: 'AUS-BKK', b: 'dinner', day: '2026-12-16' }]);
});

test('overnight hours fold only where nothing starts or stops', () => {
  const day = '2026-09-12';
  assert.deepEqual(quietOvernightHours([draft('lunch', day, '12:00', '13:00')]), [{ from: 0, to: 6 }]);
  // A train passing through the night leaves it folded; one arriving at 3:00 opens 2-3 AM.
  assert.deepEqual(quietOvernightHours([draft('train', day, '18:40', '07:15')]), [{ from: 0, to: 6 }]);
  assert.deepEqual(quietOvernightHours([draft('bus', day, '22:00', '03:00')]), [{ from: 0, to: 2 }, { from: 3, to: 6 }]);
  assert.deepEqual(quietOvernightHours([draft('bar', day, '21:00', '00:00')]), [{ from: 0, to: 6 }]);
  assert.deepEqual(quietOvernightHours([draft('flight', day, '05:30', '09:00')]), [{ from: 0, to: 5 }]);
});

test('the hour scale squeezes folded hours and maps back exactly', () => {
  const scale = hourScale([{ from: 0, to: 6 }], 40, 28);
  assert.equal(scale.toY(6 * 60), 28);
  assert.equal(scale.toY(7 * 60), 68);
  assert.equal(scale.height, 28 + 18 * 40);
  for (const minute of [0, 90, 360, 555, 1439]) assert.ok(Math.abs(scale.toMinute(scale.toY(minute)) - minute) < 0.001);
});

test('edited times always end after they start', () => {
  const bus = { key: 'a', dayDate: '2027-05-14', sourceType: null, sourceId: null, title: 'Bus', scheduleType: 'time', startTime: '20:00', endTime: '21:00', endDayDate: '2027-05-14' };
  const overnight = withEnd(bus, { endTime: '06:00' });
  assert.equal(overnight.endDayDate, '2027-05-15');
  // Passing through 01:00 while typing 23:00 must not leave it a day longer.
  assert.equal(withEnd(withEnd(bus, { endTime: '01:00' }), { endTime: '23:00' }).endDayDate, '2027-05-14');
  const later = withStart(overnight, { startTime: '22:00' });
  assert.deepEqual([later.endDayDate, later.endTime], ['2027-05-15', '08:00']);
  assert.equal(withStart(overnight, { dayDate: '2027-05-20' }).endDayDate, '2027-05-21');
  const longFerry = { ...bus, endDayDate: '2027-05-16' };
  assert.equal(withEnd(longFerry, { endTime: '09:00' }).endDayDate, '2027-05-16');
  assert.equal(withValidEnd({ ...bus, startTime: '23:30', endTime: '00:30' }).endDayDate, '2027-05-15');
});

test('pins group when zoomed out, and sit side by side at street level', () => {
  const at = (latitude, longitude, extra = {}) => ({ latitude, longitude, size: 32, kind: 'stop', ...extra });
  const hotel = at(41.88, -87.63);
  const bar = at(41.88, -87.63);
  const zoo = at(41.98, -87.83);
  const shape = (pins, zoom) => layoutPins(pins, zoom).map((placed) => placed.type === 'group' ? placed.members.length : 'pin');

  assert.deepEqual(shape([hotel, bar, zoo], 4), [3]);
  assert.deepEqual(shape([hotel, bar, zoo], 11), [2, 'pin']);
  const street = layoutPins([hotel, bar, zoo], 15);
  assert.deepEqual(street.map(({ offset }) => offset), [[-19, 0], [19, 0], [0, 0]]);
  // Until street level nothing is drawn away from where it really is.
  for (let zoom = 2; zoom < 15; zoom += 1) {
    for (const placed of layoutPins([hotel, bar, zoo], zoom)) if (placed.type === 'pin') assert.deepEqual(placed.offset, [0, 0]);
  }
  // The same building geocoded a few metres apart shares a row; every pin is reachable by zooming in.
  assert.notDeepEqual(layoutPins([hotel, at(41.88005, -87.63005)], 15)[0].offset, [0, 0]);
  assert.deepEqual(shape([hotel, at(41.8803, -87.63), at(41.8806, -87.63)], 17), ['pin', 'pin', 'pin']);
  // A cafe 34 m from the hotel and bar would sit on top of their row, so it joins it.
  assert.deepEqual(layoutPins([hotel, bar, at(41.8802, -87.6303)], 17).map(({ offset }) => offset), [[-38, 0], [0, 0], [38, 0]]);
  // Trips and stops never share a count.
  assert.deepEqual(shape([hotel, bar, at(41.88, -87.63, { kind: 'trip' })], 4), [2, 'pin']);

  // A selected pin stays put and counts what it covers.
  const [selected, ...others] = layoutPins([hotel, { ...bar, active: true }, zoo], 4);
  assert.deepEqual([selected.index, selected.covers, others.length], [1, [0, 2], 0]);

  const sizes = [48, 32, 48, 32, 48, 48];
  const row = layoutPins(sizes.map((size) => at(1, 1, { size })), 16);
  row.forEach(({ offset: [ax, ay] }, a) => row.forEach(({ offset: [bx, by] }, b) => {
    if (a === b) return;
    const clear = (sizes[a] + sizes[b]) / 2;
    assert.ok(Math.abs(ax - bx) >= clear || Math.abs(ay - by) >= clear);
  }));
  assert.ok(pinScale(3) < pinScale(8) && pinScale(12) === 1);
});
