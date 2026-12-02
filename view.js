// Principles: the screen's markup from its props, no side effects. Texts are the writer's, as in the approved design 1a.
import { ICONS } from "./icons.js";
import { GROUPS, byDate, dateLabel, matches, plural } from "./model.js";

export const PEEK = 5;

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

// header: the title (on a wide screen the sidebar item says it), the agents' tabs, then the "by group / by date" tabs
function head(p) {
  return `<header class="pr-ph">
    <h1>Принципы</h1>
    <div class="pr-tabs-wrap"><div class="pr-tabs" role="tablist" aria-label="Агенты" id="pr-agent-tabs">
      ${p.agents.map((t) => `<button class="pr-tab" role="tab" type="button" data-act="tab" data-id="${esc(t.name)}" aria-selected="${t.name === p.agent}"
        ${t.edits ? `aria-describedby="pr-d-${esc(t.name)}"` : ""}>${esc(t.name)}${t.edits ? `<span class="pr-dot" id="pr-d-${esc(t.name)}" role="img" aria-label="${plural(t.edits, "правка", "правки", "правок")} не отправлены"></span>` : ""}</button>`).join("")}
    </div></div>
  </header>`;
}

function loadState(p) {
  const a = p.view, name = esc(p.agent);
  if (a.load === "loading") return `<div class="pr-list" aria-busy="true" id="pr-loading">${[1, 2, 3].map(() => `<div class="pr-sk-group"><div class="pr-skel" style="width:30%"></div>
    <div class="pr-skel"></div><div class="pr-skel" style="width:86%"></div><div class="pr-skel" style="width:72%"></div></div>`).join("")}<span class="pr-sr">Загружаю профиль ${name}</span></div>`;
  if (a.load === "error") return `<div class="pr-note alert" role="alert" id="pr-load-error">${ic("warning")}<div class="pr-tx"><b>Не загрузился профиль ${name}</b>
    <p>Хаб не ответил. Подожди минуту и нажми «Повторить», правки на месте.</p></div><div class="pr-acts"><button class="pr-btn soft" type="button" data-act="reload">Повторить</button></div></div>`;
  if (a.load === "empty" && !p.draft.added.length && !(p.sent && p.sent.added.length)) return `<div class="pr-empty" id="pr-empty"><b>В профиле ${name} пока нет принципов</b>
    <p>Добавь первый: он попадёт в профиль после «Применить».</p>
    <button class="pr-btn soft" type="button" data-act="add-open" data-group="craft">${ic("plus")}Добавить принцип</button></div>${p.adding ? addForm("craft", "Как делает работу", p) : ""}`;
  if (a.load === "pending") return pendingNote(p);
  return "";
}
const pendingNote = (p) => `<div class="pr-note busy" id="pr-pending">${ic("clock")}<div class="pr-tx"><b>Пересказ ${esc(p.agent)} ещё готовится</b>
    <p>hub-dev пересказывает профиль. Когда закончит, принципы появятся сами.</p></div></div>`;

