// e2e of the Principles screen on a stand with a fake hub API (tests/e2e/stand.html). It never talks to a real hub: the
// server below listens on a random port of 127.0.0.1 and serves this repo plus the hub's static files (tokens, fonts) on /hub/.
//   HUB_CODE=<the hub package>  PW_CORE=<path to playwright-core>  SHOTS=<folder for snapshots>  [THEME=clean]  node tests/e2e/run.mjs [filter]
// Chrome from the system (channel "chrome"). Prints PASS/FAIL per scenario, exits 1 on any failure.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const hubCode = process.env.HUB_CODE || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".local/share"), "hub-core", "code");
const hubStatic = path.join(hubCode, "modules", "web", "static"), hubCss = path.join(hubStatic, "css");
const shots = process.env.SHOTS || "";
const only = process.argv[2] || "";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_CORE || "playwright-core");

if (!fs.existsSync(path.join(hubCss, "tokens.css"))) { console.error(`no tokens.css under ${hubCss}: set HUB_CODE`); process.exit(2); }

// ---- the stand's server -------------------------------------------------------------------------------------------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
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

const browser = await chromium.launch({ channel: "chrome", headless: true });
const DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };

// ---- helpers ------------------------------------------------------------------------------------------------------
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
function ok(cond, msg) { if (!cond) throw new Error(msg); }
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

async function open(agent = "writer", vp = DESK, ctx = null) {
  ctx ||= await browser.newContext({ viewport: vp, locale: "ru-RU", hasTouch: vp.width < 600 });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) page.errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${STAND}#/x/principles?agent=${agent}`);
  await ready(page);
  return { ctx, page };
}
const ready = (page) => page.waitForSelector("#pr-groups, #pr-empty, #pr-pending, #pr-load-error, #pr-dated", { timeout: 8000 });
const fake = (page) => page.evaluate(() => stand.state());
const setFake = (page, patch) => page.evaluate((p) => stand.set(p), patch);
const post = (page, by, v) => page.evaluate(([b, x]) => stand.post(b, x), [by, v]);
const text = (page, sel) => page.locator(sel).first().innerText();
const count = (page, sel) => page.locator(sel).count();
const has = async (page, sel) => (await page.locator(sel).count()) > 0;
const bar = (page) => text(page, "#pr-apply-bar");
const fx = (page) => page.evaluate(() => stand.fx);
const rows = (page) => page.locator("#pr-groups .pr-it, #pr-dated .pr-it");

// remove the n-th line of the first group (a hover shows the bin on a desktop)
async function removeNth(page, n = 0) {
  const row = page.locator("#pr-groups .pr-it:not(.removed)").nth(n);
  const id = (await row.getAttribute("id")).slice("pr-p-".length);
  await row.hover();
  await row.locator('[data-act="remove"]').click();
  await page.waitForSelector(`#pr-p-${id}.removed`);
  return id;
}
async function addLine(page, group, value) {
  await page.locator(`[data-act="add-open"][data-group="${group}"]`).click();
  const f = page.locator(`#pr-add-${group}`);
  await f.fill(value);
  await f.press("Enter");
  await page.waitForSelector(`.pr-it:has-text("${value}") .pr-badge.new`);
}
// the batch of the last message to hub-dev, as the core holds it
async function lastBatch(page) {
  const st = await fake(page);
  const m = st.msgs[st.msgs.length - 1];
  const json = m.text.split("```json\n")[1].split("\n```")[0];
  return { msg: m, batch: JSON.parse(json) };
}
const visible = (page, sel) => page.locator(sel).first().isVisible();

// ---- 1. view an agent -----------------------------------------------------------------------------------------------
test("1 view: groups open on 5 lines, «Ещё N», pin, a click opens the original", async () => {
  const { ctx, page } = await open("writer");
  const groups = page.locator("#pr-groups .pr-grp");
  ok((await groups.count()) === 8, "8 groups of writer");
  const g = groups.first();
  eq(await g.locator(".pr-it").count(), 5, "first group shows 5 lines");
  const more = g.locator('[data-act="more"]');
  const n = Number((await more.innerText()).replace(/\D/g, ""));
  ok(n > 0, "«Ещё N» with a number");
  await more.click();
  eq(await g.locator(".pr-it").count(), 5 + n, "«Ещё N» shows the rest");
  ok(await has(page, '.pr-it [aria-label="Решение владельца"]'), "a pinned line has the pin");
  const first = g.locator(".pr-it").first();
  await first.locator('[data-act="expand"]').click();
  const src = await first.locator(".pr-orig-src").innerText();
  ok(src.includes("Так договорились"), "the original from the profile shows");
  eq(await first.locator('[data-act="expand"]').getAttribute("aria-expanded"), "true", "aria-expanded");
  ok(!(await page.locator(".pr").innerText()).includes("ПОДМЕНА"), "a retelling from a stranger is ignored");
  eq(page.errors, [], "no page errors");
  await ctx.close();
});

