// Principles: the screen's markup from its props, no side effects. The profile is shown as it is, item by item under its
// sections, with 📌, the date and the source (the owner's mN/qN written in the line); a line agent-dev has retold shows the
// retelling with the line under it. The only actions are «Сказать агенту» (to the agent itself; a 📌 or eval line to
// agent-dev, its warning above the text; a 📌 line asks once more), «Пересказать изменённые» at its price, search and
// «Обновить».
import { ICONS } from "./icons.js";
import { dateLabel, display, isPinned, matches, plural, sections, sourcesOf, viaAgentDev, warnOf } from "./model.js";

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

function lineRow(it, p) {
  const key = `${p.agent}:${it.h}`, open = !!p.forms[key], d = p.digests.get(it.h), src = sourcesOf(it.src);
  return `<li class="pr-it${it.pin ? " pin" : ""}${d ? " told" : ""}" data-h="${esc(it.h)}">
    <div class="pr-it-row">
      <div class="pr-tt">${d ? `<span class="pr-told">${d.group ? `<b class="pr-grp">${esc(d.group)}</b>` : ""}${hl(d.text, p.q)}</span>` +
          `<span class="pr-orig">${hl(display(it), p.q)}</span>` : hl(display(it), p.q)}</div>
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
  const size = ok ? `${plural(v.items.length, "строка", "строки", "строк")} · ${kbText(v.kb)} КБ${v.cap ? ` из ${esc(v.cap)}` : ""}` : "";
  const orphans = !ok ? [] : Object.keys(p.forms).filter((k) => !p.forms[k].retell && k !== all && !v.items.some((x) => `${p.agent}:${x.h}` === k));
  const n = plural(p.changed, "строка", "строки", "строк");
  return `<div class="pr-top" id="pr-top">
    <div class="pr-top-row">
      ${ok ? `<span class="pr-sum" id="pr-sum">${size}</span>` : `<span class="pr-sum"></span>`}
      <button class="pr-btn" type="button" id="pr-reload" data-act="reload" ${p.reloading ? 'aria-busy="true" disabled' : ""}>${ic("sync")}Обновить</button>
      ${ok && p.changed ? `<button class="pr-btn soft" type="button" id="pr-retell" data-act="retell" title="Перескажет agent-dev: ${esc(p.cost.tokensLabel)}"
          ${rts.length && busy(rph) ? 'aria-busy="true" disabled' : ""}>Пересказать изменённые: ${n}, ${esc(p.cost.label)}</button>` : ""}
      ${ok ? `<button class="pr-btn pri" type="button" id="pr-fix-all" data-act="fix-open" data-key="${esc(all)}" ${p.forms[all] ? "disabled" : ""}>Сказать агенту</button>` : ""}
    </div>
    ${ok ? `<p class="pr-cap top">Экран только показывает профиль. Что скажешь агенту, получит он сам и внесёт по своим правилам; закреплённое (📌) и правила с эвалами правит agent-dev с перепрогоном эвала. ${p.changed
      ? `Пересказ по кнопке: только ${n} без пересказа, ${esc(p.cost.tokensLabel)}, ${esc(p.cost.label)}.` : v.items.length && v.items.every((x) => p.digests.has(x.h)) ? "Пересказ есть у всех строк." : ""}</p>` : ""}
    ${p.done[all] ? sentNote(p.done[all]) : ""}
    ${rph ? `<span class="pr-fix-st${rph === "offline" || rph === "error" ? " alert" : ""}" role="status">${STATUS[rph] ? STATUS[rph]() : ""}</span>` : ""}
    ${p.retellErr ? `<span class="pr-fix-st alert" role="alert" id="pr-retell-err">${ic("warning")}Хаб не принял просьбу о пересказе. Нажми кнопку ещё раз</span>` : ""}
    ${done && !rts.length ? `<span class="pr-retold" role="status">${ic("check")}Пересказ ${plural(done.n, "строки", "строк", "строк")} попросил у agent-dev, он появится здесь</span>` : ""}
    ${p.forms[all] ? fixForm(p, all, null) : ""}
    ${orphans.map((k) => `<div class="pr-orphan"><p class="pr-cap">Этой строки уже нет в профиле: «${esc(p.forms[k].src || "")}»</p>${fixForm(p, k, { h: k, src: p.forms[k].src || "", pin: !!p.forms[k].pin })}</div>`).join("")}
  </div>`;
}

export function view(p) {
  const v = p.view;
  let body = loadState(p);
  if (!body) {
    if (v.load === "empty") body = `<div class="pr-empty" id="pr-empty"><b>В профиле ${esc(p.agent)} пусто</b><p>Скажи агенту первое правило: он внесёт его сам.</p></div>`;
    else {
      const hits = v.items.filter((it) => matches(it, p.q, p.digests.get(it.h)));
      body = hits.length ? `<div class="pr-list" id="pr-profile">${sections(hits).map((s) => `<section class="pr-sec">
          <h2><span>${esc(s.sec)}</span><span class="pr-n">${s.items.length}</span></h2>
          <ul class="pr-items">${s.items.map((it) => lineRow(it, p)).join("")}</ul></section>`).join("")}</div>`
        : `<div class="pr-empty" id="pr-nothing"><b>Ничего не нашлось по «${esc(p.q)}»</b><p>Попробуй другое слово.</p>
          <button class="pr-btn soft" type="button" data-act="clear-q">Сбросить поиск</button></div>`;
    }
  }
  const tools = v.load === "ok" ? `<div class="pr-tools"><label class="pr-search"><span class="pr-sr">Поиск по профилю</span>${ic("search")}
      <input id="pr-q" type="search" placeholder="Поиск по профилю" value="${esc(p.q)}" autocomplete="off">
      ${p.q ? `<button class="pr-btn sm icon pr-clr" type="button" data-act="clear-q" aria-label="Очистить поиск">${ic("close")}</button>` : ""}</label></div>` : "";
  return `${head(p)}<div class="pr-body">${v.load === "loading" ? "" : top(p)}${tools}${body}</div>`;
}
