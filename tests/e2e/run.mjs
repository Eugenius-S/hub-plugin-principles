// e2e of the Principles screen on a stand with a fake hub API (tests/e2e/stand.html). It never talks to a real hub: the
// server below listens on a random port of 127.0.0.1 and serves this repo, the hub's static files (tokens, fonts) on /hub/
// and GET /api/profile from tests/e2e/fixture.js (a test reroutes it for 404, 500, a slow or a missing answer).
//   HUB_CODE=<the hub package>  PW_CORE=<path to playwright-core>  SHOTS=<folder for snapshots>  [THEME=clean]  node tests/e2e/run.mjs [filter]
// Playwright's own headless Chromium (not a Chrome of the system). Prints PASS/FAIL per scenario, exits 1 on any failure.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const hubCode = process.env.HUB_CODE || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".local/share"), "hub-core", "code");
const hubStatic = path.join(hubCode, "modules", "web", "static"), hubCss = path.join(hubStatic, "css");
const shots = process.env.SHOTS || "";
const only = process.argv[2] || "";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_CORE || "playwright-core");
const { fixture } = await import(pathToFileURL(path.join(here, "fixture.js")).href);
const { retellCost, retellBatches, fixText, display, sourcesOf, kbOf, AGENT_DEV, WARN } = await import(pathToFileURL(path.join(repo, "model.js")).href);
const FX = fixture();

if (!fs.existsSync(path.join(hubCss, "tokens.css"))) { console.error(`no tokens.css under ${hubCss}: set HUB_CODE`); process.exit(2); }

