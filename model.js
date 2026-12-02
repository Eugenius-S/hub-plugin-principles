// Principles: the data side, no page. The core gives an agent's profile item by item (GET /api/profile); the screen shows
// it as it is and sends the owner's word to agent-dev, which keeps the agents' principles: the agent's change goes through
// it by the agent's own rules. Nothing here writes a profile: an undo, a duplicate or a contradiction is one more word.
// A retelling is agent-dev's too and only of the lines that changed: it posts it to the plugin channel by line hash.

export const AGENT_DEV = "agent-dev";
export const CHANNEL = "principles";
export const NO_SECTION = "Без раздела";
export const WARN = "Правку вносит агент по своим правилам через agent-dev. Закреплённое (📌) и правила с эвалами меняются только с перепрогоном.";

const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
const str = (v) => (typeof v === "string" ? v : "");
const bytes = (s) => new TextEncoder().encode(String(s || "")).length;
export const kbOf = (items) => Math.round(items.reduce((n, x) => n + bytes(x.src) + 1, 0) / 10.24) / 100;

// The answer of GET /api/profile?agent=<name> → what the screen shows.
// 200 {agent, kb, cap, items} → ok (or empty: an agent without a file is 200, kb 0, no items); 404 {error, agent} → no such
// agent; a 404 without "agent", or anything that is not a profile, is a core without the API (an old hub); the rest is a
// failure worth a retry. An item's src is the whole item with its continuation lines, h = sha1(src.strip()) by the core.
export function classify(status, body, agent) {
  if (status === 200 && isObj(body) && Array.isArray(body.items)) {
    const items = body.items.filter((x) => isObj(x) && x.h && typeof x.src === "string")
      .map((x) => ({ h: String(x.h), sec: String(x.sec || ""), pin: !!x.pin, src: x.src, ts: Number(x.ts) || null }));
    const kb = Number(body.kb) > 0 ? Number(body.kb) : kbOf(items);
    return { load: items.length ? "ok" : "empty", agent: body.agent || agent, items, kb, cap: Number(body.cap) || null };
  }
  if (status === 404 && isObj(body) && body.agent) return { load: "missing", agent, items: [] };
  if (status === 404 || status === 200) return { load: "nocore", agent, items: [] };
  return { load: "error", agent, items: [], status: status || 0 };
}

// the item as it is in the profile, without the list mark and the indent of its continuation lines; a pinned item shows
// its 📌 even when the pin comes from the section heading
export function display(item) {
  const t = String(item.src || "").replace(/^\s*[-*+]\s+/, "").split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  return item.pin && !t.includes("📌") ? "📌 " + t : t;
}
export const isPinned = (item) => !!item && (!!item.pin || String(item.src || "").includes("📌"));

export function sections(items) {
  const out = [], by = new Map();
  for (const x of items) {
    const sec = x.sec || NO_SECTION;
    if (!by.has(sec)) { const s = { sec, items: [] }; by.set(sec, s); out.push(s); }
    by.get(sec).items.push(x);
  }
  return out;
}

// the source of a line: the owner's message (mN) or card (qN) numbers written in it; nothing else is guessed from the text
export const sourcesOf = (src) => [...new Set(String(src || "").match(/(?<![\p{L}\p{N}_/])[mq]\d{4,}(?![\p{L}\p{N}_])/gu) || [])];

export function fixText(agent, text, item) {
  const t = String(text || "").trim();
  return `Поправка владельца к профилю ${agent}: ${t}` + (item ? `; строка: ${String(item.src || "").trim()}` : "");
}

// ---- the retelling: agent-dev posts {kind:"digest", agent, items:[{h, group, text}]} to the channel ------------------
// The author of a post cannot be forged: only agent-dev and its executors are believed.
export function trusted(post, sessions) {
  if (!post || typeof post.by !== "string" || !post.by) return false;
  if (post.by === AGENT_DEV) return true;
  const s = (sessions || []).find((x) => x && x.name === post.by);
  return !!(s && s.raised_by === AGENT_DEV);
}
export const seqOf = (id) => Number(String(id || "").replace(/^p/, "")) || 0;

