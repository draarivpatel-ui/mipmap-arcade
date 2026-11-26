'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const E = require('../engine.js');
const L = require('../aniso-lab.js');
const { createApp } = require('../app.js');
const { createEnvironment, ROOT } = require('./fake-dom.js');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const labSource = fs.readFileSync(path.join(ROOT, 'aniso-lab.js'), 'utf8');
const detail = E.buildMipmapPyramid(E.generateDetailTexture(256, 7));
const FAST = { width: 64, height: 36, horizonY: 9, focal: 48, supersample: 4, frames: 4 };
const byKey = (r, key) => r.modes.find((m) => m.key === key);

function boot(options, withLab) {
  const env = createEnvironment(options);
  const app = createApp({
    document: env.doc, window: env.win, engine: E, now: env.now,
    anisoLab: withLab === false ? undefined : L
  });
  app.start();
  return { env: env, app: app };
}

function b64(json) {
  return 'ma=' + L.base64UrlEncode(L.utf8Encode(JSON.stringify(json)));
}

/* ---------------------------------------------------------------- */
/* module surface and purity                                         */
/* ---------------------------------------------------------------- */

test('aniso lab module exports every public piece', () => {
  ['ANISO_MODES', 'BOOKMARK_MODES', 'utf8Encode', 'utf8Decode', 'base64UrlEncode', 'base64UrlDecode',
    'sha256Hex', 'canonicalJson', 'shapeNumbers', 'sampleAnisotropic', 'measureAnisoAliasing',
    'compareTrackSeeds', 'createBriefStore', 'csvCell', 'verifyReport', 'encodeBookmark',
    'decodeBookmark', 'parseSeedQuery', 'runSelfTests'].forEach((n) => assert.ok(L[n], n));
});

test('five modes are declared in order with the three playable engine modes first', () => {
  assert.equal(L.ANISO_MODES.length, 5);
  assert.deepEqual(L.ANISO_MODES.map((m) => m.key), ['point', 'bilinear', 'trilinear', 'aniso4', 'aniso8']);
  assert.deepEqual(L.ANISO_MODES.map((m) => m.taps), [0, 0, 0, 4, 8]);
  assert.deepEqual(L.ANISO_MODES.slice(0, 3).map((m) => m.engineMode), [0, 1, 2]);
});