// ---- the stand's server -------------------------------------------------------------------------------------------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), url = decodeURIComponent(u.pathname);
  if (url === "/api/profile") {   // the core's contract: 200 {agent, kb, cap, items}; 404 {error, agent} for a missing agent
    const a = u.searchParams.get("agent") || "", p = FX.profile(a);
    res.writeHead(p ? 200 : 404, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify(p || { error: `no agent ${a}`, agent: a }));
  }
  const [base, rel] = url.startsWith("/hub/") ? [hubStatic, url.slice("/hub/".length)] : [repo, url.slice(1)];
  const file = path.resolve(base, rel);
  if (!file.startsWith(path.resolve(base)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const THEME = process.env.THEME || "";   // THEME=clean: the stand under the hub's Clean theme
const STAND = `${origin}/tests/e2e/stand.html${THEME ? `?theme=${THEME}` : ""}`;
const q = (s) => `${STAND}${STAND.includes("?") ? "&" : "?"}${s}`;

const browser = await chromium.launch({ headless: true });
const DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };

// ---- helpers ------------------------------------------------------------------------------------------------------
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
function ok(cond, msg) { if (!cond) throw new Error(msg); }
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = FX.writer;
// a plain line with the owner's m and q numbers, a pinned one (i % 7 == 2), one whose text says an eval set it, one pinned by
// its section heading (no 📌 in the line), one of two lines
const PLAIN = W[0], PIN = W[2], EVAL = W[5], SECPIN = W.find((x) => x.pin && !x.src.includes("📌")), TWO = W.find((x) => x.src.includes("\n"));

// opts: ctx (a second tab of one browser), query (?hidden=1), route (a handler for /api/profile), clock (fake timers)
async function open(agent = "writer", vp = DESK, opts = {}) {
  const ctx = opts.ctx || await browser.newContext({ viewport: vp, locale: "ru-RU", hasTouch: vp.width < 600 });
  const page = await ctx.newPage();
  page.errors = [];
  page.reqs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("request", (r) => { if (r.url().includes("/api/profile")) page.reqs.push(r.url()); });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/api/profile") && !r.url().endsWith("/favicon.ico")) page.errors.push(`${r.status()} ${r.url()}`); });
  if (opts.clock) await page.clock.install();
  if (opts.route) await page.route("**/api/profile**", opts.route);
  await page.goto(`${opts.query ? q(opts.query) : STAND}#/x/principles?agent=${agent}`);
  if (!opts.noWait) await ready(page);
  return { ctx, page };
}
const ready = (page) => page.waitForSelector("#pr-profile, #pr-empty, #pr-missing, #pr-nocore, #pr-error", { timeout: 8000 });
const fake = (page) => page.evaluate(() => stand.state());
const setFake = (page, patch) => page.evaluate((p) => stand.set(p), patch);
const text = (page, sel) => page.locator(sel).first().innerText();
const count = (page, sel) => page.locator(sel).count();
const has = async (page, sel) => (await page.locator(sel).count()) > 0;
const clean = (page) => eq(page.errors, [], "no page errors");
const key = (h, a = "writer") => `${a}:${h}`;
const line = (it) => `.pr-it[data-h="${it.h}"]`;

async function openFix(page, it) {
  const sel = it ? `[data-act="fix-open"][data-key="${key(it.h)}"]` : "#pr-fix-all";
  if (it) await page.locator(line(it)).scrollIntoViewIfNeeded();
  await page.locator(sel).first().click();
  const ta = page.locator(`textarea[data-key="${it ? key(it.h) : key("all")}"]`);
  await ta.waitFor();
  return ta;
}
async function suggest(page, it, value) {
  const ta = await openFix(page, it);
  await ta.fill(value);
  await page.locator(`[data-act="fix-send"][data-key="${it ? key(it.h) : key("all")}"]`).click();
}
const status = (page, it) => text(page, `.pr-fix[data-key="${it ? key(it.h) : key("all")}"] .pr-fix-st`);
const sentOn = (page, it) => page.waitForSelector(`${line(it)} .pr-sent`, { timeout: 10000 });
const msgs = async (page) => (await fake(page)).msgs;
const notFound = (status, body) => (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

// ---- reading ------------------------------------------------------------------------------------------------------
test("1 view: sections, items as they are with 📌, dates and sources, the size, one request", async () => {
  const { ctx, page } = await open("writer");
  const heads = await page.locator(".pr-sec h2").allInnerTexts();
  eq(heads.map((h) => h.replace(/\s*\d+$/, "").trim()), ["Профиль", "Как работаю", "📌 Главное", "Знания", "Уроки"], "the sections in the profile's order");
  eq(await count(page, ".pr-it"), 150, "every item");
  const pin = await text(page, `${line(PIN)} .pr-tt`);
  eq(pin, display(PIN), "the pinned line as it is");
  ok(pin.startsWith("📌"), "the 📌 is on the line");
  ok((await text(page, `${line(SECPIN)} .pr-tt`)).startsWith("📌"), "a line pinned by its heading shows 📌 too");
  eq(await text(page, `${line(TWO)} .pr-tt`), display(TWO), "an item of two lines shows both");
  ok(display(TWO).includes("\n"), "the fixture has a two-line item");
  ok((await text(page, `${line(W[4])} .pr-date`)) === "без даты", "a line without a date says so");
  ok(/\d/.test(await text(page, `${line(PLAIN)} .pr-date`)), "a dated line shows its date");
  eq(await page.locator(`${line(PLAIN)} .pr-srcn`).allInnerTexts(), sourcesOf(PLAIN.src), "the owner's message and card numbers");
  eq(sourcesOf(PLAIN.src).length, 2, "the fixture's line has m and q");
  eq(await count(page, `${line(W[1])} .pr-srcn`), 0, "no source where the line names none");
  const sum = await text(page, "#pr-sum");
  ok(sum.includes("150 строк") && /КБ из 90/.test(sum), `the size: ${sum}`);
  eq(page.reqs.length, 1, "one request");
  ok(page.reqs[0].includes("agent=writer"), "for this agent");
  ok(!(await has(page, "[data-act='remove'], [data-act='add-open']")), "no strike-out or add buttons any more");
  clean(page);
  await ctx.close();
});

test("2 no such agent: 404 {error, agent} → «нет в хабе», no endless loading", async () => {
  const { ctx, page } = await open("analyst");
  const t = await text(page, "#pr-missing");
  ok(t.includes("analyst") && /нет/.test(t), `the text: ${t}`);
  ok(!(await has(page, "#pr-loading")), "no loading left");
  clean(page);
  await ctx.close();
});

test("3 old hub: 404 without agent → «нужен хаб с /api/profile», «Повторить» loads", async () => {
  const { ctx, page } = await open("writer", DESK, { route: notFound(404, { error: "Нет такой страницы" }) });
  const t = await text(page, "#pr-nocore");
  ok(t.includes("нужен хаб с /api/profile"), `the text: ${t}`);
  await page.unroute("**/api/profile**");
  await page.click("#pr-nocore [data-act='reload']");
  await page.waitForSelector("#pr-profile");
  eq(page.reqs.length, 2, "one retry");
  clean(page);
  await ctx.close();
});

test("4 answer 500: «Не загрузился профиль», «Повторить» loads", async () => {
  const { ctx, page } = await open("writer", DESK, { route: notFound(500, { error: "boom" }) });
  ok((await text(page, "#pr-error")).includes("Не загрузился профиль"), "the error says what failed");
  await page.unroute("**/api/profile**");
  await page.click("#pr-error [data-act='reload']");
  await page.waitForSelector("#pr-profile");
  clean(page);
  await ctx.close();
});

test("5 slow answer: a skeleton, after 4 s «Хаб отвечает долго», then the profile", async () => {
  const { ctx, page } = await open("writer", DESK, { noWait: true, route: async (r) => { await sleep(6500); await r.continue(); } });
  await page.waitForSelector("#pr-loading");
  await page.waitForSelector("#pr-slow", { timeout: 6000 });
  ok((await text(page, "#pr-slow")).includes("Хаб отвечает долго"), "the slow note");
  await page.waitForSelector("#pr-profile", { timeout: 8000 });
  ok(!(await has(page, "#pr-slow")), "the note is gone");
  clean(page);
  await ctx.close();
});

test("5b no answer at all: after 20 s «Хаб не ответил», «Повторить» loads", async () => {
  const { ctx, page } = await open("writer", DESK, { noWait: true, clock: true, route: () => {} });   // the request hangs
  await page.waitForSelector("#pr-loading");
  await page.clock.fastForward(21000);
  await page.waitForSelector("#pr-error");
  ok((await text(page, "#pr-error")).includes("Хаб не ответил"), "the timeout says so");
  await page.unroute("**/api/profile**");
  await page.click("#pr-error [data-act='reload']");
  await page.waitForSelector("#pr-profile");
  await ctx.close();
});

// ---- «Сказать агенту» ----------------------------------------------------------------------------------------------
test("6 «Сказать агенту» on a plain line: to the agent itself, the owner's word, by its own rules; no agent-dev on the screen", async () => {
  const { ctx, page } = await open("writer");
  eq((await text(page, `${line(PLAIN)} [data-act="fix-open"]`)).trim(), "Сказать агенту", "the button");
  const ta = await openFix(page, PLAIN);
  const form = `.pr-fix[data-key="${key(PLAIN.h)}"]`;
  eq((await text(page, `${form} .pr-warn`)).trim(), WARN, "one general warning");
  ok(await page.evaluate((f) => { const w = document.querySelector(`${f} .pr-warn`), t = document.querySelector(`${f} textarea`);
    return !!(w.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING); }, form), "the warning is above the field");
  ok(!(await has(page, `${form} .pr-guard`)), "no 📌 question on a plain line");
  ok(!(await text(page, form)).includes("agent-dev"), `no agent-dev in the plain form: ${await text(page, form)}`);
  ok(!(await text(page, "#pr-top .pr-cap")).includes("получит agent-dev"), "the caption does not promise agent-dev");
  await ta.fill("Короче: одна фраза");
  await page.click(`[data-act="fix-send"][data-key="${key(PLAIN.h)}"]`);
  await sentOn(page, PLAIN);
  const m = await msgs(page);
  eq(m.length, 1, "one message");
  eq(m[0].session, "writer", "to the agent itself, not to agent-dev");
  eq(m[0].action, true, "as the owner's word");
  eq(m[0].text, fixText("writer", "Короче: одна фраза", PLAIN), "the text");
  ok(m[0].text.startsWith("Поправка владельца к твоему профилю: Короче: одна фраза; строка: - "), m[0].text);
  ok(m[0].text.endsWith("Внеси по своим правилам"), m[0].text);
  ok(!(await has(page, `textarea[data-key="${key(PLAIN.h)}"]`)), "the form closes");
  eq((await text(page, `${line(PLAIN)} .pr-sent`)).trim(), "Ушло writer", "«Ушло writer»");
  clean(page);
  await ctx.close();
});

test("6b an eval line: the warning names agent-dev and a rerun of the eval, one press sends it to agent-dev with the mark", async () => {
  const { ctx, page } = await open("writer");
  await openFix(page, EVAL);
  const form = `.pr-fix[data-key="${key(EVAL.h)}"]`;
  eq((await text(page, `${form} .pr-warn`)).trim(), "Правило ставилось эвалом: правка через agent-dev с перепрогоном эвала.", "the eval warning");
  ok(await has(page, `${form} .pr-warn.via`), "the warning stands out");
  await page.fill(`${form} textarea`, "Поправь срок");
  await page.click(`[data-act="fix-send"][data-key="${key(EVAL.h)}"]`);
  await sentOn(page, EVAL);
  const m = await msgs(page);
  eq(m.map((x) => [x.session, x.action]), [[AGENT_DEV, true]], "one message to agent-dev, the owner's word");
  eq(m[0].text, fixText("writer", "Поправь срок", EVAL), "the text");
  ok(m[0].text.includes("Правило ставилось эвалом: внеси с перепрогоном эвала"), m[0].text);
  eq((await text(page, `${line(EVAL)} .pr-sent`)).trim(), "Ушло agent-dev", "«Ушло agent-dev»");
  clean(page);
  await ctx.close();
});

test("7 a 📌 line: the first press warns and turns the button into «Точно отправить», the second sends; a double click sends nothing", async () => {
  const { ctx, page } = await open("writer");
  const ta = await openFix(page, PIN);
  const send = `[data-act="fix-send"][data-key="${key(PIN.h)}"]`, form = `.pr-fix[data-key="${key(PIN.h)}"]`;
  ok(!(await has(page, `${form} .pr-guard`)), "no question before the first press");
  eq((await text(page, `${form} .pr-warn`)).trim(), "Правило закреплено (📌): правка через agent-dev с перепрогоном эвала.", "the 📌 warning on the screen");
  await ta.fill("Поправь срок");
  await page.dblclick(send);                                   // a double click is not a confirmation
  await sleep(700);
  eq((await msgs(page)).length, 0, "a double click sent nothing");
  const g = await text(page, `${form} .pr-guard`);
  ok(g.includes("закреплена") && g.includes("перепрогон") && g.includes("Точно отправить"), `the warning: ${g}`);
  eq((await text(page, send)).trim(), "Точно отправить", "the button says so");
  await page.click(send);
  await sentOn(page, PIN);
  await sleep(300);
  const m = await msgs(page);
  eq(m.map((x) => [x.session, x.text]), [[AGENT_DEV, fixText("writer", "Поправь срок", PIN)]], "sent once, to agent-dev");
  clean(page);
  await ctx.close();
});

test("7b a line pinned by its heading warns and asks too, to agent-dev; no labels or own undo on lines", async () => {
  const { ctx, page } = await open("writer");
  await openFix(page, SECPIN);
  ok((await text(page, `.pr-fix[data-key="${key(SECPIN.h)}"] .pr-warn`)).includes("закреплено (📌)"), "the 📌 warning");
  await page.fill(`textarea[data-key="${key(SECPIN.h)}"]`, "Срок");
  await page.click(`[data-act="fix-send"][data-key="${key(SECPIN.h)}"]`);
  await page.waitForSelector(`.pr-fix[data-key="${key(SECPIN.h)}"] .pr-guard`);
  eq((await msgs(page)).length, 0, "the first press sent nothing");
  await sleep(700);
  await page.click(`[data-act="fix-send"][data-key="${key(SECPIN.h)}"]`);
  await sentOn(page, SECPIN);
  ok(!(await has(page, ".pr-it .pr-badge")), "no «эвал» or «проверено» labels on lines");
  const m = await msgs(page);
  eq(m.map((x) => [x.session, x.text]), [[AGENT_DEV, fixText("writer", "Срок", SECPIN)]], "to agent-dev with the mark");
  ok(m[0].text.includes("Правило закреплено (📌)"), m[0].text);
  ok(!(await has(page, "[data-act='undo'], [data-act='remove'], [data-act='dedupe']")), "no own undo, strike-out or dedupe buttons");
  clean(page);
  await ctx.close();
});

test("8 the general «Сказать агенту»: the whole profile, no line, to the agent itself", async () => {
  const { ctx, page } = await open("writer");
  eq((await text(page, "#pr-fix-all")).trim(), "Сказать агенту", "the button");
  await openFix(page, null);
  ok(!(await text(page, `.pr-fix[data-key="${key("all")}"]`)).includes("agent-dev"), "no agent-dev in the general form");
  await page.fill(`textarea[data-key="${key("all")}"]`, "Добавь правило про сроки");
  await page.click(`[data-act="fix-send"][data-key="${key("all")}"]`);
  await page.waitForSelector("#pr-top .pr-sent");
  const m = await msgs(page);
  eq(m.length, 1, "one message");
  eq([m[0].session, m[0].action], ["writer", true], "to the agent, the owner's word");
  eq(m[0].text, "Поправка владельца к твоему профилю: Добавь правило про сроки. Внеси по своим правилам", "no line in the text");
  eq((await text(page, "#pr-top .pr-sent")).trim(), "Ушло writer", "«Ушло writer»");
  clean(page);
  await ctx.close();
});

test("8b an empty correction is not sent: a hint, the form stays", async () => {
  const { ctx, page } = await open("writer");
  await suggest(page, PLAIN, "   ");
  ok((await text(page, `.pr-fix[data-key="${key(PLAIN.h)}"] .pr-err`)).includes("Напиши"), "a hint");
  eq((await msgs(page)).length, 0, "nothing went");
  await ctx.close();
});

const digest = (agent, items) => ({ kind: "digest", agent, items });
const told = (it, t) => ({ h: it.h, group: "Тон", text: t || `Пересказ: ${display(it).slice(0, 30)}` });

test("9 no retelling without the button; «Пересказать изменённые: 150 строк, ≈$» asks agent-dev once, by h, under 20 000", async () => {
  const { ctx, page } = await open("writer");
  await suggest(page, PLAIN, "Короче");
  await sentOn(page, PLAIN);
  await sleep(500);
  let m = await msgs(page);
  ok(!m.some((x) => /Перескажи/.test(x.text)), "no retelling by itself");
  ok(!(await has(page, ".pr-told")), "lines as they are");
  const parts = retellBatches("writer", W).length, price = retellCost(kbOf(W), parts).label;
  const b = await text(page, "#pr-retell");
  ok(b.includes("Пересказать изменённые: 150 строк") && b.includes(price), `the button: ${b} (want ${price})`);
  await page.dblclick("#pr-retell");
  await page.waitForSelector("#pr-top .pr-retold");
  await sleep(300);
  m = (await msgs(page)).filter((x) => /Перескажи/.test(x.text));
  eq(m.length, parts, `one message per part (${parts})`);
  ok(m.every((x) => x.session === AGENT_DEV && x.action === true), "to agent-dev");
  ok(m.every((x) => x.text.length <= 20000), "each under the core's 20 000");
  ok(W.every((x) => m.some((y) => y.text.includes(`h ${x.h}:`))), "every line by its h");
  ok(m[0].text.includes("hub post principles") && m[0].text.includes('"kind":"digest"'), "the answer format");
  ok(!(await has(page, "#pr-retell")), "nothing left to ask: the button is gone");
  ok((await text(page, "#pr-top .pr-retold")).includes("150 строк"), "says what it asked");
  ok(!(await text(page, "#pr-top .pr-cap")).includes("у всех"), "asked is not retold: no «есть у всех»");
  clean(page);
  await ctx.close();
});

test("9b a retelling posted by agent-dev shows on its lines and lowers the count; one by another session does not", async () => {
  const { ctx, page } = await open("writer");
  await page.evaluate(([a, b]) => stand.post("writer", a) && stand.post("agent-dev", b),
    [digest("writer", [told(W[1], "Чужой пересказ")]), digest("writer", [told(PLAIN, "Пишет коротко для интерфейса"), told(PIN)])]);
  await page.waitForSelector(`${line(PLAIN)} .pr-told`);
  ok((await text(page, `${line(PLAIN)} .pr-told`)).includes("Пишет коротко для интерфейса"), "the retelling");
  ok((await text(page, `${line(PLAIN)} .pr-orig`)).includes(display(PLAIN).slice(0, 20)), "the line itself under it");
  ok((await text(page, `${line(PLAIN)} .pr-grp`)).includes("Тон"), "the group");
  ok(!(await has(page, `${line(W[1])} .pr-told`)), "a post by writer is not believed");
  ok((await text(page, "#pr-retell")).includes("148 строк"), "two lines fewer to retell");
  await page.evaluate((a) => stand.post("ad-exec", a), digest("writer", [told(W[1], "Пересказ исполнителя agent-dev")]));
  await page.waitForSelector(`${line(W[1])} .pr-told`);
  ok((await text(page, "#pr-retell")).includes("147 строк"), "an executor of agent-dev is believed");
  await page.fill("#pr-q", "исполнителя agent-dev");
  await page.waitForFunction(() => document.querySelectorAll(".pr-it").length === 1);
  eq(await page.getAttribute(".pr-it", "data-h"), W[1].h, "search finds the retelling");
  clean(page);
  await ctx.close();
});

test("9c the retellings stay after a reload (IndexedDB), nothing asked again", async () => {
  const { ctx, page } = await open("writer");
  await page.evaluate((a) => stand.post("agent-dev", a), digest("writer", W.slice(0, 149).map((x) => told(x))));
  await page.waitForFunction(() => document.querySelectorAll(".pr-told").length === 149);
  ok((await text(page, "#pr-retell")).includes("1 строка"), "one left");
  await page.evaluate(() => { const s = stand.state(); s.posts = []; stand.set(s); });   // the feed forgets: only IndexedDB remembers
  await page.reload();
  await ready(page);
  await page.waitForFunction(() => document.querySelectorAll(".pr-told").length === 149);
  eq((await msgs(page)).length, 0, "nothing asked");
  ok((await text(page, "#pr-retell")).includes("1 строка"), "still one left");
  clean(page);
  await ctx.close();
});

test("9d a retelling the core refused: the lines are not marked, the button comes back", async () => {
  const { ctx, page } = await open("planner");
  await setFake(page, { mode: "refused" });
  await page.click("#pr-retell");
  await page.waitForSelector("#pr-retell-err");
  await page.waitForSelector("#pr-retell:not([disabled])");
  ok((await text(page, "#pr-retell")).includes("9 строк"), "all lines still to retell");
  await setFake(page, { mode: "ok" });
  await page.click("#pr-retell");
  await page.waitForSelector("#pr-top .pr-retold");
  eq((await msgs(page)).filter((x) => /Перескажи/.test(x.text)).length, 1, "asked once");
  await ctx.close();
});

// ---- the owner's input survives -----------------------------------------------------------------------------------
test("10 reload mid-typing: the text is back in its open form; a new tab too", async () => {
  const { ctx, page } = await open("writer");
  const ta = await openFix(page, PIN);
  await ta.pressSequentially("Не терять эти слова", { delay: 5 });
  await sleep(400);
  await page.reload();
  await ready(page);
  const v = await page.locator(`textarea[data-key="${key(PIN.h)}"]`).inputValue();
  eq(v, "Не терять эти слова", "the text after a reload");
  const two = await open("writer", DESK, { ctx });
  eq(await two.page.locator(`textarea[data-key="${key(PIN.h)}"]`).inputValue(), "Не терять эти слова", "the text in a new tab");
  eq((await msgs(page)).length, 0, "nothing sent");
  await ctx.close();
});

test("11 double click on «Отправить»: one message", async () => {
  const { ctx, page } = await open("writer");
  const ta = await openFix(page, PLAIN);
  await ta.fill("Один раз");
  await page.dblclick(`[data-act="fix-send"][data-key="${key(PLAIN.h)}"]`);
  await sentOn(page, PLAIN);
  await sleep(400);
  eq((await msgs(page)).length, 1, "one message");
  await ctx.close();
});

test("11b slow send: «Хаб отвечает долго», then sent", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { mode: "slow" });
  await suggest(page, PLAIN, "Медленно");
  await page.waitForFunction((k) => document.querySelector(`.pr-fix[data-key="${k}"] .pr-fix-st`)?.innerText.includes("долго"), key(PLAIN.h), { timeout: 6000 });
  await sentOn(page, PLAIN);
  eq((await msgs(page)).length, 1, "one message");
  await ctx.close();
});

