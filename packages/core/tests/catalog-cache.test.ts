import { expect, it } from 'vitest';
import { catalogCache } from '../src/catalog-cache.js';
import { buildServer } from '../src/server.js';

it('backs off on failure, recovers without restart and honors explicit disable', () => {
  let now = 0, calls = 0;
  const load = () => {
    if (++calls < 3) throw new Error('not ready');
    return { count: 1 };
  };
  const cache = catalogCache(undefined, load, () => now);
  expect(cache.status().state).toBe('pending');
  for (let i = 0; i < 20; i++) expect(cache.get()).toBeNull();
  expect(calls).toBe(1);
  now = 5000;
  expect(cache.get()).toBeNull();
  expect(cache.status().nextRetryAt).toBe(15000);
  now = 15000;
  expect(cache.get()).toEqual({ count: 1 });
  expect(cache.get()).toBe(cache.get());
  expect(cache.status()).toEqual({ state: 'loaded', loadedAt: now, nextRetryAt: null });
  expect(catalogCache(null, load, () => now).get()).toBeNull();
  expect(calls).toBe(3);
});

it('keeps liveness independent of failed catalogs and reports only aggregate state', async () => {
  const loader = () => { throw new Error('private file path'); };
  const app = buildServer({ food: { loader }, shop: { loader } });
  try {
    expect((await app.inject('/health/catalogs')).json().food.state).toBe('pending');
    for (const domain of ['food', 'shop']) {
      expect((await app.inject('/app/api/' + domain + '/search')).statusCode).toBe(503);
    }
    const result = await app.inject('/health/catalogs');
    expect(result.statusCode).toBe(503);
    expect(result.body).not.toContain('private');
    expect(result.json().shop.state).toBe('unavailable');
    expect((await app.inject('/health')).json()).toEqual({ ok: true });
  } finally { await app.close(); }
});