function topNotes(p) {
  const out = [];
  if (p.view.load === "ok" && p.view.raw) out.push(pendingNote(p));
  if (p.view.stale) out.push(`<div class="pr-note busy" id="pr-stale">${ic("sync")}<div class="pr-tx"><b>Пересказ устарел, обновляется</b>
    <p>Раскрой принцип, там точный текст из профиля</p></div></div>`);
  const s = p.apply;
  const close = `<div class="pr-acts"><button class="pr-btn sm icon" type="button" data-act="dismiss" aria-label="Скрыть">${ic("close")}</button></div>`;
  if (s.phase === "sent") out.push(`<div class="pr-note busy" role="status" id="pr-sent">${ic("clock")}<div class="pr-tx"><b>Правки у hub-dev, ждём</b>
    <p>Обычно применяет за несколько минут. Помеченные строки ждут его.</p></div></div>`);
  if (s.phase === "applied") out.push(`<div class="pr-note ok" role="status" id="pr-applied">${ic("check")}<div class="pr-tx"><b>hub-dev применил ${plural(s.total, "правку", "правки", "правок")}</b>
    <p>Агент перейдёт на новый профиль со следующей задачи</p></div>${close}</div>`);
  if (s.phase === "partial") out.push(`<div class="pr-note busy" role="status" id="pr-partial">${ic("info")}<div class="pr-tx"><b>Применено ${s.done} из ${s.total}</b>
    ${s.skips.map((k) => `<p>Пропущено ${k.text ? `«${esc(k.text)}»` : "одно удаление"}: ${esc(k.why.replace(/\.\s*$/, ""))}.</p>`).join("")}</div>${close}</div>`);
  if (s.phase === "rejected") out.push(`<div class="pr-note alert" role="alert" id="pr-rejected">${ic("failed")}<div class="pr-tx"><b>hub-dev не применил правки</b>
    <p>${esc(s.reason.replace(/\.\s*$/, ""))}. Правки в черновике, отправь позже.</p></div><div class="pr-acts"><button class="pr-btn soft" type="button" data-act="retry">Отправить снова</button></div></div>`);
  if (s.phase === "conflict") out.push(`<div class="pr-note alert" role="alert" id="pr-conflict">${ic("warning")}<div class="pr-tx"><b>Профиль ${esc(p.agent)} изменился во время правки</b>
    <p>${s.gone && s.gone.length ? "Строки, которую ты убирал, в профиле уже нет, эту правку вычеркну. Остальные правки на месте." : "Твои правки на месте. Сверь их со свежим профилем."}</p></div>
    <div class="pr-acts"><button class="pr-btn soft" type="button" data-act="merge">Загрузить заново</button></div></div>`);
  return out.length ? `<div class="pr-notes" id="pr-notes">${out.join("")}</div>` : "";
}

function applyBar(p) {
  const d = p.draft, r = d.removed.length, ad = d.added.length, n = r + ad, s = p.apply;
  const sending = s.phase === "sending" || s.phase === "slow";
  if (!n && !sending) return "";
  const parts = [r ? `убрать ${r}` : "", ad ? `добавить ${ad}` : ""].filter(Boolean).join(", ");
  let msg = `<b>${plural(n, "правка", "правки", "правок")}</b><span>${parts}${p.restored ? ". Черновик с прошлого раза" : ""}</span>`;
  let cls = "";
  if (s.phase === "sending") msg = `<span class="pr-spin" aria-hidden="true"></span><b>Отправляю hub-dev</b>`;
  if (s.phase === "slow") msg = `<span class="pr-spin" aria-hidden="true"></span><b>Хаб отвечает долго</b><span>Правки сохранены в браузере и не пропадут</span>`;
  if (s.phase === "offline") { cls = "alert"; msg = `${ic("warning")}<b>Нет сети</b><span>Правки сохранены в браузере. Отправлю сам, когда сеть вернётся.</span>`; }
  if (s.phase === "error") { cls = "alert"; msg = `${ic("warning")}<b>Хаб не принял правки</b><span>Правки сохранены, нажми «Повторить»</span>`; }
  const again = s.phase === "offline" || s.phase === "error";
  return `<div class="pr-bar ${cls}" id="pr-apply-bar" role="status" aria-live="polite">
    <div class="pr-bar-msg">${msg}</div>
    <div class="pr-bar-acts">
      ${sending ? "" : `<button class="pr-btn" type="button" data-act="reset">Сбросить</button>`}
      <button class="pr-btn pri" type="button" id="pr-apply" data-act="${again ? "retry" : "apply"}" ${sending ? 'aria-busy="true" disabled' : ""}>${again ? "Повторить" : "Применить"}</button>
    </div></div>`;
}

const noHits = (p) => `<div class="pr-empty" id="pr-no-hits"><b>Ничего не нашлось по «${esc(p.q)}»</b>
  <p>Ищу в пересказе и в тексте профиля. Попробуй другое слово.</p><button class="pr-btn soft" type="button" data-act="clear-q">Сбросить поиск</button></div>`;

