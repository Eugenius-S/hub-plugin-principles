// The data side without a page: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { agentView, batchOf, batchText, byDate, collect, dateLabel, firstSentence, outcomeOf, plural, signature, trusted } from "../model.js";

const post = (n, by, v) => ({ id: "p" + n, by, text: JSON.stringify(v), reply_to: null, ts: n });
const sessions = [{ name: "hub-dev", role: "agent" }, { name: "x-exec", role: "executor", raised_by: "hub-dev" }, { name: "other", role: "agent" }];
const ok = (p) => trusted(p, sessions, new Set());
const loaded = { loading: false, loaded: true, error: false };

test("trusted: hub-dev, the owner's schedule job, hub-dev's executor, a remembered id; not a stranger", () => {
  assert.equal(ok(post(1, "hub-dev", {})), true);
  assert.equal(ok(post(1, "owner", {})), true);
  assert.equal(ok(post(1, "x-exec", {})), true);
  assert.equal(ok(post(1, "other", {})), false);
  assert.equal(trusted(post(7, "gone-exec", {}), sessions, new Set(["p7"])), true);
  assert.equal(trusted({ id: "p1" }, sessions, new Set()), false);
});

test("collect: parts join by fp, an incomplete set is ignored, the latest complete wins, broken posts skipped", () => {
  const it = (h) => ({ h, sec: "S", src: "- line " + h, ts: 1700000000 });
  const posts = [
    post(1, "owner", { kind: "profile", agent: "a", fp: "f1", part: 1, parts: 1, items: [it("x")] }),
    post(2, "owner", { kind: "profile", agent: "a", fp: "f2", part: 2, parts: 2, items: [it("z")] }),
    post(3, "owner", { kind: "profile", agent: "a", fp: "f2", part: 1, parts: 2, items: [it("y")] }),
    post(4, "owner", { kind: "profile", agent: "a", fp: "f3", part: 1, parts: 2, items: [it("w")] }),   // never finished
    { id: "p5", by: "owner", text: "not json" },
    post(6, "other", { kind: "profile", agent: "a", fp: "f9", items: [it("evil")] }),
  ];
  const d = collect(posts, ok);
  assert.equal(d.profiles.a.fp, "f2");
  assert.deepEqual(d.profiles.a.items.map((x) => x.h), ["y", "z"]);
});

test("agentView: pending, empty, a raw profile by section, a stale retelling with fresh originals", () => {
  const prof = (fp, items) => post(1, "owner", { kind: "profile", agent: "a", fp, items });
  const dig = (fp, items) => post(2, "hub-dev", { kind: "digest", agent: "a", fp, items });
  assert.equal(agentView("a", collect([], ok), loaded).load, "pending");
  assert.equal(agentView("a", collect([], ok), { loading: true, loaded: false }).load, "loading");
  assert.equal(agentView("a", collect([], ok), { error: true, loaded: false }).load, "error");
  assert.equal(agentView("a", collect([prof("f", [])], ok), loaded).load, "empty");
  const raw = agentView("a", collect([prof("f", [{ h: "1", sec: "Уроки", src: "- 📌 **Не** пишет пароли и ключи в чаты. Потому что так безопаснее." }])], ok), loaded);
  assert.equal(raw.raw, true);
  assert.deepEqual(raw.groups, [["sec:Уроки", "Уроки"]]);
  assert.equal(raw.items[0].text, "Не пишет пароли и ключи в чаты.");
  const v = agentView("a", collect([prof("f2", [{ h: "1", sec: "S", src: "fresh text", pin: true }]), dig("f1", [{ h: "1", text: "Пересказ", group: "craft" }])], ok), loaded);
  assert.equal(v.stale, true);
  assert.equal(v.items[0].source, "fresh text");
  assert.equal(v.items[0].pin, true);
});

test("outcomeOf: applied, partial with the skipped text, rejected, conflict; another batch or an older post is not ours", () => {
  const sent = { agent: "a", since: 10, msg: "m5", removed: [{ h: "r1", text: "Убрать это" }], added: [{ id: "new-1", text: "Новое", group: "craft" }] };
  const ans = (seq, v) => ({ seq, for: "m5", agent: "a", done: [], skipped: [], gone: [], reason: "", ...v });
  assert.deepEqual(outcomeOf(ans(11, { done: ["r1", "new-1"] }), sent), { phase: "applied", total: 2 });
  assert.deepEqual(outcomeOf(ans(11, { done: ["r1"], skipped: [{ h: "new-1", why: "есть" }] }), sent),
    { phase: "partial", total: 2, done: 1, skips: [{ text: "Новое", why: "есть" }] });
  assert.deepEqual(outcomeOf(ans(11, { reason: "занят" }), sent), { phase: "rejected", reason: "занят" });
  assert.deepEqual(outcomeOf(ans(11, { gone: ["r1"] }), sent), { phase: "conflict", gone: ["r1"] });
  assert.equal(outcomeOf(ans(9, { done: ["r1"] }), sent), null);
  assert.equal(outcomeOf({ ...ans(11, { done: ["r1"] }), for: "m4" }), null);
  assert.equal(outcomeOf({ ...ans(11, { done: ["r1"] }), agent: "b" }, sent), null);
});

test("the batch: lines by h with the exact source, the added with their group; the text tells hub-dev how to answer", () => {
  const view = { fp: "f1", items: [{ id: "r1", section: "Уроки", source: "- точный текст", text: "Пересказ" }] };
  const draft = { removed: ["r1"], added: [{ id: "new-1", group: "craft", text: "Новое" }] };
  const b = batchOf("a", draft, view);
  assert.deepEqual(b, { kind: "principles-edit", agent: "a", base: "f1", removed: [{ h: "r1", sec: "Уроки", src: "- точный текст" }],
    added: [{ id: "new-1", group: "craft", text: "Новое" }] });
  const t = batchText(b);
  assert.match(t, /^Принципы a: правки профиля, убрать 1, добавить 1/);
  assert.match(t, /hub post principles '\{"kind":"applied"/);
  assert.deepEqual(JSON.parse(t.split("```json\n")[1].split("\n```")[0]), b);
  assert.equal(signature(draft), signature({ removed: ["r1"], added: [{ id: "new-1", group: "craft", text: "Новое" }] }));
  assert.notEqual(signature(draft), signature({ removed: [], added: draft.added }));
});

test("by date: newest first, undated last in file order; labels", () => {
  const items = [{ h: "a", ts: null }, { h: "b", ts: 100 }, { h: "c", ts: 300 }, { h: "d", ts: null }, { h: "e", ts: 200 }];
  assert.deepEqual(byDate(items).map((x) => x.h), ["c", "e", "b", "a", "d"]);
  assert.equal(dateLabel(null), "без даты");
  const now = Date.UTC(2026, 11, 2);
  assert.equal(dateLabel(Date.UTC(2026, 10, 30, 12) / 1000, now), "30 нояб");
  assert.match(dateLabel(Date.UTC(2025, 0, 5, 12) / 1000, now), /2025/);
});

test("plural and the first sentence", () => {
  assert.equal(plural(1, "правка", "правки", "правок"), "1 правка");
  assert.equal(plural(3, "правка", "правки", "правок"), "3 правки");
  assert.equal(plural(11, "правка", "правки", "правок"), "11 правок");
  assert.equal(plural(22, "правка", "правки", "правок"), "22 правки");
  assert.equal(firstSentence("- `код` без точки"), "код без точки");
});
