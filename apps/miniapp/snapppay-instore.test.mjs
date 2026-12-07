import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, eventConfig, listenInStore, mqtt, parseOptions } from './snapppay-instore.js';
import { createSnappPayBarcode } from './ui/snapppay-link.js';
import { installFoodDom, flushView, button } from './test-support/food-dom.mjs';

const CONFIG = { eventSubscriptionUrl: 'wss://mqtt.snapppay.ir:443/mqtt', eventSubscriptionUsernamePrefix: 'snapp_pay_sso', eventSubscriptionTopic: { name: 'users/abc/events', qos: 1 } };
const enc = new TextEncoder();
function publish(topic, obj, id = 9) {
  const t = enc.encode(topic), p = enc.encode(JSON.stringify(obj));
  const body = [t.length >> 8, t.length & 255, ...t, id >> 8, id & 255, ...p];
  const len = []; let n = body.length; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n);
  return new Uint8Array([0x32, ...len, ...body]).buffer;
}
function fakeSocket() {
  const made = [];
  class WS {
    constructor(url, proto) { this.url = url; this.proto = proto; this.sent = []; made.push(this); queueMicrotask(() => this.onopen?.()); }
    send(b) { this.sent.push(b); }
    close() { this.closed = true; }
    serve(buf) { this.onmessage?.({ data: buf }); }
  }
  return { WS, made };
}
const OPTIONS = { type: EVENTS.OPTIONS, evt_id: 'e1', data: { response: { paymentToken: 'tok-1', totalAmount: 12_000_000, venture: { name: 'هایپر نمونه' },
  installmentOption: { installmentBalance: 79_427_550 }, postpaidOption: { postpaidBalance: 79_427_550 }, financeOption: { x: 1 } } } };

test('event channel config is read only from Snapp Pay hosts; options are parsed in toman, bank financing left out', () => {
  assert.deepEqual(eventConfig(CONFIG), { url: 'wss://mqtt.snapppay.ir:443/mqtt', prefix: 'snapp_pay_sso', topic: 'users/abc/events', qos: 1 });
  assert.equal(eventConfig({ ...CONFIG, eventSubscriptionUrl: 'wss://evil.example/mqtt' }), null);
  assert.equal(eventConfig({ ...CONFIG, eventSubscriptionTopic: 'users/#' }), null);
  const o = parseOptions(OPTIONS.data);
  assert.equal(o.totalToman, 1_200_000); assert.equal(o.shop, 'هایپر نمونه');
  assert.deepEqual(o.ways.map(w => w.type), ['INSTALLMENT', 'POSTPAID']);
});

test('the MQTT client connects with prefix:token, subscribes, acks each event once and never publishes', async () => {
  const { WS, made } = fakeSocket(), acks = [], events = [];
  const l = listenInStore({ config: eventConfig(CONFIG), accessToken: 'Bearer AAA', onEvent: e => events.push(e), WebSocketImpl: WS, fetchImpl: async (u, i) => { acks.push([u, JSON.parse(i.body), i.headers['x-app-name']]); return {}; }, random: () => 0 });
  await new Promise(r => setTimeout(r, 0));
  const ws = made[0];
  assert.equal(ws.url, 'wss://mqtt.snapppay.ir:443/mqtt'); assert.deepEqual(ws.proto, ['mqtt']);
  const connect = Buffer.from(ws.sent[0]).toString('latin1');
  assert.match(connect, /snapp_pay_sso:AAA/); assert.doesNotMatch(connect, /Bearer/);
  ws.serve(new Uint8Array([0x20, 2, 0, 0]).buffer);
  assert.equal(ws.sent[1][0], 0x82, 'SUBSCRIBE');
  ws.serve(new Uint8Array([0x90, 3, 0, 1, 1]).buffer);
  assert.equal(l.state(), 'listening');
  ws.serve(publish('users/abc/events', OPTIONS)); ws.serve(publish('users/abc/events', OPTIONS));
  assert.equal(events.length, 1, 'duplicate delivery ignored');
  assert.equal(ws.sent.filter(b => b[0] === 0x40).length, 2, 'every QoS 1 delivery is PUBACKed');
  assert.ok(ws.sent.every(b => b[0] >> 4 !== 3), 'never publishes');
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(acks, [['https://mqtt.snapppay.ir/v1/acknowledgments', { id: 'e1', channel: 'emq', type: EVENTS.OPTIONS }, 'pay-pwa']]);
  l.close(); assert.equal(l.state(), 'closed');
});

test('after the scan the barcode panel asks to confirm, sends the chosen way and shows the result', async t => {
  installFoodDom(t);
  const { WS, made } = fakeSocket(), confirms = [];
  globalThis.WebSocket = WS; t.after(() => { delete globalThis.WebSocket; });
  globalThis.fetch = async () => ({}); t.after(() => { delete globalThis.fetch; });
  const snappPay = {
    linked: () => true,
    barcode: async () => ({ image: 'data:image/png;base64,AA', number: '1234', expiresInMs: 120000 }),
    eventChannel: async () => ({ config: eventConfig(CONFIG), accessToken: 'AAA' }),
    confirmInStore: async (tok, way) => { confirms.push([tok, way]); return { ipgUrl: null }; },
  };
  const bc = createSnappPayBarcode({ snappPay });
  await button(bc.el, 'دریافت بارکد پرداخت').dispatch('click'); await flushView(); await flushView();
  await new Promise(r => setTimeout(r, 0));
  const ws = made[0];
  ws.serve(new Uint8Array([0x20, 2, 0, 0]).buffer); ws.serve(new Uint8Array([0x90, 3, 0, 1, 1]).buffer);
  ws.serve(publish('users/abc/events', OPTIONS)); await flushView();
  assert.match(bc.el.textContent, /هایپر نمونه/); assert.match(bc.el.textContent, /۱٬۲۰۰٬۰۰۰ تومان/);
  assert.match(bc.el.textContent, /قسط اول ۳۰۰٬۰۰۰ تومان، سپس ۳ قسط ۳۰۰٬۰۰۰ تومان/);
  await button(bc.el, 'پرداخت آخر ماه (یکجا) · تا ۷٬۹۴۲٬۷۵۵ تومان').dispatch('click');
  await button(bc.el, 'تأیید پرداخت').dispatch('click'); await flushView();
  assert.deepEqual(confirms, [['tok-1', 'POSTPAID']]);
  ws.serve(publish('users/abc/events', { type: EVENTS.DONE[1], evt_id: 'e2', data: {} }, 10)); await flushView();
  assert.match(bc.el.textContent, /خرید انجام شد/);
  assert.ok(ws.closed);
  bc.reset();
});
