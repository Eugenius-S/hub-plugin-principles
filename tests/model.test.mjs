// The data side without a page: node --test tests/model.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_DEV, CHANNEL, WARN, baseOf, blocksOf, changedLines, classify, dateLabel, digestsOf, display, fixText, hasAgentDev, headingText,
  isHeading, isPinned, kbOf, matches, ordered, plainText, plural, retellBatches, retellCost, routeOf, sections, sourcesOf,
  trusted, viaAgentDev, warnOf, weightOf,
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

test("viaAgentDev: a pinned line or one an eval set goes through agent-dev; any other line and no line go to the agent", () => {
  assert.equal(AGENT_DEV, "agent-dev");
  assert.equal(viaAgentDev(it("a", "S", "- 📌 Пишет коротко", { pin: true })), "pin");
  assert.equal(viaAgentDev(it("a", "📌 Главное", "- Пишет коротко", { pin: true })), "pin");   // pinned by its heading
  assert.equal(viaAgentDev(it("a", "S", "- Пишет коротко, правило ставилось эвалом")), "eval");
  assert.equal(viaAgentDev(it("a", "S", "- Проверено Eval-набором writer")), "eval");
  assert.equal(viaAgentDev(it("a", "S", "- 📌 Эвалы держат тон")), "both");
  assert.equal(viaAgentDev(it("a", "S", "- Пишет коротко")), "");
  assert.equal(viaAgentDev(null), "");
  assert.equal(routeOf("writer", it("a", "S", "- Пишет коротко")), "writer");
  assert.equal(routeOf("writer", null), "writer");
  assert.equal(routeOf("writer", it("a", "S", "- 📌 Пишет коротко", { pin: true })), AGENT_DEV);
  assert.equal(routeOf("writer", it("a", "S", "- по эвалу")), AGENT_DEV);
});

test("fixText: a plain correction is the owner's word to the agent itself, by its own rules, no agent-dev", () => {
  assert.equal(fixText("writer", "  короче  ", it("a", "S", "- Пишет коротко")),
    "Поправка владельца к твоему профилю: короче; строка: - Пишет коротко. Внеси по своим правилам");
  assert.equal(fixText("writer", "добавь правило про сроки"), "Поправка владельца к твоему профилю: добавь правило про сроки. Внеси по своим правилам");
  for (const t of [fixText("writer", "x"), fixText("writer", "x", it("a", "S", "- y")), WARN]) assert.doesNotMatch(t, /agent-dev/);
  assert.match(WARN, /по своим правилам/);
});

