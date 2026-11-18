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

const { clearImportedFlightDetails } = require('../../lib/flight-import.ts');

const LINK = 'https://www.google.com/travel/flights?q=Flights%20from%20SFO%20to%20NRT%20on%202026-09-12';

const importedFlight = {
  journey_id: 1,
  mode: 'flight',
  collection_name: null,
  origin_label: 'SFO',
  origin_code: 'SFO',
  destination_label: 'NRT',
  destination_code: 'NRT',
  operator: null,
  service_number: null,
  depart_date: '2026-09-12',
  depart_time: null,
  return_date: null,
  outbound_legs: [],
  return_legs: [],
  price: null,
  price_minor: null,
  currency: null,
  link_url: LINK,
  notes: null,
};

test('removing the link also clears the details the link supplied', () => {
  const patch = clearImportedFlightDetails(importedFlight);
  assert.equal(patch.link_url, null);
  assert.equal(patch.origin_code, null);
  assert.equal(patch.destination_code, null);
  assert.equal(patch.origin_label, null);
  assert.equal(patch.depart_date, null);
});

test('details the user edited are preserved', () => {
  const patch = clearImportedFlightDetails({
    ...importedFlight,
    operator: 'All Nippon Airways',
    destination_code: 'HND',
    destination_label: 'HND',
    depart_date: '2026-10-01',
  });
  assert.equal(patch.link_url, null);
  // untouched by the parser, so it must survive
  assert.equal(patch.operator, undefined);
  // edited away from the parsed value, so it must survive
  assert.equal(patch.destination_code, undefined);
  assert.equal(patch.depart_date, undefined);
  // still matches the link, so it is cleared
  assert.equal(patch.origin_code, null);
});

test('a flight without a link keeps every detail', () => {
  const patch = clearImportedFlightDetails({ ...importedFlight, link_url: null });
  assert.deepEqual(patch, { link_url: null });
});

test('legs are only cleared when they still match the parsed itinerary', () => {
  // A real Google Flights `tfs` payload for SFO→NRT on 2026-09-12, UA0837.
  const linkWithLegs = 'https://www.google.com/travel/flights?tfs=CgNTRk8SCjIwMjYtMDktMTIaA05SVCoCVUEyBDA4Mzc';
  const parsedLeg = { flight_number: 'UA0837', origin_code: 'SFO', destination_code: 'NRT', departure_date: '2026-09-12' };

  const matching = clearImportedFlightDetails({ ...importedFlight, link_url: linkWithLegs, outbound_legs: [parsedLeg] });
  assert.deepEqual(matching.outbound_legs, []);

  const edited = clearImportedFlightDetails({
    ...importedFlight,
    link_url: linkWithLegs,
    outbound_legs: [{ ...parsedLeg, flight_number: 'NH107' }],
  });
  assert.equal(edited.outbound_legs, undefined);
});

const { journeyTitle, journeySummary, sortJourneys, journeyDirectionsUrl, journeyCopyLine } = require('../../lib/journeys.ts');

const drive = {
  ...importedFlight, journey_id: 2, mode: 'drive', link_url: null, origin_code: null, destination_code: null,
  origin_label: 'Hotel', destination_label: 'Museum', depart_date: '2026-09-10', depart_time: '09:30',
  origin_latitude: 41.88, origin_longitude: -87.63, destination_latitude: 41.86, destination_longitude: -87.61,
  duration_seconds: 900, distance_meters: 3218,
};

test('journeys read the same way regardless of mode', () => {
  assert.equal(journeyTitle(importedFlight), 'SFO → NRT');
  assert.equal(journeyTitle(drive), 'Hotel → Museum');
  assert.match(journeySummary(drive), /09:30 · 15 min · 2\.0 mi/);
  assert.match(journeyCopyLine(drive), /^- Drive: Hotel → Museum \(/);
});

test('journeys sort chronologically with undated ones last', () => {
  const undated = { ...drive, journey_id: 3, depart_date: null };
  assert.deepEqual(sortJourneys([undated, importedFlight, drive]).map((j) => j.journey_id), [2, 1, 3]);
});

test('directions links use transit for trains and none for flights', () => {
  assert.match(journeyDirectionsUrl(drive), /travelmode=driving/);
  assert.match(journeyDirectionsUrl({ ...drive, mode: 'train' }), /travelmode=transit/);
  assert.equal(journeyDirectionsUrl(importedFlight), null);
});