// ---- 2. find ----------------------------------------------------------------------------------------------------------
test("2 search: highlights, hides groups without hits, finds in the original, «Ничего не нашлось»", async () => {
  const { ctx, page } = await open("writer");
  await page.keyboard.press("/");
  eq(await page.evaluate(() => document.activeElement.id), "pr-q", "«/» focuses the search");
  await page.keyboard.type("ритм");
  await page.waitForSelector("#pr-groups mark");
  eq((await page.locator("#pr-groups mark").first().innerText()).toLowerCase(), "ритм", "the hit is highlighted");
  eq(await count(page, "#pr-groups .pr-grp"), 1, "only the group with hits");
  await page.fill("#pr-q", "задачи №117");   // only in the profile's text, not in the retelling
  await page.waitForFunction(() => document.querySelectorAll("#pr-groups .pr-it").length === 1);
  await page.fill("#pr-q", "жираф");
  await page.waitForSelector("#pr-no-hits");
  ok((await text(page, "#pr-no-hits")).includes("Ничего не нашлось по «жираф»"), "no hits text");
  await page.click('#pr-no-hits [data-act="clear-q"]');
  await page.waitForSelector("#pr-groups");
  eq(await page.inputValue("#pr-q"), "", "the search is cleared");
  eq(await page.evaluate(() => document.activeElement.id), "pr-q", "focus back in the search");
  await ctx.close();
});

// ---- 3. remove ----------------------------------------------------------------------------------------------------------
test("3 remove: the line is struck out, «Вернуть», the bar «1 правка»", async () => {
  const { ctx, page } = await open("writer");
  const id = await removeNth(page, 0);
  ok(await visible(page, `#pr-p-${id} [data-act="restore"]`), "«Вернуть» by the line");
  const deco = await page.locator(`#pr-p-${id} .pr-tt`).evaluate((n) => getComputedStyle(n).textDecorationLine);
  ok(deco.includes("line-through"), "struck out");
  const b = await bar(page);
  ok(b.includes("1 правка") && b.includes("убрать 1"), `bar: ${b}`);
  ok(b.includes("Сбросить") && b.includes("Применить"), "bar buttons");
  ok(await has(page, `#pr-g-${"role"} .pr-badge.chg`), "the group shows its edit count");
  await ctx.close();
});

// ---- 4. add -------------------------------------------------------------------------------------------------------------
test("4 add: empty input hint, Enter adds «новый», Esc closes", async () => {
  const { ctx, page } = await open("writer");
  await page.click('[data-act="add-open"][data-group="craft"]');
  eq(await page.evaluate(() => document.activeElement.id), "pr-add-craft", "the field is focused");
  await page.click('[data-act="add-save"][data-group="craft"]');
  ok((await text(page, ".pr-add-form .pr-err")).includes("Напиши принцип одной-двумя фразами"), "empty input hint");
  ok(await has(page, "#pr-add-craft"), "the field stays open");
  await page.fill("#pr-add-craft", "Показывает черновик до правок");
  ok(!(await has(page, ".pr-add-form .pr-err")), "the hint goes on typing");
  await page.press("#pr-add-craft", "Enter");
  await page.waitForSelector('.pr-it:has-text("Показывает черновик до правок") .pr-badge.new');
  ok(!(await has(page, "#pr-add-craft")), "the field closes after Enter");
  await page.click('[data-act="add-open"][data-group="craft"]');
  await page.fill("#pr-add-craft", "Передумал");
  await page.press("#pr-add-craft", "Escape");
  ok(!(await has(page, "#pr-add-craft")), "Esc closes");
  ok(!(await has(page, '.pr-it:has-text("Передумал")')), "Esc adds nothing");
  eq(await page.evaluate(() => document.activeElement.dataset.act), "add-open", "focus back on «Добавить принцип»");
  ok((await bar(page)).includes("добавить 1"), "bar counts the added line");
  await ctx.close();
});