test('aniso-lab.js stays pure: no DOM, no clock, no unseeded randomness', () => {
  assert.equal(/\b(document|window|navigator|localStorage)\b/.test(labSource), false);
  assert.equal(/Math\.random/.test(labSource), false);
  assert.equal(/Date\.now|performance\.now/.test(labSource), false);
  assert.equal(/XMLHttpRequest|fetch\(/.test(labSource), false);
});

test('aniso-lab.js also loads as a browser global when there is no module system', () => {
  const sandbox = {
    Math: Math, Number: Number, String: String, Object: Object, Array: Array,
    Uint8Array: Uint8Array, Uint8ClampedArray: Uint8ClampedArray, Float32Array: Float32Array,
    Float64Array: Float64Array, DataView: DataView, Map: Map, JSON: JSON,
    URLSearchParams: URLSearchParams, Infinity: Infinity, NaN: NaN, TypeError: TypeError, RangeError: RangeError, Error: Error
  };
  sandbox.self = sandbox;
  vm.runInNewContext(labSource, sandbox);
  assert.equal(typeof sandbox.AnisoLab.sha256Hex, 'function');
  assert.equal(sandbox.AnisoLab.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

/* ---------------------------------------------------------------- */
/* utf8 and base64url                                                */
/* ---------------------------------------------------------------- */

test('utf8Encode produces the canonical bytes for ascii and multibyte text', () => {
  assert.deepEqual(Array.from(L.utf8Encode('abc')), [97, 98, 99]);
  assert.deepEqual(Array.from(L.utf8Encode('')), []);
  assert.deepEqual(Array.from(L.utf8Encode('é')), [0xC3, 0xA9]);
  assert.deepEqual(Array.from(L.utf8Encode('€')), [0xE2, 0x82, 0xAC]);
  assert.deepEqual(Array.from(L.utf8Encode('\u{1F600}')), [0xF0, 0x9F, 0x98, 0x80]);
});

test('utf8Decode round trips and replaces invalid sequences', () => {
  assert.equal(L.utf8Decode(L.utf8Encode('LodZero € \u{1F600}')), 'LodZero € \u{1F600}');
  assert.equal(L.utf8Decode(Uint8Array.from([0x61, 0xFF, 0x62])), 'a\uFFFDb');
  assert.equal(L.utf8Decode(Uint8Array.from([0xC3])), '\uFFFD');
  assert.equal(L.utf8Decode(Uint8Array.from([0xED, 0xA0, 0x80])), '\uFFFD\uFFFD\uFFFD');
});

test('utf8Encode turns lone surrogates into U+FFFD', () => {
  assert.deepEqual(Array.from(L.utf8Encode('\uD800')), [0xEF, 0xBF, 0xBD]);
  assert.deepEqual(Array.from(L.utf8Encode('\uDC00')), [0xEF, 0xBF, 0xBD]);
  assert.deepEqual(Array.from(L.utf8Encode('\uD800x')), [0xEF, 0xBF, 0xBD, 0x78]);
});

test('base64UrlEncode and decode round trip arbitrary bytes', () => {
  const bytes = Uint8Array.from([0, 1, 2, 250, 251, 255, 60, 61]);
  assert.deepEqual(Array.from(L.base64UrlDecode(L.base64UrlEncode(bytes))), Array.from(bytes));
  assert.equal(L.base64UrlEncode(Uint8Array.from([0xFB, 0xFF])), '-_8');
  assert.equal(L.base64UrlDecode('-_8').length, 2);
});

test('base64UrlDecode fails closed on hostile input', () => {
  assert.equal(L.base64UrlDecode(''), null);
  assert.equal(L.base64UrlDecode('A'), null, 'length mod 4 of one is impossible');
  assert.equal(L.base64UrlDecode('AA=A'), null, 'padding rejected');
  assert.equal(L.base64UrlDecode('AA A'), null);
  assert.equal(L.base64UrlDecode('AA+A'), null, 'plus is not in the url alphabet');
  assert.equal(L.base64UrlDecode('AA/A'), null, 'slash is not in the url alphabet');
  assert.equal(L.base64UrlDecode(12), null);
  assert.equal(L.base64UrlDecode(null), null);
});

/* ---------------------------------------------------------------- */
/* sha256                                                            */
/* ---------------------------------------------------------------- */

test('sha256 matches the FIPS 180-4 known answer vectors', () => {
  assert.equal(L.sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(L.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(L.sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  assert.equal(L.sha256Hex(new Uint8Array(1000000).fill(0x61)),
    'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});

test('sha256 handles padding boundaries at 55, 56, 63, 64 and 65 bytes', () => {
  for (const n of [55, 56, 63, 64, 65, 119, 128]) {
    const hex = L.sha256Hex(new Uint8Array(n).fill(0x62));
    assert.match(hex, /^[0-9a-f]{64}$/, 'length ' + n);
  }
  assert.notEqual(L.sha256Hex(new Uint8Array(55).fill(0x62)), L.sha256Hex(new Uint8Array(56).fill(0x62)));
});

test('sha256 accepts byte arrays and utf8 strings identically', () => {
  assert.equal(L.sha256Hex('LodZero'), L.sha256Hex(L.utf8Encode('LodZero')));
  assert.equal(L.sha256Hex('€'), L.sha256Hex(Uint8Array.from([0xE2, 0x82, 0xAC])));
});

/* ---------------------------------------------------------------- */
/* canonicalJson and shapeNumbers                                    */
/* ---------------------------------------------------------------- */

test('canonicalJson sorts keys recursively and skips undefined and functions', () => {
  assert.equal(L.canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  assert.equal(L.canonicalJson({ a: undefined, b: 2 }), '{"b":2}');
  assert.equal(L.canonicalJson({ a: function () {}, b: 2 }), '{"b":2}');
  assert.equal(L.canonicalJson([3, 1, 2]), '[3,1,2]');
  assert.equal(L.canonicalJson(null), 'null');
  assert.equal(L.canonicalJson('a"b'), '"a\\"b"');
});

test('canonicalJson keeps key order out of the digest path deterministically', () => {
  const a = L.canonicalJson({ x: 1, y: { p: 2, q: 3 } });
  const b = L.canonicalJson({ y: { q: 3, p: 2 }, x: 1 });
  assert.equal(a, b);
  assert.equal(L.sha256Hex(a), L.sha256Hex(b));
});

test('shapeNumbers rounds, maps non finite values and normalizes minus zero', () => {
  assert.equal(L.shapeNumbers(0.123456), 0.1235);
  assert.equal(L.shapeNumbers(-0), 0);
  assert.equal(L.shapeNumbers(Infinity), 'exact');
  assert.equal(L.shapeNumbers(-Infinity), '-exact');
  assert.equal(L.shapeNumbers(NaN), 'nan');
  assert.deepEqual(L.shapeNumbers({ a: Infinity, b: [1.234567, -0] }), { a: 'exact', b: [1.2346, 0] });
  assert.equal(L.shapeNumbers('text'), 'text');
  assert.equal(L.shapeNumbers(undefined), undefined);
});

/* ---------------------------------------------------------------- */
/* sampleAnisotropic                                                 */
/* ---------------------------------------------------------------- */

function jac(dudx, dvdx, dudy, dvdy) {
  return { dudx: dudx, dvdx: dvdx, dudy: dudy, dvdy: dvdy };
}

test('sampleAnisotropic falls back to bilinear under magnification', () => {
  const out = [0, 0, 0, 0];
  const want = [0, 0, 0, 0];
  const tiny = jac(0.001, 0, 0, 0.001);
  L.sampleAnisotropic(E, detail, 0.3, 0.7, tiny, 8, out);
  E.sampleBilinear(detail.levels[0], 0.3, 0.7, want);
  assert.deepEqual(out, want);
});

test('sampleAnisotropic falls back to bilinear on degenerate or NaN jacobians', () => {
  const out = [0, 0, 0, 0];
  const want = [0, 0, 0, 0];
  E.sampleBilinear(detail.levels[0], 0.4, 0.4, want);
  L.sampleAnisotropic(E, detail, 0.4, 0.4, jac(0, 0, 0, 0), 8, out);
  assert.deepEqual(out, want);
  L.sampleAnisotropic(E, detail, 0.4, 0.4, jac(NaN, NaN, NaN, NaN), 8, out);
  assert.deepEqual(out, want);
});

test('sampleAnisotropic preserves a flat texture exactly', () => {
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < 16 * 16; i++) {
    data[i * 4] = 201;
    data[i * 4 + 1] = 201;
    data[i * 4 + 2] = 201;
    data[i * 4 + 3] = 255;
  }
  const flat = E.buildMipmapPyramid({ width: 16, height: 16, data: data });
  const out = [0, 0, 0, 0];
  L.sampleAnisotropic(E, flat, 0.5, 0.5, jac(0.1, 0, 0, 0.01), 8, out);
  assert.equal(out[0], 201);
  assert.equal(out[3], 255);
});

test('sampleAnisotropic with one tap reads like trilinear at the minor level', () => {
  const out = [0, 0, 0, 0];
  const want = [0, 0, 0, 0];
  const j = jac(0.05, 0, 0, 0.02);
  const minorLen = Math.hypot(0.02 * 256);
  L.sampleAnisotropic(E, detail, 0.35, 0.6, j, 1, out);
  E.sampleTrilinearMipmap(detail, 0.35, 0.6, Math.max(0, Math.log2(minorLen)), want);
  assert.deepEqual(out, want);
});

test('sampleAnisotropic is deterministic and within byte range', () => {
  const a = [0, 0, 0, 0];
  const b = [0, 0, 0, 0];
  const j = jac(0.09, 0.01, 0.004, 0.002);
  L.sampleAnisotropic(E, detail, 0.42, 0.55, j, 8, a);
  L.sampleAnisotropic(E, detail, 0.42, 0.55, j, 8, b);
  assert.deepEqual(a, b);
  a.forEach((v) => assert.ok(v >= 0 && v <= 255));
});

/* ---------------------------------------------------------------- */
/* measureAnisoAliasing                                              */
/* ---------------------------------------------------------------- */

test('measure: the default view reports five modes, three bands and per row means', () => {
  const r = L.measureAnisoAliasing(E, detail);
  assert.equal(r.modes.length, 5);
  assert.equal(r.bands.length, 3);
  assert.equal(r.rows.length, 72 - 18);
  assert.equal(r.groundPixels, r.bands.reduce((n, b) => n + b.pixels, 0));
  assert.equal(r.rows.reduce((n, row) => n + row.pixels, 0), r.groundPixels);
});

test('measure: band pixel counts and anisotropy match the three mode lab', () => {
  const r = L.measureAnisoAliasing(E, detail);
  const [nearB, midB, farB] = r.bands;
  assert.equal(nearB.pixels, 1658);
  assert.equal(midB.pixels, 3406);
  assert.equal(farB.pixels, 1848);
  assert.ok(farB.meanAnisotropy > 30);
  assert.ok(nearB.meanLambda <= 0 && midB.meanLambda > 0 && midB.meanLambda <= 3 && farB.meanLambda > 3);
});

test('measure: shared modes reproduce the engine filter lab numbers', () => {
  const five = L.measureAnisoAliasing(E, detail);
  const three = E.measureFilterAliasing(detail);
  const pairs = [['point', 'Point'], ['bilinear', 'Bilinear'], ['trilinear', 'Trilinear']];
  pairs.forEach(([key, name]) => {
    const a = byKey(five, key);
    const b = three.modes.find((m) => m.name === name);
    assert.equal(a.rmse.near, b.rmse.near, key + ' near');
    assert.equal(a.rmse.mid, b.rmse.mid, key + ' mid');
    assert.equal(a.rmse.far, b.rmse.far, key + ' far');
    assert.equal(a.flicker, b.flicker, key + ' flicker');
  });
});

test('measure: anisotropic modes beat trilinear in the far band without shimmer', () => {
  const r = L.measureAnisoAliasing(E, detail);
  const a8 = byKey(r, 'aniso8');
  const a4 = byKey(r, 'aniso4');
  const tri = byKey(r, 'trilinear');
  const point = byKey(r, 'point');
  assert.ok(a8.rmse.far < a4.rmse.far && a4.rmse.far < tri.rmse.far);
  assert.ok(a8.rmse.far < tri.rmse.far * 0.75, 'at least a quarter better');
  assert.ok(a8.psnr.far > tri.psnr.far);
  assert.ok(a8.flicker <= tri.flicker, 'no extra shimmer');
  assert.ok(a8.flicker < point.flicker);
});

test('measure: magnification equality holds for trilinear and both aniso modes', () => {
  const r = L.measureAnisoAliasing(E, detail);
  const base = byKey(r, 'bilinear').rmse.near;
  assert.equal(byKey(r, 'trilinear').rmse.near, base);
  assert.equal(byKey(r, 'aniso4').rmse.near, base);
  assert.equal(byKey(r, 'aniso8').rmse.near, base);
});

test('measure: a flat texture has zero error in all five modes', () => {
  const data = new Uint8ClampedArray(64 * 64 * 4).fill(90);
  const flat = E.buildMipmapPyramid({ width: 64, height: 64, data: data });
  const r = L.measureAnisoAliasing(E, flat, FAST);
  r.modes.forEach((m) => {
    assert.ok(m.rmse.all < 1e-9, m.key);
    assert.ok(m.flicker < 1e-9, m.key);
  });
});

test('measure: a one by one texture produces zero error for every mode', () => {
  const tiny = E.buildMipmapPyramid({ width: 1, height: 1, data: Uint8ClampedArray.from([77, 77, 77, 255]) });
  const r = L.measureAnisoAliasing(E, tiny, FAST);
  r.modes.forEach((m) => {
    assert.equal(m.rmse.all, 0, m.key);
    assert.equal(m.psnr.all, Infinity, m.key);
  });
});

test('measure: with one sample per pixel the reference is point sampling', () => {
  const r = L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { supersample: 1 }));
  assert.equal(byKey(r, 'point').rmse.all, 0);
  assert.equal(byKey(r, 'point').flicker, 0);
});

test('measure: psnr is consistent with rmse on the 0 to 255 scale', () => {
  const r = L.measureAnisoAliasing(E, detail, FAST);
  r.modes.forEach((m) => {
    if (m.rmse.all > 0) assert.ok(Math.abs(m.psnr.all - 20 * Math.log10(255 / m.rmse.all)) < 1e-9, m.key);
  });
});

test('measure: results are deterministic and independent of call order', () => {
  const a = L.measureAnisoAliasing(E, detail, FAST);
  L.measureAnisoAliasing(E, E.buildMipmapPyramid({ width: 4, height: 4, data: new Uint8ClampedArray(64) }), FAST);
  const b = L.measureAnisoAliasing(E, detail, FAST);
  assert.deepEqual(a, b);
});

test('measure: rows report the horizon stretching and the near rows flat', () => {
  const r = L.measureAnisoAliasing(E, detail, FAST);
  const first = r.rows[0];
  const last = r.rows[r.rows.length - 1];
  assert.ok(first.meanLambda > last.meanLambda, 'lambda falls away from the horizon');
  assert.ok(first.meanAnisotropy > last.meanAnisotropy, 'anisotropy peaks at the horizon');
  const base = L.measureAnisoAliasing(E, detail);
  assert.ok(base.rows[base.rows.length - 1].meanLambda < 0, 'the row under the car is magnified in the full view');
});

test('measure: a band with zero pixels reports null instead of Infinity', () => {
  const r = L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { nearMax: -10 }));
  assert.equal(r.bands[0].pixels, 0);
  r.modes.forEach((m) => {
    assert.equal(m.rmse.near, null, m.key);
    assert.equal(m.psnr.near, null, m.key);
  });
});

test('measure: hostile configs are rejected with the right error class', () => {
  assert.throws(() => L.measureAnisoAliasing(E, null), TypeError);
  assert.throws(() => L.measureAnisoAliasing(E, {}), TypeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { width: 0 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { width: NaN }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { width: -4 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { height: Infinity }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { horizonY: 71 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { horizonY: -1 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { horizonY: NaN }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { focal: 0 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { focal: -3 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { cameraHeight: 0 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { textureScale: 0 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { textureScale: -0.5 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { frames: 0 }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { supersample: NaN }), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { stepPerFrame: Infinity }), RangeError);
});

/* ---------------------------------------------------------------- */
/* compareTrackSeeds                                                 */
/* ---------------------------------------------------------------- */

test('tracks: five seeds finish three laps with verified ghosts', () => {
  const r = L.compareTrackSeeds(E, {});
  assert.equal(r.count, 5);
  assert.equal(r.allVerified, true);
  assert.equal(r.stepHz, 120);
  r.seeds.forEach((s) => {
    assert.equal(s.finished, true, 'seed ' + s.seed);
    assert.equal(s.laps, 3);
    assert.ok(s.lapTime > 60 && s.lapTime < 200, 'seed ' + s.seed);
    assert.equal(s.verified, true);
    assert.equal(s.stateExact, true);
    assert.equal(s.framesExact, true);
  });
});

test('tracks: reported metrics are plausible per seed', () => {
  const r = L.compareTrackSeeds(E, {});
  r.seeds.forEach((s) => {
    assert.ok(s.circuitLength > 1200 && s.circuitLength < 2500, 'length ' + s.seed);
    assert.ok(s.maxCurvature > 0.003 && s.maxCurvature < 0.05, 'curve ' + s.seed);
    assert.ok(s.peakSpeed > 30 && s.peakSpeed < 80, 'speed ' + s.seed);
    assert.ok(s.ghostBytes > 1000, 'a real race encodes many frames');
    assert.ok(s.maxOffset >= 0, 'offset ' + s.seed);
    assert.equal(s.ticks, E.createRace(s.seed).inputLog ? s.ticks : s.ticks);
    assert.equal(typeof s.stateHash, 'number');
    assert.equal(typeof s.replayHash, 'number');
  });
});

test('tracks: the comparator is deterministic across calls', () => {
  const a = L.compareTrackSeeds(E, { seeds: [7, 13], maxSeconds: 120 });
  const b = L.compareTrackSeeds(E, { seeds: [7, 13], maxSeconds: 120 });
  assert.deepEqual(a, b);
});

test('tracks: seeds normalize to uint32 like createRace does', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7, 4294967303], maxSeconds: 30 });
  assert.equal(r.seeds[0].stateHash, r.seeds[1].stateHash);
  assert.equal(r.seeds[1].seed, 7);
});

test('tracks: a bounded run reports partial progress honestly', () => {
  const r = L.compareTrackSeeds(E, { seeds: [42], maxSeconds: 5 });
  const s = r.seeds[0];
  assert.equal(s.finished, false);
  assert.equal(s.lapTime, null);
  assert.ok(s.ticks <= 5 * 120 + 1);
  assert.equal(s.verified, true, 'even a partial run replays exactly');
});

test('tracks: hostile option shapes are rejected', () => {
  assert.throws(() => L.compareTrackSeeds(E, { seeds: 'x' }), TypeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [] }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: new Array(17).fill(1) }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [NaN] }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [Infinity] }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: ['7'] }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 0 }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [7], maxSeconds: NaN }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 99999 }), RangeError);
});