test("12 offline at send: «Нет сети», sent by itself when the network is back, once", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { mode: "offline" });
  await suggest(page, PLAIN, "Без сети");
  await page.waitForFunction((k) => document.querySelector(`.pr-fix[data-key="${k}"] .pr-fix-st`)?.innerText.includes("Нет сети"), key(PLAIN.h));
  await setFake(page, { mode: "ok" });
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await sentOn(page, PLAIN);
  eq((await msgs(page)).length, 1, "once");
  await ctx.close();
});

test("13 network lost mid-send (the core took it, the answer was lost): the retry is the same message", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { mode: "drop" });
  await suggest(page, PLAIN, "Потерянный ответ");
  await page.waitForFunction((k) => document.querySelector(`.pr-fix[data-key="${k}"] .pr-fix-st`)?.innerText.includes("Нет сети"), key(PLAIN.h));
  await setFake(page, { mode: "ok" });
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await sentOn(page, PLAIN);
  eq((await msgs(page)).length, 1, "the core has it once");
  await ctx.close();
});

test("14 answer 500: «Хаб не принял», the text stays, «Повторить» sends", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { mode: "500" });
  await suggest(page, PLAIN, "Пятисотая");
  await page.waitForFunction((k) => document.querySelector(`.pr-fix[data-key="${k}"] .pr-fix-st`)?.innerText.includes("Хаб не принял"), key(PLAIN.h));
  eq(await page.locator(`textarea[data-key="${key(PLAIN.h)}"]`).inputValue(), "Пятисотая", "the text stays");
  await setFake(page, { mode: "ok" });
  await page.click(`.pr-fix[data-key="${key(PLAIN.h)}"] [data-act="fix-send"]`);
  await sentOn(page, PLAIN);
  eq((await msgs(page)).length, 1, "sent once");
  await ctx.close();
});

