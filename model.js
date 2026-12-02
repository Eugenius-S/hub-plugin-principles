// Principles: the data side, no DOM. Posts of the "principles" channel → what the screen shows; a draft → the batch for
// hub-dev; hub-dev's answer → the outcome. Pure functions, so they are tested without a page (tests/model.test.mjs).

export const CHANNEL = "principles";
export const HUB_DEV = "hub-dev";

// the groups of a retelling (a digest names an item's group by key); an unknown key gets its own group after these
export const GROUPS = [
  ["role", "Что делает"],
  ["start", "Как берёт задачу"],
  ["craft", "Как делает работу"],
  ["style", "Стиль и язык"],
  ["tools", "Инструменты и машина"],
  ["check", "Проверка перед сдачей"],
  ["deliver", "Сдача и отчёт"],
  ["never", "Чего не делает"],
];

// who may speak in the channel: hub-dev, its executors, and a schedule job (the owner's job posts as "owner", one set by
// a session posts by that session's name). Executors are gone from the snapshot once removed, so a post judged trusted
// once is remembered by its id (known).
export function trusted(post, sessions, known) {
  if (!post || typeof post.by !== "string") return false;
  if (known && known.has(post.id)) return true;
  if (post.by === HUB_DEV || post.by === "owner") return true;
  const s = (sessions || []).find((x) => x && x.name === post.by);
  return !!(s && s.raised_by === HUB_DEV);
}

export const seqOf = (id) => Number(String(id || "").replace(/^p/, "")) || 0;