function itemRow(it, p, lead) {
  const removed = p.draft.removed.includes(it.id);
  const waiting = !!(p.sent && p.sent.removed.some((x) => x.h === it.id));
  const open = !!p.expanded[it.id];
  const id = esc(it.id);
  return `<li class="pr-it${removed || waiting ? " removed" : ""}${open ? " open" : ""}" id="pr-p-${id}">
    <div class="pr-it-row">
      <button class="pr-it-text" type="button" data-act="expand" data-id="${id}" aria-expanded="${open}" aria-controls="pr-orig-${id}">
        <span class="pr-pin">${it.pin ? `<span role="img" aria-label="Решение владельца">${ic("pin")}</span>` : ""}</span>${lead || ""}<span class="pr-tt">${hl(it.text, p.q)}</span></button>
      <span class="pr-it-side">
        ${waiting ? `<span class="pr-badge wait">ждёт hub-dev</span>`
          : removed ? `<button class="pr-btn sm" type="button" data-act="restore" data-id="${id}">${ic("undo")}Вернуть</button>`
          : `<button class="pr-btn sm icon rm" type="button" data-act="remove" data-id="${id}" aria-label="Убрать: ${esc(it.text)}" title="Убрать">${ic("trash")}</button>`}
      </span>
    </div>${open ? origin(it, p) : ""}</li>`;
}
const addedRow = (it, waiting, lead) => `<li class="pr-it" id="pr-p-${esc(it.id)}"><div class="pr-it-row">
  <span class="pr-it-text" style="cursor:default"><span class="pr-pin"></span>${lead || ""}<span class="pr-tt">${esc(it.text)}</span></span>
  <span class="pr-it-side">${waiting ? `<span class="pr-badge wait">ждёт hub-dev</span>`
    : `<span class="pr-badge new">новый</span><button class="pr-btn sm" type="button" data-act="undo-add" data-id="${esc(it.id)}">Отменить</button>`}</span></div></li>`;
const addedRows = (g, p, lead) => (p.sent ? p.sent.added.filter((x) => !g || x.group === g).map((x) => addedRow(x, true, lead)) : [])
  .concat(p.draft.added.filter((x) => !g || x.group === g).map((x) => addedRow(x, false, lead))).join("");
const addForm = (g, label, p) => `<div class="pr-add-form">
    <label class="pr-sr" for="pr-add-${esc(g)}">Новый принцип в группу «${esc(label)}»</label>
    <textarea id="pr-add-${esc(g)}" data-act="add-text" data-group="${esc(g)}" placeholder="Например: черновик показывать до правок райтера">${esc(p.adding.text)}</textarea>
    <div class="pr-row">${p.adding.err ? `<span class="pr-err" role="alert">${esc(p.adding.err)}</span>` : ""}
      <button class="pr-btn" type="button" data-act="add-cancel">Отмена</button><button class="pr-btn soft" type="button" data-act="add-save" data-group="${esc(g)}">Добавить</button></div></div>`;
const origin = (it, p) => `<div class="pr-orig" id="pr-orig-${esc(it.id)}"><div class="pr-orig-meta">${esc(it.section || "")}${it.pin ? ` · решение владельца${it.ts ? " " + esc(dateLabel(it.ts, p.now)) : ""}` : ""}</div>
  <div class="pr-orig-src">${esc(it.source || "")}</div></div>`;