test("15 refused by the core: «Хаб не принял», the text stays", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { mode: "refused" });
  await suggest(page, PLAIN, "Отказ");
  await page.waitForFunction((k) => document.querySelector(`.pr-fix[data-key="${k}"] .pr-fix-st`)?.innerText.includes("Хаб не принял"), key(PLAIN.h));
  eq(await page.locator(`textarea[data-key="${key(PLAIN.h)}"]`).inputValue(), "Отказ", "the text stays");
  eq((await msgs(page)).length, 0, "nothing in the core");
  await ctx.close();
});

test("16 tab closed mid-send, the core took it: a new tab shows «ушло», no second message", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { mode: "hang" });
  await suggest(page, PLAIN, "Вкладку закрыли");
  await page.waitForFunction(() => stand.state().msgs.length === 1);
  ok(await page.evaluate(() => document.documentElement.getAttribute("data-hub-hold") === "principles"), "the page holds a restart while sending");
  await setFake(page, { mode: "ok" });
  await page.close();
  const two = await open("writer", DESK, { ctx });
  await sentOn(two.page, PLAIN);
  eq((await msgs(two.page)).length, 1, "no second message");
  ok(!(await has(two.page, `textarea[data-key="${key(PLAIN.h)}"]`)), "the form is closed: the core has it");
  await ctx.close();
});

