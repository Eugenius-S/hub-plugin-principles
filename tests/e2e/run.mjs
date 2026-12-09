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
const { retellCost, retellBatches, fixText, display, sourcesOf, kbOf, plainText, headingText, AGENT_DEV, WARN } = await import(pathToFileURL(path.join(repo, "model.js")).href);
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
// the option «Пересказывать сам» is off by default: the stand turns it on (?auto=1) for the scenarios of the automatic retelling;
// a scenario of the default passes opts.manual (no auto=1: the plugin's own declared default)
const standOf = (auto) => `${origin}/tests/e2e/stand.html?${auto ? "auto=1" : "auto=0"}${THEME ? `&theme=${THEME}` : ""}`;
const STAND = standOf(true);
const q = (s, auto = true) => `${standOf(auto)}&${s}`;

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

// opts: ctx (a second tab of one browser), query (?hidden=1), route (a handler for /api/profile), clock (fake timers),
// mode ("raw" by default: the lines as they are; "plain" for the owner's «Понятно»), fake (the fake hub's state before the
// first load, e.g. {mode: "refused"}), noSettle (do not wait for the automatic retelling to end)
// The screen retells by itself when it opens: unless a test says noSettle, open() returns when that is over, so the page does
// not repaint under the test's hands.
async function open(agent = "writer", vp = DESK, opts = {}) {
  const fresh = !opts.ctx;
  const ctx = opts.ctx || await browser.newContext({ viewport: vp, locale: "ru-RU", hasTouch: vp.width < 600 });
  if (fresh) {
    await ctx.addInitScript(([mode, fake]) => {
      if (!localStorage.getItem("principles.mode")) localStorage.setItem("principles.mode", mode);
      if (fake && !localStorage.getItem("fake-hub")) localStorage.setItem("fake-hub", JSON.stringify({ msgs: [], posts: [], mode: "ok", receiptPending: 0, ...fake }));
    }, [opts.mode ?? "raw", opts.fake || null]);   // mode "": nothing chosen yet, the screen's own default
  }
  const page = await ctx.newPage();
  page.errors = [];
  page.reqs = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("request", (r) => { if (r.url().includes("/api/profile")) page.reqs.push(r.url()); });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/api/profile") && !r.url().endsWith("/favicon.ico")) page.errors.push(`${r.status()} ${r.url()}`); });
  if (opts.clock) await page.clock.install();
  if (opts.route) await page.route("**/api/profile**", opts.route);
  await page.goto(`${opts.query ? q(opts.query, !opts.manual) : standOf(!opts.manual)}#/x/principles?agent=${agent}`);
  if (!opts.noWait) await ready(page);
  if (!opts.noWait && !opts.noSettle && !opts.clock && await has(page, "#pr-profile")) await settle(page);
  return { ctx, page };
}
const ready = (page) => page.waitForSelector("#pr-profile, #pr-empty, #pr-missing, #pr-nocore, #pr-error", { timeout: 8000 });
// the channel was read once (the automatic retelling starts after it), then the status line «Прошу agent-dev…» is gone
async function settle(page) {
  await page.waitForFunction(() => (window.feedReads || 0) >= 1, null, { timeout: 5000 }).catch(() => {});
  await sleep(250);
  await page.waitForSelector("#pr-auto-st", { state: "detached", timeout: 15000 });
}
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
const isRetell = (m) => /Перескажи владельцу/.test(m.text);
const allMsgs = async (page) => (await fake(page)).msgs;
const msgs = async (page) => (await allMsgs(page)).filter((m) => !isRetell(m));       // the owner's words to agents
const retells = async (page) => (await allMsgs(page)).filter(isRetell);               // the automatic requests to agent-dev
const sendCalls = (page) => page.evaluate(() => window.sendCalls || 0);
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