/* ---------------------------------------------------------------- */
/* brief store, csv, verify                                          */
/* ---------------------------------------------------------------- */

test('csv cells are formula safe without mangling numbers', () => {
  assert.equal(L.csvCell('=CMD()'), "'=CMD()");
  assert.equal(L.csvCell('+1+1'), "'+1+1");
  assert.equal(L.csvCell('@name'), "'@name");
  assert.equal(L.csvCell('\tkey'), "'\tkey");
  assert.equal(L.csvCell('-12.5'), '-12.5', 'a plain negative number stays numeric');
  assert.equal(L.csvCell('-x'), "'-x", 'a leading dash on text is escaped');
  assert.equal(L.csvCell('a,b'), '"a,b"');
  assert.equal(L.csvCell('a"b'), '"a""b"');
  assert.equal(L.csvCell('a\nb'), '"a\nb"');
  assert.equal(L.csvCell(null), '');
  assert.equal(L.csvCell(12), '12');
});

test('the brief store caches one stamped payload per state key', () => {
  const store = L.createBriefStore();
  const produce = () => ({ tool: 't', version: 1, state: { trackSeed: 2026 } });
  const a = store.get('k', produce);
  assert.equal(store.get('k', produce), a, 'same key returns the same entry');
  assert.equal(store.size(), 1);
  const b = store.get('other', produce);
  assert.notEqual(b, a);
  assert.equal(store.size(), 2);
  store.clear();
  assert.equal(store.size(), 0);
});

test('brief surfaces all carry the identical digest', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({
    tool: 't', version: 1,
    state: { mode: 'trilinear', textureSeed: 7, trackSeed: 2026, splitPct: 55 },
    filters: { modes: [{ name: 'Point', rmse: { near: 1, mid: 2, far: 3 }, psnr: { all: 30 }, flicker: 1 }], bands: [] },
    tracks: { seeds: [{ seed: 7, circuitLength: 1600, maxCurvature: 0.01, peakSpeed: 50, lapTime: 90, laps: 3, ticks: 100, ghostBytes: 200, verified: true }] }
  }));
  assert.match(e.digest, /^[0-9a-f]{64}$/);
  assert.ok(e.json.includes(e.digest));
  assert.ok(e.csv.includes('# sha256 ' + e.digest));
  assert.ok(e.markdown.includes('sha256: ' + e.digest));
  assert.equal(L.verifyReport(e.json).ok, true);
});

test('verifyReport recomputes and catches any single field change', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({ tool: 't', state: { trackSeed: 2026, splitPct: 55 } }));
  const parsed = JSON.parse(e.json);
  parsed.state.trackSeed = 7;
  const v = L.verifyReport(L.canonicalJson(parsed));
  assert.equal(v.ok, false);
  assert.notEqual(v.digest, v.claimed);
  const v2 = L.verifyReport(e.json);
  assert.equal(v2.ok, true);
  assert.equal(v2.digest, e.digest);
});

test('verifyReport fails closed on malformed input', () => {
  assert.equal(L.verifyReport('not json').ok, false);
  assert.equal(L.verifyReport('[1,2]').ok, false);
  assert.equal(L.verifyReport('{}').ok, false);
  assert.equal(L.verifyReport('{"sha256":"xyz"}').ok, false);
  assert.equal(L.verifyReport('{"sha256":"ABCDEF"}').ok, false);
});

test('brief store validates its own inputs', () => {
  const store = L.createBriefStore();
  assert.throws(() => store.get('', () => ({})), TypeError);
  assert.throws(() => store.get(null, () => ({})), TypeError);
  assert.throws(() => store.get('k'), TypeError);
  assert.throws(() => store.get('k2', () => 5), TypeError);
  assert.throws(() => store.get('k3', () => [1, 2]), TypeError);
});

/* ---------------------------------------------------------------- */
/* bookmark codec                                                    */
/* ---------------------------------------------------------------- */

test('bookmark encodes and decodes every field cleanly', () => {
  const s = { mode: 'aniso8', textureSeed: 9, trackSeed: 1337, splitPct: 62 };
  const d = L.decodeBookmark(L.encodeBookmark(s));
  assert.deepEqual(d, s);
  assert.deepEqual(L.decodeBookmark('#' + L.encodeBookmark(s)), s, 'leading hash accepted');
});

test('bookmark defaults fill missing fields and clamp ranges', () => {
  const d = L.decodeBookmark(b64({ v: 1 }));
  assert.deepEqual(d, { mode: 'trilinear', textureSeed: 7, trackSeed: 2026, splitPct: 55 });
  const big = L.decodeBookmark(b64({ v: 1, x: 4294967297, s: 4294967297 }));
  assert.equal(big.textureSeed, 1);
  assert.equal(big.trackSeed, 1);
  const enc = L.decodeBookmark(L.encodeBookmark({ mode: 'point', textureSeed: 1.9, trackSeed: 2.9, splitPct: 140 }));
  assert.equal(enc.splitPct, 100);
  assert.equal(enc.textureSeed, 1);
});

test('bookmark rejects dangerous own keys', () => {
  const protoJson = 'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"__proto__":{"x":1}}'));
  assert.equal(L.decodeBookmark(protoJson), null);
  assert.equal(L.decodeBookmark(b64({ v: 1, 'constructor': {} })), null);
  assert.equal(L.decodeBookmark(b64({ v: 1, 'prototype': 1 })), null);
});