// posts (oldest first, as the feed gives them) → Map h → {h, agent, group, text, seq}; a later retelling of a line wins
export function digestsOf(posts, isTrusted, into = new Map()) {
  for (const p of posts || []) {
    if (!isTrusted(p)) continue;
    let v = null;
    try { v = JSON.parse(p.text); } catch {}
    if (!isObj(v) || v.kind !== "digest" || !str(v.agent) || !Array.isArray(v.items)) continue;
    const seq = seqOf(p.id);
    for (const x of v.items) {
      if (!isObj(x) || !str(x.h) || !str(x.text).trim()) continue;
      const old = into.get(x.h);
      if (old && old.seq > seq) continue;
      into.set(x.h, { h: x.h, agent: v.agent, group: str(x.group).trim(), text: x.text.trim(), seq });
    }
  }
  return into;
}

// the lines to retell: no retelling for this exact text (h) yet and not asked within ASK_TTL (agent-dev may still answer)
export const ASK_TTL = 12 * 3600e3;
export const changedLines = (items, digests, asked, now = Date.now()) =>
  items.filter((x) => !digests.has(x.h) && !(asked.has(x.h) && now - asked.get(x.h) < ASK_TTL));

// The price of a retelling by agent-dev on Opus: the lines in tokens (≈256 per KB of Russian text), plus ≈30 000 tokens of
// agent-dev's own context in per message, the retelling out at about half the lines. $4 per 1M in, $20 per 1M out.
export const RETELL = { tokPerKb: 256, ctx: 30000, outShare: 0.5, usdIn: 4e-6, usdOut: 20e-6 };
export function retellCost(kb, parts = 1) {
  const prof = Math.round((Number(kb) || 0) * RETELL.tokPerKb);
  const tin = prof + RETELL.ctx * Math.max(1, parts), tout = Math.round(prof * RETELL.outShare);
  const usd = tin * RETELL.usdIn + tout * RETELL.usdOut;
  return { tokens: tin + tout, usd, label: "≈$" + usd.toFixed(2), tokensLabel: `≈${Math.round((tin + tout) / 1000)} тыс. токенов` };
}

// The message to agent-dev: the lines with their h, split so each message stays under the core's 20 000 characters.
const BATCH_MAX = 18000;
export function retellBatches(agent, items, max = BATCH_MAX) {
  const lineOf = (x) => `h ${x.h}: ${display(x).replace(/\n/g, " ")}`.slice(0, max - 2500);
  const groups = [];
  let cur = [], size = 0;
  for (const x of items) {
    const l = lineOf(x);
    if (cur.length && size + l.length + 1 > max - 2500) { groups.push(cur); cur = []; size = 0; }
    cur.push([x, l]);
    size += l.length + 1;
  }
  if (cur.length) groups.push(cur);
  const n = groups.length;
  return groups.map((g, i) => ({
    hs: g.map(([x]) => x.h),
    text: `Перескажи владельцу изменённые строки профиля ${agent}${n > 1 ? ` (часть ${i + 1} из ${n})` : ""}: ${g.length} шт. ` +
      `Ответь постом в канал плагина: hub post ${CHANNEL} '{"kind":"digest","agent":"${agent}","items":[{"h":"<h строки>","group":"<тема в 1-3 слова>","text":"<суть строки одной фразой, простыми словами>"}]}'. ` +
      `По элементу на каждую строку ниже, h как в строке. Пост до 20 000 знаков, больше: несколькими постами. Сырые строки профиля в канал не пиши.\n\n` +
      g.map(([, l]) => l).join("\n"),
  }));
}

export function plural(n, a, b, c) {
  const m = n % 10, h = n % 100;
  return n + " " + (m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c);
}

export function dateLabel(ts, now = Date.now(), locale = "ru") {
  if (!ts) return "без даты";
  const d = new Date(ts * 1000), y = new Date(now).getFullYear();
  const opts = d.getFullYear() === y ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" };
  try { return d.toLocaleDateString(locale, opts).replace(/\s*г\.$/, "").replace(/\.$/, ""); }
  catch { return d.toISOString().slice(0, 10); }
}

export const matches = (it, q, digest) => {
  if (!q) return true;
  const s = q.toLowerCase();
  return String(it.src || "").toLowerCase().includes(s) || String(digest?.text || "").toLowerCase().includes(s);
};
