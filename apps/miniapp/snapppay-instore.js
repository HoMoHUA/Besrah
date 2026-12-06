// In-store purchase confirmation (Snapp Pay). After the cashier scans the barcode, Snapp Pay sends the purchase to the
// person's own event channel (MQTT over a secure WebSocket, as its web app does); Besrah shows the amount and the shop, the
// person chooses four installments or month-end and confirms; the result comes back on the same channel.
// Everything runs on the phone with the person's own Snapp Pay session; the Besrah server never sees the token or the event.

export const EVENTS = Object.freeze({
  OPTIONS: 'snapppay_in_store_payment_options_result',
  DONE: ['snapppay_in_store_installment_purchase_finalize_result', 'snapppay_in_store_postpaid_purchase_finalize_result',
    'snapppay_in_store_wallet_purchase_finalize_result', 'snapppay_in_store_financing_purchase_finalize_result'],
  FAILED: ['snapppay_in_store_installment_purchase_failed_result', 'snapppay_in_store_postpaid_purchase_failed_result',
    'snapppay_in_store_wallet_purchase_failed_result', 'snapppay_in_store_financing_purchase_failed_result'],
});
export const ERRORS = Object.freeze({
  FINANCING_BALANCE_IS_NOT_ENOUGH: 'اعتبار کافی نیست.', BALANCE_NOT_ENOUGH: 'اعتبار کافی نیست.', DUPLICATE_TRANSACTION: 'این خرید قبلاً ثبت شده است.',
  INVALID_TRANSACTION: 'این خرید معتبر نیست؛ از صندوقدار بخواهید دوباره اسکن کند.', USER_HAS_ZERO_INSTALLMENT_PLAN: 'خرید چهار قسطی برای حساب شما فعال نیست.',
  UNPAID_CONTRACT: 'قرارداد پرداخت‌نشده دارید؛ اول بدهی را تسویه کنید.', SUSPEND_WALLET: 'حساب اسنپ‌پی شما موقتاً مسدود است.', SUSPEND_BAD_DEBT: 'به دلیل بدهی معوق، خرید ممکن نیست.',
});
const toman = v => (Number.isFinite(v) ? Math.round(v / 10) : null);
const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, n) : '');