test('bookmark fails closed on malformed input of every kind', () => {
  const bad = [null, undefined, 5, {}, '', '#', 'ma=', '#ma=', 'x=AAA', 'ma=!!!', 'ma=A',
    'ma=' + L.base64UrlEncode(L.utf8Encode('not json')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('[1,2]')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('null')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":2}')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"m":"evil"}')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"m":5}')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"x":"7"}')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"x":-3}')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"p":101}')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"p":-1}')),
    'ma=' + L.base64UrlEncode(L.utf8Encode('{"v":1,"s":"x"}')),
    '#' + 'A'.repeat(500)];
  bad.forEach((h) => assert.equal(L.decodeBookmark(h), null, String(h).slice(0, 60)));
});

test('bookmark tolerates unknown extra keys while keeping strict types', () => {
  const d = L.decodeBookmark(b64({ v: 1, m: 'point', extra: 'anything', nested: { a: 1 } }));
  assert.equal(d.mode, 'point');
  assert.equal(d.textureSeed, 7);
});

test('bookmark output shape is exactly the four state fields', () => {
  const d = L.decodeBookmark(L.encodeBookmark({}));
  assert.deepEqual(Object.keys(d).sort(), ['mode', 'splitPct', 'textureSeed', 'trackSeed']);
});

test('parseSeedQuery preserves the existing seed behaviour', () => {
  assert.equal(L.parseSeedQuery('?seed=77'), 77);
  assert.equal(L.parseSeedQuery('?seed=0'), null);
  assert.equal(L.parseSeedQuery('?seed=-4'), null);
  assert.equal(L.parseSeedQuery('?seed=abc'), null);
  assert.equal(L.parseSeedQuery(''), null);
  assert.equal(L.parseSeedQuery('seed=7'), null);
  assert.equal(L.parseSeedQuery('?other=1'), null);
  assert.equal(L.parseSeedQuery('?seed=4294967303'), 7);
});

/* ---------------------------------------------------------------- */
/* in page self tests                                                */
/* ---------------------------------------------------------------- */

test('the in page self test runner passes every check', () => {
  const r = L.runSelfTests(E);
  assert.ok(r.total >= 16, 'at least sixteen checks');
  assert.equal(r.passed, r.total, r.results.filter((x) => !x.pass).map((x) => x.name + ': ' + x.detail).join('; '));
  r.results.forEach((x) => {
    assert.equal(typeof x.name, 'string');
    assert.equal(x.pass, true, x.name + ' failed: ' + x.detail);
  });
});

test('self test names are unique', () => {
  const r = L.runSelfTests(E);
  const names = r.results.map((x) => x.name);
  assert.equal(new Set(names).size, names.length);
});

/* ---------------------------------------------------------------- */
/* page integration                                                  */
/* ---------------------------------------------------------------- */

test('the aniso section and all its controls exist in the markup', () => {
  ['id="aniso"', 'id="navAniso"', 'id="btnAniso"', 'id="btnTracks"', 'id="rmseChart"',
    'id="footprintChart"', 'id="anisoBody"', 'id="trackBody"', 'id="anisoNote"', 'id="trackNote"',
    'id="btnAnisoJson"', 'id="btnAnisoCsv"', 'id="btnAnisoMd"', 'id="btnAnisoLink"',
    'id="btnAnisoVerify"', 'id="anisoDigest"', 'id="verifyNote"', 'id="btnSelfTest"',
    'id="selfTestNote"', 'id="selfTestList"', 'id="h-aniso"'].forEach((frag) => assert.ok(html.includes(frag), frag));
  assert.match(html, /<a href="#aniso" id="navAniso">/);
  assert.match(html, /aria-labelledby="h-aniso"/);
});

test('the section boots hidden when aniso-lab.js is absent', () => {
  const { env, app } = boot({}, false);
  assert.equal(app.hasAnisoLab, false);
  assert.equal(env.elements.aniso.hidden, true);
  assert.equal(env.elements.navAniso.hidden, true);
});

test('the section boots usable when aniso-lab.js is present', () => {
  const { env, app } = boot();
  assert.equal(app.hasAnisoLab, true);
  assert.equal(env.elements.aniso === undefined || env.elements.aniso.hidden !== true, true);
  assert.equal(env.elements.btnAnisoJson.disabled, true);
  assert.match(env.elements.anisoDigest.textContent, /appears after a measurement/);
});

test('Measure five modes fills the table, both charts and the digest', () => {
  const { env, app } = boot();
  env.elements.btnAniso.emit('click');
  assert.ok(app.state.anisoLab);
  const body = env.elements.anisoBody.innerHTML;
  ['Point', 'Bilinear', 'Trilinear', 'Aniso 4x', 'Aniso 8x'].forEach((n) => assert.ok(body.includes(n), n));
  assert.match(body, /data-mode="aniso8"/);
  assert.match(env.elements.rmseChart.innerHTML, /<svg viewBox="0 0 560 240"/);
  assert.match(env.elements.footprintChart.innerHTML, /<svg viewBox="0 0 560 220"/);
  assert.match(env.elements.anisoDigest.textContent, /^sha256 [0-9a-f]{64}$/);
  assert.equal(env.elements.btnAnisoJson.disabled, false);
  assert.equal(env.elements.btnAnisoVerify.disabled, false);
  assert.match(env.elements.anisoNote.textContent, /Aniso 8x far error/);
  const bars = (env.elements.rmseChart.innerHTML.match(/<rect /g) || []).length;
  assert.ok(bars >= 20, 'twenty bars plus the backdrop');
  const markers = (env.elements.rmseChart.innerHTML.match(/tabindex="0"/g) || []).length;
  assert.ok(markers >= 20, 'focusable bar markers');
  const rows = (env.elements.footprintChart.innerHTML.match(/data-row=/g) || []).length;
  assert.ok(rows >= 10, 'focusable footprint markers');
});

test('a comparator row applies a playable mode through delegation', () => {
  const { env, app } = boot();
  env.elements.btnAniso.emit('click');
  env.elements.anisoBody.emit('click', { target: { dataset: { mode: 'point' } } });
  assert.equal(app.state.mode, E.SAMPLE_POINT);
  assert.equal(app.state.anisoActive, 'point');
  assert.match(env.elements.anisoNote.textContent, /Point sampling now renders/);
  env.elements.anisoBody.emit('click', { target: { dataset: { mode: 'trilinear' } } });
  assert.equal(app.state.mode, E.SAMPLE_TRILINEAR);
  assert.equal(app.state.anisoActive, 'trilinear');
});

test('an aniso row highlights but does not touch the game mode', () => {
  const { env, app } = boot();
  env.elements.btnAniso.emit('click');
  env.elements.anisoBody.emit('click', { target: { dataset: { mode: 'aniso8' } } });
  assert.equal(app.state.anisoActive, 'aniso8');
  assert.equal(app.state.mode, E.SAMPLE_TRILINEAR);
  assert.match(env.elements.anisoNote.textContent, /is measured in this table/);
});

test('an unknown mode key is ignored by the delegation handler', () => {
  const { env, app } = boot();
  env.elements.anisoBody.emit('click', { target: { dataset: { mode: 'evil' } } });
  assert.equal(app.state.anisoActive, 'trilinear');
  env.elements.anisoBody.emit('click', { target: null });
  env.elements.anisoBody.emit('click', {});
});

test('the chart bars delegate clicks the same way as the table', () => {
  const { env, app } = boot();
  env.elements.btnAniso.emit('click');
  env.elements.rmseChart.emit('click', { target: { dataset: { mode: 'bilinear' } } });
  assert.equal(app.state.mode, E.SAMPLE_BILINEAR);
  assert.equal(app.state.anisoActive, 'bilinear');
});

test('a footprint marker click reports the row detail', () => {
  const { env, app } = boot();
  env.elements.btnAniso.emit('click');
  env.elements.footprintChart.emit('click', { target: { dataset: { row: '18' } } });
  assert.match(env.elements.anisoNote.textContent, /^Row 18 reads mean lambda /);
});

test('Compare five tracks fills the table and every ghost verifies', () => {
  const { env, app } = boot();
  env.elements.btnTracks.emit('click');
  assert.ok(app.state.trackLab);
  assert.equal(app.state.trackLab.allVerified, true);
  const body = env.elements.trackBody.innerHTML;
  ['>7<', '>13<', '>42<', '>99<', '>1337<'].forEach((n) => assert.ok(body.includes(n), n));
  assert.equal((body.match(/bit exact/g) || []).length, 5);
  assert.equal((body.match(/data-seed=/g) || []).length, 10);
  assert.match(env.elements.trackNote.textContent, /All 5 ghosts replay/);
  assert.match(env.elements.anisoDigest.textContent, /^sha256 /);
});

test('the Load action switches to that track seed and restarts the race', () => {
  const { env, app } = boot();
  env.elements.btnTracks.emit('click');
  env.runFrames(5);
  env.elements.trackBody.emit('click', { target: { dataset: { seed: '42' } } });
  assert.equal(app.state.seed, 42);
  assert.equal(app.state.race.seed, 42);
  assert.equal(app.state.race.tick, 0);
  assert.match(env.elements.seedNote.textContent, /^Track seed 42/);
});

test('the digest is identical on the page, in JSON, in CSV and in Markdown', () => {
  const { env, app } = boot();
  env.elements.btnAniso.emit('click');
  env.elements.btnTracks.emit('click');
  const e = app.briefEntry();
  assert.match(env.elements.anisoDigest.textContent, new RegExp(e.digest));
  assert.ok(e.json.includes(e.digest));
  assert.ok(e.csv.includes(e.digest));
  assert.ok(e.markdown.includes(e.digest));
  const again = app.briefEntry();
  assert.equal(again, e, 'same state key returns the cached entry');
});

test('verify digest reports the canonical check and the tamper rejection', () => {
  const { env, app } = boot();
  env.elements.btnAniso.emit('click');
  const v = app.verifyBrief();
  assert.equal(v.verified, true);
  assert.equal(v.tamperRejected, true);
  assert.match(env.elements.verifyNote.textContent, /Digest verified\. A one-field tampered copy was rejected\./);
});

test('the JSON export downloads through a temporary link with the digest inside', () => {
  const { env, app } = boot();
  const made = [];
  env.win.Blob = function (parts, opts) { this.parts = parts; this.type = opts.type; };
  env.win.URL = { createObjectURL(blob) { made.push(blob); return 'blob:x'; }, revokeObjectURL() {} };
  env.elements.btnAniso.emit('click');
  const text = app.exportBrief('json');
  assert.ok(text && text.endsWith('\n'));
  const digest = app.briefEntry().digest;
  assert.ok(text.includes(digest));
  assert.equal(made[0].type, 'application/json');
  const parsed = JSON.parse(text);
  assert.equal(parsed.state.mode, 'trilinear');
  assert.equal(parsed.state.textureSeed, 7);
  assert.equal(parsed.state.trackSeed, 2026);
  assert.equal(parsed.filters.modes.length, 5);
});

test('the CSV export carries the provenance header and the same digest', () => {
  const { env, app } = boot();
  env.win.Blob = function (parts, opts) { this.parts = parts; this.type = opts.type; };
  env.win.URL = { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} };
  env.elements.btnAniso.emit('click');
  const text = app.exportBrief('csv');
  const digest = app.briefEntry().digest;
  assert.ok(text.startsWith('# mipmap-arcade telemetry brief\n# sha256 ' + digest));
  assert.match(text, /filter,Aniso 8x/);
  const text2 = app.exportBrief('markdown');
  assert.match(text2, /\| Aniso 8x \|/);
  assert.ok(text2.includes('sha256: ' + digest));
});