// ---- 5. change one's mind ---------------------------------------------------------------------------------------------
test("5 undo: «Вернуть», «Отменить», «Сбросить»", async () => {
  const { ctx, page } = await open("writer");
  const a = await removeNth(page, 0), b = await removeNth(page, 0);
  await addLine(page, "style", "Новая строка про стиль");
  ok((await bar(page)).includes("3 правки"), "3 edits");
  await page.click(`#pr-p-${a} [data-act="restore"]`);
  ok(!(await has(page, `#pr-p-${a}.removed`)), "«Вернуть» restores one line");
  eq(await page.evaluate(() => document.activeElement.dataset.act), "remove", "focus lands on the bin of that line");
  await page.click('.pr-it:has-text("Новая строка про стиль") [data-act="undo-add"]');
  ok(!(await has(page, '.pr-it:has-text("Новая строка про стиль")')), "«Отменить» drops the added line");
  ok((await bar(page)).includes("1 правка"), "1 edit left");
  await page.click('#pr-apply-bar [data-act="reset"]');
  ok(!(await has(page, "#pr-apply-bar")), "«Сбросить» clears the batch");
  ok(!(await has(page, `#pr-p-${b}.removed`)), "no struck lines");
  await page.reload(); await ready(page);
  ok(!(await has(page, "#pr-apply-bar")), "the reset holds after a reload");
  await ctx.close();
});

// ---- 6. several agents -------------------------------------------------------------------------------------------------
test("6 agents: own draft each, a dot on a tab with edits, tabs lose nothing", async () => {
  const { ctx, page } = await open("writer");
  const w = await removeNth(page, 1);
  await page.click('.pr-tab[data-id="planner"]');
  await page.waitForFunction(() => location.hash.includes("agent=planner"));
  await page.waitForSelector('.pr-tab[data-id="planner"][aria-selected="true"]');
  ok(!(await has(page, "#pr-apply-bar")), "planner's draft is empty");
  ok(await has(page, '.pr-tab[data-id="writer"] .pr-dot'), "a dot on writer");
  const pl = await removeNth(page, 0);
  ok(await has(page, '.pr-tab[data-id="planner"] .pr-dot'), "a dot on planner");
  const label = await page.locator('.pr-tab[data-id="writer"] .pr-dot').getAttribute("aria-label");
  eq(label, "1 правка не отправлены", "the dot is named for a screen reader");
  await page.click('.pr-tab[data-id="writer"]');
  await page.waitForSelector(`#pr-p-${w}.removed`);
  await page.click('.pr-tab[data-id="planner"]');
  await page.waitForSelector(`#pr-p-${pl}.removed`);
  await ctx.close();
});

// ---- 7. apply -----------------------------------------------------------------------------------------------------------
async function prepared(agent = "writer") {
  const o = await open(agent);
  const r1 = await removeNth(o.page, 0), r2 = await removeNth(o.page, 0);
  await addLine(o.page, "craft", "Сверяет итог с брифом дословно");
  return { ...o, r1, r2 };
}
test("7a apply: «Отправляю hub-dev», then «Правки у hub-dev, ждём» and «ждёт hub-dev», then «применил»", async () => {
  const { ctx, page, r1 } = await prepared();
  await setFake(page, { mode: "slow" });
  await page.click("#pr-apply");
  ok((await bar(page)).includes("Отправляю hub-dev"), "sending");
  ok(await page.locator("#pr-apply").isDisabled(), "the button is blocked");
  eq(await page.evaluate(() => document.documentElement.getAttribute("data-hub-hold")), "principles", "the page holds a hub restart");
  await page.waitForSelector("#pr-sent", { timeout: 10000 });
  ok(!(await page.evaluate(() => document.documentElement.hasAttribute("data-hub-hold"))), "the hold is released");
  eq(await count(page, ".pr-badge.wait"), 3, "3 lines wait for hub-dev");
  ok(!(await has(page, "#pr-apply-bar")), "the bar is gone, the draft went");
  const { msg, batch } = await lastBatch(page);
  eq([msg.session, msg.action], ["hub-dev", true], "to hub-dev as an action");
  ok(msg.text.startsWith("Принципы writer: правки профиля, убрать 2, добавить 1"), "the batch text");
  eq(batch.removed.map((x) => x.h).includes(r1), true, "the batch names the line by h");
  ok(batch.removed[0].src.includes("Так договорились"), "the batch carries the exact profile line");
  await post(page, "hub-dev", { kind: "applied", for: msg.id, agent: "writer", done: [...batch.removed.map((x) => x.h), batch.added[0].id], skipped: [] });
  await page.waitForSelector("#pr-applied");
  ok((await text(page, "#pr-applied")).includes("hub-dev применил 3 правки"), "applied text");
  ok(!(await has(page, ".pr-badge.wait")), "no waiting marks");
  await page.click('#pr-applied [data-act="dismiss"]');
  ok(!(await has(page, "#pr-applied")), "the note closes");
  await ctx.close();
});
test("7b apply: partial, «Применено 2 из 3» and why", async () => {
  const { ctx, page } = await prepared();
  await page.click("#pr-apply");
  await page.waitForSelector("#pr-sent");
  const { msg, batch } = await lastBatch(page);
  await post(page, "hub-dev", { kind: "applied", for: msg.id, agent: "writer", done: batch.removed.map((x) => x.h),
    skipped: [{ h: batch.added[0].id, why: "Такое правило уже есть в разделе «Уроки»." }] });
  await page.waitForSelector("#pr-partial");
  const t = await text(page, "#pr-partial");
  ok(t.includes("Применено 2 из 3"), t);
  ok(t.includes("Пропущено «Сверяет итог с брифом дословно»: Такое правило уже есть в разделе «Уроки»."), t);
  await ctx.close();
});
test("7c apply: rejected, the reason, the batch back in the draft, «Отправить снова»", async () => {
  const { ctx, page, r1, r2 } = await prepared();
  await page.click("#pr-apply");
  await page.waitForSelector("#pr-sent");
  const { msg } = await lastBatch(page);
  await post(page, "hub-dev", { kind: "applied", for: msg.id, agent: "writer", done: [], skipped: [], reason: "Профиль сейчас правит другой исполнитель." });
  await page.waitForSelector("#pr-rejected");
  ok((await text(page, "#pr-rejected")).includes("Профиль сейчас правит другой исполнитель. Правки в черновике, отправь позже"), "reason");
  ok(await has(page, `#pr-p-${r1}.removed`) && await has(page, `#pr-p-${r2}.removed`), "removals back in the draft");
  ok((await bar(page)).includes("3 правки"), "3 edits back");
  await page.click('#pr-rejected [data-act="retry"]');
  await page.waitForSelector("#pr-sent");
  eq((await fake(page)).msgs.length, 2, "the second send is a new message");
  await ctx.close();
});
test("7d answers from someone else or for another batch change nothing", async () => {
  const { ctx, page } = await prepared();
  await page.click("#pr-apply");
  await page.waitForSelector("#pr-sent");
  const { msg } = await lastBatch(page);
  await post(page, "stranger", { kind: "applied", for: msg.id, agent: "writer", done: [], reason: "подмена" });
  await post(page, "hub-dev", { kind: "applied", for: "m1", agent: "writer", done: [], reason: "чужая пачка" });
  await page.waitForTimeout(400);
  ok(await has(page, "#pr-sent") && !(await has(page, "#pr-rejected")), "still waiting");
  await ctx.close();
});

