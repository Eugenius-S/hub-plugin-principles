// Principles: the screen's markup from its props, no side effects. First «Основа» (what the agent was taught on: its
// package, skills, principles, evals), then the profile item by item under its sections, with 📌, the date and the source
// (the owner's mN/qN written in the line). Two views, the owner's switch: «Как есть» (the lines as they are in the profile)
// and «Понятно» (a line agent-dev has retold is a short card, the main ones first and the minor ones paler; a line without a
// retelling has its commands, code, paths and <!-- marks --> hidden). A line ending with a colon is a subheading: it has no
// buttons. The actions are «Сказать агенту» (to the agent itself; a 📌 or eval line to agent-dev, its warning above the text;
// a 📌 line asks once more), search and «Обновить»; the retelling asks itself, a quiet status line shows it.
import { ICONS } from "./icons.js";
import { blocksOf, dateLabel, display, headingText, isHeading, isPinned, matches, ordered, plainText, plural, sections, sourcesOf, viaAgentDev, warnOf, weightOf } from "./model.js";

export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const ic = (n, cls) => {
  const i = ICONS[n];
  return i ? `<svg class="pr-ic ${cls || ""}" viewBox="${i[0]}" aria-hidden="true">${i[1]}</svg>` : "";
};
function hl(s, q) {
  const t = esc(s);
  if (!q) return t;
  const i = String(s).toLowerCase().indexOf(q.toLowerCase());
  return i < 0 ? t : esc(s.slice(0, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length));
}
const kbText = (kb) => (Number(kb) || 0).toLocaleString("ru-RU", { maximumFractionDigits: 1 });

function head(p) {
  return `<header class="pr-ph">
    <h1>Принципы</h1>
    <div class="pr-tabs-wrap"><div class="pr-tabs" role="tablist" aria-label="Агенты" id="pr-agent-tabs">
      ${p.agents.map((t) => `<button class="pr-tab" role="tab" type="button" data-act="tab" data-id="${esc(t.name)}" aria-selected="${t.name === p.agent}"
        ${t.open ? `aria-describedby="pr-d-${esc(t.name)}"` : ""}>${esc(t.name)}${t.open ? `<span class="pr-dot" id="pr-d-${esc(t.name)}" role="img" aria-label="${plural(t.open, "поправка", "поправки", "поправок")} не отправлены"></span>` : ""}</button>`).join("")}
    </div></div>
  </header>`;
}

const retry = `<div class="pr-acts"><button class="pr-btn soft" type="button" data-act="reload">Повторить</button></div>`;
function loadState(p) {
  const v = p.view, name = esc(p.agent);
  if (v.load === "loading") return `<div class="pr-list" aria-busy="true" id="pr-loading">${v.slow ? `<div class="pr-note busy" role="status" id="pr-slow">${ic("clock")}<div class="pr-tx"><b>Хаб отвечает долго</b>
      <p>Профиль ${name} ещё грузится. Если хаб так и не ответит, через 20 секунд предложу повторить.</p></div></div>` : ""}
    ${[1, 2, 3].map(() => `<div class="pr-sk-group"><div class="pr-skel" style="width:30%"></div><div class="pr-skel"></div><div class="pr-skel" style="width:86%"></div><div class="pr-skel" style="width:72%"></div></div>`).join("")}
    <span class="pr-sr">Загружаю профиль ${name}</span></div>`;
  if (v.load === "nocore") return `<div class="pr-note alert" role="alert" id="pr-nocore">${ic("warning")}<div class="pr-tx"><b>Этому экрану нужен хаб с /api/profile</b>
    <p>Хаб пока не умеет отдавать профиль агента. Обнови хаб и нажми «Повторить».</p></div>${retry}</div>`;
  if (v.load === "missing") return `<div class="pr-note" role="status" id="pr-missing">${ic("info")}<div class="pr-tx"><b>Агента ${name} нет в хабе</b>
    <p>Хаб не нашёл его профиль. Выбери другого агента вверху.</p></div>${retry}</div>`;
  if (v.load === "error") return `<div class="pr-note alert" role="alert" id="pr-error">${ic("warning")}<div class="pr-tx"><b>Не загрузился профиль ${name}</b>
    <p>${v.timeout ? "Хаб не ответил за 20 секунд." : v.status ? `Хаб ответил ошибкой ${esc(v.status)}.` : "Нет связи с хабом."} Нажми «Повторить», поправки на месте.</p></div>${retry}</div>`;
  return "";
}

