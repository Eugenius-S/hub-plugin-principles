// The stand's data: neutral agents and their profiles in the shape of the core's GET /api/profile (own/core 78de0e08d):
// src is the whole item with its continuation lines, h = sha1(src.strip()), pin may come from a 📌 section heading without
// 📌 in the line, ts only from CLAUDE.ages.json (some lines have none). writer — 150 items: 📌 lines, a 📌 section, items
// of two lines, the owner's mN/qN in some lines, lines that mention an eval (the screen must not guess from that);
// designer, planner, hub-dev, agent-dev — short; editor — no file: 200 with kb 0, cap null, no items; analyst — the core
// answers 404 {error, agent}. Used by the page (sessions) and by run.mjs (the /api/profile answers).
const PHRASES = [
  ["Профиль", "Пишет тексты интерфейса и короткие посты"], ["Профиль", "Отвечает за тон и ясность каждой строки"],
  ["Как работаю", "Сначала читает бриф целиком и выписывает неясное"], ["Как работаю", "Задаёт один вопрос, если задача двусмысленна"],
  ["Как работаю", "Берёт задачу только с понятным адресатом текста"], ["Как работаю", "Пишет черновик, потом сокращает вдвое"],
  ["Как работаю", "Главное ставит в первую фразу"], ["Как работаю", "Цифры и факты вместо оценок"], ["Как работаю", "Одна мысль на абзац"],
  ["Знания", "Без канцелярита и длинных тире"], ["Знания", "Обращается на ты, если продукт так говорит"],
  ["Знания", "Название продукта всегда с заглавной"], ["Знания", "Черновики хранит в папке проекта, не в корне диска"],
  ["Как работаю", "Перед сдачей сверяет текст с каждой просьбой"], ["Как работаю", "Сдаёт текст и одну строку, что поменялось"],
  ["Уроки", "Не обещает сроки от имени владельца"], ["Уроки", "Не пишет пароли и ключи в чаты"], ["Уроки", "Не меняет то, о чём не просили"],
];
const PINNED_SEC = "📌 Главное";   // a pinned section: its items are pin without 📌 in the line
const DAY = 86400, NOW = Math.floor(Date.UTC(2026, 11, 2, 9) / 1000);

// sha1 of the UTF-8 text, as the core's hashlib.sha1(src.strip().encode()).hexdigest(); the stand loads it in the browser too
export function sha1(text) {
  const b = Array.from(new TextEncoder().encode(text)), l = b.length * 8;
  b.push(0x80);
  while (b.length % 64 !== 56) b.push(0);
  for (let i = 7; i >= 0; i--) b.push(i >= 4 ? 0 : (l >>> (i * 8)) & 0xff);
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const rol = (x, n) => (x << n) | (x >>> (32 - n)), w = new Array(80);
  for (let o = 0; o < b.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = (b[o + i * 4] << 24) | (b[o + i * 4 + 1] << 16) | (b[o + i * 4 + 2] << 8) | b[o + i * 4 + 3];
    for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, bb, c, d, e] = [h0, h1, h2, h3, h4];
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(bb & c) | (~bb & d), 0x5a827999] : i < 40 ? [bb ^ c ^ d, 0x6ed9eba1]
        : i < 60 ? [(bb & c) | (bb & d) | (c & d), 0x8f1bbcdc] : [bb ^ c ^ d, 0xca62c1d6];
      const t = (rol(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rol(bb, 30); bb = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + bb) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

// item i: 📌 in the line when i % 7 == 2; in the 📌 section when i % 13 == 6; two lines when i % 9 == 1; the owner's
// message number when i % 4 == 0 and a card number when i % 8 == 0; mentions an eval when i % 11 == 5; no date when i % 5 == 4
function lines(count, salt) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const [base_sec, base] = PHRASES[i % PHRASES.length];
    const n = Math.floor(i / PHRASES.length);
    const text = n ? `${base} (вариант ${n + 1})` : base;
    const pinLine = i % 7 === 2, pinSec = !pinLine && i % 13 === 6, ev = i % 11 === 5;
    const ts = i % 5 === 4 ? null : NOW - ((i * 37) % 90) * DAY - i * 600;
    const src0 = i % 4 === 0 ? `владелец 0${1 + (i % 9)}.11, m${545000 + salt * 1000 + i}${i % 8 === 0 ? `, q${612000 + i}` : ""}` : "";
    let src = `- ${pinLine ? "📌 " : ""}${text}. Так договорились после разбора задачи №${100 + i}` +
      `${src0 ? ` (${src0})` : ""}${ev ? ", правило ставилось эвалом" : ""}.`;
    if (i % 9 === 1) src += `\n  Продолжение пункта: пример к правилу ${i}, как его применять.`;
    out.push({ sec: pinSec ? PINNED_SEC : base_sec, pin: pinLine || pinSec, src, ts });
  }
  return out;
}

const withH = (items) => items.map((x) => ({ h: sha1(x.src.trim()), ...x }));
const kb = (items) => Math.round(items.reduce((n, x) => n + new TextEncoder().encode(x.src).length + 1, 0) / 10.24) / 100;

export function fixture() {
  const writer = lines(150, 1);
  writer[3].src += " Подробности: https://example.com/a/very/long/address/without/any/spaces/that/must/wrap/inside/the/line/and/not/push/the/buttons/away";
  const profiles = { writer, designer: lines(12, 2), planner: lines(9, 3), "hub-dev": lines(18, 4), "agent-dev": lines(10, 5) };
  for (const k of Object.keys(profiles)) profiles[k] = withH(profiles[k]);
  // the core: a known agent without a file is 200 with kb 0, cap null (a cap of 0), no items; an unknown name is null → 404
  const profile = (agent) => agent === "editor" ? { agent, kb: 0, cap: null, items: [] }
    : profiles[agent] ? { agent, kb: kb(profiles[agent]), cap: 90, items: profiles[agent] } : null;
  return {
    now: NOW * 1000,
    profile,
    sessions: [
      { name: "hub-dev", role: "agent", state: "idle" }, { name: "writer", role: "agent", state: "idle" },
      { name: "designer", role: "agent", state: "busy" }, { name: "planner", role: "agent", state: "idle" },
      { name: "analyst", role: "agent", state: "idle" }, { name: "editor", role: "agent", state: "asleep" },
      { name: "agent-dev", role: "agent", state: "idle" },
      { name: "ad-exec", role: "executor", state: "idle", raised_by: "agent-dev" },
      { name: "hd-exec", role: "executor", state: "idle", raised_by: "hub-dev" },
      { name: "stranger", role: "worker", state: "idle" }, { name: "gone-agent", role: "agent", state: "removed" },
    ],
    writer: profiles.writer,
  };
}
