import test from 'node:test';
import assert from 'node:assert/strict';
import { seal, unseal } from './session-vault.js';

test('web keys survive structured cloning but cannot be exported or used with another provider', async () => {
  const value = { session: { access: 'fixture' } };
  const row = structuredClone(await seal('snapp', value));
  assert.equal(row.key.extractable, false);
  await assert.rejects(crypto.subtle.exportKey('raw', row.key));
  assert.deepEqual(await unseal('snapp', row), value);
  await assert.rejects(unseal('tapsi', row));
  new Uint8Array(row.data)[0] ^= 1;
  await assert.rejects(unseal('snapp', row));
});

test('native vault stores only ciphertext and fails closed on Keystore errors', async () => {
  const bridge = {
    sealSession: (name, data) => name === 'snapp' && data === '"fixture"' ? 'ciphertext' : null,
    openSession: (name, data) => name === 'snapp' && data === 'ciphertext' ? '"fixture"' : null,
  };
  const row = await seal('snapp', 'fixture', bridge);
  assert.deepEqual(row, { kind: 'android', data: 'ciphertext' });
  assert.equal(await unseal('snapp', row, bridge), 'fixture');
  await assert.rejects(unseal('snapp', row));
  await assert.rejects(seal('tapsi', 'fixture', bridge));
});