test("17 tab closed before the core got it: the text is back, nothing went", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { mode: "offline" });
  await suggest(page, PLAIN, "Не дошло");
  await page.waitForFunction((k) => document.querySelector(`.pr-fix[data-key="${k}"] .pr-fix-st`)?.innerText.includes("Нет сети"), key(PLAIN.h));
  await page.close();
  const two = await open("writer", DESK, { ctx });
  await two.page.waitForFunction((k) => document.querySelector(`textarea[data-key="${k}"]`)?.value === "Не дошло", key(PLAIN.h));
  eq((await msgs(two.page)).length, 0, "nothing in the core");
  await ctx.close();
});

// ---- the hub's performance ---------------------------------------------------------------------------------------
test("18 performance: one /api/profile per opening; 60 s, snapshots and typing add none; «Обновить» reads again", async () => {
  const { ctx, page } = await open("writer", DESK, { clock: true });
  eq(page.reqs.length, 1, "one read on opening");
  for (let i = 0; i < 5; i++) await page.evaluate(() => stand.redraw());
  const ta = await openFix(page, PLAIN);
  await ta.pressSequentially("печатаю", { delay: 5 });
  await page.clock.fastForward(60000);
  await page.clock.runFor(1000);
  eq(page.reqs.length, 1, "no repeated reads in 60 s");
  await page.click("#pr-reload");
  await page.waitForFunction(() => document.querySelector("#pr-reload")?.getAttribute("aria-busy") !== "true");
  eq(page.reqs.length, 2, "«Обновить» reads once");
  await ctx.close();
});