// ---- 8. come back later ------------------------------------------------------------------------------------------------
test("8 reload and a new tab: the draft is back, «Черновик с прошлого раза», typed text too", async () => {
  const { ctx, page, r1, r2 } = await prepared();
  await page.click('[data-act="add-open"][data-group="never"]');
  await page.locator("#pr-add-never").pressSequentially("Не начинает без", { delay: 10 });
  await page.waitForTimeout(400);
  await page.reload(); await ready(page);
  ok(await has(page, `#pr-p-${r1}.removed`) && await has(page, `#pr-p-${r2}.removed`), "removals survive a reload");
  ok(await has(page, '.pr-it:has-text("Сверяет итог с брифом дословно") .pr-badge.new'), "the added line survives");
  ok((await bar(page)).includes("Черновик с прошлого раза"), "the bar says it is restored");
  await page.click('[data-act="add-open"][data-group="never"]');
  eq(await page.inputValue("#pr-add-never"), "Не начинает без", "the half-typed line is back");
  await page.close();
  const p2 = (await open("writer", DESK, ctx)).page;
  ok(await has(p2, `#pr-p-${r1}.removed`), "a new tab sees the draft");
  ok((await bar(p2)).includes("3 правки"), "3 edits in the new tab");
  await ctx.close();
});

// ---- 9. a stale retelling ---------------------------------------------------------------------------------------------
test("9 stale: «Пересказ устарел, обновляется», the original is fresh, edits work", async () => {
  const { ctx, page } = await open("designer");
  ok((await text(page, "#pr-stale")).includes("Пересказ устарел, обновляется"), "stale note");
  const row = page.locator("#pr-groups .pr-it").first();
  await row.locator('[data-act="expand"]').click();
  ok((await row.locator(".pr-orig-src").innerText()).includes("Так договорились"), "the original from the fresh profile");
  await removeNth(page, 1);
  ok((await bar(page)).includes("1 правка"), "edits work");
  await ctx.close();
});

