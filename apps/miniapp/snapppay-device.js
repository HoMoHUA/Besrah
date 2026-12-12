// Snapp Pay login, token refresh and in-store barcode from the person's own phone.
// Inside the Besrah Android app (window.BesrahNative.snappPayRequest) the SSO login, token exchange/refresh and
// barcode initiation go straight from the phone to Snapp Pay over the person's own connection; the phone number,
// SMS code, cookies and tokens never pass through Besrah's server. Browsers and Telegram cannot do this (Snapp Pay's
// SSO and token endpoints are closed to other sites by CORS), so there the same calls fall back to api/snapppay/*.
import { ApiError } from './api.js';
import { validSnappPaySession } from './store.js';

const BARCODE_TTL_MAX_MS = 24 * 60 * 60_000;
const BARS = [
  11011001100, 11001101100, 11001100110, 10010011000, 10010001100, 10001001100, 10011001000, 10011000100, 10001100100, 11001001000,
  11001000100, 11000100100, 10110011100, 10011011100, 10011001110, 10111001100, 10011101100, 10011100110, 11001110010, 11001011100,
  11001001110, 11011100100, 11001110100, 11101101110, 11101001100, 11100101100, 11100100110, 11101100100, 11100110100, 11100110010,
  11011011000, 11011000110, 11000110110, 10100011000, 10001011000, 10001000110, 10110001000, 10001101000, 10001100010, 11010001000,
  11000101000, 11000100010, 10110111000, 10110001110, 10001101110, 10111011000, 10111000110, 10001110110, 11101110110, 11010001110,
  11000101110, 11011101000, 11011100010, 11011101110, 11101011000, 11101000110, 11100010110, 11101101000, 11101100010, 11100011010,
  11101111010, 11001000010, 11110001010, 10100110000, 10100001100, 10010110000, 10010000110, 10000101100, 10000100110, 10110010000,
  10110000100, 10011010000, 10011000010, 10000110100, 10000110010, 11000010010, 11001010000, 11110111010, 11000010100, 10001111010,
  10100111100, 10010111100, 10010011110, 10111100100, 10011110100, 10011110010, 11110100100, 11110010100, 11110010010, 11011011110,
  11011110110, 11110110110, 10101111000, 10100011110, 10001011110, 10111101000, 10111100010, 11110101000, 11110100010, 10111011110,
  10111101110, 11101011110, 11110101110, 11010000100, 11010010000, 11010011100, 1100011101011,
];

// Code 128 auto-encoder for printable ASCII (matches JsBarcode's CODE128 auto Set A/B/C bit output).
function encodeCode128Bits(text) {
  if (typeof text !== 'string' || !/^[\x20-\x7e]{1,64}$/.test(text)) return null;
  const setALen = s => /^[\x00-\x5f]*/.exec(s)[0].length;
  const setBLen = s => /^[\x20-\x7f]*/.exec(s)[0].length;
  const setCMatch = s => /^(?:[0-9]{2})*/.exec(s)[0];
  const codes = [];
  const fromAB = (s, isA) => {
    const r = isA ? '^([\\x00-\\x5f]+?)(([0-9]{2}){2,})([^0-9]|$)' : '^([\\x20-\\x7f]+?)(([0-9]{2}){2,})([^0-9]|$)';
    const untilC = new RegExp(r).exec(s);
    if (untilC) {
      for (const ch of untilC[1]) codes.push(ch.charCodeAt(0) - 32);
      codes.push(99);
      fromC(s.slice(untilC[1].length));
      return;
    }
    const chars = new RegExp(isA ? '^[\\x00-\\x5f]+' : '^[\\x20-\\x7f]+').exec(s)[0];
    for (const ch of chars) codes.push(ch.charCodeAt(0) - 32);
    if (chars.length < s.length) {
      codes.push(isA ? 100 : 101);
      fromAB(s.slice(chars.length), !isA);
    }
  };
  const fromC = s => {
    const c = setCMatch(s);
    for (let i = 0; i < c.length; i += 2) codes.push(Number(s.slice(i, i + 2)));
    if (c.length === s.length) return;
    const rest = s.slice(c.length);
    const isA = setALen(rest) >= setBLen(rest);
    codes.push(isA ? 101 : 100);
    fromAB(rest, isA);
  };
  if (setCMatch(text).length >= 2) {
    codes.push(105);
    fromC(text);
  } else {
    const isA = setALen(text) > setBLen(text);
    codes.push(isA ? 103 : 104);
    fromAB(text, isA);
  }
  let checksum = codes[0];
  for (let pos = 1; pos < codes.length; pos++) checksum += codes[pos] * pos;
  codes.push(checksum % 103, 106);
  return codes.map(c => String(BARS[c])).join('');
}

