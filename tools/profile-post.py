#!/usr/bin/env python3
"""Posts the hub agents' profiles to the "principles" plugin channel, so the page can show the exact text of each item.

The page cannot read an agent's CLAUDE.md itself, so this script reads them and posts
`{"kind": "profile", "agent", "fp", "part", "parts", "items": [{"h", "sec", "pin", "src", "ts"}]}`:
  h    sha1 of the item's full text (a digest post names items by the same h);
  sec  the heading the item sits under, without "#" and the pin mark;
  pin  the item is pinned (the core never moves it out);
  src  the item's full text;
  ts   the date of the item: the last date written in it, else when the core first saw it (CLAUDE.ages.json), else null.
A profile longer than one post (20 000 characters) goes in parts; the page puts them together by fp.

It posts only profiles that changed since the last run (their fp is kept in <state>/principles/profile-fp.json, not in
the repo). --dry prints what it would post and posts nothing; --force posts all of them again.

Where things come from: the state folder is HUB_STATE_DIR, else the one the hub package knows; the agents are the
sessions with role "agent" in <state>/state.json, their profile is <state>/agents/<profile>/CLAUDE.md; the item split is
the core's own (core/profcap.py from the hub package, read by path, not copied). The package folder is HUB_CODE, else
the "code" folder next to the state, else the folder of the `hub` command on PATH.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time

CHANNEL = "principles"
POST_MAX = 20000          # characters per post in a plugin channel (core/reducer.py POST_MAX)
MARKS = os.path.join("principles", "profile-fp.json")


def code_dir(state):
    """The hub package folder (it has core/profcap.py)."""
    for d in (os.environ.get("HUB_CODE"), state and os.path.join(state, "code")):
        if d and os.path.isfile(os.path.join(d, "core", "profcap.py")):
            return d
    hub = shutil.which("hub")
    if hub:
        d = os.path.dirname(os.path.dirname(os.path.realpath(hub)))
        if os.path.isfile(os.path.join(d, "core", "profcap.py")):
            return d
    return None


def state_dir():
    if os.environ.get("HUB_STATE_DIR"):
        return os.environ["HUB_STATE_DIR"]
    for d in (os.path.join(os.environ.get("LOCALAPPDATA", ""), "hub-core"), os.path.expanduser("~/.hub-core")):
        if os.path.isfile(os.path.join(d, "state.json")):
            return d
    return None


def load_profcap(code):
    sys.path.insert(0, code)
    from core import profcap
    return profcap


def agents(state):
    """[(name, CLAUDE.md path)] of the hub's live agents, in the state's order."""
    with open(os.path.join(state, "state.json"), encoding="utf-8") as f:
        st = json.load(f)
    st = st.get("state", st)
    out = []
    for name, s in (st.get("sessions") or {}).items():
        if s.get("role") != "agent" or s.get("state") == "removed" or not s.get("profile"):
            continue
        path = os.path.join(state, "agents", str(s["profile"]), "CLAUDE.md")
        if os.path.isfile(path):
            out.append((name, path))
    return out


def section_name(heading):
    return heading.lstrip("#").replace("\U0001F4CC", "").strip()


def profile_items(profcap, path, now):
    """The items of one profile: [{h, sec, pin, src, ts}]; the core's preamble above the first "##" heading is skipped."""
    with open(path, encoding="utf-8") as f:
        text = f.read().replace("\r\n", "\n")
    try:
        with open(os.path.join(os.path.dirname(path), "CLAUDE.ages.json"), encoding="utf-8") as f:
            first = (json.load(f) or {}).get("first") or {}
    except (OSError, ValueError):
        first = {}
    text_date = getattr(profcap, "_text_date", None)
    out, sec = [], None
    for it in profcap.items(text):
        if it["heading"]:
            level = len(it["text"]) - len(it["text"].lstrip("#"))
            sec = section_name(it["text"].split("\n")[0]) if level >= 2 else None
            continue
        src = it["text"].strip()
        if sec is None or not src or src.startswith("<!--"):
            continue
        ts = text_date(src, now) if text_date else None
        if ts is None:
            ts = first.get(profcap.item_id(it["section"], it["text"]))
        out.append({"h": hashlib.sha1(src.encode("utf-8")).hexdigest(), "sec": sec, "pin": bool(it["pinned"]),
                    "src": src, "ts": int(ts) if ts else None})
    return text, out


def posts_of(agent, fp, items):
    """The posts of one profile: as few as fit in POST_MAX characters each; an item longer than a post is cut."""
    def body(part, parts, chunk):
        return json.dumps({"kind": "profile", "agent": agent, "fp": fp, "part": part, "parts": parts, "items": chunk},
                          ensure_ascii=False, separators=(",", ":"))
    room = POST_MAX - len(body(99, 99, [])) - 2
    chunks, cur, size = [], [], 0
    for it in items:
        one = len(json.dumps(it, ensure_ascii=False, separators=(",", ":"))) + 1
        if one > room:
            it = dict(it, src=it["src"][: max(0, len(it["src"]) - (one - room) - 16)] + " …")
            one = len(json.dumps(it, ensure_ascii=False, separators=(",", ":"))) + 1
        if cur and size + one > room:
            chunks.append(cur)
            cur, size = [], 0
        cur.append(it)
        size += one
    chunks.append(cur)
    return [body(i + 1, len(chunks), c) for i, c in enumerate(chunks)]


def hub_cmd(code):
    return [sys.executable, os.path.join(code, "bin", "hub")]


def main(argv=None):
    ap = argparse.ArgumentParser(description="Post the agents' profiles to the principles channel")
    ap.add_argument("--dry", action="store_true", help="print what would be posted, post nothing")
    ap.add_argument("--force", action="store_true", help="post every profile, changed or not")
    ap.add_argument("--agent", action="append", help="only this agent (may repeat)")
    a = ap.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    state = state_dir()
    code = code_dir(state)
    if not state or not code:
        print("no hub state or package: set HUB_STATE_DIR and HUB_CODE", file=sys.stderr)
        return 2
    profcap = load_profcap(code)
    marks_path = os.path.join(state, MARKS)
    try:
        with open(marks_path, encoding="utf-8") as f:
            marks = json.load(f)
    except (OSError, ValueError):
        marks = {}

    now, sent, failed = time.time(), [], []
    for name, path in agents(state):
        if a.agent and name not in a.agent:
            continue
        text, items = profile_items(profcap, path, now)
        fp = hashlib.sha1(text.encode("utf-8")).hexdigest()
        if not a.force and marks.get(name) == fp:
            continue
        posts = posts_of(name, fp, items)
        if a.dry:
            print(f"{name}: {len(items)} items, fp {fp[:12]}, {len(posts)} post(s), {sum(map(len, posts))} chars")
            for p in posts:
                print(p[:300] + (" …" if len(p) > 300 else ""))
            continue
        ok = True
        for p in posts:
            r = subprocess.run(hub_cmd(code) + ["post", CHANNEL, p], capture_output=True, text=True, encoding="utf-8")
            if r.returncode != 0:   # the hub command ends non-zero when the core rejects the post
                ok = False
                print(f"{name}: post failed: {(r.stdout + r.stderr).strip()[:300]}", file=sys.stderr)
                break
        if ok:
            marks[name] = fp
            sent.append(name)
        else:
            failed.append(name)
    if not a.dry:
        os.makedirs(os.path.dirname(marks_path), exist_ok=True)
        tmp = marks_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(marks, f, ensure_ascii=False, indent=1)
        os.replace(tmp, marks_path)
        print(f"posted: {', '.join(sent) or 'nothing changed'}" + (f"; failed: {', '.join(failed)}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