test("9 the retelling asks itself when the screen opens: no button, a quiet status, one message per part to agent-dev, by h, under 20 000", async () => {
  const parts = retellBatches("writer", W).length, price = retellCost(kbOf(W), parts).label;
  const { ctx, page } = await open("writer", DESK, { fake: { mode: "slow" }, noSettle: true });   // a slow core keeps the status on the screen
  await page.waitForSelector("#pr-auto-st");
  await page.waitForFunction(() => /Прошу agent-dev/.test(document.querySelector("#pr-auto-st")?.textContent || ""));   // «Готовлю…» first, while the marks are taken
  const st = await text(page, "#pr-auto-st");
  ok(/Прошу agent-dev пересказать 150 строк/.test(st) && st.includes(price), `the status: ${st} (want ${price})`);
  ok(!(await has(page, "#pr-retell")), "no retell button any more");
  await page.waitForSelector("#pr-auto-st", { state: "detached", timeout: 15000 });
  await sleep(200);
  const m = await retells(page);
  eq(m.length, parts, `one message per part (${parts})`);
  ok(m.every((x) => x.session === AGENT_DEV && x.action === true), "to agent-dev, the owner's word");
  ok(m.every((x) => x.text.length <= 20000), "each under the core's 20 000");
  ok(W.every((x) => m.some((y) => y.text.includes(`h ${x.h}:`))), "every line by its h");
  ok(m[0].text.includes("hub post principles") && m[0].text.includes('"kind":"digest"') && m[0].text.includes('"weight":"main|minor"'), "the answer format with the weight");
  ok((await text(page, "#pr-top .pr-retold")).includes("150 строк"), "says what it asked");
  ok(!(await text(page, "#pr-top .pr-cap")).includes("у всех"), "asked is not retold: no «есть у всех»");
  eq((await msgs(page)).length, 0, "no owner's word was sent by the owner");
  clean(page);
  await ctx.close();
});

test("9f the option «Пересказывать сам» is off by default: opening the screen asks agent-dev for nothing; the button asks once, the same request", async () => {
  const { ctx, page } = await open("writer", DESK, { manual: true, noSettle: true });
  ok(!(await page.evaluate(() => window.problems || [])).length, "the page took the option without a problem");
  ok(await page.evaluate(() => window.declared.some((x) => x.key === "auto-retell" && x.on === false && /Пересказывать сам|Retell by itself/.test(x.label))), "declared, off by default");
  await sleep(1200);   // the channel was read, a retelling would have started by now
  eq((await retells(page)).length, 0, "opening asked nothing");
  ok(!(await has(page, "#pr-auto-st")), "no status of asking");
  const parts = retellBatches("writer", W).length;
  ok((await text(page, "#pr-retell")).includes("150"), "the button names the lines");
  await page.locator("#pr-retell").click();
  await page.waitForFunction(() => stand.state().msgs.length >= 1);
  await page.waitForSelector("#pr-auto-st", { state: "detached", timeout: 15000 });
  await sleep(200);
  eq((await retells(page)).length, parts, `the click asked once (${parts} part(s))`);
  ok(!(await has(page, "#pr-retell")), "nothing left to retell: no button");
  await page.reload();
  await ready(page);
  await sleep(1200);
  eq((await retells(page)).length, parts, "a reopening asks nothing more");
  clean(page);
  await ctx.close();
});

test("9a nothing is asked twice: a reload, «Обновить» with nothing new, a second tab opened at once", async () => {
  const parts = retellBatches("writer", W).length;
  const { ctx, page } = await open("writer");
  eq((await retells(page)).length, parts, "asked once on the first opening");
  await page.reload();
  await ready(page);
  await settle(page);
  eq((await retells(page)).length, parts, "a reload asks nothing again (the marks are in IndexedDB)");
  await page.click("#pr-reload");
  await page.waitForFunction(() => document.querySelector("#pr-reload")?.getAttribute("aria-busy") !== "true");
  await settle(page);
  eq((await retells(page)).length, parts, "«Обновить» asks nothing: the lines are marked as asked");
  // two tabs of one browser opening the screen of a fresh agent at once: the lines go once
  const c2 = await browser.newContext({ viewport: DESK, locale: "ru-RU" });
  await c2.addInitScript(() => { if (!localStorage.getItem("principles.mode")) localStorage.setItem("principles.mode", "raw"); });
  const [a, b] = await Promise.all([open("hub-dev", DESK, { ctx: c2, noSettle: true }), open("hub-dev", DESK, { ctx: c2, noSettle: true })]);
  await settle(a.page);
  await settle(b.page);
  await sleep(400);
  const want = retellBatches("hub-dev", FX.profile("hub-dev").items).length;
  eq((await retells(a.page)).length, want, `two tabs together asked the ${want} part(s) once`);
  eq(new Set((await retells(a.page)).map((x) => x.text)).size, want, "no part twice");
  await c2.close();
  await ctx.close();
});