/** Where the event channel is, read from the account summary (memory only; the PWA reads the same fields). */
export function eventConfig(r) {
  const url = r?.eventSubscriptionUrl, prefix = r?.eventSubscriptionUsernamePrefix, topic = r?.eventSubscriptionTopic;
  const name = typeof topic === 'string' ? topic : topic?.name;
  if (typeof url !== 'string' || !/^wss:\/\/[a-z0-9.-]+\.snapppay\.ir(:443)?\/mqtt$/.test(url) || typeof prefix !== 'string' || !/^[a-z0-9_]{1,40}$/i.test(prefix)) return null;
  if (typeof name !== 'string' || !name || name.length > 200 || /[#+\u0000]/.test(name)) return null;
  const qos = Number(r?.eventSubscriptionQos ?? topic?.qos ?? 1);
  return { url, prefix, topic: name, qos: qos === 0 ? 0 : 1 };
}

/** The purchase the cashier scanned: shop, amount and the ways it can be paid (bank financing is out of scope). */
export function parseOptions(data) {
  const r = data?.response ?? data;
  if (!r || typeof r.paymentToken !== 'string' || !r.paymentToken) return null;
  const ways = [];
  if (r.installmentOption) ways.push({ type: 'INSTALLMENT', label: 'چهار قسط', balanceToman: toman(r.installmentOption.installmentBalance) });
  if (r.postpaidOption) ways.push({ type: 'POSTPAID', label: 'پرداخت آخر ماه (یکجا)', balanceToman: toman(r.postpaidOption.postpaidBalance) });
  return { paymentToken: r.paymentToken.slice(0, 400), totalToman: toman(r.totalAmount), shop: str(r.venture?.name, 80) || str(r.venture?.nameEn, 80) || 'فروشگاه', ways };
}

// ── A small MQTT 3.1.1 client: CONNECT, SUBSCRIBE, PUBLISH in (QoS 0/1), PUBACK, PINGREQ. Nothing is ever published. ──
const enc = new TextEncoder(), dec = new TextDecoder();
const u16 = n => [(n >> 8) & 255, n & 255];
const utf = s => { const b = enc.encode(s); return [...u16(b.length), ...b]; };
function remaining(n) { const out = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; out.push(d); } while (n > 0); return out; }
const packet = (head, body) => new Uint8Array([head, ...remaining(body.length), ...body]);
export const mqtt = {
  connect: ({ clientId, username, keepAlive = 60 }) => packet(0x10, [...utf('MQTT'), 4, 0x82, ...u16(keepAlive), ...utf(clientId), ...utf(username)]),
  subscribe: (id, topic, qos) => packet(0x82, [...u16(id), ...utf(topic), qos]),
  puback: id => packet(0x40, u16(id)),
  ping: () => new Uint8Array([0xc0, 0]),
  disconnect: () => new Uint8Array([0xe0, 0]),
  /** Splits a byte stream into packets; returns { packets, rest }. */
  read(buf) {
    const packets = []; let i = 0;
    while (i < buf.length) {
      let mult = 1, len = 0, j = i + 1, d;
      do { if (j >= buf.length) return { packets, rest: buf.slice(i) }; d = buf[j++]; len += (d & 127) * mult; mult *= 128; } while (d & 128);
      if (j + len > buf.length) return { packets, rest: buf.slice(i) };
      const type = buf[i] >> 4, flags = buf[i] & 15, body = buf.slice(j, j + len);
      const p = { type, flags };
      if (type === 3) {
        const tl = (body[0] << 8) | body[1], qos = (flags >> 1) & 3; let k = 2 + tl;
        p.topic = dec.decode(body.slice(2, k)); p.qos = qos;
        if (qos > 0) { p.id = (body[k] << 8) | body[k + 1]; k += 2; }
        p.payload = body.slice(k);
      } else if (type === 2) p.code = body[1];
      else if (type === 9) p.codes = [...body.slice(2)];
      packets.push(p); i = j + len;
    }
    return { packets, rest: new Uint8Array(0) };
  },
};

/**
 * Listens on the person's channel while the barcode is on screen. onEvent({type, id, data}) for every event; each event is
 * acknowledged once to Snapp Pay (as its web app does). Returns { close, state() }.
 */
export function listenInStore({ config, accessToken, onEvent, onState = () => {}, WebSocketImpl = globalThis.WebSocket, fetchImpl = globalThis.fetch?.bind(globalThis), ackUrl = 'https://mqtt.snapppay.ir/v1/acknowledgments', random = Math.random }) {
  if (!config || !accessToken || typeof WebSocketImpl !== 'function') { onState('unavailable'); return { close() {}, state: () => 'unavailable' }; }
  let ws = null, closed = false, buf = new Uint8Array(0), ping = null, retry = null, state = 'connecting', tries = 0;
  const seen = new Set();
  const set = s => { state = s; onState(s); };
  const clientId = 'besrah_' + Array.from({ length: 12 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(random() * 36)]).join('');
  const username = `${config.prefix}:${String(accessToken).replace(/^Bearer\s+/i, '')}`;
  const ack = (id, type) => fetchImpl?.(ackUrl, { method: 'POST', credentials: 'omit', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-app-name': 'pay-pwa' }, body: JSON.stringify({ id, channel: 'emq', type }) }).catch(() => {});
  function open() {
    if (closed) return;
    set(tries ? 'reconnecting' : 'connecting');
    try { ws = new WebSocketImpl(config.url, ['mqtt']); } catch { set('unavailable'); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(mqtt.connect({ clientId, username }));
    ws.onmessage = ev => {
      const chunk = new Uint8Array(ev.data instanceof ArrayBuffer ? ev.data : ev.data?.buffer ?? []);
      const all = new Uint8Array(buf.length + chunk.length); all.set(buf); all.set(chunk, buf.length);
      const { packets, rest } = mqtt.read(all); buf = rest;
      for (const p of packets) {
        if (p.type === 2) {
          if (p.code !== 0) { set('refused'); closed = true; ws.close(); return; }
          tries = 0; ws.send(mqtt.subscribe(1, config.topic, config.qos));
          clearInterval(ping); ping = setInterval(() => { try { ws.send(mqtt.ping()); } catch { /* reconnect handles it */ } }, 45_000);
        } else if (p.type === 9) set(p.codes?.[0] === 0x80 ? 'refused' : 'listening');
        else if (p.type === 3) {
          if (p.qos === 1) ws.send(mqtt.puback(p.id));
          let msg = null; try { msg = JSON.parse(dec.decode(p.payload)); } catch { continue; }
          if (!msg || typeof msg.type !== 'string') continue;
          const id = typeof msg.evt_id === 'string' || Number.isFinite(msg.evt_id) ? String(msg.evt_id) : null;
          if (id && seen.has(id)) continue;
          if (id) { seen.add(id); ack(id, msg.type); }
          onEvent({ type: msg.type, id, data: msg.data ?? null });
        }
      }
    };
    ws.onclose = () => {
      clearInterval(ping);
      if (closed) return;
      tries++;
      if (tries > 20) { set('unavailable'); return; }
      set('reconnecting'); retry = setTimeout(open, Math.min(1000 * tries, 8000));
    };
    ws.onerror = () => {};
  }
  open();
  return {
    state: () => state,
    close() { closed = true; clearInterval(ping); clearTimeout(retry); try { ws?.send(mqtt.disconnect()); } catch { /* closing anyway */ } try { ws?.close(); } catch { /* ignore */ } set('closed'); },
  };
}
