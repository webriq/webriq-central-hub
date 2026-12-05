#!/usr/bin/env python3
"""Parse TASKS.md into tasks.json for the Hub Task Status page (claude.ai artifact).

Usage: python3 -I .claude/tools/tasks-status-parse.py TASKS.md out.json

Row fields: key, id, status, title, details, priority, type, date, doc.
- status = the `## Section` the row sits in (Planned, In progress, Testing, Approved, Completed, Cancelled).
- Table rows: `| ID | Title | Priority | Type | Doc | Date |`, split from the END because titles may contain `|`.
- List rows (Completed): `- [ID] text ... Doc: path (YYYY-MM-DD)`.
- Duplicate ids get key = id-2, id-3, ...
"""
import json
import re
import sys

SECTIONS = {
    "planned": "Planned",
    "in progress": "In progress",
    "testing": "Testing",
    "approved": "Approved",
    "completed": "Completed",
    "cancelled": "Cancelled",
}
PRIORITIES = ("CRITICAL", "HIGH", "MEDIUM", "NORMAL", "LOW")
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
DOC_RE = re.compile(r"(_?docs/[\w./-]+\.md)")


def short_title(text, limit=140):
    text = text.strip()
    for sep in (" — ", " - ", ": "):
        i = text.find(sep)
        if 0 < i <= limit:
            return text[:i].strip()
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def norm_priority(p):
    up = (p or "").upper()
    for name in PRIORITIES:
        if name in up:
            return name
    return ""


def parse(path):
    rows, status = [], None
    for line in open(path, encoding="utf-8"):
        line = line.rstrip("\n")
        m = re.match(r"^##\s+(.+?)\s*$", line)
        if m:
            status = SECTIONS.get(m.group(1).strip().lower())
            continue
        if not status:
            continue
        if line.startswith("|") and not line.startswith("|--") and not line.startswith("| ID "):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) < 6 or not re.match(r"^\d", cells[0]):
                continue
            tid, date, doc, typ, pri = cells[0], cells[-1], cells[-2], cells[-3], cells[-4]
            title = " | ".join(cells[1:-4]).strip()
            dm = DOC_RE.search(doc)
            dd = DATE_RE.search(date)
            rows.append({
                "id": tid, "status": status, "title": short_title(title), "details": title,
                "priority": norm_priority(pri), "type": typ,
                "date": dd.group(0) if dd else "", "doc": dm.group(1) if dm else "",
            })
            continue
        m = re.match(r"^-\s+\[(\d[\w.-]*)\]\s+(.*)$", line)
        if m:
            tid, text = m.group(1), m.group(2).strip()
            dm = DOC_RE.search(text)
            dates = DATE_RE.findall(text)
            body = re.split(r"\s+Doc:\s", text)[0].strip()
            rows.append({
                "id": tid, "status": status, "title": short_title(body), "details": body,
                "priority": norm_priority(""), "type": "",
                "date": dates[-1] if dates else "", "doc": dm.group(1) if dm else "",
            })
    seen = {}
    for r in rows:
        n = seen.get(r["id"], 0) + 1
        seen[r["id"]] = n
        r["key"] = r["id"] if n == 1 else f"{r['id']}-{n}"
    return rows


if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]
    rows = parse(src)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False)
    counts = {}
    for r in rows:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    print(len(rows), "rows", counts)
