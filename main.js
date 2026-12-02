// Principles: the screen of an agent's principles (#/x/principles?agent=<name>). The owner reads the retelling of an
// agent's profile, removes and adds lines; "Применить" sends the batch to hub-dev, who edits the profile and answers in
// the plugin channel. The draft lives in IndexedDB line by line, so a reload, a closed tab or a lost network loses nothing.
import { CHANNEL, HUB_DEV, agentView, batchOf, batchText, collect, outcomeOf, signature, trusted } from "./model.js";
import { makeStore } from "./store.js";
import { ic, view } from "./view.js";

const SLOW_MS = 4000, RETRY_MS = 20000, POLL_MS = 3000, POSTS_MAX = 2000;
const cid = () => "pr-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);

export default function register(hub) {
  hub.addStyle?.("style.css");   // a core before 1.37 ignores "css" in the manifest; for a listed file this adds nothing
  const store = makeStore();
  const S = {
    root: null, html: "", snap: null, shown: false,
    posts: [], last: 0, feed: { loading: false, loaded: false, error: false }, known: new Set(), data: collect([], () => false),
    drafts: {}, sent: {}, phase: {}, inflight: {}, restored: {}, typing: {},
    ui: { agent: null, mode: localStorage.getItem("hub-principles-mode") === "dates" ? "dates" : "groups", q: "", open: {}, more: {}, expanded: {}, adding: null },
    ready: false, timers: {},
  };

  // ---- data ----------------------------------------------------------------------------------------------------
  const agentsOf = (snap) => (snap?.sessions || []).filter((s) => s.role === "agent" && s.state !== "removed").map((s) => s.name);
  const draftOf = (a) => (S.drafts[a] ||= { removed: [], added: [] });
  const viewOf = (a) => agentView(a, S.data, S.feed);
  const isTrusted = (p) => {
    const ok = trusted(p, S.snap?.sessions, S.known);
    if (ok && !S.known.has(p.id) && p.by !== HUB_DEV && p.by !== "owner") {   // an executor: remember it, it leaves the snapshot
      S.known.add(p.id);
      store.put("meta", { key: "trusted", ids: [...S.known].slice(-POSTS_MAX) });
    }
    return ok;
  };

  async function pull() {
    if (S.feed.loading) return;
    S.feed.loading = true;
    paint();
    try {
      const got = await hub.feed(S.last);
      for (const p of got) if (!S.posts.some((x) => x.id === p.id)) S.posts.push(p);
      if (S.posts.length > POSTS_MAX) S.posts = S.posts.slice(-POSTS_MAX);
      for (const p of got) S.last = Math.max(S.last, Number(String(p.id).replace(/^p/, "")) || 0);
      S.feed = { loading: false, loaded: true, error: false };
      S.data = collect(S.posts, isTrusted);
      outcomes();
    } catch {
      S.feed = { ...S.feed, loading: false, error: true };
    }
    paint();
    const want = Number(S.snap?.feeds?.[CHANNEL]) || 0;
    if (want > S.last && !S.feed.error) pull();   // more came while loading
  }

  // hub-dev's answers: an answer to a batch on its way ends it; a refusal or a conflict puts the batch back in the draft
  function outcomes() {
    for (const [a, rec] of Object.entries(S.sent)) {
      if (rec.phase !== "sent") continue;
      for (const post of S.data.applied) {
        const out = outcomeOf(post, rec);
        if (!out) continue;
        if (out.phase === "rejected" || out.phase === "conflict") backToDraft(a, rec);
        delete S.sent[a];
        store.del("sent", a);
        S.phase[a] = out;
        break;
      }
    }
  }

  function backToDraft(a, rec) {
    const d = draftOf(a), puts = [];
    for (const r of rec.removed) if (!d.removed.includes(r.h)) { d.removed.push(r.h); puts.push(["draft", { key: `${a}:${r.h}`, agent: a, kind: "removed", h: r.h, ts: Date.now() }]); }
    for (const x of rec.added) if (!d.added.some((y) => y.id === x.id)) { d.added.push(x); puts.push(["draft", { key: `${a}:${x.id}`, agent: a, kind: "added", ...x, ts: Date.now() }]); }
    store.swap(puts, [["sent", a]]);
  }

  // ---- the draft (every change is in IndexedDB at once) ---------------------------------------------------------
  function remove(a, h) {
    const d = draftOf(a);
    if (d.removed.includes(h)) return;
    d.removed.push(h);
    store.put("draft", { key: `${a}:${h}`, agent: a, kind: "removed", h, ts: Date.now() });
    settled(a);
  }
  function restore(a, h) {
    const d = draftOf(a);
    d.removed = d.removed.filter((x) => x !== h);
    store.del("draft", `${a}:${h}`);
    settled(a);
  }
  function add(a, group, text) {
    const x = { id: "new-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), group, text };
    draftOf(a).added.push(x);
    store.swap([["draft", { key: `${a}:${x.id}`, agent: a, kind: "added", ...x, ts: Date.now() }]], [["draft", `${a}:typing`]]);
    delete S.typing[a];
    settled(a);
  }
  function unadd(a, id) {
    const d = draftOf(a);
    d.added = d.added.filter((x) => x.id !== id);
    store.del("draft", `${a}:${id}`);
    settled(a);
  }
  function reset(a) {
    const d = draftOf(a);
    store.swap([], [...d.removed.map((h) => ["draft", `${a}:${h}`]), ...d.added.map((x) => ["draft", `${a}:${x.id}`])]);
    S.drafts[a] = { removed: [], added: [] };
    S.restored[a] = false;
    settled(a);
  }
  // after a change the old error or result is no longer about this draft
  function settled(a) {
    const ph = S.phase[a]?.phase;
    if (["error", "applied", "partial"].includes(ph) && !S.inflight[a]) delete S.phase[a];
  }
  let typingTimer = 0;
  function typed(a, group, text) {
    S.typing[a] = { group, text };
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => text.trim() ? store.put("draft", { key: `${a}:typing`, agent: a, kind: "typing", group, text })
      : store.del("draft", `${a}:typing`), 250);
  }

  // ---- "Применить" ---------------------------------------------------------------------------------------------
  function hold() {
    const busy = Object.values(S.sent).some((r) => r.phase === "sending");
    if (busy) document.documentElement.setAttribute("data-hub-hold", "principles");
    else if (document.documentElement.getAttribute("data-hub-hold") === "principles") document.documentElement.removeAttribute("data-hub-hold");
  }

  async function apply(a) {
    if (S.inflight[a]) return;   // a second click while the first is on its way
    const d = draftOf(a), v = viewOf(a);
    if (!d.removed.length && !d.added.length) return;
    const sig = signature(d);
    let rec = S.sent[a];
    if (!rec || rec.phase !== "sending" || rec.sig !== sig) {   // the same draft again keeps its client_id: the core takes it once
      const byId = new Map(v.items.map((x) => [x.id, x]));
      rec = { agent: a, client_id: cid(), sig, since: S.last, phase: "sending", batch: batchOf(a, d, v),
              removed: d.removed.map((h) => ({ h, text: byId.get(h)?.text || "" })), added: d.added.map((x) => ({ ...x })) };
    }
    S.inflight[a] = true;
    S.sent[a] = rec;
    clearTimeout(S.timers[a]);
    S.phase[a] = { phase: "sending" };
    hold();
    paint();
    await store.put("sent", rec);
    const slow = setTimeout(() => { if (S.phase[a]?.phase === "sending") { S.phase[a] = { phase: "slow" }; paint(); } }, SLOW_MS);
    let r;
    try { r = await hub.send({ session: HUB_DEV, text: batchText(rec.batch), action: true, client_id: rec.client_id }); }
    catch { r = { ok: false, receipt: "unknown", status: 0 }; }
    clearTimeout(slow);
    S.inflight[a] = false;
    landed(a, rec, r);
  }

  function landed(a, rec, r) {
    if (S.sent[a] !== rec) return;
    if (r.receipt === "accepted") return settle(a, rec, r.data?.id);
    if (r.receipt === "queued") { S.phase[a] = { phase: "slow" }; paint(); return poll(a, rec); }
    if (r.receipt === "refused") {
      delete S.sent[a];
      store.del("sent", a);
      S.phase[a] = { phase: "error" };
    } else if (!r.status) {   // no answer at all: the network; the same client_id goes again when it is back
      S.phase[a] = { phase: "offline" };
      S.timers[a] = setTimeout(() => S.phase[a]?.phase === "offline" && apply(a), RETRY_MS);
    } else {
      S.phase[a] = { phase: "error" };
    }
    hold();
    paint();
  }

  // the core has not decided yet (queued, or a page reloaded mid-send): ask it by client_id
  async function poll(a, rec, once) {
    if (S.sent[a] !== rec || rec.phase !== "sending") return;
    const r = await hub.receipt(HUB_DEV, rec.client_id);
    const got = r && typeof r === "object" ? r.receipt : r;
    if (S.sent[a] !== rec) return;
    if (got === "accepted") return settle(a, rec, r?.id || r?.data?.id);
    if (got === "refused") { delete S.sent[a]; store.del("sent", a); S.phase[a] = { phase: "error" }; hold(); return paint(); }
    if (got === "unknown" && once) {   // the core never got it: the draft is still here, nothing went
      delete S.sent[a]; store.del("sent", a); delete S.phase[a]; hold(); return paint();
    }
    if (got == null && once) { S.phase[a] = { phase: "offline" }; paint(); }
    S.timers[a] = setTimeout(() => poll(a, rec), got == null ? RETRY_MS : POLL_MS);
  }

  function settle(a, rec, msg) {
    rec.phase = "sent";
    if (msg) rec.msg = msg;
    const d = draftOf(a), hs = new Set(rec.removed.map((x) => x.h)), ids = new Set(rec.added.map((x) => x.id));
    d.removed = d.removed.filter((h) => !hs.has(h));   // what the owner changed meanwhile stays in the draft
    d.added = d.added.filter((x) => !ids.has(x.id));
    store.swap([["sent", rec]], [...[...hs].map((h) => ["draft", `${a}:${h}`]), ...[...ids].map((id) => ["draft", `${a}:${id}`])]);
    S.restored[a] = false;
    S.phase[a] = { phase: "sent" };
    hold();
    outcomes();   // hub-dev may have answered already
    paint();
  }

  addEventListener("online", () => {
    for (const a of Object.keys(S.phase)) if (S.phase[a]?.phase === "offline") apply(a);
  });

  // ---- start: the draft and the batches on their way from IndexedDB ------------------------------------------
  const ready = (async () => {
    const [draft, sent, meta] = await Promise.all([store.all("draft"), store.all("sent"), store.all("meta")]);
    for (const m of meta) if (m.key === "trusted") for (const id of m.ids || []) S.known.add(id);
    for (const x of draft.sort((p, q) => (p.ts || 0) - (q.ts || 0))) {
      const d = draftOf(x.agent);
      if (x.kind === "removed" && !d.removed.includes(x.h)) d.removed.push(x.h);
      else if (x.kind === "added") d.added.push({ id: x.id, group: x.group, text: x.text });
      else if (x.kind === "typing") S.typing[x.agent] = { group: x.group, text: x.text };
      if (x.kind !== "typing") S.restored[x.agent] = true;
    }
    for (const rec of sent) {
      S.sent[rec.agent] = rec;
      S.phase[rec.agent] = { phase: rec.phase === "sent" ? "sent" : "slow" };
      if (rec.phase === "sending") poll(rec.agent, rec, true);
    }
    S.ready = true;
    hold();
    paint();
  })();

  // ---- drawing ---------------------------------------------------------------------------------------------------
  function props() {
    const names = agentsOf(S.snap);
    let a = S.ui.agent && (names.includes(S.ui.agent) || S.data.profiles[S.ui.agent]) ? S.ui.agent : names[0] || null;
    S.ui.agent = a;
    const ph = S.phase[a] || { phase: "idle" };
    const typing = S.typing[a];
    const adding = S.ui.adding ? { ...S.ui.adding, text: typing && typing.group === S.ui.adding.group ? typing.text : "" } : null;
    return {
      agents: names.map((n) => ({ name: n, edits: (S.drafts[n]?.removed.length || 0) + (S.drafts[n]?.added.length || 0) })),
      agent: a, view: S.ready ? viewOf(a) : { load: "loading", items: [], groups: [] }, draft: draftOf(a), sent: S.sent[a] || null,
      apply: ph, restored: !!S.restored[a], adding, open: S.ui.open, more: S.ui.more, expanded: S.ui.expanded,
      q: S.ui.q, mode: S.ui.mode, now: Date.now(),
    };
  }

  function paint() {
    if (!S.root || !S.shown) return;
    const html = `<div class="pr" lang="ru">${view(props())}</div>`;
    if (html === S.html) return;
    const f = document.activeElement, inside = f && S.root.contains(f);
    const keep = inside && (f.id ? `#${CSS.escape(f.id)}` : f.dataset.act ? `[data-act="${f.dataset.act}"]${f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : ""}${f.dataset.group ? `[data-group="${CSS.escape(f.dataset.group)}"]` : ""}` : null);
    const sel = inside && "selectionStart" in f ? [f.selectionStart, f.selectionEnd] : null;
    // the screen scrolls inside its own root and the tabs scroll sideways on a phone: a repaint keeps both where they were
    const same = S.tabFor === S.ui.agent;
    const scroll = [".pr", ".pr-tabs-wrap"].map((s) => { const n = S.root.querySelector(s); return n && [s, n.scrollTop, n.scrollLeft]; }).filter(Boolean);
    S.root.innerHTML = html;
    S.html = html;
    for (const [s, top, left] of scroll) {
      const n = S.root.querySelector(s);
      if (n) { n.scrollLeft = left; if (same) n.scrollTop = top; }
    }
    if (!same) {   // another agent: its tab must be in sight (again once the font is in: the tabs get wider)
      S.tabFor = S.ui.agent;
      reveal();
      document.fonts?.ready.then(reveal);
    }
    if (keep) {
      const n = S.root.querySelector(keep);
      if (n) { n.focus({ preventScroll: true }); if (sel && "setSelectionRange" in n) try { n.setSelectionRange(...sel); } catch {} }
    }
  }
  function reveal() {
    const w = S.root?.querySelector(".pr-tabs-wrap"), t = w?.querySelector('.pr-tab[aria-selected="true"]');
    if (!t || w.scrollWidth <= w.clientWidth) return;
    const a = w.getBoundingClientRect(), b = t.getBoundingClientRect(), pad = 16;
    if (b.left < a.left + pad) w.scrollLeft -= a.left + pad - b.left;
    else if (b.right > a.right - pad) w.scrollLeft += b.right - (a.right - pad);
  }
  const focus = (sel) => requestAnimationFrame(() => S.root?.querySelector(sel)?.focus());

  // ---- events: one delegation on the root ------------------------------------------------------------------------
  function act(n) {
    const t = n.dataset.act, id = n.dataset.id, g = n.dataset.group, a = S.ui.agent, ui = S.ui;
    switch (t) {
      case "tab": if (id !== a) hub.go("principles", { agent: id }); return;
      case "mode": ui.mode = id === "dates" ? "dates" : "groups"; ui.adding = null; localStorage.setItem("hub-principles-mode", ui.mode); break;
      case "group": ui.open[g] = ui.open[g] === false; break;
      case "more": ui.more[g] = true; break;
      case "expand": ui.expanded[id] = !ui.expanded[id]; break;
      case "remove": remove(a, id); focus(`[data-act="restore"][data-id="${CSS.escape(id)}"]`); break;
      case "restore": restore(a, id); focus(`[data-act="remove"][data-id="${CSS.escape(id)}"]`); break;
      case "add-open": ui.adding = { group: g, err: "" }; ui.open[g] = true; focus(`#pr-add-${CSS.escape(g)}`); break;
      case "add-cancel": ui.adding = null; delete S.typing[a]; store.del("draft", `${a}:typing`); break;
      case "add-save": {
        const f = S.root.querySelector(`#pr-add-${CSS.escape(g)}`), text = (f ? f.value : "").trim();
        if (!text) { ui.adding = { group: g, err: "Напиши принцип одной-двумя фразами" }; focus(`#pr-add-${CSS.escape(g)}`); break; }
        add(a, g, text);
        ui.adding = null;
        break;
      }
      case "undo-add": unadd(a, id); break;
      case "reset": reset(a); break;
      case "apply": case "retry": apply(a); return;
      case "dismiss": delete S.phase[a]; break;
      case "clear-q": ui.q = ""; focus("#pr-q"); break;
      case "reload": S.feed.error = false; pull(); return;
      case "merge": {
        const gone = S.phase[a]?.gone || [], d = draftOf(a);
        for (const h of gone) if (d.removed.includes(h)) restore(a, h);
        delete S.phase[a];
        break;
      }
      default: return;
    }
    paint();
  }

  function wire(root) {
    root.addEventListener("click", (e) => {
      const n = e.target.closest("[data-act]");
      if (!n || !root.contains(n) || n.tagName === "INPUT" || n.tagName === "TEXTAREA" || n.disabled) return;
      e.preventDefault();
      act(n);
    });
    root.addEventListener("input", (e) => {
      const n = e.target;
      if (n.id === "pr-q") { S.ui.q = n.value; paint(); }
      else if (n.dataset.act === "add-text" && S.ui.adding) {
        typed(S.ui.agent, n.dataset.group, n.value);
        if (S.ui.adding.err) { S.ui.adding.err = ""; const er = root.querySelector(".pr-add-form .pr-err"); if (er) er.remove(); }
      }
    });
    root.addEventListener("keydown", (e) => {
      const n = e.target;
      if (n.dataset?.act === "add-text") {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); act({ dataset: { act: "add-save", group: n.dataset.group } }); }
        else if (e.key === "Escape") { e.preventDefault(); act({ dataset: { act: "add-cancel" } }); focus(`[data-act="add-open"][data-group="${CSS.escape(n.dataset.group)}"]`); }
      } else if (n.id === "pr-q" && e.key === "Escape" && n.value) { e.preventDefault(); S.ui.q = ""; paint(); }
    });
  }
  addEventListener("keydown", (e) => {
    if (!S.shown || e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
    const f = document.activeElement;
    if (f && (f.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName))) return;
    const q = S.root?.querySelector("#pr-q");
    if (q) { e.preventDefault(); q.focus(); }
  });

  hub.addView({
    id: "principles",
    title: "Принципы",
    icon: "board",
    full: true,   // its own padding and scroll: the bar of edits sticks to the bottom of the view
    render(root, snap) {
      S.snap = snap;
      if (S.root !== root) { S.root = root; S.html = ""; wire(root); }
      const want = Number(snap?.feeds?.[CHANNEL]) || 0;
      if (S.shown && (!S.feed.loaded || want > S.last) && !S.feed.loading && !S.feed.error) pull();
      else if (S.shown && S.feed.error && want > S.last) { S.feed.error = false; pull(); }
      paint();
    },
    show(root) {
      S.shown = true;
      S.root = root;
      if (!S.feed.loaded && !S.feed.loading) pull();
      ready.then(paint);
    },
    hide() { S.shown = false; S.html = ""; },
    open(root, params) {
      const a = params?.agent || null;
      if (a && a !== S.ui.agent) { S.ui.agent = a; S.ui.q = ""; S.ui.adding = null; S.ui.expanded = {}; }
      paint();
    },
  });

  // the way in: a button in the header of an agent's session
  hub.addSlot("session.header", {
    id: "principles",
    render(root, snap, ctx) {
      const s = ctx?.session;
      if (!s || s.role !== "agent") { if (root.firstChild) root.textContent = ""; return; }
      let b = root.querySelector("button");
      if (!b) {
        root.innerHTML = `<button class="pr-entry" type="button" title="Принципы агента">${ic("board")}<span>Принципы</span></button>`;
        b = root.querySelector("button");
        b.addEventListener("click", () => hub.go("principles", { agent: b.dataset.agent }));
      }
      b.dataset.agent = s.name;
    },
  });
}
