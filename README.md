# Principles

A hub plugin: the screen of an agent's principles. The owner reads the agent's profile (its `CLAUDE.md`) item by item,
as it is, and tells the agent a correction. The screen never edits a file: a correction goes to the agent itself, which
changes its profile by its own rules; only a pinned (📌) line or a line an eval set goes to agent-dev, which changes it
with a rerun of the eval.

- The screen: `#/x/principles?agent=<name>`, tabs of all agents on top; the way in is the «Принципы» button in the header
  of an agent's session (slot `session.header`, sessions with role `agent` only). Off the screen the plugin does nothing
  else: no requests, no IndexedDB.
- The profile is read only when the screen opens, on switching to an agent and on «Обновить». No polling.
- Each item shows as it is in the profile, by section: 📌 when it is pinned (in the line or by its section heading), its
  date, and its source, the owner's message or card numbers (`m…`, `q…`) written in the line. Nothing else is shown
  from the text: no eval or test labels on lines.
- No undo, no duplicate removal, no «apply»: a contradiction or a duplicate is one more word to the agent.
- No `run`, no skills, no network of its own: the page talks only to its own hub through the Plugin API.

## «Сказать агенту»

On a line and for the whole profile. The message is the owner's word (`hub.send`, `action: true`); it never goes to
hub-dev. Who gets it depends on the line:

- A plain line and the whole profile: the agent itself. The warning above the field: «Поправку получит сам агент и внесёт
  по своим правилам.»

  ```
  Поправка владельца к твоему профилю: <the owner's text>; строка: <the item as it is>. Внеси по своим правилам
  ```

  Without a line there is no «; строка: …».
- A pinned line (📌 in the line or in its section heading) or a line an eval set (its text has «eval» or «эвал», any
  case): agent-dev. The warning above the field says why, for example «Правило закреплено (📌): правка через agent-dev с
  перепрогоном эвала.» or «Правило ставилось эвалом: …»; the message carries the same mark:

  ```
  Поправка владельца к профилю <agent>: <the owner's text>; строка: <the item>. Правило закреплено (📌): внеси с перепрогоном эвала по правилам агента
  ```

On a 📌 line the first press of «Отправить» shows «Строка закреплена (📌): agent-dev поменяет её только с перепрогоном.
Точно отправить?» and turns the button into «Точно отправить»; the second press sends. A press within 600 ms of the first
is ignored, so a double click never confirms. The confirmation is not kept: after a reload it is asked again. An eval line
without 📌 sends with one press.

The text is kept in IndexedDB (`hub-principles-v2`) per form (`<agent>:<h>`, `<agent>:all`) from the first key until the
core gives the message an id: a reload, a closed tab or a lost network loses nothing. A retry reuses the same
`client_id`, so the core takes the message once; a double click sends once. The page holds a hub restart
(`data-hub-hold`) while a message is on its way.

## The retelling

Without the button, lines show as they are. «Пересказать изменённые: N строк, ≈$X» asks agent-dev to retell only the
lines that have no retelling for their exact text (`h`) and were not asked within the last 12 hours. The lines go in
messages of at most 18 000 characters (the core takes 20 000), each line as `h <h>: <the line>`. The button marks the
lines as asked at once, so a double click asks once; if the core refuses, the marks are dropped and the button comes back.

The price on the button is an estimate for agent-dev on Opus: the lines at ≈256 tokens per KB, plus ≈30 000 tokens of
agent-dev's own context per message, the answer at about half the lines; $4 per 1M tokens in, $20 per 1M out.

agent-dev answers in the plugin channel `principles`, one JSON object per post (up to 20 000 characters, more lines in
more posts):

```json
{"kind": "digest", "agent": "writer", "items": [{"h": "<h of the line>", "group": "<topic, 1-3 words>", "text": "<the line in one plain sentence>"}]}
```

The page believes only posts by agent-dev and by sessions raised by agent-dev (`raised_by`); anything else in the
channel is ignored. It reads the channel only while the screen is shown and only when the snapshot says it has a newer
post (`feeds.principles`). The retellings are kept in IndexedDB by `h`: a line whose text changes gets a new `h` and
counts as changed again. A retold line shows the retelling with its group, the original under it; search finds both.

## The core's API

`GET /api/profile?agent=<name>` (the core's `core/profcap.py`):

- 200 `{agent, kb, cap, items: [{h, sec, pin, src, ts}]}`. `src` is the whole item with its continuation lines,
  `h = sha1(src.strip())`, `pin` may come from a 📌 section heading, `ts` (seconds) only from `CLAUDE.ages.json` or
  `null`. An agent without a profile file: 200 `{kb: 0, cap: null, items: []}`, the screen says the profile is empty.
- 404 `{error, agent}`: no such agent.
- A 404 without `agent` (an older core): the screen says the hub needs `/api/profile` and offers «Повторить».

## Tests

```
node --test tests/model.test.mjs              # the data side, no browser
node tests/e2e/run.mjs [filter]               # the screen on a stand with a fake hub API
```

The e2e stand (`tests/e2e/stand.html`, `fake-hub.js`, `fixture.js`) serves this repo and the hub's static files on a
random port of 127.0.0.1 and never talks to a real hub. The fixture builds the profiles in the core's shape (pure-JS
sha1, pinned sections, items of two lines, an agent without a file, an unknown one). It needs `playwright-core` with its
own Chromium (`PW_CORE=<path to playwright-core>`), the hub package for the tokens (`HUB_CODE`, by default the
installed one), and `SHOTS=<folder>` for snapshots at 1440 and 390. `THEME=clean` runs the same stand under the hub's
Clean theme; run the suite in both. It covers: viewing (sections, 📌, dates, sources, items of two lines), a missing
agent, an old hub, load errors and a slow or silent hub, «Сказать агенту» on a line and for the whole profile (to the
agent itself, no agent-dev in its texts), a 📌 line and an eval line (to agent-dev, their warning), the two presses on 📌
and a double click there, the retelling (the price, batches by `h`, trusted and untrusted posts, a reload,
a refusal), a reload mid-typing and a new tab, a double click, a slow answer, offline at send and mid-send, answer 500, a
refusal, a tab closed mid-send, one `/api/profile` per opening over 60 s, nothing off the screen, search, an empty
profile, a long line without spaces, a 390 px phone, and the header button.
