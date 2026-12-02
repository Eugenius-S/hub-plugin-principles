// The data side without a page: node --test tests/model.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_DEV, CHANNEL, WARN, changedLines, classify, dateLabel, digestsOf, display, fixText, isPinned, kbOf, matches, plural,
  retellBatches, retellCost, sections, sourcesOf, trusted,
} from "../model.js";

const it = (h, sec, src, extra = {}) => ({ h, sec, pin: false, src, ts: 1764000000, ...extra });

test("classify: a profile, an empty one, no such agent, an old hub, a failure", () => {
  const body = { agent: "writer", kb: 21.4, cap: 90, items: [it("a", "Знания", "- Одна строка")] };
  const ok = classify(200, body, "writer");
  assert.equal(ok.load, "ok");
  assert.equal(ok.items.length, 1);
  assert.equal(ok.kb, 21.4);
  assert.equal(ok.cap, 90);
  assert.equal(classify(200, { ...body, items: [] }, "writer").load, "empty");
  // the core: an agent without a file is 200 with kb 0 and no items; a cap of 0 comes as null
  const none = classify(200, { agent: "editor", kb: 0, cap: null, items: [] }, "editor");
  assert.equal(none.load, "empty");
  assert.equal(none.cap, null);
  assert.equal(none.kb, 0);
  // a 404 for a missing agent names it; a 404 without "agent" is a core that has no /api/profile
  assert.equal(classify(404, { error: "no such agent", agent: "ghost" }, "ghost").load, "missing");
  assert.equal(classify(404, { error: "Нет такой страницы" }, "writer").load, "nocore");
  assert.equal(classify(404, null, "writer").load, "nocore");
  assert.equal(classify(200, null, "writer").load, "nocore");            // an old page answering with html
  assert.equal(classify(200, { error: "x" }, "writer").load, "nocore");
  const e = classify(500, { error: "boom" }, "writer");
  assert.equal(e.load, "error");
  assert.equal(e.status, 500);
  assert.equal(classify(0, null, "writer").load, "error");
});

test("classify: broken items are dropped, a missing kb is counted from the lines", () => {
  const p = classify(200, { agent: "a", items: [it("a", "S", "- текст"), null, { h: "b" }, it("c", "", "- ещё")] }, "a");
  assert.deepEqual(p.items.map((x) => x.h), ["a", "c"]);
  assert.ok(p.kb > 0 && p.kb < 1);
  assert.equal(kbOf([{ src: "x".repeat(2048) }]), 2);
});

test("display: the item as it is with its continuation lines, without the list mark; pinned keeps or gets 📌", () => {
  assert.equal(display(it("a", "S", "- Пишет коротко")), "Пишет коротко");
  assert.equal(display(it("a", "S", "- 📌 Пишет коротко", { pin: true })), "📌 Пишет коротко");
  // the core sets pin without 📌 in the line when the section heading has it
  assert.equal(display(it("a", "📌 Главное", "* Пишет коротко", { pin: true })), "📌 Пишет коротко");
  assert.equal(display(it("a", "S", "- Первая строка\n  продолжение")), "Первая строка\nпродолжение");
  assert.equal(isPinned(it("a", "S", "- 📌 метка в тексте")), true);
  assert.equal(isPinned(it("a", "S", "- поставлено эвалом, проверено тестами")), false);
});

test("sections: in the profile's order, a line without a heading goes under «Без раздела»", () => {
  const s = sections([it("a", "Профиль", "- 1"), it("b", "Знания", "- 2"), it("c", "Профиль", "- 3"), it("d", "", "- 4")]);
  assert.deepEqual(s.map((x) => [x.sec, x.items.map((y) => y.h)]), [["Профиль", ["a", "c"]], ["Знания", ["b"]], ["Без раздела", ["d"]]]);
});

test("sourcesOf: the owner's message and card numbers from the line's text, nothing guessed", () => {
  assert.deepEqual(sourcesOf("- Делай так (владелец 04.11, m545998, q545455; ещё m545998)"), ["m545998", "q545455"]);
  assert.deepEqual(sourcesOf("- без номера, ссылка /m123/x, item42, sum1234567"), []);
  assert.deepEqual(sourcesOf("- m1 m12 m123456"), ["m123456"]);
});

test("fixText: every correction goes to agent-dev as the agent, the owner's text and the line", () => {
  assert.equal(AGENT_DEV, "agent-dev");
  assert.equal(fixText("writer", "  короче  ", it("a", "S", "- 📌 Пишет коротко", { pin: true })),
    "Поправка владельца к профилю writer: короче; строка: - 📌 Пишет коротко");
  assert.equal(fixText("writer", "добавь правило про сроки"), "Поправка владельца к профилю writer: добавь правило про сроки");
  assert.match(WARN, /agent-dev/);
  assert.match(WARN, /перепрогон/);
});

