// Isolated local Core. No gateway credentials or delivery providers.
import { buildServer } from '../../packages/core/dist/server.js';
import { openAccountStore } from '../../packages/core/dist/account/store.js';
import { hashPassword } from '../../packages/core/dist/account/password.js';

const store = openAccountStore(':memory:');
const now = Math.floor(Date.now() / 1000);
const { accountId } = store.registerPhoneAccount({ firstName: 'علی', lastName: 'رضایی', phone: '09120000000',
  passwordHash: await hashPassword('Test-only-4937') }, now);
store.reserveOtp(accountId, 'fixture', now - 65);
store.verifyOtp(accountId, 'fixture', now);
store.startTrial(accountId, now);
import { parseFoodIndex } from '../../packages/core/dist/food/search.js';
import { gzipSync } from 'node:zlib';
const index = parseFoodIndex(gzipSync(JSON.stringify({ v: 1, capturedFrom: now, capturedTo: now, vendors: [
  { id: 's:bi1', s: 's', c: 'bi1', n: 'فروشگاه آزمایشی', t: 'فست فود', cap: now, la: 36.3, lo: 59.6,
    m: 100000, r: 8, b: '', a: '', o: 1, lk: 'https://example.test',
    i: [['پیتزا', '', 110000, null, 'غذا'], ['نوشابه', '', 30000, null, 'نوشیدنی']] }
] })));
const app = buildServer({ assistant: { mode: 'preview', model: null }, food: { index }, account: { store, sms: { digest: (key, phone, code) => JSON.stringify([key, phone, code]), send: async (_, code) => { console.log('TEST_CODE ' + code); } }, secureCookie: false, trialsEnabled: true,
  sandbox: { monthly: 100, quarterly: 250, annual: 900 } } });
const base = await app.listen({ host: '127.0.0.1', port: 0 });
console.log('READY ' + base);
