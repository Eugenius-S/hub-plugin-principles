// Principles: the browser storage (IndexedDB). The owner's input lives here until hub-dev has it: the draft line by line
// (key <agent>:<h> for a removal, <agent>:<id> for an added line, <agent>:typing for an unsaved add field), the batch on
// its way (by agent, with its client_id) and the ids of posts already judged trusted. Without IndexedDB (a private window
// of an old browser) it keeps all this in memory: the screen works, it just does not survive a reload.

const DB = "hub-principles", VERSION = 1, STORES = ["draft", "sent", "meta"];

function openDb() {
  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(DB, VERSION); } catch { return resolve(null); }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("draft")) db.createObjectStore("draft", { keyPath: "key" });
      if (!db.objectStoreNames.contains("sent")) db.createObjectStore("sent", { keyPath: "agent" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

export function makeStore() {
  const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  const keyOf = { draft: "key", sent: "agent", meta: "key" };
  let dbp = null;
  const db = () => (dbp ||= openDb());
  const tx = async (store, mode, fn) => {
    const d = await db();
    if (!d) return fn(null);
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode), os = t.objectStore(store);
      let out;
      Promise.resolve(fn(os)).then((v) => { out = v; });
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  return {
    async all(store) {
      return tx(store, "readonly", (os) => (os ? req(os.getAll()) : [...mem[store].values()]));
    },
    async put(store, value) {
      mem[store].set(value[keyOf[store]], value);
      return tx(store, "readwrite", (os) => os && os.put(value));
    },
    async del(store, key) {
      mem[store].delete(key);
      return tx(store, "readwrite", (os) => os && os.delete(key));
    },
    // several changes in one transaction: a batch leaving the draft must not leave half of it behind
    async swap(puts, dels) {
      for (const [s, v] of puts) mem[s].set(v[keyOf[s]], v);
      for (const [s, k] of dels) mem[s].delete(k);
      const d = await db();
      if (!d) return;
      const names = [...new Set([...puts.map((x) => x[0]), ...dels.map((x) => x[0])])];
      if (!names.length) return;
      await new Promise((resolve, reject) => {
        const t = d.transaction(names, "readwrite");
        for (const [s, v] of puts) t.objectStore(s).put(v);
        for (const [s, k] of dels) t.objectStore(s).delete(k);
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    },
    persistent: async () => !!(await db()),
  };
}