// the state of a message on its way, under its form
const STATUS = {
  sending: () => `<span class="pr-spin" aria-hidden="true"></span>Отправляю`,
  checking: () => `<span class="pr-spin" aria-hidden="true"></span>Проверяю, дошло ли до хаба`,
  slow: () => `<span class="pr-spin" aria-hidden="true"></span>Хаб отвечает долго. Текст сохранён в браузере`,
  offline: () => `${ic("warning")}Нет сети. Текст сохранён, отправлю сам, когда сеть вернётся`,
  error: () => `${ic("warning")}Хаб не принял. Текст сохранён, нажми «Отправить» ещё раз`,
};
const busy = (ph) => ph === "sending" || ph === "checking" || ph === "slow";

// the form of a word to the agent: one warning above the text, the text, the state; a 📌 line asks «Точно отправить» once
function fixForm(p, key, item) {
  const f = p.forms[key], ph = f.phase || "", armed = !!f.armed && !!item && isPinned(item);
  const lead = item ? "Что сказать агенту про эту строку" : `Что сказать ${esc(p.agent)}`, via = !!viaAgentDev(item);
  return `<div class="pr-fix" data-key="${esc(key)}">
    <p class="pr-warn${via ? " via" : ""}" role="note">${ic(via ? "pin" : "info")}<span>${esc(warnOf(item))}</span></p>
    <label class="pr-lbl" for="pr-t-${esc(key)}">${lead}</label>
    <textarea id="pr-t-${esc(key)}" data-key="${esc(key)}" rows="3" ${busy(ph) ? "readonly" : ""}
      placeholder="${item ? "Например: короче, без примера" : "Например: добавь правило про сроки"}">${esc(f.text)}</textarea>
    ${armed && !busy(ph) ? `<div class="pr-guard" role="alert">${ic("pin")}<span>Строка закреплена (📌): agent-dev поменяет её только с перепрогоном. Точно отправить?</span></div>` : ""}
    <div class="pr-row">
      <span class="pr-fix-st${ph === "offline" || ph === "error" ? " alert" : ""}" role="status" aria-live="polite">${STATUS[ph] ? STATUS[ph]() : ""}</span>
      ${f.err ? `<span class="pr-err" role="alert">${esc(f.err)}</span>` : ""}
      <button class="pr-btn" type="button" data-act="fix-cancel" data-key="${esc(key)}" ${busy(ph) ? "disabled" : ""}>Отмена</button>
      <button class="pr-btn pri" type="button" data-act="fix-send" data-key="${esc(key)}" ${busy(ph) ? 'aria-busy="true" disabled' : ""}>${armed ? "Точно отправить" : "Отправить"}</button>
    </div></div>`;
}

const sentNote = (to) => `<span class="pr-sent" role="status">${ic("check")}Ушло ${esc(to)}</span>`;

// a subheading: only its words, no buttons, no date, no source
const subRow = (it) => `<li class="pr-sub" data-h="${esc(it.h)}"><h3>${esc(headingText(it))}</h3></li>`;

function lineRow(it, p) {
  if (isHeading(it)) return subRow(it);
  const key = `${p.agent}:${it.h}`, open = !!p.forms[key], plain = p.mode === "plain", d = plain ? p.digests.get(it.h) : null, src = sourcesOf(it.src);
  const minor = !!d && weightOf(d) === "minor";
  const text = plain && !d ? plainText(display(it)) : display(it);
  return `<li class="pr-it${it.pin ? " pin" : ""}${d ? " told" : ""}${minor ? " minor" : ""}" data-h="${esc(it.h)}">
    <div class="pr-it-row">
      <div class="pr-tt">${d ? `<span class="pr-told">${d.group ? `<b class="pr-grp">${esc(d.group)}</b>` : ""}${hl(d.text, p.q)}</span>` +
          `<span class="pr-orig">${hl(display(it), p.q)}</span>` : hl(text, p.q)}</div>
      <span class="pr-it-side">
        ${src.map((x) => `<span class="pr-srcn" title="Источник: сообщение или карточка владельца">${esc(x)}</span>`).join("")}
        <span class="pr-date${it.ts ? "" : " none"}">${esc(dateLabel(it.ts, p.now))}</span>
        ${p.done[key] ? sentNote(p.done[key]) : ""}
        ${open ? "" : `<button class="pr-btn sm soft fixb" type="button" data-act="fix-open" data-key="${esc(key)}" aria-label="Сказать агенту: ${esc(display(it).slice(0, 80))}">Сказать агенту</button>`}
      </span>
    </div>${open ? fixForm(p, key, it) : ""}</li>`;
}