// ---- failures ------------------------------------------------------------------------------------------------------
test("F loading: a skeleton, tabs clickable", async () => {
  const { ctx, page } = await open("writer");
  await setFake(page, { feedDelay: 1500 });
  await page.reload();
  await page.waitForSelector("#pr-loading");
  ok((await count(page, ".pr-tab")) >= 5, "tabs are there while loading");
  await page.click('.pr-tab[data-id="planner"]');
  await page.waitForSelector("#pr-groups", { timeout: 5000 });
  await ctx.close();
});
test("F load error: «Не загрузился профиль», «Повторить» loads", async () => {
  const { ctx, page } = await open("writer");
  await removeNth(page, 0);
  await setFake(page, { feedFail: 1 });
  await page.reload();
  await page.waitForSelector("#pr-load-error");
  ok((await text(page, "#pr-load-error")).includes("Не загрузился профиль writer"), "error text");
  ok((await bar(page)).includes("1 правка"), "the draft is kept");
  await page.click('#pr-load-error [data-act="reload"]');
  await page.waitForSelector("#pr-groups");
  await ctx.close();
});
test("F empty profile: «пока нет принципов», add the first", async () => {
  const { ctx, page } = await open("editor");
  ok((await text(page, "#pr-empty")).includes("В профиле editor пока нет принципов"), "empty text");
  await page.click('#pr-empty [data-act="add-open"]');
  await page.fill("#pr-add-craft", "Первый принцип");
  await page.press("#pr-add-craft", "Enter");
  await page.waitForSelector('.pr-it:has-text("Первый принцип") .pr-badge.new');
  ok((await bar(page)).includes("1 правка"), "the bar");
  await ctx.close();
});
test("F pending: «Пересказ ещё готовится», appears by itself", async () => {
  const { ctx, page } = await open("analyst");
  ok((await text(page, "#pr-pending")).includes("Пересказ analyst ещё готовится"), "pending text");
  await post(page, "hub-dev", { kind: "digest", agent: "analyst", fp: "fp-a", items: [{ h: "a1", group: "role", text: "Ищет главное в данных", sec: "Профиль" }] });
  await page.waitForSelector('.pr-it:has-text("Ищет главное в данных")');
  ok(!(await has(page, "#pr-pending")), "the note is gone");
  await ctx.close();
});
test("F a profile without a retelling yet: its lines by section and the pending note", async () => {
  const { ctx, page } = await open("planner");
  ok(await has(page, "#pr-pending"), "pending note on top");
  eq(await page.locator("#pr-groups .pr-gh span").allInnerTexts(), ["Профиль", "Как работаю"], "the profile's sections as groups");
  await ctx.close();
});
test("F double click on «Применить»: one message", async () => {
  const { ctx, page } = await prepared();
  await page.locator("#pr-apply").dblclick();
  await page.locator("#pr-apply").click({ force: true, timeout: 500 }).catch(() => {});
  await page.waitForSelector("#pr-sent");
  eq((await fake(page)).msgs.length, 1, "one message");
  await ctx.close();
});
test("F slow answer: after 4 s «Хаб отвечает долго», then sent", async () => {
  const { ctx, page } = await prepared();
  await setFake(page, { mode: "slow" });
  await page.click("#pr-apply");
  await page.waitForTimeout(3000);
  ok(!(await bar(page)).includes("Хаб отвечает долго"), "not before 4 s");
  await page.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Хаб отвечает долго"), null, { timeout: 3000 });
  ok((await bar(page)).includes("Правки сохранены в браузере и не пропадут"), "slow text");
  await page.waitForSelector("#pr-sent", { timeout: 8000 });
  eq((await fake(page)).msgs.length, 1, "one message");
  await ctx.close();
});
test("F offline at send: «Нет сети», sent by itself when the network is back, once", async () => {
  const { ctx, page } = await prepared();
  await ctx.setOffline(true);
  await page.click("#pr-apply");
  await page.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Нет сети"));
  ok((await bar(page)).includes("Отправлю сам, когда сеть вернётся"), "offline text");
  ok(await page.locator("#pr-apply-bar").evaluate((n) => n.classList.contains("alert")), "red bar");
  await page.click('#pr-apply-bar [data-act="retry"]');   // «Повторить» while still offline
  await page.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Нет сети"));
  eq((await fake(page)).msgs.length, 0, "nothing went while offline");
  await ctx.setOffline(false);
  await page.waitForSelector("#pr-sent", { timeout: 5000 });
  eq((await fake(page)).msgs.length, 1, "one message after the network is back");
  await ctx.close();
});
test("F network lost mid-send (the core took it, the answer was lost): the retry is the same message", async () => {
  const { ctx, page } = await prepared();
  await setFake(page, { mode: "drop" });
  await page.click("#pr-apply");
  await page.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Нет сети"));
  await setFake(page, { mode: "ok" });
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page.waitForSelector("#pr-sent", { timeout: 5000 });
  const st = await fake(page);
  eq(st.msgs.length, 1, "one message, not two");
  await ctx.close();
});
test("F answer 500: «Хаб не принял правки», «Повторить» sends", async () => {
  const { ctx, page, r1 } = await prepared();
  await setFake(page, { mode: "500" });
  await page.click("#pr-apply");
  await page.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Хаб не принял правки"));
  ok((await bar(page)).includes("Правки сохранены, нажми «Повторить»"), "500 text");
  ok(await has(page, `#pr-p-${r1}.removed`), "the draft is kept");
  await setFake(page, { mode: "ok" });
  await page.click('#pr-apply-bar [data-act="retry"]');
  await page.waitForSelector("#pr-sent");
  eq((await fake(page)).msgs.length, 1, "one message");
  await ctx.close();
});
test("F refused by the core: «Хаб не принял правки», the draft stays", async () => {
  const { ctx, page, r1 } = await prepared();
  await setFake(page, { mode: "refused" });
  await page.click("#pr-apply");
  await page.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Хаб не принял правки"));
  ok(await has(page, `#pr-p-${r1}.removed`), "the draft is kept");
  await ctx.close();
});
test("F tab closed mid-send, the core took it: a new tab shows «ждём», no second message", async () => {
  const { ctx, page } = await prepared();
  await setFake(page, { mode: "hang" });
  await page.click("#pr-apply");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("fake-hub")).msgs.length === 1);
  await setFake(page, { mode: "ok" });
  await page.close();
  const p2 = (await open("writer", DESK, ctx)).page;
  await p2.waitForSelector("#pr-sent", { timeout: 5000 });
  eq(await count(p2, ".pr-badge.wait"), 3, "the lines wait for hub-dev");
  ok(!(await has(p2, "#pr-apply-bar")), "nothing left to send");
  eq((await fake(p2)).msgs.length, 1, "one message");
  await ctx.close();
});
test("F tab closed before the core got it: the draft is back, nothing went", async () => {
  const { ctx, page, r1 } = await prepared();
  await ctx.setOffline(true);
  await page.click("#pr-apply");
  await page.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Нет сети"));
  await page.close();
  await ctx.setOffline(false);
  const p2 = (await open("writer", DESK, ctx)).page;
  await p2.waitForSelector(`#pr-p-${r1}.removed`);
  await p2.waitForFunction(() => document.querySelector("#pr-apply-bar")?.innerText.includes("Применить"));
  eq((await fake(p2)).msgs.length, 0, "nothing went");
  await p2.click("#pr-apply");
  await p2.waitForSelector("#pr-sent");
  eq((await fake(p2)).msgs.length, 1, "sent once");
  await ctx.close();
});
test("F the profile changed meanwhile: «изменился во время правки», «Загрузить заново» drops the gone line", async () => {
  const { ctx, page, r1, r2 } = await prepared();
  await page.click("#pr-apply");
  await page.waitForSelector("#pr-sent");
  const { msg } = await lastBatch(page);
  await post(page, "hub-dev", { kind: "applied", for: msg.id, agent: "writer", done: [], skipped: [], gone: [r1] });
  await page.waitForSelector("#pr-conflict");
  ok((await text(page, "#pr-conflict")).includes("Профиль writer изменился во время правки"), "conflict text");
  ok(await has(page, `#pr-p-${r1}.removed`) && await has(page, `#pr-p-${r2}.removed`), "the batch is back in the draft");
  await page.click('#pr-conflict [data-act="merge"]');
  ok(!(await has(page, "#pr-conflict")), "the note goes");
  ok(!(await has(page, `#pr-p-${r1}.removed`)), "the gone line's edit is dropped");
  ok(await has(page, `#pr-p-${r2}.removed`), "the other edits stay");
  ok((await bar(page)).includes("2 правки"), "2 edits left");
  await ctx.close();
});
test("F 150 lines: groups by 5, «Ещё N», the search on top, all lines reachable", async () => {
  const { ctx, page } = await open("writer");
  const n = await page.evaluate(() => [...document.querySelectorAll("#pr-groups .pr-grp")].reduce((s, g) =>
    s + g.querySelectorAll(".pr-it").length + Number((g.querySelector('[data-act="more"]')?.innerText || "0").replace(/\D/g, "")), 0));
  eq(n, 150, "5 shown plus «Ещё N» per group make 150");
  const top = await page.locator("#pr-tools").boundingBox(), g = await page.locator("#pr-groups").boundingBox();
  ok(top.y < g.y, "the search is above the groups");
  await page.click('.pr-seg [data-id="dates"]');
  eq(await count(page, "#pr-dated .pr-it"), 150, "by date shows all 150");
  await ctx.close();
});
async function longLine(vp) {
  const { ctx, page } = await open("writer", vp);
  const id = (await page.evaluate(() => stand.fx.writer[3].h));
  const row = page.locator(`#pr-p-${id}`);
  await row.scrollIntoViewIfNeeded();
  const m = await row.evaluate((n) => {
    const row = n.querySelector(".pr-it-row"), r = row.getBoundingClientRect(), b = n.querySelector(".pr-it-side").getBoundingClientRect(), list = n.closest(".pr").getBoundingClientRect();
    return { over: row.scrollWidth - row.clientWidth, side: b.right <= r.right + 0.5 && b.left >= r.left, inPage: r.right <= list.right + 0.5,
             pageOver: n.closest(".pr").scrollWidth - n.closest(".pr").clientWidth };
  });
  ok(m.over <= 0 && m.side && m.inPage && m.pageOver <= 0, `long line overflows at ${vp.width}: ${JSON.stringify(m)}`);
  await row.locator('[data-act="expand"]').click();
  const o = await row.evaluate((n) => n.querySelector(".pr-orig").scrollWidth - n.querySelector(".pr-orig").clientWidth);
  ok(o <= 0, "the original with the long address wraps too");
  await ctx.close();
}
test("F a long line with an address without spaces wraps, the buttons stay (1440 and 390)", async () => { await longLine(DESK); await longLine(PHONE); });
test("F phone 390: tabs scroll, the chosen one is in sight, buttons 44, the bin shows, the bar at the bottom", async () => {
  const { ctx, page } = await open("editor", PHONE);
  const t = await page.evaluate(() => {
    const box = document.querySelector(".pr-tabs-wrap"), sel = box.querySelector('[aria-selected="true"]');
    const a = box.getBoundingClientRect(), b = sel.getBoundingClientRect();
    return { scrolls: box.scrollWidth > box.clientWidth, seen: b.left >= a.left - 1 && b.right <= a.right + 1, pageOver: document.documentElement.scrollWidth - innerWidth };
  });
  ok(t.scrolls, "the tabs scroll sideways");
  ok(t.seen, "the chosen tab is in sight");
  ok(t.pageOver <= 0, "no sideways scroll of the page");
  await page.click('.pr-tab[data-id="writer"]');
  await page.waitForSelector("#pr-groups");
  const bin = page.locator('#pr-groups .pr-it [data-act="remove"]').first();
  eq(await bin.evaluate((n) => getComputedStyle(n).opacity), "1", "the bin is visible without a hover");
  await bin.tap();
  const h = await page.evaluate(() => [...document.querySelectorAll("#pr-apply-bar .pr-btn, .pr-gh")].map((n) => n.getBoundingClientRect().height));
  ok(h.every((x) => x >= 44), `buttons 44: ${h.join(",")}`);
  const bins = await page.evaluate(() => [...document.querySelectorAll(".pr-it-side .pr-btn")].map((n) => n.getBoundingClientRect().height));
  ok(bins.every((x) => x >= 40), `line buttons 40 as in 1a: ${bins.join(",")}`);
  const pos = await page.evaluate(() => { const b = document.querySelector("#pr-apply-bar").getBoundingClientRect(); return innerHeight - b.bottom; });
  ok(pos >= 0 && pos < 40, `the bar sits at the bottom: ${pos}`);
  await ctx.close();
});