test("fixText: a pinned or eval line goes to agent-dev with the mark and a rerun of the eval", () => {
  const pin = fixText("writer", "короче", it("a", "S", "- 📌 Пишет коротко", { pin: true }));
  assert.equal(pin, "Поправка владельца к профилю writer: короче; строка: - 📌 Пишет коротко. " +
    "Правило закреплено (📌): внеси с перепрогоном эвала по правилам агента");
  assert.match(fixText("writer", "короче", it("a", "S", "- правило ставилось эвалом")), /Правило ставилось эвалом: внеси с перепрогоном эвала/);
  assert.match(fixText("writer", "короче", it("a", "S", "- 📌 эвал")), /Правило закреплено \(📌\) и ставилось эвалом/);
  assert.equal(warnOf(it("a", "S", "- 📌 x", { pin: true })), "Правило закреплено (📌): правка через agent-dev с перепрогоном эвала.");
  assert.equal(warnOf(it("a", "S", "- по эвалу")), "Правило ставилось эвалом: правка через agent-dev с перепрогоном эвала.");
  assert.equal(warnOf(it("a", "S", "- просто")), WARN);
  assert.equal(warnOf(null), WARN);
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
    post("p1", "agent-dev", { kind: "digest", agent: "writer", items: [{ h: "a", group: "Тон", text: "Пишет коротко" }, { h: "b", text: "Без тире", weight: "junk" }, { h: "", text: "x" }, { h: "c" }] }),
    post("p2", "writer", { kind: "digest", agent: "writer", items: [{ h: "a", group: "Взлом", text: "чужое" }] }),
    post("p3", "agent-dev", "не json"),
    post("p4", "agent-dev", { kind: "profile", agent: "writer", items: [{ h: "d", text: "сырой профиль" }] }),
    post("p5", "agent-dev", { kind: "digest", agent: "writer", items: [{ h: "b", group: "Стиль", weight: "minor", text: "Без длинных тире" }] }),
  ];
  const d = digestsOf(posts, (p) => trusted(p, []));
  assert.deepEqual([...d.keys()].sort(), ["a", "b"]);
  assert.deepEqual(d.get("a"), { h: "a", agent: "writer", group: "Тон", text: "Пишет коротко", weight: "main", seq: 1 });
  assert.equal(d.get("b").text, "Без длинных тире");
  assert.equal(d.get("b").group, "Стиль");
  // the weight: minor only when said so; none or junk is main
  assert.equal(d.get("b").weight, "minor");
  assert.equal(weightOf(undefined), "main");
  assert.equal(weightOf({ weight: "minor" }), "minor");
  const junk = digestsOf([post("p1", "agent-dev", { kind: "digest", agent: "w", items: [{ h: "z", weight: "junk", text: "t" }] })], () => true);
  assert.equal(junk.get("z").weight, "main");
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

test("classify: «Основа» (base) is cleaned; none for a core without the field; package null stays null", () => {
  const body = (base) => ({ agent: "writer", kb: 1, cap: 90, items: [it("a", "S", "- x")], ...(base === undefined ? {} : { base }) });
  assert.equal(classify(200, body(), "writer").base, null);                       // an old core
  assert.equal(classify(200, body("junk"), "writer").base, null);
  const b = classify(200, body({
    package: { name: " writer ", version: "1.2.0" },
    skills: [{ name: "writer:copy", description: "d" }, { name: "" }, "x", { name: "host" }],
    principles: ["- a", "", 5, "b"],
    evals: [{ name: "e1", cases: 24 }, { name: "e2", cases: null }, { name: "e3" }, { cases: 3 }],
  }), "writer").base;
  assert.deepEqual(b.package, { name: "writer", version: "1.2.0" });
  assert.deepEqual(b.skills, [{ name: "writer:copy", description: "d" }, { name: "host", description: "" }]);
  assert.deepEqual(b.principles, ["- a", "b"]);
  assert.deepEqual(b.evals, [{ name: "e1", cases: 24 }, { name: "e2", cases: null }, { name: "e3", cases: null }]);
  const none = baseOf({ package: null, skills: [], principles: [], evals: [] });
  assert.equal(none.package, null);
  assert.deepEqual(none.evals, []);
  assert.deepEqual(baseOf({}).skills, []);                                         // a base with no lists is still a base
});

test("isHeading: a one-line item ending with a colon once the markup is off is a subheading", () => {
  const h = (src) => isHeading({ src });
  assert.equal(h("Решения владельца:"), true);
  assert.equal(h("**Решения владельца:**"), true);
  assert.equal(h("- Основные правила:"), true);
  assert.equal(h("- 📌 Главное:"), true);
  assert.equal(h("## Заголовок:"), true);
  assert.equal(headingText({ src: "**Решения владельца:**" }), "Решения владельца:");
  assert.equal(h("Время: 10:00"), false);                                         // a colon inside is not a heading
  assert.equal(h("Правило, которое объясняется ниже:\n  - пункт"), false);         // several lines: a rule, not a title
  assert.equal(h(":"), false);
  assert.equal(h("- :"), false);
  assert.equal(h(""), false);
  assert.equal(h("Обычное правило."), false);
});

test("changedLines: a subheading is never retold", () => {
  const items = [it("a", "S", "Решения владельца:"), it("b", "S", "- правило")];
  assert.deepEqual(changedLines(items, new Map(), new Map(), 1e9).map((x) => x.h), ["b"]);
});

test("blocksOf: the lines between subheadings; the lines before the first one have no heading", () => {
  const items = [it("0", "S", "- до"), it("1", "S", "Блок:"), it("2", "S", "- a"), it("3", "S", "- b"), it("4", "S", "Другой:"), it("5", "S", "- c")];
  assert.deepEqual(blocksOf(items).map((x) => [x.head ? x.head.h : null, x.items.map((y) => y.h)]), [[null, ["0"]], ["1", ["2", "3"]], ["4", ["5"]]]);
  assert.deepEqual(blocksOf([it("1", "S", "Пусто:")]).map((x) => x.items.length), [0]);
});

test("ordered: main first, then minor; a group stands together; a line with no retelling is main", () => {
  const items = ["a", "b", "c", "d", "e", "f"].map((h) => it(h, "S", "- " + h));
  const d = (h, group, weight) => [h, { h, group, weight: weight || "main", text: h }];
  const digests = new Map([d("a", "x", "minor"), d("b", "y"), d("c", "x"), d("d", "y", "minor"), d("e", "x")]);   // f has none
  // main: b(y) c(x) e(x) f(none) → groups: y=[b], x=[c,e], f alone; minor: a(x), d(y)
  assert.deepEqual(ordered(items, digests).map((x) => x.h), ["b", "c", "e", "f", "a", "d"]);
  assert.deepEqual(ordered(items, new Map()).map((x) => x.h), ["a", "b", "c", "d", "e", "f"]);   // no digests: own order
  const nog = new Map([["a", { weight: "main", text: "a" }], ["b", { weight: "minor", text: "b" }], ["c", { weight: "main", text: "c" }]]);
  assert.deepEqual(ordered(items.slice(0, 3), nog).map((x) => x.h), ["a", "c", "b"]);
});

test("plainText: commands, code, paths and <!-- marks --> go; URLs and plain words stay; nothing human left gives \"\"", () => {
  assert.equal(plainText("<!-- /specialists:local -->"), "");
  assert.equal(plainText("`hub send hub`"), "");
  assert.equal(plainText("```\nhub restart\n```"), "");
  assert.equal(plainText("Ставь через `hub send hub` по слову владельца"), "Ставь через по слову владельца");
  assert.equal(plainText("Бриф лежит в ~/.hub-core/briefs/task.md и ничего больше"), "Бриф лежит в и ничего больше");
  assert.equal(plainText(String.raw`Файл C:\Users\me\a.txt нужен`), "Файл нужен");
  assert.equal(plainText("Скрипт в modules/watch/watch.py правит это"), "Скрипт в правит это");
  assert.equal(plainText("Смотри https://example.com/a/b/c тут"), "Смотри https://example.com/a/b/c тут");
  assert.equal(plainText("Не меняй hub.json без слова (владелец 03.11, m12345)."), "Не меняй hub.json без слова (владелец 03.11, m12345).");
  assert.equal(plainText("Время: 10:00"), "Время: 10:00");
  assert.equal(plainText("А / Б"), "А / Б");                                       // a slash between words is not a path
  assert.equal(plainText("первая\nвторая `cmd`\n`only`"), "первая\nвторая");
  assert.equal(plainText(""), "");
  assert.equal(plainText(null), "");
});

test("retellBatches: the format asks for a weight and tells main from minor", () => {
  const b = retellBatches("writer", [it("h1", "S", "- Правило")]);
  assert.match(b[0].text, /"weight":"main\|minor"/);
  assert.match(b[0].text, /weight: main/);
  assert.match(b[0].text, /minor, если/);
  assert.ok(b[0].text.length < 20000);
});

test("hasAgentDev: a hub without an agent-dev session hides the retelling", () => {
  assert.equal(hasAgentDev([{ name: "writer" }, { name: "agent-dev", state: "idle" }]), true);
  assert.equal(hasAgentDev([{ name: "writer" }, { name: "agent-dev", state: "removed" }]), false);
  assert.equal(hasAgentDev([{ name: "writer" }]), false);
  assert.equal(hasAgentDev(undefined), true);
});