function parse(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

const str = (v) => (typeof v === "string" ? v : "");

// posts (oldest first, as the feed gives them) → { profiles, digests, applied } per agent. A profile or a digest may come
// in parts ({part, parts}); the latest complete one wins. Untrusted or broken posts are skipped.
export function collect(posts, isTrusted) {
  const parts = { profile: {}, digest: {} };   // kind → agent → fp → {parts, got: Map(part → items), seq}
  const applied = [];
  for (const p of posts || []) {
    if (!isTrusted(p)) continue;
    const v = parse(p.text);
    if (!v || !str(v.agent)) continue;
    const seq = seqOf(p.id);
    if (v.kind === "profile" || v.kind === "digest") {
      if (!Array.isArray(v.items)) continue;
      const fp = str(v.fp);
      const n = Math.max(1, Math.min(100, Number(v.parts) || 1));
      const i = Math.max(1, Math.min(n, Number(v.part) || 1));
      const byFp = (parts[v.kind][v.agent] ||= {});
      const one = (byFp[fp] ||= { parts: n, got: new Map(), seq: 0 });
      if (one.parts !== n) { one.parts = n; one.got = new Map(); }
      one.got.set(i, v.items);
      one.seq = Math.max(one.seq, seq);
    } else if (v.kind === "applied") {
      applied.push({ id: p.id, seq, for: str(v.for), agent: v.agent,
        done: Array.isArray(v.done) ? v.done.map(String) : [],
        skipped: Array.isArray(v.skipped) ? v.skipped.filter((x) => x && typeof x === "object")
          .map((x) => ({ h: str(x.h) || str(x.id), why: str(x.why) })) : [],
        gone: Array.isArray(v.gone) ? v.gone.map(String) : [],
        reason: str(v.reason) });
    }
  }
  const latest = (kind, clean) => {
    const out = {};
    for (const [agent, byFp] of Object.entries(parts[kind])) {
      let best = null;
      for (const [fp, one] of Object.entries(byFp)) {
        if (one.got.size !== one.parts) continue;
        if (!best || one.seq > best.seq) best = { fp, seq: one.seq, one };
      }
      if (best) {
        const items = [];
        for (let i = 1; i <= best.one.parts; i++) items.push(...best.one.got.get(i));
        out[agent] = { fp: best.fp, seq: best.seq, items: items.map(clean).filter(Boolean) };
      }
    }
    return out;
  };
  const profiles = latest("profile", (x) => x && str(x.h) && str(x.src)
    ? { h: x.h, sec: str(x.sec), pin: !!x.pin, src: x.src, ts: Number.isFinite(x.ts) && x.ts > 0 ? x.ts : null } : null);
  const digests = latest("digest", (x) => x && str(x.h) && str(x.text)
    ? { h: x.h, sec: str(x.sec), pin: x.pin, text: x.text, group: str(x.group) || "craft" } : null);
  return { profiles, digests, applied };
}

// the first sentence of a profile line: without list marks, pins and markdown emphasis, up to 220 characters
export function firstSentence(src) {
  let s = String(src || "").split("\n")[0].replace(/^\s*(?:[-*]|\d+\.)\s+/, "").replace(/\u{1F4CC}\s*/gu, "")
    .replace(/\*\*|__/g, "").replace(/`/g, "").trim();
  const m = s.match(/^(.{20,}?[.!?…])(?:\s|$)/u);
  if (m) s = m[1];
  if (s.length > 220) s = s.slice(0, 219).replace(/\s+\S*$/, "") + "…";
  return s;
}

// what the screen shows for one agent: load (loading | error | pending | empty | ok), the items, the groups, whether the
// retelling is stale or not there yet (then the items are the profile's own lines by section)
export function agentView(agent, data, feed) {
  if (feed.loading && !feed.loaded) return { load: "loading", items: [], groups: [] };
  if (feed.error && !feed.loaded) return { load: "error", items: [], groups: [] };
  const prof = data.profiles[agent], dig = data.digests[agent];
  if (!prof && !dig) return { load: "pending", items: [], groups: [] };
  const byH = new Map((prof?.items || []).map((x) => [x.h, x]));
  let items, groups;
  if (dig) {
    items = dig.items.map((x) => {
      const p = byH.get(x.h);
      return { id: x.h, group: x.group, text: x.text, pin: x.pin === undefined ? !!p?.pin : !!x.pin,
               section: x.sec || p?.sec || "", source: p ? p.src : "", ts: p ? p.ts : null };
    });
    const known = new Map(GROUPS);
    groups = [...GROUPS];
    for (const it of items) if (!known.has(it.group)) { known.set(it.group, it.group); groups.push([it.group, it.group]); }
  } else {
    items = prof.items.map((x) => ({ id: x.h, group: "sec:" + x.sec, text: firstSentence(x.src), pin: x.pin,
                                      section: x.sec, source: x.src, ts: x.ts }));
    groups = [];
    for (const it of items) if (!groups.some((g) => g[0] === it.group)) groups.push([it.group, it.section || "—"]);
  }
  return { load: items.length ? "ok" : "empty", items, groups, fp: prof?.fp || null,
           stale: !!(dig && prof && dig.fp !== prof.fp), raw: !dig };
}

// the batch hub-dev gets: what to take out (by h, with the exact text) and what to add (with the group)
export function batchOf(agent, draft, view) {
  const byId = new Map(view.items.map((x) => [x.id, x]));
  return {
    kind: "principles-edit",
    agent,
    base: view.fp || null,
    removed: draft.removed.map((h) => { const it = byId.get(h); return { h, sec: it?.section || "", src: it?.source || it?.text || "" }; }),
    added: draft.added.map((x) => ({ id: x.id, group: x.group, text: x.text })),
  };
}

export function batchText(batch) {
  const r = batch.removed.length, a = batch.added.length;
  const answer = { kind: "applied", for: "<id этого сообщения>", agent: batch.agent, done: ["<h или id>"],
                   skipped: [{ h: "<h или id>", why: "<причина>" }] };
  return [
    `Принципы ${batch.agent}: правки профиля, убрать ${r}, добавить ${a}. Экран: #/x/${CHANNEL}?agent=${batch.agent}`,
    "Ответ постом в канал principles, затем свежий profile и digest:",
    `hub post ${CHANNEL} '${JSON.stringify(answer)}'`,
    "Не применил ничего: \"reason\" с причиной. Строки уже нет в профиле: \"gone\": [h].",
    "```json",
    JSON.stringify(batch, null, 1),
    "```",
  ].join("\n");
}

// a fingerprint of a draft: a retry of the same draft keeps its client_id (the core takes it once), a changed one gets a new one
export const signature = (draft) => JSON.stringify([[...draft.removed].sort(), draft.added.map((x) => [x.id, x.group, x.text])]);

// hub-dev's answer to a sent batch → the outcome the screen shows; null if the post is not about this batch
export function outcomeOf(post, sent) {
  if (!post || !sent || post.agent !== sent.agent || post.seq <= (sent.since || 0)) return null;
  if (sent.msg && post.for && post.for !== sent.msg) return null;
  const total = sent.removed.length + sent.added.length;
  const textOf = (h) => sent.added.find((x) => x.id === h)?.text || sent.removed.find((x) => x.h === h)?.text || "";
  if (post.reason && !post.done.length) return { phase: "rejected", reason: post.reason };
  if (post.gone.length && !post.done.length) return { phase: "conflict", gone: post.gone };
  if (post.skipped.length) {
    return { phase: "partial", total, done: Math.max(0, Math.min(total, post.done.length || total - post.skipped.length)),
             skips: post.skipped.map((x) => ({ text: textOf(x.h), why: x.why })) };
  }
  return { phase: "applied", total: post.done.length || total };
}

export function plural(n, a, b, c) {
  const m = n % 10, h = n % 100;
  return n + " " + (m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c);
}

// the date label of a line in the "by date" list
export function dateLabel(ts, now = Date.now(), locale = "ru") {
  if (!ts) return "без даты";
  const d = new Date(ts * 1000), y = new Date(now).getFullYear();
  const opts = d.getFullYear() === y ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" };
  try { return d.toLocaleDateString(locale, opts).replace(/\s*г\.$/, "").replace(/\.$/, ""); }
  catch { return d.toISOString().slice(0, 10); }
}

// the "by date" order: newest first, lines without a date at the end (in file order)
export function byDate(items) {
  return items.map((x, i) => [x, i]).sort((a, b) => (b[0].ts || 0) - (a[0].ts || 0) || a[1] - b[1]).map((x) => x[0]);
}

export const matches = (it, q) => !q || (it.text + " " + (it.source || "")).toLowerCase().includes(q.toLowerCase());