test("trusted: only agent-dev and its executors write retellings", () => {
  const sessions = [{ name: "ad-exec", raised_by: "agent-dev" }, { name: "hd-exec", raised_by: "hub-dev" }];
  assert.equal(trusted({ by: "agent-dev" }, sessions), true);
  assert.equal(trusted({ by: "ad-exec" }, sessions), true);
  assert.equal(trusted({ by: "hd-exec" }, sessions), false);
  assert.equal(trusted({ by: "owner" }, sessions), false);
  assert.equal(trusted({ by: "writer" }, sessions), false);
  assert.equal(trusted({}, sessions), false);
});

test("digestsOf: digest posts by h, the latest wins, broken and untrusted are skipped", () => {
  assert.equal(CHANNEL, "principles");
  const post = (id, by, v) => ({ id, by, text: typeof v === "string" ? v : JSON.stringify(v) });
  const posts = [
    post("p1", "agent-dev", { kind: "digest", agent: "writer", items: [{ h: "a", group: "Тон", text: "Пишет коротко" }, { h: "b", text: "Без тире" }, { h: "", text: "x" }, { h: "c" }] }),
    post("p2", "writer", { kind: "digest", agent: "writer", items: [{ h: "a", group: "Взлом", text: "чужое" }] }),
    post("p3", "agent-dev", "не json"),
    post("p4", "agent-dev", { kind: "profile", agent: "writer", items: [{ h: "d", text: "сырой профиль" }] }),
    post("p5", "agent-dev", { kind: "digest", agent: "writer", items: [{ h: "b", group: "Стиль", text: "Без длинных тире" }] }),
  ];
  const d = digestsOf(posts, (p) => trusted(p, []));
  assert.deepEqual([...d.keys()].sort(), ["a", "b"]);
  assert.deepEqual(d.get("a"), { h: "a", agent: "writer", group: "Тон", text: "Пишет коротко", seq: 1 });
  assert.equal(d.get("b").text, "Без длинных тире");
  assert.equal(d.get("b").group, "Стиль");
});

test("changedLines: lines without a retelling and not asked recently", () => {
  const items = [it("a", "S", "- 1"), it("b", "S", "- 2"), it("c", "S", "- 3")];
  const digests = new Map([["a", { h: "a", text: "x" }]]);
  const now = 1_000_000_000;
  const asked = new Map([["b", now - 3600e3], ["c", now - 13 * 3600e3]]);
  assert.deepEqual(changedLines(items, digests, asked, now).map((x) => x.h), ["c"]);   // b asked an hour ago; c's ask is stale
  assert.deepEqual(changedLines(items, new Map(), new Map(), now).map((x) => x.h), ["a", "b", "c"]);
});

test("retellCost: KB to tokens to dollars, as written in the README", () => {
  const c = retellCost(90);
  assert.equal(c.tokens, 64560);   // 90 KB ≈ 23 040 tokens of lines, +30 000 of context in, half the lines out
  assert.equal(c.label, "≈$0.44");
  assert.equal(c.tokensLabel, "≈65 тыс. токенов");
  assert.equal(retellCost(0).label, "≈$0.12");
  assert.equal(retellCost(90, 3).tokens, 64560 + 60000);   // each message is one more context
});

test("retellBatches: only the given lines, each message under the core's 20 000 characters", () => {
  const lines = Array.from({ length: 150 }, (_, i) => it("h" + i, "S", "- " + "Длинная строка правила ".repeat(20) + i));
  const b = retellBatches("writer", lines);
  assert.ok(b.length > 1);
  for (const x of b) assert.ok(x.text.length <= 18000, x.text.length);
  assert.deepEqual(b.flatMap((x) => x.hs), lines.map((x) => x.h));
  assert.match(b[0].text, /^Перескажи владельцу изменённые строки профиля writer/);
  assert.match(b[0].text, /hub post principles/);
  assert.match(b[0].text, /"kind":"digest"/);
  assert.match(b[0].text, /h0: Длинная/);
  assert.match(b[1].text, new RegExp(`часть 2 из ${b.length}`));
  const one = retellBatches("writer", lines.slice(0, 2));
  assert.equal(one.length, 1);
  assert.doesNotMatch(one[0].text, /часть/);
  assert.doesNotMatch(one[0].text, /[—–]/);
});

test("matches: by the line's text or its retelling, any case", () => {
  assert.equal(matches(it("a", "S", "- Пишет Коротко"), "корот"), true);
  assert.equal(matches(it("a", "S", "- Пишет"), "нет"), false);
  assert.equal(matches(it("a", "S", "- Пишет"), "сжато", { text: "Пишет сжато" }), true);
  assert.equal(matches(it("a", "S", "- Пишет"), ""), true);
});

test("plural and dateLabel", () => {
  assert.equal(plural(1, "строка", "строки", "строк"), "1 строка");
  assert.equal(plural(3, "строка", "строки", "строк"), "3 строки");
  assert.equal(plural(11, "строка", "строки", "строк"), "11 строк");
  assert.equal(dateLabel(null), "без даты");
  assert.equal(dateLabel(Date.UTC(2026, 11, 2, 9) / 1000, Date.UTC(2026, 11, 3)), "2 дек");
});
