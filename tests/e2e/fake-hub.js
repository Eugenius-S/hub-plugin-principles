// A stand of the hub page for the plugin: the page frame, the hub's tokens, and a fake Plugin API. The fake "server" keeps
// its state in localStorage (fake-hub), so a reload or a new tab sees the same channel and the same messages, like a hub.
// The test drives it through window.stand: the send mode, a failing feed, hub-dev's answers.
import { fixture } from "./fixture.js";
import register from "../../main.js";

const KEY = "fake-hub";
const fx = fixture();
const load = () => JSON.parse(localStorage.getItem(KEY) || "null") || { posts: fx.posts, msgs: [], mode: "ok", feedFail: 0, receiptPending: 0 };
const save = (st) => localStorage.setItem(KEY, JSON.stringify(st));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seqOf = (id) => Number(String(id).replace(/^[pm]/, ""));
let st = load();
save(st);
const gone = (st.gone || []).concat((new URLSearchParams(location.search).get("gone") || "").split(","));
const sessions = fx.sessions.filter((s) => !gone.includes(s.name));   // a test can drop a session (a removed executor)
const snap = () => ({ seq: 1, sessions, feeds: { principles: Math.max(0, ...st.posts.map((p) => seqOf(p.id))) }, plugin_api: "1.42" });

let view = null, slot = null;
const root = document.getElementById("view"), slotRoot = document.getElementById("slot");
const params = () => Object.fromEntries(new URLSearchParams((location.hash.split("?")[1]) || ""));

const hub = {
  api: "1.42", lang: "ru", locale: "ru-RU",
  addView: (v) => { view = v; },
  addSlot: (name, s) => { if (name === "session.header") slot = s; },
  addStyle: () => {},
  el: (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; },
  go: (id, p) => { location.hash = `#/x/${id}?` + new URLSearchParams(p); },
  async feed(since = 0) {
    st = load();
    await sleep(st.feedDelay || 60);
    if (st.feedFail > 0) { st.feedFail--; save(st); throw new Error("feed failed"); }
    return st.posts.filter((p) => seqOf(p.id) > since);
  },
  async send(body) {
    st = load();
    const cid = body.client_id;
    if (!navigator.onLine || st.mode === "offline") return { ok: false, receipt: "unknown", client_id: cid, status: 0 };
    const known = st.msgs.find((m) => m.client_id === cid);
    const take = () => {
      st = load();
      let m = st.msgs.find((x) => x.client_id === cid);
      if (!m) { m = { id: "m" + (5000 + st.msgs.length), client_id: cid, session: body.session, text: body.text, action: body.action }; st.msgs.push(m); save(st); }
      return m;
    };
    if (st.mode === "500") { await sleep(80); return { ok: false, receipt: "unknown", client_id: cid, status: 500 }; }
    if (st.mode === "refused") { await sleep(80); return { ok: false, receipt: "refused", client_id: cid, status: 409 }; }
    if (st.mode === "slow") { await sleep(6000); const m = take(); return { ok: true, receipt: "accepted", client_id: cid, status: 200, data: { id: m.id } }; }
    if (st.mode === "drop") { take(); await sleep(80); return { ok: false, receipt: "unknown", client_id: cid, status: 0 }; }   // the core took it, the answer was lost
    if (st.mode === "hang") { take(); await new Promise(() => {}); }   // the core took it, the answer never comes (the tab closes)
    if (st.mode === "queued") { take(); st = load(); st.receiptPending = 2; save(st); return { ok: true, receipt: "queued", client_id: cid, status: 202 }; }
    await sleep(150);
    const m = known || take();
    return { ok: true, receipt: "accepted", client_id: cid, status: 200, data: { id: m.id } };
  },
  async receipt(session, cid) {
    st = load();
    if (!navigator.onLine) return { receipt: null, status: 0 };
    const m = st.msgs.find((x) => x.client_id === cid);
    if (!m) return { receipt: "unknown" };
    if (st.receiptPending > 0) { st.receiptPending--; save(st); return { receipt: "pending" }; }
    return { receipt: "accepted", id: m.id };
  },
};

register(hub);
const draw = () => {
  view.render(root, snap());
  if (slot) slot.render(slotRoot, snap(), { session: sessions.find((s) => s.name === (params().agent || "writer")) });
};
draw();
view.show(root);
view.open(root, params(), { from: null, close() {} });
addEventListener("hashchange", () => { draw(); view.open(root, params(), { from: null, close() {} }); });

// the test's handles
window.stand = {
  state: () => load(),
  set(patch) { st = { ...load(), ...patch }; save(st); },
  // hub-dev (or anyone) posts to the channel; the page learns it from the next snapshot
  post(by, value) {
    st = load();
    const id = "p" + (Math.max(0, ...st.posts.map((p) => seqOf(p.id))) + 1);
    st.posts.push({ id, by, text: typeof value === "string" ? value : JSON.stringify(value), reply_to: null, ts: Date.now() / 1000 });
    save(st);
    draw();
    return id;
  },
  redraw: draw,
  // the session.header slot for one session: what the hub would put into that session's header
  slotFor(name) { const r = document.createElement("div"); slot.render(r, snap(), { session: sessions.find((s) => s.name === name) }); return r; },
  fx,
};
