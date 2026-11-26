/*
 * Anisotropic filter and track physics telemetry lab for Mipmap Arcade.
 * Pure JavaScript with no dependencies: runs as a browser global (AnisoLab) and
 * as a Node module so the same code is measured in the page and checked by
 * node:test. No DOM access, no unseeded randomness, no clock reads: every
 * result is deterministic.
 *
 * Contents: a five mode aliasing comparator (point, bilinear, trilinear and two
 * anisotropic filters that place taps along the major axis of the exact pixel
 * footprint and read the trilinear mip level selected by the minor axis
 * length), a five seed pace car and ghost replay determinism comparator, a
 * FIPS 180-4 SHA-256 implementation, a digest stamped JSON/CSV/Markdown
 * exporter, a strict #ma= bookmark codec, and the in page self tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AnisoLab = factory();
  }
}(typeof self === 'undefined' ? this : self, function () {
  'use strict';

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /* ------------------------------------------------------------------ */
  /* UTF-8 and base64url                                                 */
  /* ------------------------------------------------------------------ */

  /* Unpaired surrogates encode as U+FFFD so the output is always valid. */
  function utf8Encode(text) {
    const s = String(text);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let cp = s.charCodeAt(i);
      if (cp >= 0xD800 && cp <= 0xDFFF) {
        const lo = cp <= 0xDBFF && i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        if (lo >= 0xDC00 && lo <= 0xDFFF) {
          cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
          i++;
        } else {
          cp = 0xFFFD;
        }
      }
      if (cp < 0x80) {
        out.push(cp);
      } else if (cp < 0x800) {
        out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
      } else if (cp < 0x10000) {
        out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      } else {
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      }
    }
    return Uint8Array.from(out);
  }

  /* Invalid sequences decode as U+FFFD so decoding never throws. */
  function utf8Decode(bytes) {
    let s = '';
    let i = 0;
    while (i < bytes.length) {
      const b = bytes[i];
      let cp = 0;
      let n = 0;
      if (b < 0x80) {
        cp = b;
        n = 1;
      } else if (b >= 0xC0 && b < 0xE0) {
        cp = b & 0x1F;
        n = 2;
      } else if (b >= 0xE0 && b < 0xF0) {
        cp = b & 0x0F;
        n = 3;
      } else if (b >= 0xF0 && b < 0xF8) {
        cp = b & 0x07;
        n = 4;
      } else {
        cp = 0xFFFD;
        n = 1;
      }
      let ok = n === 1 ? cp !== 0xFFFD : true;
      if (n > 1) {
        if (i + n > bytes.length) {
          ok = false;
        } else {
          for (let k = 1; k < n; k++) {
            const c = bytes[i + k];
            if ((c & 0xC0) !== 0x80) {
              ok = false;
              break;
            }
            cp = (cp << 6) | (c & 0x3F);
          }
          if (ok && (cp < 0x80 || (n === 2 && cp < 0x80) || (n === 3 && cp < 0x800) ||
              (n === 4 && cp < 0x10000) || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF))) {
            ok = false;
          }
        }
      }
      if (!ok) {
        s += String.fromCharCode(0xFFFD);
        i += 1;
        continue;
      }
      if (cp < 0x10000) {
        s += String.fromCharCode(cp);
      } else {
        cp -= 0x10000;
        s += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
      }
      i += n;
    }
    return s;
  }

  const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function base64UrlEncode(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const b1 = i + 1 < bytes.length ? bytes[i + 1] : -1;
      const b2 = i + 2 < bytes.length ? bytes[i + 2] : -1;
      s += B64URL.charAt(b0 >> 2);
      s += B64URL.charAt(((b0 & 3) << 4) | (b1 >= 0 ? b1 >> 4 : 0));
      if (b1 >= 0) s += B64URL.charAt(((b1 & 15) << 2) | (b2 >= 0 ? b2 >> 6 : 0));
      if (b2 >= 0) s += B64URL.charAt(b2 & 63);
    }
    return s;
  }

  /* Fail closed: any character outside the alphabet, a bad length, or non-zero
     trailing bits gives null. The trailing-bit check keeps exactly one textual
     form for each byte string, which strict bookmark verification depends on. */
  function base64UrlDecode(text) {
    if (typeof text !== 'string' || text.length === 0 || text.length % 4 === 1) return null;
    const vals = [];
    for (let i = 0; i < text.length; i++) {
      const v = B64URL.indexOf(text.charAt(i));
      if (v < 0) return null;
      vals.push(v);
    }
    if (text.length % 4 === 2 && (vals[vals.length - 1] & 0x0F) !== 0) return null;
    if (text.length % 4 === 3 && (vals[vals.length - 1] & 0x03) !== 0) return null;
    const out = [];
    for (let i = 0; i < vals.length; i += 4) {
      const a = vals[i];
      const b = vals[i + 1];
      const c = i + 2 < vals.length ? vals[i + 2] : -1;
      const d = i + 3 < vals.length ? vals[i + 3] : -1;
      out.push((a << 2) | (b >> 4));
      if (c >= 0) out.push(((b & 15) << 4) | (c >> 2));
      if (d >= 0) out.push(((c & 3) << 6) | d);
    }
    return Uint8Array.from(out);
  }

  /* ------------------------------------------------------------------ */
  /* SHA-256 (FIPS 180-4)                                                */
  /* ------------------------------------------------------------------ */

  const SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  /** Returns the lowercase hex digest of a Uint8Array or a UTF-8 string. */
  function sha256Hex(input) {
    const bytes = typeof input === 'string' ? utf8Encode(input) : input;
    const bitLen = bytes.length * 8;
    const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const tail = new DataView(padded.buffer, padded.length - 8, 8);
    tail.setUint32(0, Math.floor(bitLen / 4294967296));
    tail.setUint32(4, bitLen >>> 0);

    const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const w = new Array(64);
    const view = new DataView(padded.buffer);
    for (let block = 0; block < padded.length; block += 64) {
      for (let t = 0; t < 16; t++) w[t] = view.getUint32(block + t * 4);
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      let a = h[0];
      let b = h[1];
      let c = h[2];
      let d = h[3];
      let e = h[4];
      let f = h[5];
      let g = h[6];
      let hh = h[7];
      for (let t = 0; t < 64; t++) {
        const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + s1 + ch + SHA_K[t] + w[t]) | 0;
        const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (s0 + maj) | 0;
        hh = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0;
      h[1] = (h[1] + b) | 0;
      h[2] = (h[2] + c) | 0;
      h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0;
      h[5] = (h[5] + f) | 0;
      h[6] = (h[6] + g) | 0;
      h[7] = (h[7] + hh) | 0;
    }
    let hex = '';
    for (let i = 0; i < 8; i++) {
      hex += ('0000000' + (h[i] >>> 0).toString(16)).slice(-8);
    }
    return hex;
  }

  /* ------------------------------------------------------------------ */
  /* Canonical JSON: sorted keys, rounded numbers, no undefined values   */
  /* ------------------------------------------------------------------ */

  /* Numbers round to four decimals; non finite values become readable tokens. */
  function shapeNumbers(value) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return value > 0 ? 'exact' : (value < 0 ? '-exact' : 'nan');
      return value === 0 ? 0 : Math.round(value * 10000) / 10000;
    }
    if (Array.isArray(value)) {
      const out = new Array(value.length);
      for (let i = 0; i < value.length; i++) out[i] = shapeNumbers(value[i]);
      return out;
    }
    if (value && typeof value === 'object') {
      const out = {};
      for (const k of Object.keys(value)) {
        const v = shapeNumbers(value[k]);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    return value === undefined || typeof value === 'function' ? undefined : value;
  }

  function canonicalJson(value) {
    function ser(v) {
      if (v === null) return 'null';
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) return '"nonfinite"';
        return JSON.stringify(v === 0 ? 0 : v);
      }
      if (typeof v === 'string') return JSON.stringify(v);
      if (typeof v === 'boolean') return String(v);
      if (Array.isArray(v)) {
        let s = '[';
        for (let i = 0; i < v.length; i++) {
          if (i) s += ',';
          s += ser(v[i]);
        }
        return s + ']';
      }
      if (typeof v === 'object') {
        const keys = Object.keys(v).sort();
        const parts = [];
        for (let i = 0; i < keys.length; i++) {
          const s = ser(v[keys[i]]);
          if (s !== undefined) parts.push(JSON.stringify(keys[i]) + ':' + s);
        }
        return '{' + parts.join(',') + '}';
      }
      return undefined;
    }
    return ser(value);
  }

  /* ------------------------------------------------------------------ */
  /* Anisotropic filtering                                               */
  /* ------------------------------------------------------------------ */

  const ANISO_MODES = [
    { key: 'point', name: 'Point', engineMode: 0, taps: 0 },
    { key: 'bilinear', name: 'Bilinear', engineMode: 1, taps: 0 },
    { key: 'trilinear', name: 'Trilinear', engineMode: 2, taps: 0 },
    { key: 'aniso4', name: 'Aniso 4x', engineMode: -1, taps: 4 },
    { key: 'aniso8', name: 'Aniso 8x', engineMode: -1, taps: 8 }
  ];
  const BAND_IDS = ['near', 'mid', 'far'];

  /**
   * Classic anisotropic filtering: up to maxTaps trilinear taps spread along the
   * major axis of the pixel footprint, each read at the mip level the minor axis
   * selects. Magnified footprints (every axis below one texel) fall back to a
   * single bilinear read, which keeps anisotropic modes exactly equal to
   * bilinear in the near band, matching how hardware filters behave.
   * jac carries the normalized texture derivatives of the pixel
   * (dudx, dvdx, dudy, dvdy); texel lengths come from the level 0 size.
   */
  function sampleAnisotropic(E, pyramid, u, v, jac, maxTaps, out) {
    if (!Number.isInteger(maxTaps) || maxTaps < 1 || maxTaps > 64) {
      throw new RangeError('maxTaps must be an integer from 1 to 64');
    }
    const base = pyramid.levels[0];
    const ax = jac.dudx * base.width;
    const ay = jac.dvdx * base.height;
    const bx = jac.dudy * base.width;
    const by = jac.dvdy * base.height;
    const lenX = Math.hypot(ax, ay);
    const lenY = Math.hypot(bx, by);
    const xMajor = lenX >= lenY;
    const lenMajor = xMajor ? lenX : lenY;
    const lenMinor = xMajor ? lenY : lenX;
    if (!(lenMajor > 1) || !(lenMinor > 0)) {
      return E.sampleBilinear(base, u, v, out);
    }
    const mx = xMajor ? ax : bx;
    const my = xMajor ? ay : by;
    const lamMinor = clamp(Math.log2(lenMinor), 0, pyramid.maxLevel);
    const n = Math.min(maxTaps, Math.max(1, Math.ceil(lenMajor / lenMinor - 1e-9)));
    const du = mx / base.width;
    const dv = my / base.height;
    const tap = [0, 0, 0, 0];
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n - 0.5;
      E.sampleTrilinearMipmap(pyramid, u + t * du, v + t * dv, lamMinor, tap);
      r += tap[0];
      g += tap[1];
      b += tap[2];
      a += tap[3];
    }
    out[0] = r / n;
    out[1] = g / n;
    out[2] = b / n;
    out[3] = a / n;
    return out;
  }

  const CFG_FIELDS = ['width', 'height', 'horizonY', 'focal', 'cameraHeight', 'textureScale',
    'supersample', 'frames', 'stepPerFrame', 'nearMax', 'midMax'];

  /**
   * Five mode version of the engine filter lab. The reference is the same
   * supersampled box of level 0, bands split by lambda, and flicker is the RMS
   * frame to frame change of each mode's per pixel error while the camera
   * creeps forward. Adds per row lambda and footprint anisotropy means for the
   * footprint chart. Deterministic for a given pyramid and config.
   */
  function measureAnisoAliasing(E, pyramid, options) {
    if (!pyramid || !pyramid.levels || !pyramid.levels.length || !pyramid.levels[0]) {
      throw new TypeError('a mipmap pyramid is required');
    }
    const cfg = Object.assign({}, E.LAB_DEFAULTS, options || {});
    for (let i = 0; i < CFG_FIELDS.length; i++) {
      if (!isFiniteNumber(cfg[CFG_FIELDS[i]])) {
        throw new RangeError('lab config ' + CFG_FIELDS[i] + ' must be a finite number');
      }
    }
    if (!(cfg.width >= 1 && cfg.height >= 1)) throw new RangeError('the lab frame must be at least 1 by 1');
    const integerFields = ['width', 'height', 'supersample', 'frames'];
    for (let i = 0; i < integerFields.length; i++) {
      const key = integerFields[i];
      if (!Number.isInteger(cfg[key])) throw new RangeError('lab config ' + key + ' must be an integer');
    }
    if (cfg.nearMax > cfg.midMax) throw new RangeError('nearMax must not exceed midMax');
    if (!(cfg.focal > 0)) throw new RangeError('focal must be positive');
    if (!(cfg.cameraHeight > 0)) throw new RangeError('cameraHeight must be positive');
    if (!(cfg.textureScale > 0)) throw new RangeError('textureScale must be positive');
    if (!(cfg.frames >= 1)) throw new RangeError('frames must be at least one');
    if (!(cfg.horizonY >= 0 && cfg.horizonY < cfg.height - 1)) {
      throw new RangeError('horizonY must leave at least one ground row');
    }
    const base = pyramid.levels[0];
    if (!(base.width > 0 && base.height > 0)) throw new RangeError('texture base must be positive');

    const W = Math.floor(cfg.width);
    const rows = [];
    for (let y = 0; y < cfg.height; y++) {
      if (y + 0.5 - cfg.horizonY > 0.001) rows.push(y);
    }
    const pixelCount = rows.length * W;
    const band = new Uint8Array(pixelCount);
    const lambdas = new Float32Array(pixelCount);
    const jac = new Float64Array(pixelCount * 4);
    const bandStats = BAND_IDS.map(function (id) {
      return { id: id, pixels: 0, lambdaSum: 0, anisotropySum: 0 };
    });
    const rowStats = rows.map(function (y) {
      return { y: y, pixels: 0, lambdaSum: 0, anisotropySum: 0 };
    });
    let p = 0;
    for (let r = 0; r < rows.length; r++) {
      for (let x = 0; x < W; x++, p++) {
        const fp = E.labPixelFootprint(cfg, base, x, rows[r]);
        const b = fp.lambda <= cfg.nearMax ? 0 : fp.lambda <= cfg.midMax ? 1 : 2;
        band[p] = b;
        lambdas[p] = fp.lambda;
        jac[p * 4] = fp.dudx;
        jac[p * 4 + 1] = fp.dvdx;
        jac[p * 4 + 2] = fp.dudy;
        jac[p * 4 + 3] = fp.dvdy;
        bandStats[b].pixels++;
        bandStats[b].lambdaSum += fp.lambda;
        bandStats[b].anisotropySum += fp.anisotropy;
        rowStats[r].pixels++;
        rowStats[r].lambdaSum += fp.lambda;
        rowStats[r].anisotropySum += fp.anisotropy;
      }
    }

    const S = Math.max(1, Math.floor(cfg.supersample));
    const tex = [0, 0, 0, 0];
    const ref = new Float64Array(pixelCount);
    const j4 = { dudx: 0, dvdx: 0, dudy: 0, dvdy: 0 };
    const modeErr = ANISO_MODES.map(function () {
      return { sq: [0, 0, 0], prev: new Float64Array(pixelCount), flickerSq: 0, flickerN: 0 };
    });

    for (let f = 0; f < cfg.frames; f++) {
      const camX = f * cfg.stepPerFrame / cfg.textureScale / base.width;
      p = 0;
      for (let r = 0; r < rows.length; r++) {
        const y = rows[r];
        for (let x = 0; x < W; x++, p++) {
          let acc = 0;
          for (let j = 0; j < S; j++) {
            const sy = y + (j + 0.5) / S;
            for (let i = 0; i < S; i++) {
              const uv = E.labGroundUv(cfg, camX, x + (i + 0.5) / S, sy);
              E.sampleNearest(base, uv[0], uv[1], tex);
              acc += tex[0];
            }
          }
          ref[p] = acc / (S * S);
          const centre = E.labGroundUv(cfg, camX, x + 0.5, y + 0.5);
          j4.dudx = jac[p * 4];
          j4.dvdx = jac[p * 4 + 1];
          j4.dudy = jac[p * 4 + 2];
          j4.dvdy = jac[p * 4 + 3];
          for (let m = 0; m < ANISO_MODES.length; m++) {
            const spec = ANISO_MODES[m];
            if (spec.taps > 0) {
              sampleAnisotropic(E, pyramid, centre[0], centre[1], j4, spec.taps, tex);
            } else {
              E.sampleTexture(pyramid, spec.engineMode, centre[0], centre[1], lambdas[p], tex);
            }
            const err = tex[0] - ref[p];
            const st = modeErr[m];
            st.sq[band[p]] += err * err;
            if (f > 0) {
              const d = err - st.prev[p];
              st.flickerSq += d * d;
              st.flickerN++;
            }
            st.prev[p] = err;
          }
        }
      }
    }

    const psnr = function (rmse) {
      return rmse > 0 ? 20 * Math.log10(255 / rmse) : Infinity;
    };
    const modes = ANISO_MODES.map(function (spec, m) {
      const st = modeErr[m];
      const rmse = {};
      const out = { key: spec.key, name: spec.name, taps: spec.taps, rmse: rmse, psnr: {}, flicker: 0 };
      let total = 0;
      for (let b = 0; b < 3; b++) {
        const n = bandStats[b].pixels * cfg.frames;
        rmse[BAND_IDS[b]] = n > 0 ? Math.sqrt(st.sq[b] / n) : null;
        out.psnr[BAND_IDS[b]] = rmse[BAND_IDS[b]] === null ? null : psnr(rmse[BAND_IDS[b]]);
        total += st.sq[b];
      }
      rmse.all = Math.sqrt(total / (pixelCount * cfg.frames));
      out.psnr.all = psnr(rmse.all);
      out.flicker = st.flickerN > 0 ? Math.sqrt(st.flickerSq / st.flickerN) : 0;
      return out;
    });

    return {
      config: {
        width: W,
        height: cfg.height,
        horizonY: cfg.horizonY,
        focal: cfg.focal,
        cameraHeight: cfg.cameraHeight,
        textureScale: cfg.textureScale,
        supersample: S,
        frames: cfg.frames,
        stepPerFrameTexels: cfg.stepPerFrame,
        textureSize: base.width,
        textureSeed: isFiniteNumber(cfg.texSeed) ? cfg.texSeed >>> 0 : null,
        modes: ANISO_MODES.length
      },
      groundPixels: pixelCount,
      bands: bandStats.map(function (b) {
        return {
          id: b.id,
          pixels: b.pixels,
          meanLambda: b.pixels ? b.lambdaSum / b.pixels : null,
          meanAnisotropy: b.pixels ? b.anisotropySum / b.pixels : null
        };
      }),
      rows: rowStats.map(function (r) {
        return {
          y: r.y,
          pixels: r.pixels,
          meanLambda: r.pixels ? r.lambdaSum / r.pixels : null,
          meanAnisotropy: r.pixels ? r.anisotropySum / r.pixels : null
        };
      }),
      modes: modes
    };
  }

  /* ------------------------------------------------------------------ */
  /* Five seed pace car and ghost determinism comparator                 */
  /* ------------------------------------------------------------------ */

  const TRACK_LAB_DEFAULTS = { seeds: [7, 13, 42, 99, 1337], maxSeconds: 200, maxSeeds: 16 };

  function framesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  /**
   * Runs a bounded deterministic 120 Hz pace car lap series on each seed and
   * proves the run length encoded ghost replays to the bit identical state:
   * the decoded frames must equal the recorded log and the replayed race must
   * hash to the same FNV-1a state hash. Reports the circuit length, the peak
   * curvature, the top speed reached and the finishing time per seed.
   */
  function compareTrackSeeds(E, options) {
    const o = Object.assign({}, TRACK_LAB_DEFAULTS, options || {});
    if (!Array.isArray(o.seeds)) throw new TypeError('seeds must be an array');
    if (o.seeds.length < 1 || o.seeds.length > o.maxSeeds) {
      throw new RangeError('seeds needs between one and ' + o.maxSeeds + ' entries');
    }
    if (!(isFiniteNumber(o.maxSeconds) && o.maxSeconds > 0 && o.maxSeconds <= 3600)) {
      throw new RangeError('maxSeconds must be a finite number in (0, 3600]');
    }
    const steps = Math.round(o.maxSeconds / E.FIXED_DT);
    const rows = o.seeds.map(function (rawSeed) {
      if (!isFiniteNumber(rawSeed)) throw new RangeError('each seed must be a finite number');
      const seed = rawSeed >>> 0;
      const race = E.createRace(seed);
      let peakSpeed = 0;
      let maxOffset = 0;
      for (let i = 0; i < steps && race.phase !== 'finished'; i++) {
        E.stepRace(race, E.computePaceInput(race), E.FIXED_DT);
        if (race.car.speed > peakSpeed) peakSpeed = race.car.speed;
        const off = Math.abs(race.progress.offset);
        if (off > maxOffset) maxOffset = off;
      }
      let maxCurvature = 0;
      for (let i = 0; i < race.track.count; i++) {
        const c = Math.abs(race.track.curvature[i]);
        if (c > maxCurvature) maxCurvature = c;
      }
      const bytes = E.encodeGhostReplay(seed, race.inputLog);
      const decoded = E.decodeGhostReplay(bytes);
      const replay = E.replayRace(decoded.seed, decoded.frames);
      const stateHash = E.hashRaceState(race);
      const replayHash = E.hashRaceState(replay);
      const framesExact = decoded.seed === seed && framesEqual(decoded.frames, race.inputLog);
      return {
        seed: seed,
        finished: race.phase === 'finished',
        laps: race.lap,
        lapTime: race.phase === 'finished' ? race.time : null,
        ticks: race.tick,
        circuitLength: race.track.length,
        maxCurvature: maxCurvature,
        peakSpeed: peakSpeed,
        maxOffset: maxOffset,
        ghostBytes: bytes.length,
        stateHash: stateHash,
        replayHash: replayHash,
        stateExact: stateHash === replayHash,
        framesExact: framesExact,
        verified: stateHash === replayHash && framesExact
      };
    });
    let verified = true;
    for (let i = 0; i < rows.length; i++) {
      if (!rows[i].verified) verified = false;
    }
    return { seeds: rows, count: rows.length, allVerified: verified, stepHz: 1 / E.FIXED_DT };
  }

  /* ------------------------------------------------------------------ */
  /* Digest stamped exporter                                             */
  /* ------------------------------------------------------------------ */

  /**
   * One cached, digest stamped brief per state key. The on page fingerprint,
   * the JSON export, the CSV provenance header and the Markdown footer all read
   * the same cached digest, so they can never drift apart.
   */
  function createBriefStore() {
    const cache = new Map();
    return {
      size: function () { return cache.size; },
      has: function (key) { return cache.has(key); },
      clear: function () { cache.clear(); },
      get: function (key, produce) {
        if (typeof key !== 'string' || key.length === 0) {
          throw new TypeError('a non empty state key is required');
        }
        if (cache.has(key)) return cache.get(key);
        if (typeof produce !== 'function') throw new TypeError('a payload producer is required');
        const payload = shapeNumbers(produce());
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new TypeError('the brief payload must be a plain object');
        }
        const digest = sha256Hex(utf8Encode(canonicalJson(payload)));
        const stamped = Object.assign({}, payload, { sha256: digest });
        const entry = {
          digest: digest,
          payload: stamped,
          json: canonicalJson(stamped) + '\n',
          csv: briefCsv(payload, digest),
          markdown: briefMarkdown(payload, digest)
        };
        cache.set(key, entry);
        return entry;
      }
    };
  }

  /* Formula safe: dangerous leading characters get a quote prefix unless the
     cell is a plain number, and commas, quotes and line breaks force quoting. */
  function csvCell(v) {
    let s = v === null || v === undefined ? '' : String(v);
    const numeric = s !== '' && Number.isFinite(Number(s));
    if (!numeric && /^[\s\p{Cf}\p{Cc}]*[=+\-@\t\r]/u.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function briefCsv(payload, digest) {
    const st = payload.state || {};
    const lines = [
      '# mipmap-arcade telemetry brief',
      '# sha256 ' + digest,
      '# state mode=' + (st.mode || 'trilinear') + ' texture-seed=' + (st.textureSeed === undefined ? 'n/a' : st.textureSeed) +
        ' track-seed=' + (st.trackSeed === undefined ? 'n/a' : st.trackSeed) + ' split=' + (st.splitPct === undefined ? 'n/a' : st.splitPct)
    ];
    if (payload.filters && payload.filters.modes) {
      lines.push('section,mode,near,mid,far,psnr,flicker');
      payload.filters.modes.forEach(function (m) {
        lines.push(['filter', m.name, cellOrBlank(m.rmse.near), cellOrBlank(m.rmse.mid), cellOrBlank(m.rmse.far),
          cellOrBlank(m.psnr.all), m.flicker].map(csvCell).join(','));
      });
      lines.push('section,band,pixels,mean-lambda,mean-anisotropy');
      (payload.filters.bands || []).forEach(function (b) {
        lines.push(['band', b.id, b.pixels, cellOrBlank(b.meanLambda), cellOrBlank(b.meanAnisotropy)].map(csvCell).join(','));
      });
    }
    if (payload.tracks && payload.tracks.seeds) {
      lines.push('section,seed,length,max-curve,peak-speed,lap-time,laps,ticks,ghost-bytes,verified');
      payload.tracks.seeds.forEach(function (r) {
        lines.push(['track', r.seed, r.circuitLength, r.maxCurvature, r.peakSpeed,
          cellOrBlank(r.lapTime), r.laps, r.ticks, r.ghostBytes, r.verified].map(csvCell).join(','));
      });
    }
    return lines.join('\n') + '\n';
  }

  function cellOrBlank(v) {
    return v === null || v === undefined ? '' : v;
  }

  function briefMarkdown(payload, digest) {
    const st = payload.state || {};
    const lines = [
      '## Mipmap Arcade telemetry brief',
      '',
      'Mode ' + (st.mode || 'trilinear') + ', texture seed ' + (st.textureSeed === undefined ? 'n/a' : st.textureSeed) +
        ', track seed ' + (st.trackSeed === undefined ? 'n/a' : st.trackSeed) + ', split ' + (st.splitPct === undefined ? 'n/a' : st.splitPct) + '%.',
      ''
    ];
    if (payload.filters && payload.filters.modes) {
      lines.push('| Mode | Near | Mid | Far | PSNR | Flicker |');
      lines.push('| --- | --- | --- | --- | --- | --- |');
      payload.filters.modes.forEach(function (m) {
        lines.push('| ' + m.name + ' | ' + cellOrBlank(m.rmse.near) + ' | ' + cellOrBlank(m.rmse.mid) + ' | ' +
          cellOrBlank(m.rmse.far) + ' | ' + cellOrBlank(m.psnr.all) + ' | ' + m.flicker + ' |');
      });
      lines.push('');
    }
    if (payload.tracks && payload.tracks.seeds) {
      lines.push('| Seed | Length | Max curve | Peak speed | Lap time | Verified |');
      lines.push('| --- | --- | --- | --- | --- | --- |');
      payload.tracks.seeds.forEach(function (r) {
        lines.push('| ' + r.seed + ' | ' + r.circuitLength + ' | ' + r.maxCurvature + ' | ' + r.peakSpeed +
          ' | ' + cellOrBlank(r.lapTime) + ' | ' + r.verified + ' |');
      });
      lines.push('');
    }
    lines.push('sha256: ' + digest);
    return lines.join('\n') + '\n';
  }

  /** Recomputes the digest over an exported JSON brief and compares it to the stamped one. */
  function verifyReport(jsonText) {
    let parsed;
    try {
      parsed = JSON.parse(String(jsonText));
    } catch (err) {
      return { ok: false, reason: 'the brief is not valid JSON' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: 'the brief is not an object' };
    }
    const claimed = parsed.sha256;
    if (typeof claimed !== 'string' || !/^[0-9a-f]{64}$/.test(claimed)) {
      return { ok: false, reason: 'the brief has no well formed sha256 field' };
    }
    const copy = {};
    for (const k of Object.keys(parsed)) {
      if (k !== 'sha256') copy[k] = parsed[k];
    }
    const computed = sha256Hex(utf8Encode(canonicalJson(copy)));
    return { ok: computed === claimed, digest: computed, claimed: claimed };
  }

  /* ------------------------------------------------------------------ */
  /* #ma= bookmark codec                                                 */
  /* ------------------------------------------------------------------ */

  const BOOKMARK_MODES = ['point', 'bilinear', 'trilinear', 'aniso4', 'aniso8'];
  const BOOKMARK_DEFAULTS = { mode: 'trilinear', textureSeed: 7, trackSeed: 2026, splitPct: 55 };
  const DANGER_KEYS = { '__proto__': true, 'constructor': true, 'prototype': true };

  function ownKey(obj, k) {
    return Object.prototype.hasOwnProperty.call(obj, k) && !DANGER_KEYS[k];
  }

  /** Serializes a lab bookmark to a strict ma= base64url JSON token. */
  function encodeBookmark(state) {
    const s = state || {};
    const m = BOOKMARK_MODES.indexOf(s.mode) >= 0 ? s.mode : BOOKMARK_DEFAULTS.mode;
    const x = isFiniteNumber(s.textureSeed) && s.textureSeed >= 0 ? s.textureSeed >>> 0 : BOOKMARK_DEFAULTS.textureSeed;
    const track = isFiniteNumber(s.trackSeed) && s.trackSeed >= 0 ? s.trackSeed >>> 0 : BOOKMARK_DEFAULTS.trackSeed;
    const p = isFiniteNumber(s.splitPct) ? clamp(Math.round(s.splitPct), 0, 100) : BOOKMARK_DEFAULTS.splitPct;
    return 'ma=' + base64UrlEncode(utf8Encode(JSON.stringify({ v: 1, m: m, x: x, s: track, p: p })));
  }

  /**
   * Decodes an ma= token. Fail closed: malformed base64url, bad JSON, a foreign
   * version, a dangerous own key (__proto__, constructor, prototype), a mode
   * outside the five known ones, or a present-but-wrong-typed field all return
   * null. Missing fields take the documented defaults.
   */
  function decodeBookmark(raw) {
    if (typeof raw !== 'string') return null;
    let t = raw;
    if (t.charAt(0) === '#') t = t.slice(1);
    if (t.slice(0, 3) !== 'ma=' || t.length > 400) return null;
    const bytes = base64UrlDecode(t.slice(3));
    if (!bytes) return null;
    let parsed;
    try {
      parsed = JSON.parse(utf8Decode(bytes));
    } catch (err) {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const keys = Object.keys(parsed);
    for (let i = 0; i < keys.length; i++) {
      if (DANGER_KEYS[keys[i]]) return null;
    }
    if (parsed.v !== 1) return null;
    const m = ownKey(parsed, 'm') ? parsed.m : BOOKMARK_DEFAULTS.mode;
    if (typeof m !== 'string' || BOOKMARK_MODES.indexOf(m) < 0) return null;
    const x = ownKey(parsed, 'x') ? parsed.x : BOOKMARK_DEFAULTS.textureSeed;
    const s = ownKey(parsed, 's') ? parsed.s : BOOKMARK_DEFAULTS.trackSeed;
    const p = ownKey(parsed, 'p') ? parsed.p : BOOKMARK_DEFAULTS.splitPct;
    if (!isFiniteNumber(x) || !isFiniteNumber(s) || !isFiniteNumber(p)) return null;
    if (x < 0 || s < 0 || p < 0 || p > 100) return null;
    return { mode: m, textureSeed: x >>> 0, trackSeed: s >>> 0, splitPct: p };
  }

  /** Preserves the existing ?seed= behaviour: a positive integer, normalized to uint32. */
  function parseSeedQuery(search) {
    if (typeof search !== 'string' || search.charAt(0) !== '?') return null;
    let params;
    try {
      params = new URLSearchParams(search);
    } catch (err) {
      return null;
    }
    const raw = params.get('seed');
    if (raw === null || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return n > 0 && Number.isFinite(n) ? n >>> 0 : null;
  }

  /* ------------------------------------------------------------------ */
  /* In page self tests                                                  */
  /* ------------------------------------------------------------------ */

  const SHA_KATS = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1']
  ];

  function flatPyramid(E, size, value) {
    const data = new Uint8ClampedArray(size * size * 4).fill(value);
    return E.buildMipmapPyramid({ width: size, height: size, data: data });
  }

  /**
   * Deterministic self checks for the page: SHA-256 vectors, filter invariants,
   * the ghost replay proof, CSV escaping, tamper detection and the bookmark
   * codec. Returns { passed, total, results } where results lists every check.
   */
  function runSelfTests(E, options) {
    const o = Object.assign({
      lab: { width: 64, height: 36, horizonY: 9, focal: 48, supersample: 4, frames: 4 },
      trackSeeds: [7, 13],
      maxSeconds: 45
    }, options || {});
    const results = [];
    const check = function (name, fn) {
      try {
        const detail = fn();
        results.push({ name: name, pass: true, detail: typeof detail === 'string' ? detail : 'ok' });
      } catch (err) {
        results.push({ name: name, pass: false, detail: err && err.message ? err.message : String(err) });
      }
    };
    const eq = function (a, b, msg) {
      if (a !== b) throw new Error((msg || 'mismatch') + ': ' + a + ' !== ' + b);
    };
    const near = function (a, b, eps, msg) {
      if (!(Math.abs(a - b) <= eps)) throw new Error((msg || 'not close') + ': ' + a + ' vs ' + b);
    };

    SHA_KATS.forEach(function (kat, i) {
      check('sha256 kat ' + (i + 1), function () {
        eq(sha256Hex(kat[0]), kat[1], 'digest');
        return 'vector ' + (i + 1) + ' matches';
      });
    });
    check('sha256 million a kat', function () {
      const bytes = new Uint8Array(1000000).fill(0x61);
      eq(sha256Hex(bytes), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0', 'digest');
      return 'long vector matches';
    });
    check('utf8 round trip', function () {
      const s = 'LodZero ma= bookmark ~ASCII and \u00e9\u20ac';
      eq(utf8Decode(utf8Encode(s)), s, 'round trip');
      return 'text survives';
    });

    const detail = E.buildMipmapPyramid(E.generateDetailTexture(256, 7));
    const fast = o.lab;
    const byKey = function (r, key) {
      for (let i = 0; i < r.modes.length; i++) {
        if (r.modes[i].key === key) return r.modes[i];
      }
      return null;
    };

    check('five modes listed', function () {
      const r = measureAnisoAliasing(E, detail, fast);
      eq(r.modes.length, 5, 'mode count');
      return r.modes.map(function (m) { return m.key; }).join(', ');
    });
    check('flat texture zero error all modes', function () {
      const r = measureAnisoAliasing(E, flatPyramid(E, 64, 173), fast);
      r.modes.forEach(function (m) {
        if (m.rmse.all > 1e-9) throw new Error(m.key + ' rmse ' + m.rmse.all);
        if (m.flicker > 1e-9) throw new Error(m.key + ' flicker ' + m.flicker);
      });
      return 'all five modes exact';
    });
    check('point exact zero single sample reference', function () {
      const r = measureAnisoAliasing(E, detail, Object.assign({}, fast, { supersample: 1 }));
      const p = byKey(r, 'point');
      eq(p.rmse.all, 0, 'point rmse');
      eq(p.flicker, 0, 'point flicker');
      return 'point is the reference';
    });
    check('magnification equality trilinear bilinear', function () {
      const r = measureAnisoAliasing(E, detail, fast);
      eq(byKey(r, 'trilinear').rmse.near, byKey(r, 'bilinear').rmse.near, 'near rmse');
      return 'near band identical';
    });
    check('magnification equality aniso bilinear', function () {
      const r = measureAnisoAliasing(E, detail, fast);
      eq(byKey(r, 'aniso4').rmse.near, byKey(r, 'bilinear').rmse.near, 'aniso4 near');
      eq(byKey(r, 'aniso8').rmse.near, byKey(r, 'bilinear').rmse.near, 'aniso8 near');
      return 'both aniso modes match';
    });
    check('far band psnr ordering', function () {
      const r = measureAnisoAliasing(E, detail, fast);
      const tri = byKey(r, 'trilinear');
      const a8 = byKey(r, 'aniso8');
      if (!(tri.psnr.far > byKey(r, 'point').psnr.far)) throw new Error('trilinear did not beat point');
      if (!(a8.psnr.far >= tri.psnr.far - 1e-9)) throw new Error('aniso8 below trilinear');
      return 'trilinear ' + tri.psnr.far.toFixed(1) + ' dB, aniso8 ' + a8.psnr.far.toFixed(1) + ' dB';
    });
    check('aniso cuts far band error under point', function () {
      const r = measureAnisoAliasing(E, detail, fast);
      const a8 = byKey(r, 'aniso8');
      if (!(a8.rmse.far < byKey(r, 'point').rmse.far)) throw new Error('aniso8 not below point');
      return 'aniso8 ' + a8.rmse.far.toFixed(1) + ' under point ' + byKey(r, 'point').rmse.far.toFixed(1);
    });
    check('measure determinism', function () {
      const a = measureAnisoAliasing(E, detail, fast);
      const b = measureAnisoAliasing(E, detail, fast);
      eq(canonicalJson(a), canonicalJson(b), 'two runs differ');
      return 'bit stable';
    });

    check('ghost replay bit exact', function () {
      const r = compareTrackSeeds(E, { seeds: o.trackSeeds, maxSeconds: o.maxSeconds });
      r.seeds.forEach(function (s) {
        if (!s.verified) throw new Error('seed ' + s.seed + ' failed verification');
      });
      return r.count + ' seeds verified';
    });
    check('track comparator deterministic', function () {
      const a = compareTrackSeeds(E, { seeds: o.trackSeeds, maxSeconds: o.maxSeconds });
      const b = compareTrackSeeds(E, { seeds: o.trackSeeds, maxSeconds: o.maxSeconds });
      eq(canonicalJson(a), canonicalJson(b), 'runs differ');
      return 'bit stable';
    });

    check('csv formula escape', function () {
      eq(csvCell('=CMD()'), "'=CMD()", 'equals sign');
      eq(csvCell('@x'), "'@x", 'at sign');
      eq(csvCell('-12.5'), '-12.5', 'number kept');
      eq(csvCell('a,b'), '"a,b"', 'comma quoted');
      return 'cells safe';
    });
    check('brief digest parity', function () {
      const store = createBriefStore();
      const produce = function () {
        return { tool: 't', version: 1, state: { mode: 'trilinear', textureSeed: 7, trackSeed: 2026, splitPct: 55 } };
      };
      const entry = store.get('k1', produce);
      eq(store.get('k1', produce), entry, 'cache identity');
      if (entry.json.indexOf(entry.digest) < 0) throw new Error('json misses digest');
      if (entry.csv.indexOf(entry.digest) < 0) throw new Error('csv misses digest');
      if (entry.markdown.indexOf(entry.digest) < 0) throw new Error('markdown misses digest');
      if (!verifyReport(entry.json).ok) throw new Error('verify failed');
      return 'all four surfaces share the digest';
    });
    check('tamper detection', function () {
      const store = createBriefStore();
      const entry = store.get('k2', function () {
        return { tool: 't', version: 1, state: { trackSeed: 2026 } };
      });
      const parsed = JSON.parse(entry.json);
      parsed.state.trackSeed = 7;
      const tampered = canonicalJson(parsed) + '\n';
      const verdict = verifyReport(tampered);
      if (verdict.ok) throw new Error('tampered brief verified');
      return 'mutation rejected';
    });
    check('bookmark round trip', function () {
      const s = { mode: 'aniso8', textureSeed: 9, trackSeed: 1337, splitPct: 62 };
      const d = decodeBookmark(encodeBookmark(s));
      eq(d.mode, s.mode, 'mode');
      eq(d.textureSeed, s.textureSeed, 'texture seed');
      eq(d.trackSeed, s.trackSeed, 'track seed');
      eq(d.splitPct, s.splitPct, 'split');
      return 'fields survive';
    });
    check('bookmark rejects hostile input', function () {
      const bad = ['', 'ma=', 'ma=!!!', 'ma=AAAA', '#other=1', 'ma=' + base64UrlEncode(utf8Encode('{"v":2}')),
        'ma=' + base64UrlEncode(utf8Encode('{"v":1,"__proto__":{}}')),
        'ma=' + base64UrlEncode(utf8Encode('{"v":1,"constructor":{}}')),
        'ma=' + base64UrlEncode(utf8Encode('{"v":1,"m":"evil"}')),
        'ma=' + base64UrlEncode(utf8Encode('{"v":1,"x":"7"}'))];
      bad.forEach(function (h) {
        if (decodeBookmark(h) !== null) throw new Error('accepted ' + h);
      });
      return 'all ' + bad.length + ' rejected';
    });

    let passed = 0;
    results.forEach(function (r) { if (r.pass) passed++; });
    return { passed: passed, total: results.length, results: results };
  }

  return {
    ANISO_MODES: ANISO_MODES,
    BAND_IDS: BAND_IDS,
    BOOKMARK_MODES: BOOKMARK_MODES,
    BOOKMARK_DEFAULTS: BOOKMARK_DEFAULTS,
    TRACK_LAB_DEFAULTS: TRACK_LAB_DEFAULTS,
    utf8Encode: utf8Encode,
    utf8Decode: utf8Decode,
    base64UrlEncode: base64UrlEncode,
    base64UrlDecode: base64UrlDecode,
    sha256Hex: sha256Hex,
    canonicalJson: canonicalJson,
    shapeNumbers: shapeNumbers,
    sampleAnisotropic: sampleAnisotropic,
    measureAnisoAliasing: measureAnisoAliasing,
    compareTrackSeeds: compareTrackSeeds,
    createBriefStore: createBriefStore,
    csvCell: csvCell,
    verifyReport: verifyReport,
    encodeBookmark: encodeBookmark,
    decodeBookmark: decodeBookmark,
    parseSeedQuery: parseSeedQuery,
    runSelfTests: runSelfTests
  };
}));
