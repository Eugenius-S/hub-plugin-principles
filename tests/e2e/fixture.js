// The stand's data: neutral agents and principles, posted to the channel the way hub-dev and tools/profile-post.py do.
// writer — a retelling over 150 lines; designer — a stale retelling; planner — only the profile (no retelling yet, shown
// by section); analyst — nothing posted (pending); editor — an empty profile.
const PHRASES = [
  ["role", "Пишет тексты интерфейса и короткие посты"], ["role", "Отвечает за тон и ясность каждой строки"],
  ["start", "Сначала читает бриф целиком и выписывает неясное"], ["start", "Задаёт один вопрос, если задача двусмысленна"],
  ["start", "Берёт задачу только с понятным адресатом текста"], ["craft", "Пишет черновик, потом сокращает вдвое"],
  ["craft", "Главное ставит в первую фразу"], ["craft", "Цифры и факты вместо оценок"], ["craft", "Одна мысль на абзац"],
  ["craft", "Проверяет текст вслух на ритм"], ["craft", "Держит заголовок до восьми слов"],
  ["style", "Без канцелярита и длинных тире"], ["style", "Обращается на ты, если продукт так говорит"],
  ["style", "Название продукта всегда с заглавной"], ["tools", "Черновики хранит в папке проекта, не в корне диска"],
  ["tools", "Ссылки проверяет по прямому адресу файла"], ["check", "Перед сдачей сверяет текст с каждой просьбой"],
  ["check", "Считает символы, если у площадки лимит"], ["deliver", "Сдаёт текст и одну строку, что поменялось"],
  ["deliver", "К тексту прикладывает полный путь к файлу"], ["never", "Не обещает сроки от имени владельца"],
  ["never", "Не пишет пароли и ключи в чаты"], ["never", "Не меняет то, о чём не просили"],
];
const SECTIONS = { role: "Профиль", start: "Как работаю", craft: "Как работаю", style: "Знания", tools: "Знания",
  check: "Как работаю", deliver: "Как работаю", never: "Уроки" };
const DAY = 86400, NOW = Math.floor(Date.UTC(2026, 11, 2, 9) / 1000);

const hex = (n, salt) => { let x = (n + 1) * 2654435761 + salt * 97; let s = ""; for (let i = 0; i < 5; i++) { x = (x * 1103515245 + 12345) >>> 0; s += x.toString(16).padStart(8, "0"); } return s; };

function lines(count, salt) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const [group, base] = PHRASES[i % PHRASES.length];
    const n = Math.floor(i / PHRASES.length);
    const text = n ? `${base} (вариант ${n + 1})` : base;
    const pin = i % 7 === 2;
    const ts = i % 5 === 4 ? null : NOW - ((i * 37) % 90) * DAY - i * 600;
    const src = `- ${pin ? "📌 " : ""}${text}. Так договорились после разбора задачи №${100 + i}${pin ? " (решение владельца 0" + (1 + (i % 9)) + ".11)" : ""}.`;
    out.push({ h: hex(i, salt), group, text, sec: SECTIONS[group], pin, src, ts });
  }
  return out;
}

export function fixture() {
  const writer = lines(150, 1);
  writer[3].src += " Подробности: https://example.com/a/very/long/address/without/any/spaces/that/must/wrap/inside/the/line/and/not/push/the/buttons/away";
  writer[3].text = "Ссылка https://example.com/a/very/long/address/without/any/spaces/that/must/wrap/inside/the/line";
  const designer = lines(12, 2), planner = lines(9, 3), hubdev = lines(18, 4);
  const profile = (agent, fp, items) => ({ kind: "profile", agent, fp, part: 1, parts: 1,
    items: items.map((x) => ({ h: x.h, sec: x.sec, pin: x.pin, src: x.src, ts: x.ts })) });
  const digest = (agent, fp, items) => ({ kind: "digest", agent, fp,
    items: items.map((x) => ({ h: x.h, sec: x.sec, pin: x.pin, text: x.text, group: x.group })) });
  // writer's profile comes in two parts, as the script splits a long one
  const wp = profile("writer", "fp-writer-1", writer);
  const half = Math.ceil(wp.items.length / 2);
  const posts = [
    ["owner", { ...wp, part: 1, parts: 2, items: wp.items.slice(0, half) }],   // a schedule job of the owner posts as "owner"
    ["owner", { ...wp, part: 2, parts: 2, items: wp.items.slice(half) }],
    ["hub-dev", digest("writer", "fp-writer-1", writer)],
    ["hub-dev", digest("designer", "fp-designer-1", designer)],
    ["owner", profile("designer", "fp-designer-2", designer)],                  // the profile changed after the retelling
    ["owner", profile("planner", "fp-planner-1", planner)],
    ["owner", profile("editor", "fp-editor-1", [])],
    ["hd-exec", digest("hub-dev", "fp-hubdev-1", hubdev)],                       // an executor of hub-dev
    ["owner", profile("hub-dev", "fp-hubdev-1", hubdev)],
    ["stranger", digest("writer", "fp-writer-1", writer.map((x) => ({ ...x, text: "ПОДМЕНА " + x.text })))],   // must be ignored
  ];
  return {
    now: NOW * 1000,
    posts: posts.map(([by, v], i) => ({ id: "p" + (101 + i), by, text: JSON.stringify(v), reply_to: null, ts: NOW - 3600 + i })),
    sessions: [
      { name: "hub-dev", role: "agent", state: "idle" }, { name: "writer", role: "agent", state: "idle" },
      { name: "designer", role: "agent", state: "busy" }, { name: "planner", role: "agent", state: "idle" },
      { name: "analyst", role: "agent", state: "idle" }, { name: "editor", role: "agent", state: "asleep" },
      { name: "hd-exec", role: "executor", state: "idle", raised_by: "hub-dev" },
      { name: "stranger", role: "worker", state: "idle" }, { name: "gone-agent", role: "agent", state: "removed" },
    ],
    writer, designer, planner, hubdev,
  };
}
