// Principles: the screen of an agent's profile (#/x/principles?agent=<name>). It reads the profile from the core
// (GET /api/profile) only when the screen opens and on «Обновить», shows it as it is and writes nothing to it. «Сказать
// агенту» sends the owner's word to the agent itself, which changes its profile by its own rules; a pinned (📌) line or one
// an eval set goes to agent-dev instead, with a rerun of the eval, and the form says so above the field. On a 📌 line the
// first «Отправить» only warns, the second («Точно отправить») sends. The retelling is agent-dev's, of the
// changed lines only, asked by the screen itself when it opens (and on «Обновить»), never twice for one line: it answers
// with a post to the plugin channel, kept here by line hash. The owner's text lives in IndexedDB until the core gives the
// message an id. Off the screen the plugin does nothing but the button in an agent's header: no timers, no reads, no database.
import { AGENT_DEV, ASK_TTL, CHANNEL, changedLines, classify, digestsOf, fixText, hasAgentDev, isPinned, kbOf, retellBatches, retellCost, routeOf, seqOf, trusted } from "./model.js";
import { makeStore } from "./store.js";
import { ic, view } from "./view.js";

const SLOW_MS = 4000, LOAD_MS = 20000, RETRY_MS = 20000, POLL_MS = 3000, TYPE_MS = 250, ARM_MS = 600;
const cid = () => "pr-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);