// 1a: an accordion. A group is open on 5 lines, "Ещё N" shows the rest; a click on a line opens its original
function group(g, label, items, p) {
  const added = p.draft.added.filter((x) => x.group === g);
  const open = p.open[g] !== false;
  const showAll = p.q || p.more[g];
  const shown = showAll ? items : items.slice(0, PEEK);
  const rest = items.length - shown.length;
  const chg = p.draft.removed.filter((id) => items.some((i) => i.id === id)).length + added.length;
  const adding = p.adding && p.adding.group === g;
  const gid = esc(g).replace(/[^a-z0-9-]/gi, (c) => c.charCodeAt(0).toString(36));
  return `<section class="pr-grp" id="pr-g-${gid}">
    <h2><button class="pr-gh" type="button" data-act="group" data-group="${esc(g)}" aria-expanded="${open}" aria-controls="pr-gl-${gid}">
      ${ic("chevron-down")}<span>${esc(label)}</span>${open ? "" : `<span class="pr-n">${items.length}</span>`}${chg ? `<span class="pr-badge chg">${plural(chg, "правка", "правки", "правок")}</span>` : ""}</button></h2>
    ${open ? `<ul class="pr-items" id="pr-gl-${gid}">
      ${shown.map((it) => itemRow(it, p)).join("")}${addedRows(g, p)}
    </ul>
    ${adding ? "" : `<div class="pr-foot">${rest > 0 ? `<button class="pr-btn sm more" type="button" data-act="more" data-group="${esc(g)}">Ещё ${rest}</button>` : ""}
      ${p.q ? "" : `<button class="pr-btn sm add" type="button" data-act="add-open" data-group="${esc(g)}">${ic("plus")}Добавить принцип</button>`}</div>`}
    ${p.q || !adding ? "" : addForm(g, label, p)}` : ""}
  </section>`;
}

// by date: one flat list, newest first, each line with its date; lines without a date last
function dated(items, p) {
  const list = byDate(items);
  return `<ul class="pr-items pr-dated" id="pr-dated">${p.q ? "" : addedRows(null, p, `<span class="pr-date"></span>`)}${list.map((it) =>
    itemRow(it, p, `<span class="pr-date${it.ts ? "" : " none"}">${esc(dateLabel(it.ts, p.now))}</span>`)).join("")}</ul>`;
}

export function view(p) {
  const a = p.view;
  let body = loadState(p);
  if (!body) {
    const hits = a.items.filter((it) => matches(it, p.q));
    if (p.mode === "dates") body = hits.length || (!p.q && (p.draft.added.length || p.sent)) ? dated(hits, p) : noHits(p);
    else {
      const all = [...a.groups];   // an added line's group shows even when the profile has none yet (an empty profile)
      for (const x of p.draft.added.concat(p.sent ? p.sent.added : [])) if (!all.some((g) => g[0] === x.group)) all.push(GROUPS.find((g) => g[0] === x.group) || [x.group, x.group]);
      const groups = all.map(([g, label]) => [g, label, hits.filter((it) => it.group === g)])
        .filter(([g, , items]) => items.length || (!p.q && (p.draft.added.some((x) => x.group === g) || (p.sent && p.sent.added.some((x) => x.group === g)) || (p.adding && p.adding.group === g))));
      body = groups.length ? `<div class="pr-list" id="pr-groups">${groups.map(([g, l, items]) => group(g, l, items, p)).join("")}</div>` : noHits(p);
    }
  }
  const tools = a.load === "ok" ? `<div class="pr-tools" id="pr-tools"><label class="pr-search"><span class="pr-sr">Поиск по принципам</span>${ic("search")}
      <input id="pr-q" type="search" placeholder="Поиск по принципам" value="${esc(p.q)}" autocomplete="off">
      ${p.q ? `<button class="pr-btn sm icon pr-clr" type="button" data-act="clear-q" aria-label="Очистить поиск">${ic("close")}</button>` : ""}</label>
      <div class="pr-seg" role="tablist" aria-label="Порядок">
        <button class="pr-segb" role="tab" type="button" data-act="mode" data-id="groups" aria-selected="${p.mode !== "dates"}">По группам</button>
        <button class="pr-segb" role="tab" type="button" data-act="mode" data-id="dates" aria-selected="${p.mode === "dates"}">По датам</button>
      </div></div>` : "";
  return `${head(p)}<div class="pr-body">${topNotes(p)}${tools}${body}</div>${applyBar(p)}`;
}
