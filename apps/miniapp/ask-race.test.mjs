import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSequencer } from './async.js';
import { createAskSession, askRoute } from './ask.js';

// Execute the actual entry-point handlers with deterministic timers and a controllable network.
function harness() {
  const source = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const go = source.slice(source.indexOf('function go(view, options = {}) {'), source.indexOf('// Tabs of one service'));
  const ask = source.slice(source.indexOf('  async ask(text) {'), source.indexOf('  serviceAction(service) {'));
  assert.ok(go.startsWith('function go(') && ask.startsWith('  async ask('));
  const timers = new Map(), toasts = [], requests = [], shown = [];
  let timerId = 0, current = 'food';
  const state = { get: () => ({ view: current }) };
  const navigation = { current: () => current, go: v => { current = v; }, index: () => 1 };
  const views = Object.fromEntries(['home', 'food', 'shop'].map(v => [v, { onShow: opts => shown.push([v, opts]) }]));
  const askSeq = createSequencer(), askSession = createAskSession();
  const api = { ask: (text, signal) => new Promise(resolve => requests.push({ text, signal, resolve })) };
  const toast = options => {
    const item = { options, dismissed: false, updates: [] };
    toasts.push(item);
    return { dismiss() { item.dismissed = true; }, update(o) { item.updates.push(o); } };
  };
  const setTimeout = fn => { const id = ++timerId; timers.set(id, fn); return id; };
  const clearTimeout = id => timers.delete(id);
  const pagehide = source.match(/window\.addEventListener\('pagehide',[^\n]+/)[0];
  const f = new Function('askSeq', 'askSession', 'askRoute', 'api', 'state', 'navigation', 'views', 'toast', 'setTimeout', 'clearTimeout', 'ROUTES', 'document', 'window', 'history', 'routeOpeners', 'showRoute', 'openStation', `${pagehide}\n${go}\nconst actions = {${ask}}; return { go, ask: actions.ask };`);
  let hide;
  const app = f(askSeq, askSession, askRoute, api, state, navigation, views, toast, setTimeout, clearTimeout, ['home', 'food', 'shop'], { activeElement: null }, { scrollY: 0, addEventListener(event, fn) { if (event === 'pagehide') hide = fn; } }, { pushState() {} }, new Map(), () => {}, () => {});
  return { ...app, requests, toasts, shown, askSeq, askSession, hide, timers, tick() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } } };
}
const answer = { intent: 'shop', params: { q: 'old' }, reply: 'old reply' };

test('cancel before loading delay prevents a stale loading toast even if body stalls', () => {
  const h = harness(); h.ask('first'); h.askSeq.cancel(); h.tick();
  assert.equal(h.toasts.length, 0);
});

test('cancel dismisses an already visible loading toast without waiting for the body', () => {
  const h = harness(); h.ask('first'); h.tick(); h.askSeq.cancel();
  assert.equal(h.toasts[0].dismissed, true);
});

test('same-view navigation invalidates pending Ask so its old answer cannot navigate', async () => {
  const h = harness(); const pending = h.ask('first'); h.go('food', { q: 'new' });
  h.requests[0].resolve(answer); await pending;
  assert.equal(h.requests[0].signal.aborted, true);
  assert.deepEqual(h.shown, [['food', { q: 'new' }]]);
  assert.equal(h.toasts.length, 0);
});


test('pagehide synchronously dismisses a stalled request and suppresses its eventual answer', async () => {
  const h = harness(); const pending = h.ask('first'); h.tick(); h.hide();
  assert.equal(h.toasts[0].dismissed, true);
  h.requests[0].resolve(answer); await pending;
  assert.deepEqual(h.shown, []);
  assert.deepEqual(h.toasts[0].updates, []);
});

test('a newer Ask synchronously dismisses prior loading even when its body ignores abort', async () => {
  const h = harness(); const first = h.ask('first'); h.tick(); const second = h.ask('second');
  assert.equal(h.toasts[0].dismissed, true);
  h.requests[0].resolve(answer); await first;
  assert.deepEqual(h.shown, []);
  h.requests[1].resolve({ intent: 'unknown', params: {}, reply: 'new reply' }); await second;
  assert.equal(h.toasts.at(-1).options.text, 'new reply');
});

test('successful same-view Ask preserves its newly remembered follow-up session', async () => {
  const h = harness(); const pending = h.ask('first');
  h.requests[0].resolve({ intent: 'food', params: { q: 'pizza' }, reply: 'ok' }); await pending;
  assert.deepEqual(h.shown, [['food', { q: 'pizza' }]]);
  assert.deepEqual(h.askSession.resolve('ارزون‌ترش', 'food'), { kind: 'refine', view: 'food', refinement: 'price' });
});