function top(p) {
  const v = p.view, ok = v.load === "ok" || v.load === "empty";
  const all = `${p.agent}:all`, done = p.done[`${p.agent}:retell`];
  const rts = Object.values(p.forms).filter((f) => f.retell);
  const rph = rts.map((f) => f.phase).find((x) => x) || "";
  const lines = ok ? v.items.filter((x) => !isHeading(x)) : [];
  const size = ok ? `${plural(lines.length, "строка", "строки", "строк")} · ${kbText(v.kb)} КБ${v.cap ? ` из ${esc(v.cap)}` : ""}` : "";
  const orphans = !ok ? [] : Object.keys(p.forms).filter((k) => !p.forms[k].retell && k !== all && !v.items.some((x) => `${p.agent}:${x.h}` === k));
  const asking = ok && (p.claiming || busy(rph));
  const askText = p.claiming && !(rts.length && busy(rph)) ? `Готовлю пересказ: ${plural(p.waiting, "строка", "строки", "строк")}`
    : `Прошу agent-dev пересказать ${plural(p.told?.n || 0, "строку", "строки", "строк")}${p.told ? `, ${p.told.cost.label}` : ""}`;
  const seg = (m, t) => `<button class="pr-seg-b" type="button" id="pr-mode-${m}" data-act="mode" data-id="${m}" aria-pressed="${p.mode === m}">${t}</button>`;
  return `<div class="pr-top" id="pr-top">
    <div class="pr-top-row">
      ${ok ? `<span class="pr-sum" id="pr-sum">${size}</span>` : `<span class="pr-sum"></span>`}
      ${ok ? `<span class="pr-seg" role="group" aria-label="Вид строк">${seg("raw", "Как есть")}${seg("plain", "Понятно")}</span>` : ""}
      ${ok && p.dev && !p.auto && !asking && p.waiting > 0 ? `<button class="pr-btn" type="button" id="pr-retell" data-act="retell-now">Пересказать (${p.waiting})</button>` : ""}
      <button class="pr-btn" type="button" id="pr-reload" data-act="reload" ${p.reloading ? 'aria-busy="true" disabled' : ""}>${ic("sync")}Обновить</button>
      ${ok ? `<button class="pr-btn pri" type="button" id="pr-fix-all" data-act="fix-open" data-key="${esc(all)}" ${p.forms[all] ? "disabled" : ""}>Сказать агенту</button>` : ""}
    </div>
    ${ok ? `<p class="pr-cap top">Экран только показывает профиль. Что скажешь агенту, получит он сам и внесёт по своим правилам; закреплённое (📌) и правила с эвалами правит agent-dev с перепрогоном эвала. Пересказ простыми словами делает agent-dev, только для строк без пересказа: по кнопке «Пересказать» или сам при открытии, если включена настройка «Пересказывать сам».</p>` : ""}
    ${ok && !p.dev ? `<p class="pr-cap top" role="status" id="pr-nodev">Пересказ строк и правка закреплённого (📌) идут через сессию agent-dev, а на этом хабе её нет. Нужна такая сессия, тогда здесь появится кнопка «Пересказать».</p>` : ""}
    ${p.done[all] ? sentNote(p.done[all]) : ""}
    ${asking ? `<span class="pr-fix-st" role="status" id="pr-auto-st"><span class="pr-spin" aria-hidden="true"></span>${esc(askText)}</span>`
      : rph ? `<span class="pr-fix-st${rph === "offline" || rph === "error" ? " alert" : ""}" role="status">${STATUS[rph] ? STATUS[rph]() : ""}</span>` : ""}
    ${p.retellErr ? `<span class="pr-fix-st alert" role="alert" id="pr-retell-err">${ic("warning")}Хаб не принял просьбу о пересказе. Нажми «Обновить», спрошу снова</span>` : ""}
    ${done && !rts.length && !asking ? `<span class="pr-retold" role="status">${ic("check")}Пересказ ${plural(done.n, "строки", "строк", "строк")} попросил у agent-dev, он появится здесь</span>` : ""}
    ${p.forms[all] ? fixForm(p, all, null) : ""}
    ${orphans.map((k) => `<div class="pr-orphan"><p class="pr-cap">Этой строки уже нет в профиле: «${esc(p.forms[k].src || "")}»</p>${fixForm(p, k, { h: k, src: p.forms[k].src || "", pin: !!p.forms[k].pin })}</div>`).join("")}
  </div>`;
}