test("F a repaint keeps the scroll: an edit far down does not jump to the top", async () => {
  const { ctx, page } = await open("writer");
  await page.click('.pr-seg [data-id="dates"]');
  await page.waitForSelector("#pr-dated");
  const row = page.locator("#pr-dated .pr-it").nth(100);
  await row.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => document.querySelector(".pr").scrollTop);
  ok(before > 1000, `scrolled down: ${before}`);
  await row.hover();
  await row.locator('[data-act="remove"]').click();
  await page.waitForSelector("#pr-dated .pr-it.removed");
  const after = await page.evaluate(() => document.querySelector(".pr").scrollTop);
  ok(Math.abs(after - before) < 2, `scroll kept: ${before} → ${after}`);
  await post(page, "hub-dev", { kind: "applied", for: "m1", agent: "nobody", done: [] });   // a new post repaints too
  await page.waitForTimeout(300);
  ok(Math.abs((await page.evaluate(() => document.querySelector(".pr").scrollTop)) - before) < 2, "scroll kept after a new post");
  const sticky = await page.evaluate(() => { const b = document.querySelector("#pr-apply-bar").getBoundingClientRect(); return innerHeight - b.bottom; });
  ok(sticky >= 0 && sticky < 40, `the bar sticks to the bottom: ${sticky}`);
  await ctx.close();
});