test("9b a retelling posted by agent-dev makes the line a card (retelling large, the line under it); one by another session does not", async () => {
  const { ctx, page } = await open("writer", DESK, { mode: "plain" });
  await page.evaluate(([a, b]) => stand.post("writer", a) && stand.post("agent-dev", b),
    [digest("writer", [told(W[1], "Чужой пересказ")]), digest("writer", [told(PLAIN, "Пишет коротко для интерфейса"), told(PIN)])]);
  await page.waitForSelector(`${line(PLAIN)} .pr-told`);
  ok((await text(page, `${line(PLAIN)} .pr-told`)).includes("Пишет коротко для интерфейса"), "the retelling");
  ok((await text(page, `${line(PLAIN)} .pr-orig`)).includes(display(PLAIN).slice(0, 20)), "the line itself under it");
  ok((await text(page, `${line(PLAIN)} .pr-grp`)).includes("Тон"), "the group");
  const sizes = await page.evaluate((sel) => { const r = document.querySelector(sel);
    return [parseFloat(getComputedStyle(r.querySelector(".pr-told")).fontSize), parseFloat(getComputedStyle(r.querySelector(".pr-orig")).fontSize)]; }, line(PLAIN));
  ok(sizes[0] >= 15 && sizes[0] > sizes[1], `the retelling is larger than the original: ${sizes}`);
  ok(!(await has(page, `${line(W[1])} .pr-told`)), "a post by writer is not believed");
  ok(!(await has(page, "#pr-retell")), "no button, nothing to count");
  await page.evaluate((a) => stand.post("ad-exec", a), digest("writer", [told(W[1], "Пересказ исполнителя agent-dev")]));
  await page.waitForSelector(`${line(W[1])} .pr-told`);
  await page.fill("#pr-q", "исполнителя agent-dev");
  await page.waitForFunction(() => document.querySelectorAll(".pr-it").length === 1);
  eq(await page.getAttribute(".pr-it", "data-h"), W[1].h, "search finds the retelling");
  await page.fill("#pr-q", display(W[1]).slice(5, 25));
  await page.waitForFunction(() => document.querySelectorAll(".pr-it").length >= 1);
  ok(await has(page, `${line(W[1])}`), "search finds the original under the retelling too");
  eq((await retells(page)).length, retellBatches("writer", W).length, "nothing new was asked by the posts");
  clean(page);
  await ctx.close();
});

test("9c the retellings stay after a reload (IndexedDB); a changed line is the only one asked again", async () => {
  const { ctx, page } = await open("writer", DESK, { mode: "plain" });
  const before = (await retells(page)).length;
  await page.evaluate((a) => stand.post("agent-dev", a), digest("writer", W.slice(0, 149).map((x) => told(x))));
  await page.waitForFunction(() => document.querySelectorAll(".pr-told").length === 149);
  await page.evaluate(() => { const s = stand.state(); s.posts = []; stand.set(s); });   // the feed forgets: only IndexedDB remembers
  await page.reload();
  await ready(page);
  await settle(page);
  await page.waitForFunction(() => document.querySelectorAll(".pr-told").length === 149);
  eq((await retells(page)).length, before, "nothing asked after the reload");
  // one line changes in the profile: a new h, no retelling, no mark → the next opening asks for it alone (the others are known by h)
  await page.route("**/api/profile**", async (route) => {
    const r = await route.fetch(), body = await r.json();
    body.items = body.items.map((x, i) => (i === 0 ? { ...x, h: "ffff" + x.h.slice(4), src: x.src + " Новая правка." } : x));
    await route.fulfill({ response: r, json: body });
  });
  await page.click("#pr-reload");
  await page.waitForFunction(() => document.querySelector("#pr-reload")?.getAttribute("aria-busy") !== "true");
  await settle(page);
  const m = await retells(page);
  eq(m.length, before + 1, "one more request");
  ok(m[m.length - 1].text.includes("h ffff") && (m[m.length - 1].text.match(/^h [0-9a-f]+:/gm) || []).length === 1, "for the changed line only: " + m[m.length - 1].text.slice(-300));
  clean(page);
  await ctx.close();
});