// «Основа»: what the agent was taught on from the start. The core gives it with the profile (base); a core without the field
// gets one quiet line, the rest of the screen works. Skills of the package first with their descriptions, the others of the
// host behind «ещё N скиллов»; the package's principles (a line may come with a «- » mark: it is not shown).
const SHOW_SKILLS = 8, SHOW_PRINCIPLES = 6;
const noMark = (s) => String(s).replace(/^\s*[-*+]\s+/, "");
function more(p, id, rest, label) {
  if (!rest) return "";
  const open = !!p.more?.[id];
  return `<button class="pr-btn sm soft pr-base-more" type="button" data-act="base-more" data-id="${id}" aria-expanded="${open}">${open ? "Свернуть" : label}</button>`;
}
function baseBlock(p) {
  const b = p.view.base, plain = p.mode === "plain";
  const toggle = `<button class="pr-btn sm soft" type="button" id="pr-base-toggle" data-act="base-toggle" aria-expanded="${!!p.baseOpen}">${p.baseOpen ? "Свернуть" : "Показать"}</button>`;
  const title = `<div class="pr-base-top"><h2>Основа</h2>${b ? toggle : ""}</div>`;
  if (!b) return `<section class="pr-base" id="pr-base">${title}<p class="pr-cap" id="pr-base-none">Основа появится с обновлением хаба</p></section>`;
  if (!p.baseOpen) return `<section class="pr-base" id="pr-base">${title}</section>`;
  const pk = b.package, pre = pk ? pk.name + ":" : "";
  const own = pk ? b.skills.filter((s) => s.name.startsWith(pre)) : [];
  const rest = b.skills.filter((s) => !own.includes(s));
  const head = own.length ? own : rest.slice(0, SHOW_SKILLS), tail = own.length ? rest : rest.slice(SHOW_SKILLS);
  const skill = (s) => `<li><b>${esc(s.name)}</b>${s.description ? `<span>${esc(s.description)}</span>` : ""}</li>`;
  const pr = b.principles.map(noMark).map((s) => (plain ? plainText(s) : s)).filter(Boolean);
  const prHead = p.more?.principles ? pr : pr.slice(0, SHOW_PRINCIPLES), prRest = pr.length - SHOW_PRINCIPLES;
  return `<section class="pr-base" id="pr-base">${title}
    <div class="pr-base-grid">
      <div class="pr-base-col" id="pr-base-package"><h3>Пакет</h3>
        ${pk ? `<p class="pr-base-pk"><b>${esc(pk.name)}</b>${pk.version ? `<span class="pr-ver">${esc(pk.version)}</span>` : ""}</p>` : `<p class="pr-cap">Своего пакета нет</p>`}</div>
      <div class="pr-base-col" id="pr-base-evals"><h3>Эвалы</h3>
        ${b.evals.length ? `<ul class="pr-base-list">${b.evals.map((e) => `<li><b>${esc(e.name)}</b>${e.cases != null ? `<span>${esc(plural(e.cases, "кейс", "кейса", "кейсов"))}</span>` : ""}</li>`).join("")}</ul>` : `<p class="pr-cap">Эвалов нет</p>`}</div>
    </div>
    <div class="pr-base-col" id="pr-base-skills"><h3>${pk ? "Скиллы пакета" : "Скиллы"}</h3>
      ${head.length ? `<ul class="pr-base-list">${head.map(skill).join("")}</ul>` : `<p class="pr-cap">Скиллов пакета нет</p>`}
      ${tail.length ? `${p.more?.skills ? `<ul class="pr-base-list">${tail.map(skill).join("")}</ul>` : ""}${more(p, "skills", tail.length, `Ещё ${plural(tail.length, "скилл", "скилла", "скиллов")}`)}` : ""}</div>
    <div class="pr-base-col" id="pr-base-principles"><h3>Принципы в основе</h3>
      ${pr.length ? `<ul class="pr-base-list pr-base-pr">${prHead.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>${more(p, "principles", prRest > 0, `Ещё ${prRest}`)}` : `<p class="pr-cap">Принципов пакета нет</p>`}</div>
  </section>`;
}

export function view(p) {
  const v = p.view, raw = p.mode === "raw", ok = v.load === "ok" || v.load === "empty";
  let body = loadState(p);
  if (!body) {
    if (v.load === "empty") body = `<div class="pr-empty" id="pr-empty"><b>В профиле ${esc(p.agent)} пусто</b><p>Скажи агенту первое правило: он внесёт его сам.</p></div>`;
    else {
      // what the screen shows: a line with nothing human left (only machinery) is hidden in «Понятно»; a search that hits a
      // subheading shows its whole block, otherwise only the lines that match; «Понятно» puts the main ones first
      const q = p.q.toLowerCase();
      const seen = (it) => raw || p.digests.has(it.h) || !!plainText(display(it));
      const secs = sections(v.items).map((s) => {
        const blocks = [];
        for (const b of blocksOf(s.items)) {
          const hm = !!(b.head && q && headingText(b.head).toLowerCase().includes(q));
          let lines = b.items.filter(seen);
          if (q && !hm) lines = lines.filter((it) => matches(it, p.q, p.digests.get(it.h)));
          if (!lines.length && !(b.head && raw && !q)) continue;
          blocks.push({ head: b.head, lines: raw ? lines : ordered(lines, p.digests) });
        }
        return { sec: s.sec, blocks, n: blocks.reduce((n, b) => n + b.lines.length, 0) };
      }).filter((s) => s.blocks.length);
      const rows = (b) => {
        let minorAt = -1;
        if (!raw) minorAt = b.lines.findIndex((it, i) => i > 0 && weightOf(p.digests.get(it.h)) === "minor" && weightOf(p.digests.get(b.lines[i - 1].h)) === "main");
        return (b.head ? subRow(b.head) : "") + b.lines.map((it, i) => (i === minorAt ? `<li class="pr-minor-sep" aria-hidden="true">Второстепенное</li>` : "") + lineRow(it, p)).join("");
      };
      body = secs.length ? `<div class="pr-list" id="pr-profile">${secs.map((s) => `<section class="pr-sec">
          <h2><span>${esc(s.sec)}</span><span class="pr-n">${s.n}</span></h2>
          <ul class="pr-items">${s.blocks.map(rows).join("")}</ul></section>`).join("")}</div>`
        : p.q ? `<div class="pr-empty" id="pr-nothing"><b>Ничего не нашлось по «${esc(p.q)}»</b><p>Попробуй другое слово.</p>
          <button class="pr-btn soft" type="button" data-act="clear-q">Сбросить поиск</button></div>`
          : `<div class="pr-empty" id="pr-nothing"><b>В виде «Понятно» показывать нечего</b><p>В профиле только команды и служебное. Переключи на «Как есть».</p></div>`;
    }
  }
  const tools = v.load === "ok" ? `<div class="pr-tools"><label class="pr-search"><span class="pr-sr">Поиск по профилю</span>${ic("search")}
      <input id="pr-q" type="search" placeholder="Поиск по профилю" value="${esc(p.q)}" autocomplete="off">
      ${p.q ? `<button class="pr-btn sm icon pr-clr" type="button" data-act="clear-q" aria-label="Очистить поиск">${ic("close")}</button>` : ""}</label></div>` : "";
  const base = ok && !p.q ? baseBlock(p) : "";   // a search looks through the profile only: the base steps aside
  return `${head(p)}<div class="pr-body">${v.load === "loading" ? "" : top(p)}${tools}${base}${body}</div>`;
}
