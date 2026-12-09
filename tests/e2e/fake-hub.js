// A stand of the hub page for the plugin: the page frame, the hub's tokens, and a fake Plugin API. The fake "server" keeps
// the messages and the plugin channel's posts in localStorage (fake-hub), so a reload or a new tab sees the same, like a
// hub. /api/profile is served by run.mjs (a test may route it). The test drives the send mode and posts through window.stand.
// ?hidden=1: the page is on another view: the plugin is registered and its header button drawn, the screen never shown.
import { fixture } from "./fixture.js";
import register from "../../main.js";

const KEY = "fake-hub";
const fx = fixture();
const load = () => JSON.parse(localStorage.getItem(KEY) || "null") || { msgs: [], posts: [], mode: "ok", receiptPending: 0 };
const save = (st) => localStorage.setItem(KEY, JSON.stringify(st));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let st = load();
save(st);
const sessions = fx.sessions;
let seq = 1;
const seqOf = (id) => Number(String(id).replace(/^p/, ""));
const lastPost = () => Math.max(0, ...(load().posts || []).map((p) => seqOf(p.id)));
const snap = () => ({ seq: seq++, sessions, feeds: { principles: lastPost() }, plugin_api: "1.42" });

let view = null, slot = null;
const root = document.getElementById("view"), slotRoot = document.getElementById("slot");
const params = () => Object.fromEntries(new URLSearchParams((location.hash.split("?")[1]) || ""));
const hidden = new URLSearchParams(location.search).get("hidden") === "1";

const hub = {
  api: "1.42", lang: "ru", locale: "ru-RU",
  addView: (v) => { view = v; },
  addSlot: (name, s) => { if (name === "session.header") slot = s; },
  addStyle: () => {},
  // the plugin's declared options: the stored choice (localStorage "opt:<key>", the stand's ?auto=1 sets it), else the declared default
  // as the page does (js/ext.js): a key is [a-z0-9-]+ and a label is a string, else the option is dropped; no title and no valid option is a problem
  addOptions: (o) => {
    const ok = (o?.options || []).filter((x) => /^[a-z0-9-]+$/.test(x?.key || "") && typeof x.label === "string");
    if (!o?.title || !ok.length) { window.problems = (window.problems || []).concat("addOptions: title and options [{ key, label, on }] are required"); return; }
    window.declared = (window.declared || []).concat(ok);
  },
  option: (k) => {
    const v = localStorage.getItem("opt:" + k);
    if (v !== null) return v === "1";
    return !!(window.declared || []).find((x) => x.key === k)?.on;
  },
  go: (id, p) => { location.hash = `#/x/${id}?` + new URLSearchParams(p); },
  async feed(since = 0) {
    st = load();
    window.feedReads = (window.feedReads || 0) + 1;
    await sleep(40);
    return (st.posts || []).filter((p) => seqOf(p.id) > since);
  },
  async send(body) {
    st = load();
    const cid = body.client_id;
    window.sendCalls = (window.sendCalls || 0) + 1;   // every try counts: a refused retelling must not loop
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

if (new URLSearchParams(location.search).get("auto") === "1") localStorage.setItem("opt:auto-retell", "1");
register(hub);
const draw = () => {
  view.render(root, snap());
  if (slot) slot.render(slotRoot, snap(), { session: sessions.find((s) => s.name === (params().agent || "writer")) });
};
draw();
if (!hidden) {
  view.show(root);
  view.open(root, params(), { from: null, close() {} });
}
addEventListener("hashchange", () => { draw(); if (!hidden) view.open(root, params(), { from: null, close() {} }); });

// the test's handles
window.stand = {
  state: () => load(),
  set(patch) { st = { ...load(), ...patch }; save(st); },
  redraw: draw,   // a new snapshot, as the hub sends on every event
  // a session posts to the plugin channel (hub post principles '<json>'); the page learns it from the next snapshot
  post(by, value) {
    st = load();
    st.posts = st.posts || [];
    const id = "p" + (lastPost() + 1);
    st.posts.push({ id, by, text: typeof value === "string" ? value : JSON.stringify(value), reply_to: null, ts: Date.now() / 1000 });
    save(st);
    draw();
    return id;
  },
  hide() { view.hide(root); },
  show() { view.show(root); view.open(root, params(), { from: null, close() {} }); },
  // the session.header slot for one session: what the hub would put into that session's header
  slotFor(name) { const r = document.createElement("div"); slot.render(r, snap(), { session: sessions.find((s) => s.name === name) }); return r; },
  fx,
};