test("19 off the screen the plugin does nothing: no /api/profile, no IndexedDB, only the header button", async () => {
  const { ctx, page } = await open("writer", DESK, { query: "hidden=1", noWait: true, clock: true });
  await page.waitForSelector("#slot button");
  await page.clock.fastForward(60000);
  await page.clock.runFor(1000);
  eq(page.reqs.length, 0, "no profile reads");
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  ok(!dbs.some((n) => /principles/.test(n)), `no database opened: ${dbs}`);
  ok(!(await has(page, ".pr")), "no screen drawn");
  await ctx.close();
});

test("19b leaving the screen and coming back reads again; switching agents reads each once", async () => {
  const { ctx, page } = await open("writer");
  await page.click('.pr-tab[data-id="designer"]');
  await page.waitForSelector(`.pr-it[data-h="${FX.profile("designer").items[0].h}"]`);
  await page.click('.pr-tab[data-id="writer"]');
  await page.waitForSelector(line(PLAIN));
  eq(page.reqs.length, 2, "writer and designer once each");
  await page.evaluate(() => { stand.hide(); stand.show(); });
  await page.waitForFunction(() => document.querySelector("#pr-profile"));
  await sleep(300);
  eq(page.reqs.length, 3, "a new opening reads again");
  await ctx.close();
});