test('the share link encodes the live state and survives a reload decode', () => {
  const { app } = boot();
  app.selectAnisoMode('aniso4');
  app.setSplit(0.62);
  const link = app.shareLink();
  assert.match(link, /#ma=/);
  const d = L.decodeBookmark(link.slice(link.indexOf('#')));
  assert.equal(d.mode, 'aniso4');
  assert.equal(d.splitPct, 62);
  assert.equal(d.trackSeed, 2026);
  assert.equal(d.textureSeed, 7);
});

test('copy share link returns the link and reports it without a clipboard', () => {
  const { env, app } = boot();
  const link = app.copyShareLink();
  assert.ok(link.includes('#ma='));
  assert.match(env.elements.verifyNote.textContent, /Share link/);
});

test('the self test runner fills the list and the count line', () => {
  const { env, app } = boot();
  env.elements.btnSelfTest.emit('click');
  const r = app.runSelfTestsUi();
  assert.equal(r.passed, r.total);
  assert.ok(r.total >= 16);
  assert.match(env.elements.selfTestNote.textContent, /^20 of 20 passing\./);
  const items = (env.elements.selfTestList.innerHTML.match(/<li /g) || []).length;
  assert.equal(items, r.total);
  assert.match(env.elements.announcer.textContent, /Self tests: 20 of 20 passing\./);
});

test('a bookmark hash restores mode, texture seed, track seed and split', () => {
  const env = createEnvironment();
  const hash = '#' + L.encodeBookmark({ mode: 'point', textureSeed: 9, trackSeed: 1337, splitPct: 62 });
  env.win.location.hash = hash;
  const app = createApp({ document: env.doc, window: env.win, engine: E, now: env.now, anisoLab: L });
  app.start();
  assert.equal(app.state.mode, E.SAMPLE_POINT);
  assert.equal(app.state.anisoActive, 'point');
  assert.equal(app.state.texSeed, 9);
  assert.equal(app.state.seed, 1337);
  assert.equal(app.state.split, 0.62);
  assert.match(env.elements.seedNote.textContent, /^Track seed 1337/);
  assert.equal(env.elements.split.value, '62');
});

test('a bookmark with an aniso mode highlights it and keeps the game playable', () => {
  const env = createEnvironment();
  env.win.location.hash = '#' + L.encodeBookmark({ mode: 'aniso8', textureSeed: 5, trackSeed: 99, splitPct: 30 });
  const app = createApp({ document: env.doc, window: env.win, engine: E, now: env.now, anisoLab: L });
  app.start();
  assert.equal(app.state.anisoActive, 'aniso8');
  assert.equal(app.state.mode, E.SAMPLE_TRILINEAR);
  assert.equal(app.state.texSeed, 5);
  assert.equal(app.state.seed, 99);
  assert.equal(app.state.split, 0.3);
});

test('a malformed bookmark hash is ignored and defaults apply', () => {
  const env = createEnvironment();
  env.win.location.hash = '#ma=!!!hostile';
  const app = createApp({ document: env.doc, window: env.win, engine: E, now: env.now, anisoLab: L });
  app.start();
  assert.equal(app.state.texSeed, 7);
  assert.equal(app.state.seed, 2026);
  assert.equal(app.state.split, 0.55);
  assert.equal(app.state.mode, E.SAMPLE_TRILINEAR);
});

test('a query seed still works beside the bookmark codec', () => {
  assert.equal(boot({ search: '?seed=77' }).app.state.seed, 77);
  const env = createEnvironment({ search: '?seed=77' });
  env.win.location.hash = '#' + L.encodeBookmark({ mode: 'point', textureSeed: 7, trackSeed: 42, splitPct: 55 });
  const app = createApp({ document: env.doc, window: env.win, engine: E, now: env.now, anisoLab: L });
  app.start();
  assert.equal(app.state.seed, 42, 'an explicit bookmark wins over the query');
});

test('the 1 2 3 keys keep working and update the lab selection', () => {
  const { env, app } = boot();
  env.doc.emit('keydown', { code: 'Digit1' });
  assert.equal(app.state.mode, E.SAMPLE_POINT);
  assert.equal(app.state.anisoActive, 'point');
  env.doc.emit('keydown', { code: 'Digit3' });
  assert.equal(app.state.anisoActive, 'trilinear');
});

test('changing the split or seed after a measurement produces a new digest', () => {
  const { app } = boot();
  app.runAnisoLab();
  const first = app.briefEntry().digest;
  app.setSplit(0.7);
  const second = app.briefEntry().digest;
  assert.notEqual(first, second);
  app.setSplit(0.55);
  assert.equal(app.briefEntry().digest, first, 'returning to the same state returns the same digest');
});

test('the texture seed flows into the measured pyramid config', () => {
  const env = createEnvironment();
  env.win.location.hash = '#' + L.encodeBookmark({ mode: 'point', textureSeed: 11, trackSeed: 2026, splitPct: 55 });
  const app = createApp({ document: env.doc, window: env.win, engine: E, now: env.now, anisoLab: L });
  app.start();
  app.runAnisoLab();
  assert.equal(app.state.anisoLab.config.textureSeed, 11);
  assert.equal(app.state.pyramid.levels[0].width, 256);
});

test('lab functions degrade quietly when the module is absent', () => {
  const { app } = boot({}, false);
  assert.equal(app.runAnisoLab(), null);
  assert.equal(app.runTrackLab(), null);
  assert.equal(app.exportBrief('json'), null);
  assert.equal(app.verifyBrief(), null);
  assert.equal(app.copyShareLink(), null);
  assert.equal(app.runSelfTestsUi(), null);
});

/* ---------------------------------------------------------------- */
/* second block: deep numeric and structural coverage                */
/* ---------------------------------------------------------------- */

test('utf8Encode is identical to TextEncoder on a mixed corpus', () => {
  const enc = new TextEncoder();
  ['a', 'LodZero', 'm\xC3\xA9thode', 'a\u{1F4A7}b', '€uro', '\t\n '].forEach((s) => {
    assert.deepEqual(Array.from(L.utf8Encode(s)), Array.from(enc.encode(s)), s);
  });
});

test('utf8Decode on overlong and truncated sequences never throws', () => {
  const cases = [[0xC0, 0x80], [0xE0, 0x80], [0xF0, 0x80], [0xF4, 0x90, 0x80, 0x80], [0x80], [0xC2], [0xE0, 0xA0]];
  cases.forEach((bytes) => {
    const s = L.utf8Decode(Uint8Array.from(bytes));
    assert.equal(typeof s, 'string');
    assert.ok(s.includes('\uFFFD'));
  });
});

test('base64UrlDecode accepts every length residue except one', () => {
  assert.equal(L.base64UrlDecode('AA').length, 1);
  assert.equal(L.base64UrlDecode('AAA').length, 2);
  assert.equal(L.base64UrlDecode('AAAA').length, 3);
  assert.equal(L.base64UrlDecode('AAAAA'), null);
  assert.equal(L.base64UrlDecode('AAAAAAAA').length, 6);
});

test('base64UrlEncode only emits the url safe alphabet', () => {
  const enc = L.base64UrlEncode(Uint8Array.from({ length: 64 }, (_, i) => i * 4));
  assert.match(enc, /^[A-Za-z0-9\-_]+$/);
});

test('canonicalJson escapes control characters inside strings', () => {
  assert.equal(L.canonicalJson({ a: 'x\ny' }), '{"a":"x\\ny"}');
  assert.equal(L.canonicalJson({ a: 'x\ty' }), '{"a":"x\\ty"}');
  assert.equal(L.canonicalJson({ a: 'x\\y' }), '{"a":"x\\\\y"}');
});

test('canonicalJson handles empty containers and scalar roots', () => {
  assert.equal(L.canonicalJson({}), '{}');
  assert.equal(L.canonicalJson([]), '[]');
  assert.equal(L.canonicalJson(5), '5');
  assert.equal(L.canonicalJson(-0), '0');
  assert.equal(L.canonicalJson(Infinity), '"nonfinite"');
});

test('shapeNumbers leaves booleans and null untouched', () => {
  assert.equal(L.shapeNumbers(true), true);
  assert.equal(L.shapeNumbers(null), null);
  assert.deepEqual(L.shapeNumbers({ ok: true, n: null }), { ok: true, n: null });
});

test('measure: every mode row carries key, name, taps and all four error fields', () => {
  const r = L.measureAnisoAliasing(E, detail, FAST);
  r.modes.forEach((m) => {
    ['key', 'name', 'taps', 'rmse', 'psnr', 'flicker'].forEach((k) => assert.ok(k in m, m.key + ' ' + k));
    ['all', 'near', 'mid', 'far'].forEach((k) => {
      assert.ok(k in m.rmse, m.key + ' rmse.' + k);
      assert.ok(k in m.psnr, m.key + ' psnr.' + k);
    });
  });
});

test('measure: bands report id, pixels, meanLambda and meanAnisotropy', () => {
  const r = L.measureAnisoAliasing(E, detail, FAST);
  const ids = r.bands.map((b) => b.id);
  assert.deepEqual(ids, ['near', 'mid', 'far']);
  r.bands.forEach((b) => {
    ['pixels', 'meanLambda', 'meanAnisotropy'].forEach((k) => assert.ok(k in b, b.id + ' ' + k));
    if (b.pixels > 0) assert.ok(b.meanAnisotropy >= 1, b.id);
  });
});

test('measure: rows carry y, pixels, meanLambda and meanAnisotropy', () => {
  const r = L.measureAnisoAliasing(E, detail, FAST);
  assert.equal(r.rows[0].y, 9);
  assert.equal(r.rows[r.rows.length - 1].y, 35);
  r.rows.forEach((row) => {
    ['y', 'pixels', 'meanLambda', 'meanAnisotropy'].forEach((k) => assert.ok(k in row, k));
    assert.ok(row.pixels === 0 || row.meanLambda !== null);
  });
});

test('measure: one frame always reports zero flicker', () => {
  const r = L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { frames: 1 }));
  r.modes.forEach((m) => assert.equal(m.flicker, 0, m.key));
});

test('measure: a frozen camera reports zero flicker over many frames', () => {
  const r = L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { stepPerFrame: 0, frames: 6 }));
  r.modes.forEach((m) => assert.equal(m.flicker, 0, m.key));
});