export default function register(hub) {
  // «Пересказывать сам» / «Retell by itself»: off by default. Off: opening the screen asks agent-dev for nothing (a retelling is
  // a turn on Opus); the lines are retold only by the «Пересказать» button. On: the lines without a retelling go out by themselves.
  const ru = String(hub.lang || "").startsWith("ru");
  hub.addOptions?.({
    title: ru ? "Принципы" : "Principles",
    options: [{
      key: "auto-retell", on: false,
      label: ru ? "Пересказывать сам" : "Retell by itself",
      hint: ru ? "При открытии экрана агента строки без пересказа сами уходят agent-dev (ход на Opus). Выключено: только по кнопке «Пересказать»"
        : "Opening an agent's screen sends the lines without a retelling to agent-dev by itself (an Opus turn). Off: only by the «Пересказать» button",
    }],
  });
  const autoOn = () => typeof hub.option === "function" && hub.option("auto-retell") === true;
  hub.addStyle?.("style.css");   // a core before 1.37 ignores "css" in the manifest; for a listed file this adds nothing
  let store = null;
  const S = {
    root: null, html: "", snap: null, shown: false, init: null, inited: false,
    prof: {}, loading: {}, fresh: new Set(),          // the profiles read in this opening of the screen
    forms: {}, sent: {}, inflight: {}, done: {}, timers: {}, typing: {},
    digests: new Map(), asked: new Map(), feedLast: 0, pulling: false, retellErr: {},   // agent-dev's retellings by h
    feedOk: false, autoAsked: {}, claiming: {}, retellInfo: {},   // the automatic retelling: once per opening, per agent
    ui: { agent: null, q: "", mode: null, baseOpen: true, more: {} },
  };
  // the view of the lines: «plain» (retellings, machinery hidden) or «raw» (the profile as it is); the choice is the owner's
  // and stays in the browser (hub.option takes only declared options, so a plain localStorage key)
  const MODE_KEY = "principles.mode";
  const modeOf = () => {
    if (!S.ui.mode) {
      let m = null;
      try { m = localStorage.getItem(MODE_KEY); } catch {}
      S.ui.mode = m === "raw" ? "raw" : "plain";
    }
    return S.ui.mode;
  };
  function setMode(m) {
    S.ui.mode = m === "raw" ? "raw" : "plain";
    try { localStorage.setItem(MODE_KEY, S.ui.mode); } catch {}
  }

  // ---- the profile: read once per opening, again only on «Обновить» ----------------------------------------------
  async function load(a) {
    if (S.loading[a]) return;
    S.fresh.add(a);
    delete S.autoAsked[a];   // a new reading (the opening, «Обновить») may ask for the lines still without a retelling
    const ctl = new AbortController();
    S.loading[a] = ctl;
    const had = ["ok", "empty"].includes(S.prof[a]?.load);
    if (!had) S.prof[a] = { load: "loading", items: [] };
    let late = false;
    const slow = setTimeout(() => { if (S.prof[a]?.load === "loading") { S.prof[a].slow = true; paint(); } }, SLOW_MS);
    const kill = setTimeout(() => { late = true; ctl.abort(); }, LOAD_MS);
    paint();
    let status = 0, body = null;
    try {
      const r = await fetch(`/api/profile?agent=${encodeURIComponent(a)}`, { headers: { "X-Hub": "1" }, cache: "no-store", signal: ctl.signal });
      status = r.status;
      body = await r.json().catch(() => null);
    } catch { status = 0; }
    clearTimeout(slow);
    clearTimeout(kill);
    delete S.loading[a];
    S.prof[a] = { ...classify(status, body, a), timeout: late };
    maybeAuto(a);   // sets the «asking» state before the paint, so the screen never shows a gap
    paint();
  }

  // ---- the owner's text: in IndexedDB as he types ----------------------------------------------------------------
  const agentOf = (key) => key.slice(0, key.lastIndexOf(":"));
  const draftRec = (f) => ({ key: f.key, agent: f.agent, h: f.h, src: f.src, pin: f.pin, text: f.text, ts: Date.now() });
  function openForm(key, item) {
    S.forms[key] ||= { key, agent: agentOf(key), h: item ? item.h : "all", src: item ? item.src : "", pin: !!item?.pin, text: "", err: "", phase: "" };
  }
  function typed(key, text) {
    const f = S.forms[key];
    if (!f) return;
    f.text = text;
    clearTimeout(S.typing[key]);
    S.typing[key] = setTimeout(() => text.trim() ? store.put("draft", draftRec(f)) : store.del("draft", key), TYPE_MS);
  }
  function cancel(key) {
    const f = S.forms[key];
    if (!f || S.inflight[key]) return;
    clearTimeout(S.typing[key]);
    clearTimeout(S.timers[key]);
    delete S.forms[key];
    delete S.sent[key];
    store.swap([], [["draft", key], ["sent", key]]);
  }

  // ---- sending: one message per client_id, a retry is the same message ------------------------------------------
  const busy = () => Object.values(S.inflight).some(Boolean);
  function hold() {
    const de = document.documentElement;
    if (busy()) de.setAttribute("data-hub-hold", "principles");
    else if (de.getAttribute("data-hub-hold") === "principles") de.removeAttribute("data-hub-hold");
  }
  const phase = (key, ph) => { if (S.forms[key]) S.forms[key].phase = ph; };

  function sendFix(key) {
    const f = S.forms[key];
    if (!f || S.inflight[key]) return;   // a second click while the first is on its way
    const t = f.text.trim();
    if (!t) { f.err = "Напиши, что поправить"; paint(); return focus(key); }
    f.err = "";
    const item = f.h === "all" ? null : { src: f.src, pin: f.pin };
    // a 📌 line: the first press warns and turns the button into «Точно отправить»; the second, not a double click, sends
    if (item && isPinned(item) && !S.sent[key]) {
      if (!f.armed) { f.armed = Date.now(); paint(); return; }
      if (Date.now() - f.armed < ARM_MS) return;
    }
    deliver(key, f.agent, routeOf(f.agent, item), fixText(f.agent, t, item));   // the agent itself; 📌 or eval: agent-dev
  }

  // The retelling asks itself: when the screen of an agent opens (and after «Обновить») the lines without a retelling go to
  // agent-dev, only those, once. The marks «asked» are taken in one IndexedDB transaction (store.claim), so a reload or a
  // second tab does not ask twice; it starts after the channel was read once (a retelling already posted is not asked again).
  const changedOf = (a) => changedLines(S.prof[a]?.items || [], S.digests, S.asked);
  const devOn = () => hasAgentDev(S.snap?.sessions);
  function maybeAuto(a) {
    if (!autoOn() || !devOn()) return;
    if (!a || !S.shown || !S.inited || !S.feedOk || wanted() > S.feedLast) return;
    if (S.autoAsked[a] || S.claiming[a] || S.prof[a]?.load !== "ok" || !changedOf(a).length) return;
    S.claiming[a] = true;
    autoRetell(a);
  }
  // the button: the same ask, on the owner's click, with the option off (once per click; what is asked is marked)
  function retellNow(a) {
    if (!a || !devOn() || !S.shown || !S.inited || !S.feedOk || wanted() > S.feedLast) return;
    if (S.claiming[a] || S.prof[a]?.load !== "ok" || !changedOf(a).length) return;
    S.claiming[a] = true;
    autoRetell(a);
  }
  async function autoRetell(a) {
    const items = changedOf(a), now = Date.now();
    delete S.retellErr[a];
    let mine = [];
    try { mine = await store.claim(items.map((x) => x.h), now, ASK_TTL, a); } catch { mine = []; }
    for (const x of items) S.asked.set(x.h, now);   // asked here or by another tab a moment ago: either way not again
    S.claiming[a] = false;
    S.autoAsked[a] = true;
    const take = items.filter((x) => mine.includes(x.h));
    if (take.length) {
      const stamp = now.toString(36), batches = retellBatches(a, take);
      delete S.done[`${a}:retell`];
      S.retellInfo[a] = { n: take.length, cost: retellCost(kbOf(take), batches.length) };
      batches.forEach((b, i) => {
        const key = `${a}:retell:${stamp}-${i}`;
        S.forms[key] = { key, agent: a, retell: true, hs: b.hs, msg: b.text, phase: "" };
        deliver(key, a, AGENT_DEV, b.text, { hs: b.hs });
      });
    }
    paint();
  }
  // the core did not take a retelling: its lines count as changed again, the button is back with a note
  function unask(key, rec) {
    const hs = rec?.hs || S.forms[key]?.hs || [];
    for (const h of hs) S.asked.delete(h);
    store.swap([], hs.map((h) => ["asked", h]));
    if (S.forms[key]) S.retellErr[S.forms[key].agent] = true;
    delete S.forms[key];
  }
  function again(key) {
    const f = S.forms[key], rec = S.sent[key];
    if (f && f.retell) return deliver(key, f.agent, AGENT_DEV, f.msg || rec?.text, { hs: f.hs });
    if (f) return sendFix(key);
    if (rec) deliver(key, rec.agent, rec.to, rec.text);
  }

  async function deliver(key, agent, to, text, extra) {
    let rec = S.sent[key];
    if (!rec || rec.text !== text || rec.to !== to) rec = { key, agent, to, text, client_id: cid(), ...extra };   // the same text keeps its id
    S.inflight[key] = true;
    S.sent[key] = rec;
    clearTimeout(S.timers[key]);
    clearTimeout(S.typing[key]);
    phase(key, "sending");
    hold();
    paint();
    const f = S.forms[key];
    await store.swap([["sent", rec], ...(f && !f.retell ? [["draft", draftRec(f)]] : [])], []);
    const slow = setTimeout(() => { if (S.forms[key]?.phase === "sending") { phase(key, "slow"); paint(); } }, SLOW_MS);
    let r;
    try { r = await hub.send({ session: to, text, action: true, client_id: rec.client_id }); }
    catch { r = { ok: false, receipt: "unknown", status: 0 }; }
    clearTimeout(slow);
    S.inflight[key] = false;
    landed(key, rec, r || {});
  }

  function landed(key, rec, r) {
    if (S.sent[key] !== rec) return;
    if (r.receipt === "accepted") return settle(key, rec);
    if (r.receipt === "queued") { phase(key, "slow"); paint(); return poll(key, rec); }
    if (r.receipt === "refused" || (r.status && S.forms[key]?.retell)) {
      delete S.sent[key];
      store.del("sent", key);
      if (S.forms[key]?.retell) unask(key, rec); else phase(key, "error");
    } else if (!r.status) {   // no answer at all: the network; the same client_id goes again when it is back
      phase(key, "offline");
      S.timers[key] = setTimeout(() => S.forms[key]?.phase === "offline" && again(key), RETRY_MS);
    } else phase(key, "error");
    hold();
    paint();
  }

  // the core has not decided yet (queued, or the tab was closed mid-send): ask it by client_id
  async function poll(key, rec, once) {
    if (S.sent[key] !== rec) return;
    let r = null;
    try { r = await hub.receipt(rec.to, rec.client_id); } catch {}
    const got = r && typeof r === "object" ? r.receipt : r;
    if (S.sent[key] !== rec) return;
    if (got === "accepted") return settle(key, rec);
    if (got === "refused") {
      delete S.sent[key];
      store.del("sent", key);
      if (S.forms[key]?.retell) unask(key, rec); else phase(key, "error");
      hold();
      return paint();
    }
    if (got === "unknown" && once) {   // the core never got it: the text is still here, nothing went
      delete S.sent[key];
      store.del("sent", key);
      if (S.forms[key]?.retell) unask(key, rec); else phase(key, "");
      return paint();
    }
    if (got == null && once) { phase(key, "offline"); paint(); }
    S.timers[key] = setTimeout(() => poll(key, rec), got == null ? RETRY_MS : POLL_MS);
  }

  // the core has it: the text leaves the browser in the same transaction as the message
  function settle(key, rec) {
    clearTimeout(S.typing[key]);
    clearTimeout(S.timers[key]);
    delete S.sent[key];
    const f = S.forms[key];
    delete S.forms[key];
    if (f?.retell || rec.hs) {   // these lines are asked; their retelling shows up when agent-dev posts it
      const k = `${rec.agent}:retell`;
      S.done[k] = { to: rec.to, n: (S.done[k]?.n || 0) + (rec.hs || []).length };
    } else S.done[key] = rec.to;
    store.swap([], [["sent", key], ["draft", key]]);
    hold();
    paint();
  }

  addEventListener("online", () => {
    for (const [key, f] of Object.entries(S.forms)) if (f.phase === "offline") again(key);
  });

  // ---- agent-dev's retellings: the channel's posts after the last one read, only while the screen is shown ---------
  const wanted = () => Number(S.snap?.feeds?.[CHANNEL]) || 0;
  async function pull() {
    if (S.pulling || !S.inited || typeof hub.feed !== "function") return;
    S.pulling = true;
    let posts;
    try { posts = (await hub.feed(S.feedLast)) || []; } catch { posts = null; }
    S.pulling = false;
    if (!posts) return;   // the next snapshot with a newer post tries again
    S.feedOk = true;
    const got = digestsOf(posts, (p) => trusted(p, S.snap?.sessions));
    const puts = [], dels = [];
    for (const [h, d] of got) {
      if ((S.digests.get(h)?.seq || 0) > d.seq) continue;
      S.digests.set(h, d);
      puts.push(["digest", { key: h, ...d }]);
      if (S.asked.delete(h)) dels.push(["asked", h]);
    }
    const last = posts.reduce((n, p) => Math.max(n, seqOf(p.id)), S.feedLast);
    const moved = last > S.feedLast;
    if (moved) { S.feedLast = last; puts.push(["meta", { key: "feed", last }]); }
    await store.swap(puts, dels);
    if (moved && wanted() > S.feedLast) pull();   // more came while reading
    else maybeAuto(S.ui.agent);                   // the channel is read: what is still without a retelling may be asked
    paint();
  }

  // ---- the first opening: the database and what was left in it -------------------------------------------------
  async function start() {
    store = makeStore();
    const [draft, sent, digest, asked, meta] = await Promise.all(["draft", "sent", "digest", "asked", "meta"].map((s) => store.all(s)));
    for (const d of digest) if (d.h) S.digests.set(d.h, { h: d.h, agent: d.agent, group: d.group || "", text: d.text || "", weight: d.weight === "minor" ? "minor" : "main", seq: d.seq || 0 });
    for (const x of asked) S.asked.set(x.key, Number(x.ts) || 0);
    S.feedLast = Number(meta.find((m) => m.key === "feed")?.last) || 0;
    for (const d of draft) if (!S.forms[d.key]) S.forms[d.key] = { key: d.key, agent: d.agent, h: d.h, src: d.src || "", pin: !!d.pin, text: d.text || "", err: "", phase: "" };
    for (const rec of sent) {
      S.sent[rec.key] = rec;
      if (rec.key.includes(":retell:")) S.forms[rec.key] ||= { key: rec.key, agent: rec.agent, retell: true, hs: rec.hs || [], msg: rec.text };
      if (S.forms[rec.key]) phase(rec.key, "checking");
      poll(rec.key, rec, true);
    }
    S.inited = true;
    pull();
  }

  // ---- drawing ---------------------------------------------------------------------------------------------------
  const agentsOf = (snap) => (snap?.sessions || []).filter((s) => s.role === "agent" && s.state !== "removed").map((s) => s.name);
  function props() {
    const names = agentsOf(S.snap);
    const a = S.ui.agent || names[0] || null;
    S.ui.agent = a;
    const prof = S.inited && S.prof[a] ? S.prof[a] : { load: "loading", items: [], slow: S.prof[a]?.slow };
    const forms = {};
    for (const [k, f] of Object.entries(S.forms)) if (f.agent === a) forms[k] = f;
    const changed = S.inited ? changedOf(a) : [];
    return {
      agents: names.map((n) => ({ name: n, open: Object.values(S.forms).filter((f) => f.agent === n && !f.retell && f.text?.trim()).length })),
      agent: a, view: prof, forms, done: S.done, q: S.ui.q, now: Date.now(),
      reloading: !!S.loading[a] && prof.load !== "loading",
      digests: S.digests, retellErr: !!S.retellErr[a], mode: modeOf(), baseOpen: S.ui.baseOpen, more: S.ui.more,
      claiming: !!S.claiming[a], told: S.retellInfo[a] || null,
      // the lines still waiting for a retelling (a failed ask, a core that did not take it): the note says «Обновить» asks again
      waiting: changed.length, auto: autoOn(), dev: devOn(),
    };
  }

  function paint() {
    if (!S.root || !S.shown) return;
    const p = props();
    if (p.agent && !S.fresh.has(p.agent)) return load(p.agent);   // load() paints
    const html = `<div class="pr" lang="ru">${view(p)}</div>`;
    if (html === S.html) return;
    const f = document.activeElement, inside = f && S.root.contains(f);
    const keep = inside && (f.id ? `#${CSS.escape(f.id)}` : f.dataset.act ? `[data-act="${f.dataset.act}"]${f.dataset.key ? `[data-key="${CSS.escape(f.dataset.key)}"]` : ""}` : null);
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
  const focus = (key) => requestAnimationFrame(() => S.root?.querySelector(`textarea[data-key="${CSS.escape(key)}"]`)?.focus());

  // ---- events: one delegation on the root ------------------------------------------------------------------------
  function act(n) {
    const t = n.dataset.act, key = n.dataset.key, a = S.ui.agent;
    switch (t) {
      case "tab": if (n.dataset.id !== a) hub.go("principles", { agent: n.dataset.id }); return;
      case "reload": load(a); return;
      case "retell-now": retellNow(a); paint(); return;
      case "mode": setMode(n.dataset.id); break;
      case "base-toggle": S.ui.baseOpen = !S.ui.baseOpen; break;
      case "base-more": S.ui.more[n.dataset.id] = !S.ui.more[n.dataset.id]; break;
      case "fix-open": {
        const h = key.slice(key.lastIndexOf(":") + 1);
        openForm(key, h === "all" ? null : (S.prof[a]?.items || []).find((x) => x.h === h));
        delete S.done[key];
        paint();
        return focus(key);
      }
      case "fix-cancel": cancel(key); break;
      case "fix-send": sendFix(key); return;
      case "clear-q": S.ui.q = ""; break;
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
      else if (n.tagName === "TEXTAREA" && n.dataset.key) {
        typed(n.dataset.key, n.value);
        const f = S.forms[n.dataset.key];
        if (f?.err) { f.err = ""; n.closest(".pr-fix")?.querySelector(".pr-err")?.remove(); }
      }
    });
    root.addEventListener("keydown", (e) => {
      const n = e.target;
      if (n.tagName === "TEXTAREA" && n.dataset.key && e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendFix(n.dataset.key); }
      else if (n.id === "pr-q" && e.key === "Escape" && n.value) { e.preventDefault(); S.ui.q = ""; paint(); }
    });
  }

  hub.addView({
    id: "principles",
    title: "Принципы",
    icon: "board",
    full: true,   // its own padding and scroll
    render(root, snap) {   // every snapshot of the hub: draws from what is in memory, never reads
      S.snap = snap;
      if (S.root !== root) { S.root = root; S.html = ""; wire(root); }
      if (S.shown && wanted() > S.feedLast) pull();   // agent-dev posted a retelling
      paint();
    },
    show(root) {
      S.shown = true;
      if (S.root !== root) { S.root = root; S.html = ""; wire(root); }
      S.fresh.clear();   // a new opening reads the profile again, once (and may ask for the retelling again)
      (S.init ||= start()).then(paint);
    },
    hide() { S.shown = false; S.html = ""; },
    open(root, params) {
      const a = params?.agent || null;
      if (a && a !== S.ui.agent) { S.ui.agent = a; S.ui.q = ""; S.ui.more = {}; }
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