// ---- the screen -----------------------------------------------------------------------------------------------------
test("20 search: highlights, hides other lines, «Ничего не нашлось»", async () => {
  const { ctx, page } = await open("writer");
  await page.fill("#pr-q", "канцелярит");
  await page.waitForFunction(() => document.querySelectorAll(".pr-it").length < 150);
  ok((await count(page, ".pr-it mark")) > 0, "highlighted");
  await page.fill("#pr-q", "такого нет нигде");
  await page.waitForSelector("#pr-nothing");
  await page.fill("#pr-q", "");
  await page.waitForFunction(() => document.querySelectorAll(".pr-it").length === 150);
  await ctx.close();
});

test("21 an agent without a file (200, kb 0, cap null): «пусто», no retell button, «Сказать агенту» works", async () => {
  const { ctx, page } = await open("editor");
  ok((await text(page, "#pr-empty")).includes("пусто"), "the empty note");
  const sum = await text(page, "#pr-sum");
  ok(sum.includes("0 строк") && !sum.includes(" из "), `no cap shown: ${sum}`);
  ok(!(await has(page, "#pr-retell")), "nothing to retell");
  await page.click("#pr-fix-all");
  await page.fill(`textarea[data-key="${key("all", "editor")}"]`, "Заведи раздел Профиль");
  await page.click(`[data-act="fix-send"][data-key="${key("all", "editor")}"]`);
  await page.waitForSelector("#pr-top .pr-sent");
  const m = await msgs(page);
  eq([m[0].session, m[0].text], ["editor", "Поправка владельца к твоему профилю: Заведи раздел Профиль. Внеси по своим правилам"], "to the agent, the text");
  ok(!(await text(page, "#pr-empty")).includes("agent-dev"), "the empty note does not promise agent-dev");
  await ctx.close();
});

async function longLine(vp) {
  const { ctx, page } = await open("writer", vp);
  const row = page.locator(line(W[3]));
  await row.scrollIntoViewIfNeeded();
  const [r, b] = await Promise.all([row.boundingBox(), page.locator(`${line(W[3])} [data-act="fix-open"]`).boundingBox()]);
  ok(b && b.x + b.width <= r.x + r.width + 1, `the button stays inside the row at ${vp.width}: ${JSON.stringify([r, b])}`);
  const wide = await page.evaluate(() => document.querySelector(".pr").scrollWidth > document.querySelector(".pr").clientWidth + 1);
  ok(!wide, `no sideways scroll at ${vp.width}`);
  await ctx.close();
}
test("22 a long line with an address without spaces wraps, the button stays (1440 and 390)", async () => { await longLine(DESK); await longLine(PHONE); });