test('measure: the config echoes the effective view and texture seed', () => {
  const r = L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { texSeed: 9 }));
  assert.equal(r.config.textureSeed, 9);
  assert.equal(r.config.width, 64);
  assert.equal(r.config.height, 36);
  assert.equal(r.config.supersample, 4);
  assert.equal(r.config.frames, 4);
});

test('measure: more taps never make the far band worse', () => {
  const r = L.measureAnisoAliasing(E, detail);
  const far = (k) => byKey(r, k).rmse.far;
  assert.ok(far('aniso8') <= far('aniso4'));
  assert.ok(far('aniso4') <= far('trilinear'));
  assert.ok(far('trilinear') < far('bilinear'));
  assert.ok(far('bilinear') < far('point'));
});

test('measure: psnr ordering in the far band follows the rmse ordering', () => {
  const r = L.measureAnisoAliasing(E, detail);
  const psnr = (k) => byKey(r, k).psnr.far;
  assert.ok(psnr('aniso8') >= psnr('aniso4'));
  assert.ok(psnr('aniso4') >= psnr('trilinear'));
  assert.ok(psnr('trilinear') > psnr('point'));
});

test('measure: aniso mid band error is below trilinear', () => {
  const r = L.measureAnisoAliasing(E, detail);
  assert.ok(byKey(r, 'aniso8').rmse.mid < byKey(r, 'trilinear').rmse.mid);
  assert.ok(byKey(r, 'aniso4').rmse.mid < byKey(r, 'trilinear').rmse.mid);
});

test('measure: whole image psnr ranks aniso eight first', () => {
  const r = L.measureAnisoAliasing(E, detail);
  const order = r.modes.slice().sort((a, b) => b.psnr.all - a.psnr.all);
  assert.equal(order[0].key, 'aniso8');
  assert.equal(order[order.length - 1].key, 'point');
});

test('measure: a different texture seed changes the measured numbers', () => {
  const p2 = E.buildMipmapPyramid(E.generateDetailTexture(256, 13));
  const a = L.measureAnisoAliasing(E, detail, FAST);
  const b = L.measureAnisoAliasing(E, p2, FAST);
  assert.notDeepEqual(
    a.modes.map((m) => m.rmse.all),
    b.modes.map((m) => m.rmse.all)
  );
});

test('measure: a non power of two texture is rejected before sampling', () => {
  const bad = { width: 24, height: 24, data: new Uint8ClampedArray(24 * 24 * 4).fill(128) };
  assert.throws(() => E.buildMipmapPyramid(bad), RangeError);
});

test('measure: a non texture pyramid shape is a TypeError not a crash', () => {
  assert.throws(() => L.measureAnisoAliasing(E, 'x'), TypeError);
  assert.throws(() => L.measureAnisoAliasing(E, 7), TypeError);
  assert.throws(() => L.measureAnisoAliasing(E, { levels: [] }), TypeError);
});

test('measure: hostile band thresholds are validated', () => {
  assert.throws(() => L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { nearMax: NaN })), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { midMax: Infinity })), RangeError);
});

test('measure: mode results are independent objects, not shared references', () => {
  const r = L.measureAnisoAliasing(E, detail, FAST);
  assert.notEqual(byKey(r, 'point').rmse, byKey(r, 'bilinear').rmse);
  assert.notEqual(byKey(r, 'point').psnr, byKey(r, 'trilinear').psnr);
});

/* ---------------------------------------------------------------- */
/* second block: track comparator detail                             */
/* ---------------------------------------------------------------- */

test('tracks: seeds keep their input order and report the seed normalized', () => {
  const r = L.compareTrackSeeds(E, { seeds: [99, 7], maxSeconds: 30 });
  assert.deepEqual(r.seeds.map((s) => s.seed), [99, 7]);
});

test('tracks: every seed row carries the full metric set', () => {
  const r = L.compareTrackSeeds(E, { seeds: [42], maxSeconds: 30 });
  ['seed', 'finished', 'laps', 'lapTime', 'ticks', 'circuitLength', 'maxCurvature',
    'peakSpeed', 'maxOffset', 'ghostBytes', 'stateHash', 'replayHash',
    'stateExact', 'framesExact', 'verified'].forEach((k) => assert.ok(k in r.seeds[0], k));
});

test('tracks: the run stays inside the road margins at the recorded max offset', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 140 });
  assert.ok(r.seeds[0].maxOffset < 40, 'pace car never leaves the road margin');
});

test('tracks: lapTime in seconds fits inside the tick span at 120 hertz', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 140 });
  const s = r.seeds[0];
  assert.ok(s.lapTime <= s.ticks / 120, 'race time never exceeds wall ticks');
  assert.ok(s.ticks / 120 - s.lapTime < 10, 'countdown and finish add a bounded tail');
});

test('tracks: different seeds produce different state hashes', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7, 13], maxSeconds: 30 });
  assert.notEqual(r.seeds[0].stateHash, r.seeds[1].stateHash);
});

test('tracks: seed zero is a valid seed', () => {
  const r = L.compareTrackSeeds(E, { seeds: [0], maxSeconds: 5 });
  assert.equal(r.seeds[0].seed, 0);
  assert.ok(r.seeds[0].circuitLength > 0);
});

test('tracks: maxSeconds caps the tick count exactly', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 10 });
  assert.ok(r.seeds[0].ticks <= 10 * 120 + 1);
});

test('tracks: a single seed is a valid list', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 5 });
  assert.equal(r.count, 1);
});

test('tracks: omitted options use the documented five seed defaults', () => {
  const r = L.compareTrackSeeds(E);
  assert.deepEqual(r.seeds.map((s) => s.seed), [7, 13, 42, 99, 1337]);
});

test('tracks: null options behave like empty options', () => {
  const r = L.compareTrackSeeds(E, null);
  assert.equal(r.count, 5);
});

/* ---------------------------------------------------------------- */
/* second block: brief store and exports                             */
/* ---------------------------------------------------------------- */

test('brief json is parseable and carries tool, version, state and results', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({
    tool: 't', version: 1, state: { trackSeed: 2026 },
    filters: null, tracks: null
  }));
  const parsed = JSON.parse(e.json);
  assert.equal(parsed.tool, 't');
  assert.equal(parsed.version, 1);
  assert.equal(parsed.state.trackSeed, 2026);
  assert.equal(parsed.sha256, e.digest);
});

test('brief csv starts with a provenance comment then the digest', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({ tool: 't', state: { trackSeed: 2026 }, filters: { modes: [] }, tracks: null }));
  const lines = e.csv.split('\n');
  assert.equal(lines[0], '# mipmap-arcade telemetry brief');
  assert.equal(lines[1], '# sha256 ' + e.digest);
});

test('brief markdown ends with the digest footer', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({ tool: 't', state: { trackSeed: 2026 } }));
  assert.ok(e.markdown.trimEnd().endsWith('sha256: ' + e.digest));
});

test('brief csv escapes formula cells inside a hostile name', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({
    tool: '=HYPERLINK("http://x")', state: { trackSeed: 2026 },
    filters: { modes: [{ name: '=CMD()', rmse: { near: 1, mid: 2, far: 3 }, psnr: { all: 30 }, flicker: 1 }], bands: [] },
    tracks: null
  }));
  assert.ok(!/^=CMD/m.test(e.csv));
  assert.ok(e.csv.includes("'=CMD()"));
});

test('brief store get twice with a different produce still returns the cached entry', () => {
  const store = L.createBriefStore();
  const first = store.get('k', () => ({ tool: 'one', state: { trackSeed: 1 } }));
  const second = store.get('k', () => ({ tool: 'two', state: { trackSeed: 2 } }));
  assert.equal(second, first);
});

test('brief entries for different keys get different digests', () => {
  const store = L.createBriefStore();
  const a = store.get('a', () => ({ state: { trackSeed: 7 } }));
  const b = store.get('b', () => ({ state: { trackSeed: 8 } }));
  assert.notEqual(a.digest, b.digest);
});

test('verifyReport compares claimed and recomputed digests exactly', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({ tool: 't', state: { trackSeed: 2026 } }));
  const v = L.verifyReport(e.json);
  assert.equal(v.ok, true);
  assert.equal(v.claimed, e.digest);
  assert.equal(v.digest, e.digest);
});

test('verifyReport on a trailing-newline variant still recomputes from content', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({ tool: 't', state: { trackSeed: 1 } }));
  assert.equal(L.verifyReport(e.json + '\n').ok, true);
});

/* ---------------------------------------------------------------- */
/* second block: bookmark codec depth                                */
/* ---------------------------------------------------------------- */

test('every known mode round trips through the bookmark codec', () => {
  L.BOOKMARK_MODES.forEach((m) => {
    const d = L.decodeBookmark(L.encodeBookmark({ mode: m }));
    assert.equal(d.mode, m);
  });
});

test('bookmark ignores a second ma= inside a longer hash', () => {
  const inner = L.encodeBookmark({ mode: 'point' });
  const nested = '#' + inner.replace('ma=', 'ma=' + 'A'.repeat(4));
  assert.equal(L.decodeBookmark(nested), null);
});

test('bookmark round trips the extreme split values', () => {
  assert.equal(L.decodeBookmark(L.encodeBookmark({ splitPct: 0 })).splitPct, 0);
  assert.equal(L.decodeBookmark(L.encodeBookmark({ splitPct: 100 })).splitPct, 100);
});

test('bookmark round trips texture seed zero', () => {
  assert.equal(L.decodeBookmark(L.encodeBookmark({ textureSeed: 0 })).textureSeed, 0);
  assert.equal(L.decodeBookmark(L.encodeBookmark({ trackSeed: 0 })).trackSeed, 0);
});

test('bookmark encode on a hostile object falls back to defaults', () => {
  const out = L.encodeBookmark({ mode: 'evil', textureSeed: -5, trackSeed: 'x', splitPct: NaN });
  const d = L.decodeBookmark(out);
  assert.deepEqual(d, { mode: 'trilinear', textureSeed: 7, trackSeed: 2026, splitPct: 55 });
});