// ---- the two tabs ------------------------------------------------------------------------------------------------------
test("T «По датам»: newest first with dates, «без даты» last, the choice survives a reload", async () => {
  const { ctx, page } = await open("writer");
  await page.click('.pr-seg [data-id="dates"]');
  await page.waitForSelector("#pr-dated");
  eq(await page.locator('.pr-seg [data-id="dates"]').getAttribute("aria-selected"), "true", "the tab is selected");
  const got = await page.evaluate(() => [...document.querySelectorAll("#pr-dated .pr-it")].map((n) => n.id.slice(5)));
  const want = await page.evaluate(() => stand.fx.writer.map((x, i) => [x, i]).sort((a, b) => (b[0].ts || 0) - (a[0].ts || 0) || a[1] - b[1]).map((x) => x[0].h));
  eq(got, want, "order: newest first, undated last in file order");
  const labels = await page.evaluate(() => [...document.querySelectorAll("#pr-dated .pr-date")].map((n) => n.innerText));
  const undated = labels.filter((x) => x === "без даты").length;
  ok(undated === 30 && labels.slice(-undated).every((x) => x === "без даты"), `«без даты» at the end: ${undated}`);
  ok(/^\d+ [а-я]+$/.test(labels[0]), `a date label: ${labels[0]}`);
  await removeNthDated(page);
  await page.reload(); await ready(page);
  eq(await page.locator('.pr-seg [data-id="dates"]').getAttribute("aria-selected"), "true", "still by date after a reload");
  await page.fill("#pr-q", "ритм");
  await page.waitForFunction(() => document.querySelectorAll("#pr-dated .pr-it").length > 0 && document.querySelectorAll("#pr-dated mark").length > 0);
  await page.click('.pr-seg [data-id="groups"]');
  await page.waitForSelector("#pr-groups");
  await ctx.close();
});
async function removeNthDated(page) {
  const row = page.locator("#pr-dated .pr-it").first();
  await row.hover();
  await row.locator('[data-act="remove"]').click();
  await page.waitForSelector("#pr-dated .pr-it.removed");
}