/** Renders a Code 128 barcode SVG data URL identical in layout to packages/core/src/providers/snapppay.ts. */
export function code128Image(number) {
  const data = encodeCode128Bits(number);
  if (!data || !/^[01]+$/.test(data)) throw new ApiError('server');
  const quiet = 10;
  const width = data.length + quiet * 2;
  const paths = [...data.matchAll(/1+/g)].map(run => `M${quiet + run.index} 8h${run[0].length}v60h-${run[0].length}z`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * 2}" height="76" viewBox="0 0 ${width} 76" preserveAspectRatio="none"><path fill="#fff" d="M0 0h${width}v76H0z"/><path fill="#000" shape-rendering="crispEdges" d="${paths}"/></svg>`;
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

let seq = 0;
const waiting = new Map();
/** One native Snapp Pay call; resolves { status, body } or rejects ApiError('aborted'). */
export function nativeSnappPay(native, key, body, bearer = '', extra = '', timeoutMs = 20000, signal = null) {
  if (signal?.aborted) return Promise.reject(new ApiError('aborted'));
  return new Promise((resolve, reject) => {
    const id = `sp${++seq}`;
    const finish = (fn, arg) => {
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      waiting.delete(id);
      fn(arg);
    };
    const onAbort = signal ? () => finish(reject, new ApiError('aborted')) : null;
    if (signal && onAbort) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => finish(resolve, { status: 0, body: null }), timeoutMs);
    timer.unref?.();
    waiting.set(id, { finish, resolve });
    const w = globalThis.window ?? globalThis;
    w.__besrahSnappPayDone ??= (doneId, status, text) => {
      const job = waiting.get(doneId);
      if (!job) return;
      let parsed = null;
      try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
      job.finish(job.resolve, { status: Number(status) || 0, body: parsed });
    };
    try {
      native.snappPayRequest(id, key, body ? JSON.stringify(body) : '', bearer, extra);
    } catch {
      finish(resolve, { status: 0, body: null });
    }
  });
}

function errorFrom(r) {
  if (r.status === 0) return new ApiError('network');
  const kind = r.status === 422 ? 'outside_coverage'
    : r.status === 429 ? 'rate_limited'
      : r.status === 401 ? 'unauthenticated'
        : r.status === 403 ? 'forbidden'
          : r.status === 409 ? 'conflict'
            : 'server';
  const failure = new ApiError(kind);
  failure.status = r.status;
  const b = r.body;
  if (typeof b?.error === 'string') failure.reason = b.error;
  if (typeof b?.message === 'string') failure.providerMessage = b.message.slice(0, 200);
  if (Number.isFinite(b?.retryAfterS)) failure.retryAfterS = b.retryAfterS;
  if (Number.isInteger(b?.remaining)) failure.remaining = b.remaining;
  return failure;
}

/** Wraps `api` so Snapp Pay login, resend, verify, refresh and barcode issuance run from the phone itself. */
export function withDeviceSnappPay(api, native) {
  return {
    ...api,
    deviceSnappPay: true,
    async snappPayLogin(phone, signal) {
      const r = await nativeSnappPay(native, 'login', { phone }, '', '', 20000, signal);
      if (r.status >= 200 && r.status < 300 && r.body?.status === 'sent' && typeof r.body.loginId === 'string') return r.body;
      throw errorFrom(r);
    },
    async snappPayResend(loginId, signal) {
      const r = await nativeSnappPay(native, 'resend', { loginId }, '', '', 20000, signal);
      if (r.status >= 200 && r.status < 300 && r.body?.status === 'sent') return r.body;
      throw errorFrom(r);
    },
    async snappPayVerify(loginId, code, signal) {
      const r = await nativeSnappPay(native, 'verify', { loginId, code }, '', '', 20000, signal);
      if (r.status >= 200 && r.status < 300 && r.body?.status === 'linked' && validSnappPaySession(r.body.session)) return r.body;
      throw errorFrom(r);
    },
    async snappPayRefresh(refresh, signal) {
      const r = await nativeSnappPay(native, 'refresh', { refresh }, '', '', 20000, signal);
      if (r.status >= 200 && r.status < 300 && r.body?.status === 'ok' && validSnappPaySession(r.body.session)) return r.body.session;
      throw errorFrom(r);
    },
    async snappPayBarcode(access, signal) {
      const r = await nativeSnappPay(native, 'barcode', null, access, '', 20000, signal);
      if (r.status < 200 || r.status >= 300) throw errorFrom(r);
      const number = r.body?.number;
      const expiresInMs = r.body?.expiresInMs;
      if (typeof number !== 'string' || !/^[\x21-\x7e]{1,64}$/.test(number)
        || !Number.isSafeInteger(expiresInMs) || expiresInMs < 1 || expiresInMs > BARCODE_TTL_MAX_MS) {
        throw new ApiError('server');
      }
      return { number, image: code128Image(number), expiresInMs };
    },
  };
}