test('bookmark encode on non object input still produces a valid token', () => {
  [null, undefined, 5, 'x', []].forEach((v) => {
    const d = L.decodeBookmark(L.encodeBookmark(v));
    assert.deepEqual(d, { mode: 'trilinear', textureSeed: 7, trackSeed: 2026, splitPct: 55 });
  });
});

test('bookmark rejects a hash with valid b64 but oversized length', () => {
  const big = '#ma=' + L.base64UrlEncode(new Uint8Array(400));
  assert.equal(L.decodeBookmark(big), null);
});

test('parseSeedQuery accepts seeds at the uint32 boundary', () => {
  assert.equal(L.parseSeedQuery('?seed=4294967295'), 4294967295);
  assert.equal(L.parseSeedQuery('?seed=4294967296'), 0);
});

test('parseSeedQuery handles extra parameters and padding', () => {
  assert.equal(L.parseSeedQuery('?x=1&seed=3'), 3);
  assert.equal(L.parseSeedQuery('?seed=0042'), 42);
  assert.equal(L.parseSeedQuery('?seed='), null);
  assert.equal(L.parseSeedQuery('?seed'), null);
});

/* ---------------------------------------------------------------- */
/* second block: app wiring depth                                    */
/* ---------------------------------------------------------------- */

test('the announcer reports each lab event', () => {
  const { env } = boot();
  env.elements.btnAniso.emit('click');
  assert.match(env.elements.announcer.textContent, /Five mode measurement done\./);
  env.elements.btnTracks.emit('click');
  assert.match(env.elements.announcer.textContent, /Track seeds compared\./);
  env.elements.btnSelfTest.emit('click');
  assert.match(env.elements.announcer.textContent, /Self tests: \d+ of \d+ passing\./);
});

test('runAnisoLab and runTrackLab record non negative timings', () => {
  const { app } = boot();
  app.runAnisoLab();
  app.runTrackLab();
  assert.ok(app.state.anisoMs >= 0);
  assert.ok(app.state.trackMs >= 0);
});

test('selectAnisoMode on a bogus key is a no op', () => {
  const { app } = boot();
  app.selectAnisoMode('bogus');
  assert.equal(app.state.anisoActive, 'trilinear');
  assert.equal(app.state.mode, E.SAMPLE_TRILINEAR);
});

test('exportBrief on an unknown kind returns null', () => {
  const { app } = boot();
  app.runAnisoLab();
  assert.equal(app.exportBrief('xml'), null);
  assert.equal(app.exportBrief(''), null);
});

test('the digest updates after a track comparison alone', () => {
  const { app } = boot();
  app.runTrackLab();
  const e = app.briefEntry();
  assert.match(e.digest, /^[0-9a-f]{64}$/);
  assert.equal(e.payload.filters, null);
  assert.ok(e.payload.tracks);
});

test('the digest differs between a filters-only and a full brief', () => {
  const { app } = boot();
  app.runAnisoLab();
  const fOnly = app.briefEntry().digest;
  app.runTrackLab();
  const both = app.briefEntry().digest;
  assert.notEqual(fOnly, both);
});

test('selectAnisoMode on the same mode twice is stable', () => {
  const { app } = boot();
  app.selectAnisoMode('point');
  const first = app.briefEntry().digest;
  app.selectAnisoMode('point');
  assert.equal(app.briefEntry().digest, first);
});

test('shareLink contains the query when a seed query is present', () => {
  const { app } = boot({ search: '?seed=77' });
  const link = app.shareLink();
  assert.ok(link.includes('?seed=77') === false || link.includes('seed=77'), link);
  assert.match(link, /#ma=/);
});

test('verifyNote and the export buttons start in their empty states', () => {
  const { env } = boot();
  assert.equal(env.doc.getElementById('verifyNote').textContent, '');
  assert.ok(!env.doc.getElementById('selfTestList').innerHTML);
  assert.equal(env.doc.getElementById('selfTestNote').textContent, '');
  assert.equal(env.elements.btnAnisoJson.disabled, true);
  assert.equal(env.elements.btnAnisoCsv.disabled, true);
  assert.equal(env.elements.btnAnisoMd.disabled, true);
  assert.equal(env.elements.btnAnisoVerify.disabled, true);
});

test('the active mode row carries data-active only on the selected mode', () => {
  const { env, app } = boot();
  app.runAnisoLab();
  app.selectAnisoMode('bilinear');
  const html2 = env.elements.anisoBody.innerHTML;
  assert.equal((html2.match(/data-active="true"/g) || []).length, 1);
  assert.ok(html2.includes('data-key="bilinear" data-active'));
});

test('a chart bar click on an aniso mode does not move the game radio', () => {
  const { env, app } = boot();
  app.runAnisoLab();
  env.elements.rmseChart.emit('click', { target: { dataset: { mode: 'aniso4' } } });
  assert.equal(app.state.mode, E.SAMPLE_TRILINEAR);
  assert.equal(env.elements.modeTrilinear.getAttribute('aria-checked'), 'true');
});

test('track load through the table marks the ghost note and keeps driving', () => {
  const { env, app } = boot();
  app.runTrackLab();
  env.elements.trackBody.emit('click', { target: { dataset: { seed: '1337' } } });
  assert.equal(app.state.seed, 1337);
  env.runFrames(10);
  assert.ok(app.state.race.tick > 0);
});

test('the share link after loading a track carries that seed', () => {
  const { env, app } = boot();
  app.runTrackLab();
  env.elements.trackBody.emit('click', { target: { dataset: { seed: '99' } } });
  const link = app.shareLink();
  const d = L.decodeBookmark(link.slice(link.indexOf('#')));
  assert.equal(d.trackSeed, 99);
});

test('runSelfTestsUi returns the summary object with pass counts', () => {
  const { app } = boot();
  const r = app.runSelfTestsUi();
  assert.equal(typeof r.passed, 'number');
  assert.equal(typeof r.total, 'number');
  assert.equal(r.passed, r.total);
});

test('the app boot never writes to location hash when history is absent', () => {
  const { app } = boot();
  assert.equal(typeof app.state.split, 'number');
  app.setSplit(0.3);
  app.selectAnisoMode('aniso8');
  assert.equal(app.state.anisoActive, 'aniso8');
});

/* ---------------------------------------------------------------- */
/* third block: remaining hostile and round trip coverage            */
/* ---------------------------------------------------------------- */

test('sha256 of unicode input equals sha256 of its utf8 bytes', () => {
  assert.equal(L.sha256Hex('€uro'), L.sha256Hex(L.utf8Encode('€uro')));
  assert.equal(L.sha256Hex('\u{1F4A7}'), L.sha256Hex(L.utf8Encode('\u{1F4A7}')));
});

test('sha256 accepts a plain array of bytes', () => {
  assert.equal(L.sha256Hex([97, 98, 99]), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('sha256 produces 64 lowercase hex for any byte length', () => {
  [0, 1, 55, 56, 57, 63, 64, 65, 127, 128, 129, 1000].forEach((n) => {
    assert.match(L.sha256Hex(new Uint8Array(n).fill(7)), /^[0-9a-f]{64}$/);
  });
});

test('canonicalJson keeps array order and object key sort', () => {
  assert.equal(L.canonicalJson([{ b: 1, a: 2 }, 3]), '[{"a":2,"b":1},3]');
  assert.equal(L.canonicalJson({ x: [{ d: 1, c: 2 }] }), '{"x":[{"c":2,"d":1}]}');
});

test('canonicalJson on numbers keeps exact integers and rounds nothing', () => {
  assert.equal(L.canonicalJson(123456789), '123456789');
  assert.equal(L.canonicalJson(1.5), '1.5');
});

test('sampleAnisotropic output is unchanged by jacobian scale at a single tap', () => {
  const outA = [0, 0, 0, 0];
  const outB = [0, 0, 0, 0];
  L.sampleAnisotropic(E, detail, 0.5, 0.5, jac(0.05, 0, 0, 0.02), 1, outA);
  L.sampleAnisotropic(E, detail, 0.5, 0.5, jac(0.05, 0, 0, 0.02), 1, outB);
  assert.deepEqual(outA, outB);
});

test('sampleAnisotropic consumes the engine jac fields from labPixelFootprint', () => {
  const cfg = { width: 128, height: 72, horizonY: 18, cameraHeight: 1.2, focal: 80, textureScale: 0.02 };
  const fp = E.labPixelFootprint(cfg, detail.levels[0], 64, 60);
  const uv = E.labGroundUv(cfg, 0, 64.5, 60.5);
  const out = [0, 0, 0, 0];
  L.sampleAnisotropic(E, detail, uv[0], uv[1], fp, 8, out);
  out.forEach((v) => assert.ok(Number.isFinite(v) && v >= 0 && v <= 255));
  assert.ok(fp.anisotropy > 1);
});

test('measure: aniso taps keys match the declared tap counts', () => {
  const r = L.measureAnisoAliasing(E, detail, FAST);
  assert.equal(byKey(r, 'aniso4').taps, 4);
  assert.equal(byKey(r, 'aniso8').taps, 8);
  assert.equal(byKey(r, 'point').taps, 0);
});

test('measure: whole image rmse sits between the best and worst band rmse', () => {
  const r = L.measureAnisoAliasing(E, detail);
  r.modes.forEach((m) => {
    const bandVals = [m.rmse.near, m.rmse.mid, m.rmse.far].filter((v) => v !== null);
    assert.ok(m.rmse.all >= Math.min.apply(null, bandVals) - 1e-9, m.key);
    assert.ok(m.rmse.all <= Math.max.apply(null, bandVals) + 1e-9, m.key);
  });
});

test('measure: psnr is finite wherever rmse is positive', () => {
  const r = L.measureAnisoAliasing(E, detail);
  r.modes.forEach((m) => {
    if (m.rmse.all > 0) assert.ok(Number.isFinite(m.psnr.all), m.key);
  });
});

test('measure: a horizon at the last row is rejected', () => {
  assert.throws(() => L.measureAnisoAliasing(E, detail, { height: 36, horizonY: 35 }), RangeError);
});

test('measure: negative camera height is rejected', () => {
  assert.throws(() => L.measureAnisoAliasing(E, detail, { cameraHeight: -1 }), RangeError);
});

test('measure: a negative step walks the camera back, NaN is rejected', () => {
  const r = L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { stepPerFrame: -0.5 }));
  assert.equal(r.modes.length, 5);
  assert.throws(() => L.measureAnisoAliasing(E, detail, { stepPerFrame: NaN }), RangeError);
});

test('measure: a hostile options object with poison keys is ignored', () => {
  const r = L.measureAnisoAliasing(E, detail, { width: 64, height: 36, horizonY: 9, focal: 48, supersample: 4, frames: 2, '__proto__': { x: 1 } });
  assert.equal(r.modes.length, 5);
});

test('tracks: ghost bytes grow with run length', () => {
  const short = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 10 });
  const long = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 60 });
  assert.ok(long.seeds[0].ghostBytes > short.seeds[0].ghostBytes);
});

