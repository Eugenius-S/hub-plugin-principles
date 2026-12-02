# Principles

A hub plugin: the screen of an agent's principles. The owner reads a short retelling of each agent's profile (its
`CLAUDE.md`), by group or by date, opens any line to see the exact text, removes and adds lines, and sends the batch of
edits to hub-dev with one button. hub-dev edits the profile and answers in the plugin channel.

- The screen: `#/x/principles?agent=<name>`, tabs of all agents on top; the way in is the «Принципы» button in the header
  of an agent's session (slot `session.header`, sessions with role `agent` only).
- Two orders: «По группам» (an accordion, 5 lines per group, «Ещё N») and «По датам» (one list, newest first, lines
  without a date last, marked «без даты»). The choice is remembered in the browser.
- The draft is kept in IndexedDB line by line (`<agent>:<h>`): a reload, a closed tab or a lost network loses nothing.
  «Применить» sends one message to hub-dev (`hub.send`, `action: true`) with a `client_id`; a retry of the same draft
  reuses it, so the core takes the batch once. The page holds a hub restart (`data-hub-hold`) while a batch is on its way.
- No `run`, no skills, no network of its own: the page talks only to its own hub through the Plugin API.

## The channel `principles`

Every post is one JSON object. The page takes posts only from hub-dev, from the owner (a schedule job of the owner posts
as `owner`) and from sessions raised by hub-dev (its executors; a post once taken is remembered by its id, since an
executor leaves the snapshot when it is removed). Anything else in the channel is ignored.

**profile** — the exact lines of an agent's profile, posted by `tools/profile-post.py`:

```json
{"kind": "profile", "agent": "writer", "fp": "<fingerprint>", "part": 1, "parts": 1,
 "items": [{"h": "<sha1 of the line>", "sec": "<heading>", "pin": true, "src": "<the full line>", "ts": 1764000000}]}
```

A long profile comes in parts (`part` of `parts`, one `fp`); the page shows the latest complete one. `ts` is the line's
date (seconds) or `null`.

**digest** — hub-dev's retelling, one short line per profile line, named by the same `h`:

```json
{"kind": "digest", "agent": "writer", "fp": "<fp of the profile it retells>",
 "items": [{"h": "<h>", "group": "craft", "text": "Главное ставит в первую фразу", "sec": "<heading>", "pin": false}]}
```

Groups: `role`, `start`, `craft`, `style`, `tools`, `check`, `deliver`, `never`; another key gets its own group. When the
digest's `fp` differs from the profile's, the page says the retelling is stale and still shows the fresh original under
each line. With a profile and no digest yet, the page shows the profile's lines by section.

**applied** — hub-dev's answer to a batch:

```json
{"kind": "applied", "for": "<id of the message with the batch>", "agent": "writer",
 "done": ["<h or id>"], "skipped": [{"h": "<h or id>", "why": "<reason>"}],
 "reason": "<only when nothing was applied>", "gone": ["<h of a line no longer in the profile>"]}
```

`done` only: applied. `skipped`: applied in part, the page names what was skipped and why. `reason` with an empty
`done`: rejected, the batch goes back to the draft. `gone` with an empty `done`: the profile changed meanwhile, the batch
goes back to the draft and «Загрузить заново» drops the edits of lines that are gone.

## The batch hub-dev gets

A message to hub-dev: a first line `Принципы <agent>: правки профиля, убрать N, добавить M`, how to answer, and the batch
as JSON:

```json
{"kind": "principles-edit", "agent": "writer", "base": "<profile fp>",
 "removed": [{"h": "<h>", "sec": "<heading>", "src": "<the exact line>"}],
 "added": [{"id": "new-…", "group": "craft", "text": "<the new principle>"}]}
```

## tools/profile-post.py

Reads the agents' profiles and posts the changed ones to the channel (`hub post principles …`). The agents are the
sessions with role `agent` in the hub's state; the line split is the core's own (`core/profcap.py` from the hub
package, read by path). The fingerprints of what was posted are kept in `<state>/principles/profile-fp.json`.

```
python tools/profile-post.py --dry            # print what would be posted, post nothing
python tools/profile-post.py                  # post the profiles that changed
python tools/profile-post.py --agent writer --force
```

`HUB_STATE_DIR` and `HUB_CODE` point it at a hub other than the default one. Meant for a schedule job.

## Tests

```
node --test tests/model.test.mjs              # the data side, no browser
node tests/e2e/run.mjs [filter]               # the screen on a stand with a fake hub API
```

The e2e stand (`tests/e2e/stand.html`, `fake-hub.js`, `fixture.js`) serves this repo and the hub's static files on a
random port of 127.0.0.1 and never talks to a real hub. It needs Chrome and `playwright-core`
(`PW_CORE=<path to playwright-core>`), the hub package for the tokens (`HUB_CODE`, by default the installed one), and
`SHOTS=<folder>` for snapshots at 1440 and 390. `THEME=clean` runs the same stand under the hub's Clean theme (its
`palette.css` and `clean.css` from the package, `html.th-clean`); run the suite in both. It covers: viewing, search, removing, adding, undo, drafts of several
agents, applying (applied, partial, rejected, conflict), a reload and a new tab, a stale retelling, loading and load
errors, an empty profile, a retelling not ready yet, a double click, a slow answer, offline at send and mid-send, answer
500, a refusal, a tab closed mid-send, 150 lines, a long line without spaces, a 390 px phone, both orders, and who may
post in the channel.
