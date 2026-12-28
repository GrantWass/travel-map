/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS loader compiles the actual TypeScript modules for node:test. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
// Compile the actual modules without introducing a second test framework.
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);
const { formatAddress } = require('../../lib/utils.ts');
const { unwrapPoints, viewportBounds, nearbyLongitude } = require('../../lib/map-geography.ts');

test('addresses retain every component, script, postal code and significant punctuation', () => {
  for (const address of [
    '10 Downing Street, Westminster, London, SW1A 2AA, United Kingdom',
    '〒100-0001 東京都千代田区千代田1-1, 日本',
    'شارع الشيخ زايد، دبي، الإمارات العربية المتحدة',
    'Museu, Avenida Paulista, 1578, Bela Vista, São Paulo, 01310-200, Brasil',
    '10115, Berlin, Deutschland', '75001, Paris, France', 'Beverly Hills, CA 90210, USA',
  ]) assert.equal(formatAddress(address), address);
  assert.equal(formatAddress('   '), null);
});
test('date-line fits take the short arc and preserve latitudes and point order', () => {
  const points = unwrapPoints([[-17, 179], [-14, -171]], 180);
  assert.deepEqual(points, [[-17, 179], [-14, 189]]);
  assert.deepEqual(unwrapPoints([[48, 2], [52, 13]]), [[48, 2], [52, 13]]);
  assert.deepEqual(unwrapPoints([[35, 139]]), [[35, 139]]);
  assert.equal(nearbyLongitude(-179, 179), 181);
});
test('viewport queries distinguish crossing, wrapped and whole-world views', () => {
  assert.deepEqual(viewportBounds(-20, 20, 170, 190), { minLat: -20, maxLat: 20, minLng: 170, maxLng: -170 });
  assert.deepEqual(viewportBounds(-20, 20, -190, -170), viewportBounds(-20, 20, 170, 190));
  assert.deepEqual(viewportBounds(-95, 95, -240, 240), { minLat: -90, maxLat: 90, minLng: -180, maxLng: 180 });
});
test('place labels read in English and keep a name when no translation exists', () => {
  const { englishAddress, englishPlaceLabel } = require('../../lib/english-place.ts');
  assert.equal(englishPlaceLabel('Jhaban Road, แขวงศรีวิชัย, Chiang Mai, 55520, Thailand'), 'Jhaban Road, Chiang Mai, 55520, Thailand');
  assert.equal(englishPlaceLabel('วัดโพธิ์, Bangkok, Thailand', { name: 'วัดโพธิ์', 'name:en': 'Wat Pho' }), 'Wat Pho, Bangkok, Thailand');
  assert.equal(englishPlaceLabel('ร้านข้าว, 12/3, Bangkok, Thailand', { name: 'ร้านข้าว' }), 'ร้านข้าว, 12/3, Bangkok, Thailand');
  assert.equal(englishPlaceLabel('Rim Ping, ถนน เจริญราษฎร์ Chang Moi, Thailand'), 'Rim Ping, Chang Moi, Thailand');
  assert.equal(englishAddress('ถนนอิศรา Krabi, Krabi, Thailand'), 'Krabi, Krabi, Thailand');
  assert.equal(englishAddress('ถนนอิศรา'), 'ถนนอิศรา');
  assert.equal(englishPlaceLabel('Avenida Paulista, 1578, São Paulo, Brasil'), 'Avenida Paulista, 1578, São Paulo, Brasil');
});
test('search, reverse lookup and university handlers preserve global results', async () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.GOOGLE_PLACES_API_KEY;
  delete process.env.GOOGLE_PLACES_API_KEY;
  const address = 'Museu, Avenida Paulista, 1578, São Paulo, 01310-200, Brasil';
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('hipolabs')) return Response.json([{ name: 'University of Tokyo' }]);
    if (String(url).includes('/reverse?')) return Response.json({ display_name: address });
    return Response.json([{ display_name: address, lat: '-23.56', lon: '-46.65', type: 'museum' }]);
  };
  try {
    const search = require('../../app/api/places/route.ts').GET;
    const response = await search(new Request('http://localhost/api/places?q=Museu&mode=address&near_lat=-17&near_lon=179.9'));
    const data = await response.json();
    assert.ok(JSON.stringify(data).includes(address));
    const reverse = require('../../app/api/places/reverse/route.ts').GET;
    const reversed = await reverse(new Request('http://localhost/api/places/reverse?lat=-23.56&lon=-46.65'));
    assert.equal((await reversed.json()).place.address, address);
    assert.equal((await reverse(new Request('http://localhost/api/places/reverse?lat=Infinity&lon=0'))).status, 400);
    const university = require('../../app/api/universities/route.ts').GET;
    const schools = await university(new Request('http://localhost/api/universities?name=Tokyo'));
    assert.deepEqual((await schools.json()).universities, ['University of Tokyo']);
    assert.ok(urls.every(url => !new URL(url).searchParams.has('country')));
    assert.ok(urls.filter(url => url.includes('nominatim')).every(url => new URL(url).searchParams.get('accept-language') === 'en'));
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = originalKey;
  }
});