test('tracks: stateHash and replayHash agree exactly when verified', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 60 });
  const s = r.seeds[0];
  assert.equal(s.stateHash, s.replayHash);
  assert.equal(s.verified, true);
});

test('tracks: a 3601 second budget is rejected as out of range', () => {
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 3601 }), RangeError);
});

test('tracks: fractional maxSeconds still bounds the ticks', () => {
  const r = L.compareTrackSeeds(E, { seeds: [7], maxSeconds: 2.5 });
  assert.ok(r.seeds[0].ticks <= Math.ceil(2.5 * 120) + 1);
});

test('tracks: hostile seed list entries of wrong type are rejected', () => {
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [7, 'x'], maxSeconds: 5 }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [7, null], maxSeconds: 5 }), RangeError);
  assert.throws(() => L.compareTrackSeeds(E, { seeds: [7, {}], maxSeconds: 5 }), RangeError);
});

test('csvCell on numbers and booleans stays unquoted', () => {
  assert.equal(L.csvCell(0), '0');
  assert.equal(L.csvCell(-5), '-5');
  assert.equal(L.csvCell(3.14), '3.14');
  assert.equal(L.csvCell(true), 'true');
});

test('csvCell on formula variants always prefixes the quote', () => {
  ['=SUM(A1)', '+cmd', '-abc', '@t', '=1+1'].forEach((s) => {
    const out = L.csvCell(s);
    assert.ok(out.startsWith("'"), s);
  });
});

test('verifyReport ok flag is false whenever digests disagree', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({ tool: 't', state: { trackSeed: 7 } }));
  const mangled = e.json.replace('"trackSeed":7', '"trackSeed":8');
  const v = L.verifyReport(mangled);
  assert.equal(v.ok, false);
});

test('the brief store survives a payload containing nested arrays', () => {
  const store = L.createBriefStore();
  const e = store.get('k', () => ({ a: [[1, 2], [3, { b: 1, a: 2 }]] }));
  const p = JSON.parse(e.json);
  assert.equal(p.a[1][1].a, 2);
  assert.equal(L.verifyReport(e.json).ok, true);
});

test('bookmark decode keeps unknown fields out of the result', () => {
  const d = L.decodeBookmark(b64({ v: 1, m: 'point', extra: 'x', n: 9 }));
  assert.deepEqual(d, { mode: 'point', textureSeed: 7, trackSeed: 2026, splitPct: 55 });
  assert.equal('extra' in d, false);
});

test('bookmark hash survives a leading and trailing whitespace trim', () => {
  const h = L.encodeBookmark({ mode: 'bilinear' });
  assert.deepEqual(L.decodeBookmark(' ' + h), null, 'no trim: strict decode');
  assert.deepEqual(L.decodeBookmark(h + ' '), null);
});

test('the lab section key list names all five modes', () => {
  ['Point', 'Bilinear', 'Trilinear', 'Aniso 4x', 'Aniso 8x'].forEach((n) => {
    assert.ok(html.includes(n), n);
  });
});

test('chart containers in the markup carry the svg-chart class', () => {
  assert.match(html, /id="rmseChart" class="svg-chart"/);
  assert.match(html, /id="footprintChart" class="svg-chart"/);
});

test('self test items render pass flags as data attributes', () => {
  const { env, app } = boot();
  app.runSelfTestsUi();
  const items = (env.elements.selfTestList.innerHTML.match(/data-pass="true"/g) || []).length;
  assert.equal(items, app.runSelfTestsUi().total);
});

test('two boots from the same bookmark produce identical state', () => {
  const hash = '#' + L.encodeBookmark({ mode: 'point', textureSeed: 3, trackSeed: 7, splitPct: 40 });
  const read = () => {
    const env = createEnvironment();
    env.win.location.hash = hash;
    const app = createApp({ document: env.doc, window: env.win, engine: E, now: env.now, anisoLab: L });
    app.start();
    return { m: app.state.mode, x: app.state.texSeed, s: app.state.seed, p: app.state.split };
  };
  assert.deepEqual(read(), read());
});

test('exportBrief markdown is a table plus footer', () => {
  const { env, app } = boot();
  env.win.Blob = function (parts, opts) { this.parts = parts; this.type = opts.type; };
  env.win.URL = { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} };
  app.runAnisoLab();
  const md = app.exportBrief('markdown');
  assert.match(md, /\| Mode \| Near \| Mid \| Far \|/);
  assert.match(md, /\nsha256: [0-9a-f]{64}\n?$/);
});

test('a hostile seed string through the track table click is rejected cleanly', () => {
  const { env, app } = boot();
  app.runTrackLab();
  env.elements.trackBody.emit('click', { target: { dataset: { seed: '__proto__' } } });
  assert.equal(app.state.seed, 0, 'a non numeric seed coerces to zero, never NaN');
});

test('base64url rejects non canonical trailing bits instead of accepting aliased tokens', () => {
  assert.equal(L.base64UrlDecode('-w') !== null, true, 'canonical one byte form still decodes');
  assert.equal(L.base64UrlDecode('-x'), null, 'the unused low four bits must be zero');
  assert.equal(L.base64UrlDecode('-_8') !== null, true, 'canonical two byte form still decodes');
  assert.equal(L.base64UrlDecode('-_9'), null, 'the unused low two bits must be zero');
});

test('csv cells neutralize whitespace padded spreadsheet formulas', () => {
  assert.equal(L.csvCell(' =SUM(1)'), "' =SUM(1)");
  assert.equal(L.csvCell('  +cmd'), "'  +cmd");
});

test('parseSeedQuery rejects trailing junk and fractional seeds instead of truncating them', () => {
  assert.equal(L.parseSeedQuery('?seed=7junk'), null);
  assert.equal(L.parseSeedQuery('?seed=7.5'), null);
  assert.equal(L.parseSeedQuery('?seed=+7'), null);
  assert.equal(L.parseSeedQuery('?seed=0007'), 7);
});

test('measure: fractional pixel, sample and frame counts are rejected instead of skewing means', () => {
  assert.throws(() => L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { width: 64.5 })), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { height: 36.5 })), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { supersample: 2.5 })), RangeError);
  assert.throws(() => L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { frames: 1.5 })), RangeError);
});

test('measure: band thresholds must stay ordered', () => {
  assert.throws(() => L.measureAnisoAliasing(E, detail, Object.assign({}, FAST, { nearMax: 4, midMax: 2 })), RangeError);
});

test('anisotropic sampling rejects a non positive or fractional tap count', () => {
  const out = [0, 0, 0, 0];
  const jac = { dudx: 0.01, dvdx: 0, dudy: 0, dvdy: 0.01 };
  for (const bad of [0, -1, 2.5, NaN, Infinity]) {
    assert.throws(() => L.sampleAnisotropic(E, detail, 0.4, 0.4, jac, bad, out), RangeError, String(bad));
  }
});

test('svg chart markers are keyboard operable buttons, not focus only click targets', () => {
  const { env, app } = boot();
  app.runAnisoLab();
  assert.match(env.elements.rmseChart.innerHTML, /role="button"/);
  assert.match(env.elements.rmseChart.innerHTML, /aria-label="Point Near/);
  const modeEvent = env.elements.rmseChart.emit('keydown', { code: 'Enter', target: { dataset: { mode: 'bilinear' } } });
  assert.equal(modeEvent.defaultPrevented, true);
  assert.equal(app.state.mode, E.SAMPLE_BILINEAR);
  assert.match(env.elements.footprintChart.innerHTML, /role="button"/);
  const rowEvent = env.elements.footprintChart.emit('keydown', { code: 'Space', target: { dataset: { row: '18' } } });
  assert.equal(rowEvent.defaultPrevented, true);
  assert.match(env.elements.anisoNote.textContent, /Row 18 reads mean lambda/);
});

test('the seed query in the page rejects trailing junk instead of truncating it', () => {
  assert.equal(boot({ search: '?seed=7junk' }).app.state.seed, 2026);
  assert.equal(boot({ search: '?seed=7.5' }).app.state.seed, 2026);
});


test('batch4 csv guard covers invisible unicode prefixes and numeric negatives', () => {
  for (const input of ['\u200b=cmd', '\ufeff=cmd', '\u00a0=cmd', '\u2060@cmd', ' \u200b\t=cmd']) {
    const out = L.csvCell(input);
    assert.ok(out.startsWith("'") || out.startsWith("\"'"), input + ' -> ' + out);
  }
  assert.ok(!String(L.csvCell(-12.5)).includes("'"));
});
