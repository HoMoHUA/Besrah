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
const app = buildServer({ account: { store, sms: { digest: (key, phone, code) => JSON.stringify([key, phone, code]), send: async (_, code) => { console.log('TEST_CODE ' + code); } }, secureCookie: false, trialsEnabled: true,
  sandbox: { monthly: 100, quarterly: 250, annual: 900 } } });
const base = await app.listen({ host: '127.0.0.1', port: 0 });
console.log('READY ' + base);