// ---- trust and the way in --------------------------------------------------------------------------------------------
test("T authors: a schedule job of the owner and an executor of hub-dev are taken, a stranger is not", async () => {
  const { ctx, page } = await open("hub-dev");
  ok((await count(page, "#pr-groups .pr-it")) > 0, "hub-dev's retelling from its executor shows");
  await page.click('.pr-tab[data-id="writer"]');
  await page.waitForSelector("#pr-groups");
  const row = page.locator("#pr-groups .pr-it").first();
  await row.locator('[data-act="expand"]').click();
  ok((await row.locator(".pr-orig-src").innerText()).length > 10, "the owner's schedule job's profile is the original");
  // the executor is gone from the snapshot: its post stays trusted (remembered by id)
  await setFake(page, { gone: ["hd-exec"] });
  await page.goto(`${STAND}#/x/principles?agent=hub-dev`); await page.reload(); await ready(page);
  ok(await has(page, "#pr-groups .pr-it") && !(await has(page, "#pr-pending")), "a removed executor's retelling stays (remembered by id)");
  await ctx.close();
  // a fresh browser that never saw the executor alive does not take its post
  const o = { ctx: await browser.newContext({ viewport: DESK }) };
  o.page = await o.ctx.newPage();
  await o.page.goto(`${q("gone=hd-exec")}#/x/principles?agent=hub-dev`); await ready(o.page);
  ok(await has(o.page, "#pr-pending"), "an unknown author is not taken");
  await o.ctx.close();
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
test("S snapshots 1440 and 390, both tabs", async () => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  for (const [vp, tag] of [[DESK, "1440"], [PHONE, "390"]]) {
    const { ctx, page } = await open("writer", vp);
    await page.screenshot({ path: path.join(shots, `groups-${tag}.png`) });
    const first = page.locator('#pr-groups .pr-it [data-act="expand"]').first();
    await first.click(); await page.waitForSelector("#pr-groups .pr-orig");
    await page.screenshot({ path: path.join(shots, `open-${tag}.png`) });
    await first.click(); await page.waitForSelector("#pr-groups .pr-orig", { state: "detached" });
    await removeNth(page, 1);
    await addLine(page, "role", "Показывает черновик до правок райтера");
    await page.locator("#pr-g-role").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `groups-edits-${tag}.png`) });
    await page.click('.pr-seg [data-id="dates"]');
    await page.waitForSelector("#pr-dated");
    await page.evaluate(() => document.querySelector(".pr").scrollTo(0, 0));
    await page.screenshot({ path: path.join(shots, `dates-${tag}.png`) });
    await page.evaluate(() => localStorage.removeItem("hub-principles-mode"));
    await ctx.close();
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
