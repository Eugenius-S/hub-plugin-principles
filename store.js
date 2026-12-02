// Principles: the browser storage (IndexedDB). The owner's correction lives here until the core has it: the text of an
// open form (key <agent>:<h> for a line, <agent>:all for the whole profile) and a message on its way with its client_id
// (the same key), so a reload, a closed tab or a lost network loses nothing and a retry is the same message. Besides that:
// agent-dev's retellings by line hash (digest, key h: an unchanged line is never retold again), the lines already asked
// (asked, key h) and the last channel post read (meta). The base is opened only when the screen is first shown. Without IndexedDB (a private window of an old browser) it keeps all this in
// memory: the screen works, it just does not survive a reload. The base of 0.1 (hub-principles) is not touched.

const DB = "hub-principles-v2", VERSION = 1, STORES = ["draft", "sent", "digest", "asked", "meta"];

function openDb() {
  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(DB, VERSION); } catch { return resolve(null); }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

export function makeStore() {
  const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  let dbp = null;
  const db = () => (dbp ||= openDb());
  const run = async (names, fn) => {
    const d = await db();
    if (!d) return null;
    return new Promise((resolve, reject) => {
      const t = d.transaction(names, fn ? "readwrite" : "readonly");
      let out = null;
      if (fn) fn(t); else { const r = t.objectStore(names).getAll(); r.onsuccess = () => { out = r.result; }; }
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  return {
    async all(store) { return (await run(store).catch(() => null)) || [...mem[store].values()]; },
    put(store, value) { return this.swap([[store, value]], []); },
    del(store, key) { return this.swap([], [[store, key]]); },
    // several changes in one transaction: a message leaving the draft must not leave half of it behind
    async swap(puts, dels) {
      for (const [s, v] of puts) mem[s].set(v.key, v);
      for (const [s, k] of dels) mem[s].delete(k);
      const names = [...new Set([...puts.map((x) => x[0]), ...dels.map((x) => x[0])])];
      if (!names.length) return;
      await run(names, (t) => {
        for (const [s, v] of puts) t.objectStore(s).put(v);
        for (const [s, k] of dels) t.objectStore(s).delete(k);
      }).catch(() => {});
    },
  };
}