test("9d a retelling the core refused: the marks are taken off, a note, no loop; «Обновить» asks again", async () => {
  const { ctx, page } = await open("planner", DESK, { fake: { mode: "refused" } });
  await page.waitForSelector("#pr-retell-err");
  ok((await text(page, "#pr-retell-err")).includes("Обновить"), "the note says what to do");
  eq((await retells(page)).length, 0, "nothing in the core");
  eq(await sendCalls(page), 1, "tried once");
  await sleep(1500);
  eq(await sendCalls(page), 1, "no loop of retries");
  ok(await has(page, "#pr-retell-err"), "the note stays");
  await setFake(page, { mode: "ok" });
  await page.click("#pr-reload");
  await page.waitForFunction(() => document.querySelector("#pr-reload")?.getAttribute("aria-busy") !== "true");
  await settle(page);
  eq((await retells(page)).length, 1, "«Обновить» asked again, once");
  eq(await sendCalls(page), 2, "one more try");
  ok(!(await has(page, "#pr-retell-err")), "the note is gone");
  clean(page);
  await ctx.close();
});

test("9e the core slow or offline at the retelling: the status stays quiet, nothing is lost, it goes when the network is back", async () => {
  const { ctx, page } = await open("planner", DESK, { fake: { mode: "offline" }, noSettle: true });
  await page.waitForFunction(() => /Нет сети/.test(document.querySelector(".pr-top")?.innerText || ""), null, { timeout: 8000 });
  eq((await retells(page)).length, 0, "nothing in the core yet");
  await setFake(page, { mode: "ok" });
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page.waitForFunction(() => stand.state().msgs.length === 1, null, { timeout: 8000 });
  eq((await retells(page)).length, 1, "one request after the network is back");
  await settle(page);
  clean(page);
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
  await page.waitForFunction(() => stand.state().msgs.filter((m) => !/Перескажи владельцу/.test(m.text)).length === 1);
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
  // the fake timers hold the fake hub's own delays: let the automatic retelling finish first, so it does not repaint under us
  for (let i = 0; i < 6; i++) { await page.clock.runFor(500); await sleep(150); }
  await page.waitForSelector("#pr-auto-st", { state: "detached", timeout: 10000 });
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
  ok(!(await has(page, "#pr-auto-st")) && (await retells(page)).length === 0, "nothing to retell, nothing asked");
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
  for (const sel of ["#pr-reload", "#pr-fix-all", "#pr-mode-raw", "#pr-mode-plain"]) {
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

// ---- weight, the two views, the base, subheadings ---------------------------------------------------------------------------
const secOf = (page, name) => page.locator(".pr-sec", { has: page.locator(`h2 span:first-child:text-is("${name}")`) });
const PROF = W.filter((x) => x.sec === "Профиль");
const withWeight = (it, weight, t) => ({ ...told(it, t), ...(weight ? { weight } : {}) });

test("24 weight: the main lines first, the minor ones after a divider and paler; no weight is main; «Как есть» keeps the profile's order", async () => {
  const { ctx, page } = await open("writer", DESK, { mode: "plain" });
  const order = async () => secOf(page, "Профиль").locator(".pr-it").evaluateAll((els) => els.map((e) => e.dataset.h));
  const own = await order();
  eq(own, PROF.map((x) => x.h), "no retellings yet: the profile's own order");
  await page.evaluate((a) => stand.post("agent-dev", a), digest("writer", [
    withWeight(PROF[0], "minor", "Пример к правилу про тексты"), withWeight(PROF[1], "main", "Тон и ясность строк"),
    withWeight(PROF[2], undefined, "Пересказ без веса"), withWeight(PROF[3], "minor", "Ещё одна деталь"),
  ]));
  await page.waitForSelector(`${line(PROF[0])}.minor`);
  const now = await order();
  eq(now.slice(-2), [PROF[0].h, PROF[3].h], "the minor ones are last, in their own order");
  eq(now.slice(0, 2), [PROF[1].h, PROF[2].h], "the main ones are first, in their own order");
  ok(now.indexOf(PROF[1].h) < now.indexOf(PROF[0].h) && now.indexOf(PROF[2].h) < now.indexOf(PROF[0].h), "main before minor");
  ok(!(await has(page, `${line(PROF[2])}.minor`)), "a retelling with no weight is main");
  eq(await secOf(page, "Профиль").locator(".pr-minor-sep").count(), 1, "one divider «Второстепенное»");
  eq((await text(page, ".pr-minor-sep")).trim(), "Второстепенное", "its words");
  const lead = await secOf(page, "Профиль").locator(".pr-it, .pr-minor-sep").evaluateAll((els) => els.findIndex((e) => e.classList.contains("pr-minor-sep")));
  eq(lead, now.length - 2, "the divider stands right before the minor lines");
  const look = await page.evaluate(([mn, mj]) => {
    const f = (h, s) => getComputedStyle(document.querySelector(`.pr-it[data-h="${h}"] ${s}`));
    return { op: [f(mn, ".pr-tt").opacity, f(mj, ".pr-tt").opacity].map(Number), col: [f(mn, ".pr-told").color, f(mj, ".pr-told").color] };
  }, [PROF[0].h, PROF[1].h]);
  ok(look.op[0] < look.op[1] && look.col[0] !== look.col[1], `the minor line is paler: ${JSON.stringify(look)}`);
  await page.click("#pr-mode-raw");
  await page.waitForFunction(() => !document.querySelector(".pr-told"));
  eq(await order(), PROF.map((x) => x.h), "«Как есть»: the profile's order, no divider");
  ok(!(await has(page, ".pr-minor-sep")), "no divider in «Как есть»");
  clean(page);
  await ctx.close();
});

test("25 «Как есть» / «Понятно»: the default is «Понятно», the choice stays after a reload and in a new tab, lines as they are in «Как есть»", async () => {
  const { ctx, page } = await open("writer", DESK, { mode: "" });
  eq(await page.getAttribute("#pr-mode-plain", "aria-pressed"), "true", "«Понятно» is the default");
  eq(await page.getAttribute("#pr-mode-raw", "aria-pressed"), "false", "«Как есть» is off");
  await page.evaluate((a) => stand.post("agent-dev", a), digest("writer", [told(PLAIN, "Пишет коротко для интерфейса")]));
  await page.waitForSelector(`${line(PLAIN)} .pr-told`);
  await page.click("#pr-mode-raw");
  eq(await page.getAttribute("#pr-mode-raw", "aria-pressed"), "true", "the switch moved");
  ok(!(await has(page, ".pr-told")), "no retellings in «Как есть»");
  eq(await text(page, `${line(PLAIN)} .pr-tt`), display(PLAIN), "the line as it is in the profile");
  eq(await page.evaluate(() => localStorage.getItem("principles.mode")), "raw", "remembered in the browser");
  await page.reload();
  await ready(page);
  eq(await page.getAttribute("#pr-mode-raw", "aria-pressed"), "true", "«Как есть» after a reload");
  const two = await open("writer", DESK, { ctx });
  eq(await two.page.getAttribute("#pr-mode-raw", "aria-pressed"), "true", "«Как есть» in a new tab");
  await two.page.click("#pr-mode-plain");
  await two.page.waitForSelector(`${line(PLAIN)} .pr-told`);
  await page.reload();
  await ready(page);
  eq(await page.getAttribute("#pr-mode-plain", "aria-pressed"), "true", "«Понятно» chosen in the other tab holds");
  ok((await text(page, `${line(PLAIN)} .pr-told`)).includes("Пишет коротко"), "the retelling is back");
  clean(page);
  await ctx.close();
});

test("26 subheadings and machinery: a line ending with a colon is a title without buttons or dates; commands, paths and marks go under the hood in «Понятно»", async () => {
  const { ctx, page } = await open("mentor", DESK, { mode: "raw" });
  const titles = await page.locator(".pr-sub h3").allInnerTexts();
  eq(titles, ["Основные правила:", "Решения владельца:", "Служебное:"], "three titles, the markup is off");
  eq(await count(page, ".pr-it"), 8, "the other lines");
  eq(await count(page, ".pr-sub button, .pr-sub .pr-date, .pr-sub .pr-srcn, .pr-sub [data-act]"), 0, "a title has no «Сказать агенту», no date, no source");
  eq(await count(page, '.pr-it [data-act="fix-open"]'), 8, "every real line has its button");
  eq(await count(page, '[data-act="fix-open"]'), 9, "and the general one");
  const m = await retells(page);
  eq(m.length, 1, "one request");
  eq((m[0].text.match(/^h [0-9a-f]+:/gm) || []).length, 8, "the titles are not retold: eight lines only");
  ok(!/^h [0-9a-f]+: .*:\s*$/m.test(m[0].text), "no title among the asked lines");
  ok((await text(page, ".pr-sub + .pr-it .pr-tt")).includes("Сначала читает бриф"), "the line stands under its title");
  const mach = MENTOR_ITEM("task.md"), cmd = MENTOR_ITEM("hub task note"), mark = MENTOR_ITEM("specialists:local");
  ok(await has(page, line(mach)) && await has(page, line(cmd)) && await has(page, line(mark)), "«Как есть» shows the machinery");
  await page.click("#pr-mode-plain");
  await page.waitForFunction(() => !document.querySelector('.pr-it[data-h]') || document.querySelectorAll(".pr-it").length < 8);
  eq(await count(page, ".pr-it"), 6, "«Понятно»: the command and the mark are hidden, nothing human in them");
  ok(!(await has(page, line(cmd))) && !(await has(page, line(mark))), "both are gone");
  const t = await text(page, `${line(mach)} .pr-tt`);
  ok(t.includes("Бриф кладёт") && !t.includes("`") && !t.includes("~/.hub-core") && !t.includes("hub send"), `the line without its machinery: ${t}`);
  eq(t, plainText(display(mach)), "by the model's rule");
  ok(!(await text(page, "#pr-profile")).includes("<!--"), "no marks on the screen");
  ok((await text(page, `${line(MENTOR_ITEM("Деньги и сроки"))} .pr-tt`)).startsWith("📌"), "a pinned line keeps its 📌");
  eq((await page.locator(".pr-sub h3").allInnerTexts()).length, 3, "the titles stay");
  await page.fill("#pr-q", "Решения владельца");
  await page.waitForFunction(() => document.querySelectorAll(".pr-it").length === 2);
  eq(await count(page, ".pr-sub"), 1, "a hit in a title shows its whole block");
  clean(page);
  await ctx.close();
});
function MENTOR_ITEM(part) { return FX.profile("mentor").items.find((x) => x.src.includes(part)); }

async function baseOf(page, id) { return (await text(page, id)).replace(/\s+/g, " ").trim(); }
test("27 «Основа»: the first block; package, skills, principles, evals; with base, without base, empty evals, package null", async () => {
  // writer: a package, 5 + 8 skills, 4 principles with marks, two evals
  const { ctx, page } = await open("writer", DESK, { mode: "raw" });
  ok(await page.evaluate(() => !!(document.querySelector("#pr-base").compareDocumentPosition(document.querySelector("#pr-profile")) & Node.DOCUMENT_POSITION_FOLLOWING)), "the base is above the profile");
  ok(await page.evaluate(() => !!(document.querySelector(".pr-tools").compareDocumentPosition(document.querySelector("#pr-base")) & Node.DOCUMENT_POSITION_FOLLOWING)), "after the search");
  const pk = await baseOf(page, "#pr-base-package");
  ok(pk.includes("writer") && pk.includes("1.2.0"), `the package: ${pk}`);
  const ev = await baseOf(page, "#pr-base-evals");
  ok(ev.includes("writer-evals") && ev.includes("24 кейса") && ev.includes("tone-check"), `the evals: ${ev}`);
  eq(await count(page, "#pr-base-skills li"), 5, "the package's skills first");
  ok((await baseOf(page, "#pr-base-skills")).includes("writer:layout") && (await baseOf(page, "#pr-base-skills")).includes("Skill layout of the writer package"), "name and description");
  eq((await text(page, "#pr-base-skills .pr-base-more")).trim(), "Ещё 8 скиллов", "the host's skills are behind a line");
  await page.click("#pr-base-skills .pr-base-more");
  eq(await count(page, "#pr-base-skills li"), 13, "opened: 5 + 8");
  eq((await text(page, "#pr-base-skills .pr-base-more")).trim(), "Свернуть", "can be folded");
  await page.click("#pr-base-skills .pr-base-more");
  eq(await count(page, "#pr-base-skills li"), 5, "folded");
  const pr = await page.locator("#pr-base-principles li").allInnerTexts();
  eq(pr.length, 4, "four principles");
  ok(pr.every((s) => !/^\s*[-*+]\s/.test(s)), `no dash in front: ${JSON.stringify(pr)}`);
  eq(pr[0], "Пишет коротко и по делу", "the dash is off");
  ok(pr[2].includes("`hub show`"), "«Как есть» keeps the code");
  await page.click("#pr-mode-plain");
  await page.waitForFunction(() => !/`hub show`/.test(document.querySelector("#pr-base-principles").innerText));
  eq((await page.locator("#pr-base-principles li").allInnerTexts())[2], "Сверяет текст с брифом", "«Понятно» takes the code off");
  // folding the whole block
  await page.click("#pr-base-toggle");
  ok(!(await has(page, "#pr-base-package")), "folded");
  eq(await page.getAttribute("#pr-base-toggle", "aria-expanded"), "false", "aria-expanded says so");
  await page.click("#pr-base-toggle");
  ok(await has(page, "#pr-base-package"), "opened again");
  // a search looks through the profile only
  await page.fill("#pr-q", "канцелярит");
  await page.waitForFunction(() => !document.querySelector("#pr-base"));
  await page.fill("#pr-q", "");
  await page.waitForSelector("#pr-base");
  clean(page);
  await ctx.close();
});

test("27b «Основа»: 43 skills of the designer behind «Ещё 37», 41 principles; hub-dev with no evals; editor with no package; planner with no base", async () => {
  let { ctx, page } = await open("designer", DESK, { mode: "raw" });
  ok((await baseOf(page, "#pr-base-package")).includes("designer") && (await baseOf(page, "#pr-base-package")).includes("0.3.6"), "the package and its version");
  ok((await baseOf(page, "#pr-base-evals")).includes("design-evals") && (await baseOf(page, "#pr-base-evals")).includes("70 кейсов"), "70 cases");
  eq(await count(page, "#pr-base-skills li"), 6, "the package's six");
  eq((await text(page, "#pr-base-skills .pr-base-more")).trim(), "Ещё 37 скиллов", "the rest is behind a line");
  await page.click("#pr-base-skills .pr-base-more");
  eq(await count(page, "#pr-base-skills li"), 43, "all 43");
  eq(await count(page, "#pr-base-principles li"), 6, "six principles on the screen");
  eq((await text(page, "#pr-base-principles .pr-base-more")).trim(), "Ещё 35", "of 41");
  await page.click("#pr-base-principles .pr-base-more");
  eq(await count(page, "#pr-base-principles li"), 41, "all 41");
  await ctx.close();

  ({ ctx, page } = await open("hub-dev", DESK, { mode: "raw" }));
  ok((await baseOf(page, "#pr-base-package")).includes("hub-developer"), "the package");
  eq((await text(page, "#pr-base-evals .pr-cap")).trim(), "Эвалов нет", "no evals is said, not left empty");
  await ctx.close();

  ({ ctx, page } = await open("editor", DESK, { mode: "raw" }));
  eq((await text(page, "#pr-base-package .pr-cap")).trim(), "Своего пакета нет", "no package");
  ok((await baseOf(page, "#pr-base-skills")).includes("korotko-bez-vody"), "its skills show anyway");
  eq((await text(page, "#pr-base-evals .pr-cap")).trim(), "Эвалов нет", "no evals");
  ok(await has(page, "#pr-empty"), "the empty profile is as before");
  await ctx.close();

  ({ ctx, page } = await open("planner", DESK, { mode: "raw" }));
  eq((await text(page, "#pr-base-none")).trim(), "Основа появится с обновлением хаба", "an old core: one quiet line");
  ok(!(await has(page, "#pr-base-package")), "no empty columns");
  eq(await count(page, ".pr-it"), 9, "the rest of the screen works");
  await page.click("#pr-fix-all");
  await page.fill(`textarea[data-key="${key("all", "planner")}"]`, "Проверка без основы");
  await page.click(`[data-act="fix-send"][data-key="${key("all", "planner")}"]`);
  await page.waitForSelector("#pr-top .pr-sent");
  clean(page);
  await ctx.close();
});

test("27c phone 390 and a long base: no sideways scroll, the switch fingers-sized", async () => {
  const { ctx, page } = await open("designer", PHONE, { mode: "plain" });
  await page.click("#pr-base-skills .pr-base-more");
  const wide = await page.evaluate(() => document.querySelector(".pr").scrollWidth > document.querySelector(".pr").clientWidth + 1);
  ok(!wide, "no sideways scroll");
  const b = await page.locator("#pr-mode-plain").boundingBox();
  ok(b && b.height >= 40, `the switch: ${b && b.height}`);
  clean(page);
  await ctx.close();
});

// ---- snapshots --------------------------------------------------------------------------------------------------------
test("S snapshots 1440 and 390", async () => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  const pre = THEME ? `${THEME}-` : "";
  for (const [vp, tag] of [[DESK, "1440"], [PHONE, "390"]]) {
    // the two views of the same agent: «Понятно» with the retellings, «Как есть» as the profile is written
    for (const [mode, name] of [["plain", "plain"], ["raw", "raw"]]) {
      const { ctx, page } = await open("designer", vp, { mode });
      if (mode === "plain") {
        const D = FX.profile("designer").items;
        await page.evaluate((a) => stand.post("agent-dev", a), digest("designer", D.slice(0, 14).map((x, i) => ({
          ...told(x, i % 2 ? "Отвечает за тон и ясность каждого экрана" : "Сначала понять задачу, потом рисовать"), ...(i > 9 ? { weight: "minor" } : {}),
        }))));
        await page.waitForSelector(".pr-told");
      }
      await page.evaluate(() => document.querySelector(".pr").scrollTo(0, 0));
      await page.screenshot({ path: path.join(shots, `${pre}${name}-${tag}.png`) });
      await page.evaluate(() => { const s = document.querySelector(".pr-sec"); document.querySelector(".pr").scrollTo(0, s.getBoundingClientRect().top - 80 + document.querySelector(".pr").scrollTop); });
      await page.screenshot({ path: path.join(shots, `${pre}${name}-lines-${tag}.png`) });
      await ctx.close();
    }
    const { ctx, page } = await open("writer", vp, { mode: "raw" });
    await page.screenshot({ path: path.join(shots, `${pre}profile-${tag}.png`) });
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
    await ctx.close();
    const none = await open("editor", vp, { mode: "raw" });
    await none.page.screenshot({ path: path.join(shots, `${pre}empty-${tag}.png`) });
    await none.ctx.close();
    const old = await open("writer", vp, { mode: "raw", route: notFound(404, { error: "Нет такой страницы" }) });
    await old.page.screenshot({ path: path.join(shots, `${pre}old-hub-${tag}.png`) });
    await old.ctx.close();
    const noBase = await open("planner", vp, { mode: "raw" });
    await noBase.page.screenshot({ path: path.join(shots, `${pre}no-base-${tag}.png`) });
    await noBase.ctx.close();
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