test("23 phone 390: tabs scroll, the per-line button shows, buttons ≥ 40 high", async () => {
  const { ctx, page } = await open("writer", PHONE);
  const b = await page.locator(`${line(PLAIN)} [data-act="fix-open"]`).boundingBox();
  ok(b && b.height >= 40, `a finger-sized button: ${b && b.height}`);
  ok(await page.locator(`${line(PLAIN)} [data-act="fix-open"]`).isVisible(), "visible without hover");
  for (const sel of ["#pr-reload", "#pr-fix-all", "#pr-retell"]) {
    const x = await page.locator(sel).boundingBox();
    ok(x && x.height >= 40, `${sel} ≥ 40: ${x && x.height}`);
  }
  await ctx.close();
});

test("T the button in an agent's header opens its principles; not on other sessions", async () => {
  const { ctx, page } = await open("writer");
  const html = await page.evaluate(() => ({ agent: stand.slotFor("designer").innerHTML, exec: stand.slotFor("hd-exec").innerHTML }));
  ok(html.agent.includes("Принципы"), "the button on an agent");
  eq(html.exec, "", "no button on an executor");
  await page.evaluate(() => { location.hash = "#/feed"; });
  await page.evaluate(() => { const r = stand.slotFor("designer"); document.body.append(r); r.querySelector("button").click(); });
  await page.waitForFunction(() => location.hash === "#/x/principles?agent=designer");
  await page.waitForSelector('.pr-tab[data-id="designer"][aria-selected="true"]');
  await ctx.close();
});

// ---- snapshots --------------------------------------------------------------------------------------------------------
test("S snapshots 1440 and 390", async () => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  for (const [vp, tag] of [[DESK, "1440"], [PHONE, "390"]]) {
    const { ctx, page } = await open("writer", vp);
    await page.screenshot({ path: path.join(shots, `profile-${tag}.png`) });
    const ta = await openFix(page, PLAIN);
    await ta.fill("Короче, без примера");
    await page.locator(`.pr-fix[data-key="${key(PLAIN.h)}"]`).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `fix-${tag}.png`) });
    await page.click(`[data-act="fix-cancel"][data-key="${key(PLAIN.h)}"]`);
    const ev = await openFix(page, EVAL);
    await ev.fill("Срок называть только после проверки");
    await page.locator(`.pr-fix[data-key="${key(EVAL.h)}"]`).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `fix-eval-${tag}.png`) });
    await page.click(`[data-act="fix-cancel"][data-key="${key(EVAL.h)}"]`);
    await suggest(page, PIN, "Срок не обещать без слова владельца, даже если просят");
    await page.waitForSelector(`.pr-fix[data-key="${key(PIN.h)}"] .pr-guard`);
    await page.locator(`.pr-fix[data-key="${key(PIN.h)}"]`).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `fix-pinned-confirm-${tag}.png`) });
    await sleep(700);
    await page.click(`[data-act="fix-send"][data-key="${key(PIN.h)}"]`);
    await sentOn(page, PIN);
    await page.evaluate((a) => stand.post("agent-dev", a), digest("writer", W.slice(0, 12).map((x, i) => told(x, i % 2 ? "Отвечает за тон и ясность каждой строки текста" : "Сначала понять задачу, потом писать"))));
    await page.waitForSelector(`${line(PLAIN)} .pr-told`);
    await page.evaluate(() => document.querySelector(".pr").scrollTo(0, 0));
    await page.screenshot({ path: path.join(shots, `retold-${tag}.png`) });
    await page.click("#pr-retell");
    await page.waitForSelector("#pr-top .pr-retold");
    await page.screenshot({ path: path.join(shots, `retell-asked-${tag}.png`) });
    await ctx.close();
    const none = await open("editor", vp);
    await none.page.screenshot({ path: path.join(shots, `empty-${tag}.png`) });
    await none.ctx.close();
    const old = await open("writer", vp, { route: notFound(404, { error: "Нет такой страницы" }) });
    await old.page.screenshot({ path: path.join(shots, `old-hub-${tag}.png`) });
    await old.ctx.close();
  }
});

// ---- run ----------------------------------------------------------------------------------------------------------------
let failed = 0;
const t0 = Date.now();
for (const [name, fn] of tests) {
  if (only && !name.includes(only)) continue;
  const t = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, no) => setTimeout(() => no(new Error("timeout 40 s")), 40000))]);
    console.log(`PASS ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e.message || e).split("\n")[0]}`);
  }
}
console.log(`${failed ? "FAILED" : "OK"}: ${tests.filter(([n]) => !only || n.includes(only)).length - failed} passed, ${failed} failed, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
