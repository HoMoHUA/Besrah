// Device-local encrypted provider sessions. No OTP, login challenge or cleartext
// bearer is written to storage. This protects data at rest, not a compromised page.
const names = ['snapp', 'tapsi', 'snappPay'];
const encoder = new TextEncoder();
const context = name => encoder.encode('besrah/session/v1/' + name);
const marker = name => 'besrah:session-generation:' + name;

export async function seal(name, value, native) {
  const json = JSON.stringify(value);
  if (typeof native?.sealSession === 'function') {
    const data = native.sealSession(name, json);
    if (!data) throw Error('keystore_unavailable');
    return { kind: 'android', data };
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(name) }, key, encoder.encode(json));
  return { kind: 'web', key, iv, data };
}

export async function unseal(name, record, native) {
  if (record.kind === 'android') {
    const text = native?.openSession?.(name, record.data);
    if (!text) throw Error('keystore_unavailable');
    return JSON.parse(text);
  }
  if (record.kind !== 'web' || record.key?.extractable !== false) throw Error('invalid_record');
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv, additionalData: context(name) }, record.key, record.data);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function openDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('besrah-provider-sessions', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('sessions');
    r.onerror = r.onblocked = () => reject(Error('storage_unavailable'));
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
  });
}
function request(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sessions', mode);
    const r = action(tx.objectStore('sessions'));
    tx.oncomplete = () => resolve(r.result);
    tx.onabort = () => reject(tx.error);
  });
}

// Rotate a non-secret generation on sign-in and unlink. Stale writers in
// other tabs cannot restore a session after logout or overwrite a new account.
export async function openVault(storage, native, warn = () => {}) {
  const initial = {}, generations = {};
  const read = name => storage.getItem(marker(name));
  let pending = Promise.resolve(), db;
  async function restore() {
    if (!storage) throw Error('storage_unavailable');
    db = await openDb();
    await Promise.all(names.map(async name => {
      try {
        const generation = generations[name] = read(name);
        if (!generation) return;
        const row = await request(db, 'readonly', s => s.get(name));
        if (!row || row.generation !== generation) return;
        const value = await unseal(name, row, native);
        if (read(name) !== generation) return;
        initial[name] = value;
        if (row.kind === 'web' && native?.sealSession) save(name, value, false);
      } catch { warn(); }
    }));
  }
  function save(name, value, login) {
    if (!names.includes(name)) return;
    try {
      if (!value || login) {
        const id = value ? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-') : null;
        if (id) storage.setItem(marker(name), id);
        else storage.removeItem(marker(name));
        generations[name] = id;
      }
      const generation = generations[name];
      pending = pending.then(async () => {
        if (!db) db = await openDb();
        if (value && !generation) return;
        const record = value ? await seal(name, value, native) : null;
        if (read(name) !== generation) return;
        await request(db, 'readwrite', s => record ? s.put({ ...record, generation }, name) : s.delete(name));
      }).catch(warn);
    } catch { warn(); }
  }
  let timeout;
  try {
    await Promise.race([restore(), new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('timeout')), 3500); })]);
  } catch { warn(); } finally { clearTimeout(timeout); }
  return { initial, save, flush: () => pending,
    observe(drop) {
      window.addEventListener('storage', event => {
        for (const n of names) if ((event.key === null || event.key === marker(n)) && read(n) !== generations[n]) {
          generations[n] = null;
          drop(n);
        }
      });
    },
  };
}
