#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Sync the index files in video-notes with the catalogue in data/video-notes.json.

What this fixes (2026-11-30 audit)
----------------------------------
The main README and the four per-category READMEs were hand-maintained and
had drifted:

  * 按分類 claimed 19 / 5 / 6 / 69 while the catalogue held 37 / 8 / 6 / 159
  * 按主題 heading counts did not match the bullets underneath them (4 off)
  * the main 按日期 table carried 24 dead links:
      - the Eisman row used a ../ prefix that escapes the repo
      - the NTUFAI rows pointed at truncated filenames
      - the Hormozi row pointed at a file that had been renamed
  * the per-category READMEs were further behind (技術講座 claimed 27
    entries, reality was 159) with 33 more dead links, a "回到主 README"
    link that escaped the repo, and note links that were double-nested

Design
------
The catalogue is the single source of truth, so the counts and the links are
*computed* instead of hand-edited — that is what stops them drifting again.

What is NOT touched
-------------------
The hand-written parts stay hand-written:

  * 按日期 / 按講者 prose (the 講者 and 時長 columns, the one-line summaries)
  * 按主題 / 按講者 bullets — only their heading counts are corrected

For the 按日期 table, only the Artifacts cell of a row that contains a dead
link is rebuilt from the catalogue; every other row is left byte-identical.

Title choice is deterministic: the JSON title wins over a harvested README
title when both describe the same note, unless the harvested one is a richer
superset (the long curated Chinese summaries).

Usage:
  python3 scripts/sync_readme_indexes.py           # rewrite in place
  python3 scripts/sync_readme_indexes.py --check   # exit 1 if stale
"""
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
JSON_PATH = REPO / 'data' / 'video-notes.json'
MAIN_README = REPO / 'README.md'

CATEGORIES = ['人物訪談', '國際局勢', '財經分析', '技術講座']

ARTIFACT_LABELS = [
    ('transcript', '📝 逐字稿'),
    ('spoken_script', '🎙️ 口播稿'),
]


# ---------------------------------------------------------------- helpers

def sanitize(text):
    """Keep table cells and links from breaking the markdown row."""
    if text is None:
        return ''
    return str(text).replace('|', '｜').replace('\n', ' ').strip()


def core(text):
    """Compare titles by content only, ignoring punctuation and spacing."""
    return re.sub(r'[^0-9A-Za-z\u4e00-\u9fff]+', '', text or '')


def normalize_note_path(link, category=None):
    """Turn a link target into a repo-root-relative note path.

    Handles every shape that appears in the wild:
      技術講座/x.md        (category README, double-nested -> broken)
      ../技術講座/x.md     (category README, correct)
      x.md                (category README, same folder)
      技術講座/x.md        (main README, correct)
      ../技術講座/x.md     (main README, broken)
    """
    if not link:
        return None
    path = link.split('#')[0]
    if path.startswith('../'):
        path = path[3:]
    if category and '/' not in path:
        return f'{category}/{path}'
    if '/' not in path or not path.endswith('.md'):
        return None
    return path


def pick_title(json_title, harvested):
    """Deterministic title choice between the catalogue and a curated title."""
    jt = (json_title or '').strip()
    ht = (harvested or '').strip()
    if not ht:
        return jt
    if not jt:
        return ht
    jc, hc = core(jt), core(ht)
    if jc == hc:
        return jt          # same note, JSON has the tidier punctuation
    if jc and jc in hc:
        return ht          # curated version carries extra detail
    return jt


def duration_cell(video):
    disp = video.get('duration_display')
    secs = video.get('duration_seconds')
    if disp and secs:
        return f'{disp}（{secs}s）'
    if disp:
        return str(disp)
    if secs:
        return f'{secs}s'
    return '?'


def speaker_cell(video):
    name = (video.get('speaker') or '').strip()
    return sanitize(name) if name else '?'


def artifact_cell(video, prefix):
    """Build the artifacts cell from the catalogue.

    The catalogue only lists files that exist, and only lists m4a when it is
    git-tracked (extract_metadata.py enforces that), so every link produced
    here resolves.
    """
    parts = []
    note_path = video.get('note_path')
    if note_path:
        parts.append(f'[📄 note]({prefix}{note_path})')

    transcripts = video.get('transcripts') or {}
    for key, label in ARTIFACT_LABELS:
        path = transcripts.get(key)
        if path:
            parts.append(f'[{label}]({prefix}{path})')

    audio = video.get('audio') or {}
    for ext, label in (('opus', '🔊 opus'), ('m4a', '🔊 m4a'), ('mp3', '🔊 mp3')):
        path = audio.get(ext)
        if path:
            parts.append(f'[{label}]({prefix}{path})')

    return ' · '.join(parts)


def make_row(video, titles, prefix):
    note_path = video.get('note_path')
    if not note_path:
        return None
    title = sanitize(pick_title(video.get('title'), titles.get(note_path)))
    title = title.replace('【', '').replace('】', '').strip()
    return (
        f'| {video.get("date") or "?"} '
        f'| [{title}]({prefix}{note_path}) '
        f'| {speaker_cell(video)} '
        f'| {duration_cell(video)} '
        f'| {artifact_cell(video, prefix)} |'
    )


def table_rows(videos, titles, prefix):
    rows = []
    for video in videos:
        row = make_row(video, titles, prefix)
        if row:
            rows.append(row)
    return rows


# ------------------------------------------------------------ title harvest

def collect_curated_titles():
    """Harvest hand-written note titles from the main README.

    Only the main README is scanned on purpose. The per-category READMEs are
    generated by this script, so harvesting from them would feed the
    generator its own output and make the result non-idempotent.

    Returns {note_path -> title}; longest candidate wins.
    """
    titles = {}
    if not MAIN_README.exists():
        return titles

    def offer(note_path, title):
        if not note_path or not title:
            return
        key = normalize_note_path(note_path)
        if not key:
            return
        prev = titles.get(key)
        if prev is None or len(title) > len(prev):
            titles[key] = title

    for line in MAIN_README.read_text(encoding='utf-8').splitlines():
        if line.startswith('|'):
            cells = line.split('|')
            if len(cells) > 2:
                m = re.match(r'\s*\[([^\]]+)\]\(([^)]+\.md)\)', cells[2])
                if m:
                    offer(m.group(2), m.group(1))
            continue
        if line.startswith('- '):
            for m in re.finditer(r'\[([^\]]+)\]\(([^)]+\.md)\)', line):
                offer(m.group(2), m.group(1))
    return titles


# --------------------------------------------------------------- main README

def dead_links(line, base):
    """Return the link targets in a markdown line that do not resolve."""
    bad = []
    for m in re.finditer(r'\]\(([^)]+)\)', line):
        target = m.group(1)
        if target.startswith(('http://', 'https://', '#')):
            continue
        path = target.split('#')[0]
        if not (REPO / path).exists() and not (base / path).exists():
            bad.append(target)
    return bad


def repair_date_table(readme, by_note_path):
    """Rebuild the Artifacts cell of any 按日期 row that contains a dead link.

    Rows without dead links are left byte-identical, so the hand-written
    講者 / 時長 columns and the curated titles survive untouched.
    """
    lines = readme.split('\n')
    out = []
    repaired = 0
    for line in lines:
        if not line.startswith('|') or '](' not in line:
            out.append(line)
            continue
        bad = dead_links(line, REPO)
        if not bad:
            out.append(line)
            continue
        cells = line.split('|')
        note_path = None
        for cell in cells:
            m = re.search(r'\]\(([^)]+\.md)\)', cell)
            if m:
                note_path = normalize_note_path(m.group(1))
                break
        video = by_note_path.get(note_path)
        if not video or len(cells) < 5:
            out.append(line)
            continue
        cells[-2] = f' {artifact_cell(video, "")} '
        out.append('|'.join(cells))
        repaired += 1
    return '\n'.join(out), repaired


def complete_date_table(readme, videos, titles, by_note_path):
    """Add the catalogue entries that are missing from the 按日期 table.

    Existing rows keep their hand-written 講者 / 時長 cells and curated
    titles; only the missing entries are generated, and the whole table is
    then sorted by date descending because the section promises
    "按日期（最新優先）".
    """
    lines = readme.split('\n')

    header = None
    for i, line in enumerate(lines):
        if line.startswith('| 日期 | 標題 | 講者 | 時長 | Artifacts |'):
            header = i
            break
    if header is None:
        return readme, 0

    end = header + 1
    while end < len(lines) and lines[end].startswith('|'):
        end += 1

    block = lines[header:end]
    head = block[0]
    separator = '|------|------|------|------|-----------|'
    rows = []
    for line in block[1:]:
        if line.startswith('|---'):
            separator = line
            continue
        if line.startswith('|'):
            rows.append(line)

    present = set()
    for line in rows:
        cells = line.split('|')
        if len(cells) > 2:
            m = re.match(r'\s*\[([^\]]+)\]\(([^)]+\.md)\)', cells[2])
            if m:
                path = normalize_note_path(m.group(2))
                if path:
                    present.add(path)

    added = 0
    for video in videos:
        note_path = video.get('note_path')
        if not note_path or note_path in present:
            continue
        row = make_row(video, titles, '')
        if row:
            rows.append(row)
            added += 1

    # stable sort: equal dates keep their current relative order
    rows.sort(key=lambda line: line.split('|')[1].strip(), reverse=True)

    new_lines = lines[:header] + [head, separator] + rows + lines[end:]
    return '\n'.join(new_lines), added


CATEGORY_LINE_RE = re.compile(r'^(- .*?（)(\d+)( 支.*)$')
TOPIC_HEADER_RE = re.compile(r'^(### .*?)（(\d+) 支）$')


def fix_counts(readme, videos):
    """Correct the 按分類 block counts and the 按主題 heading counts."""
    counts = {}
    for v in videos:
        counts[v.get('category')] = counts.get(v.get('category'), 0) + 1

    lines = readme.split('\n')

    # --- 按分類 block ---
    for i, line in enumerate(lines):
        m = CATEGORY_LINE_RE.match(line)
        if not m:
            continue
        for name, n in counts.items():
            if name in line:
                lines[i] = f'{m.group(1)}{n}{m.group(3)}'
                break

    # --- 按主題 heading counts (count the bullets under each heading) ---
    in_topic = False
    current = None
    bullet_counts = {}
    for i, line in enumerate(lines):
        if 'id="by-topic"' in line or '## 🏷️ 按主題' in line:
            in_topic = True
            current = None
            continue
        if 'id="by-speaker"' in line or '## 👥 按講者' in line:
            in_topic = False
            current = None
            continue
        if not in_topic:
            continue
        if TOPIC_HEADER_RE.match(line):
            current = i
            bullet_counts[current] = 0
            continue
        if current is not None and line.startswith('- ') and '](' in line:
            bullet_counts[current] += 1

    for idx, n in bullet_counts.items():
        lines[idx] = TOPIC_HEADER_RE.sub(lambda mm: f'{mm.group(1)}（{n} 支）', lines[idx])

    return '\n'.join(lines)


# --------------------------------------------------------- per-category files

def build_category_readme(category, videos, titles):
    lines = [
        f'# {category} — Video Notes',
        '',
        f'> **{len(videos)} 支影片**',
        '> [← 回到主 README](../README.md)',
        '',
        '| 日期 | 標題 | 講者 | 時長 | Artifacts |',
        '|------|------|------|------|-----------|',
    ]
    lines += table_rows(videos, titles, '../')
    return '\n'.join(lines) + '\n'


# ------------------------------------------------------------------- driver

def main():
    check_only = '--check' in sys.argv
    data = json.loads(JSON_PATH.read_text(encoding='utf-8'))
    videos = data['videos']
    titles = collect_curated_titles()
    by_note_path = {v['note_path']: v for v in videos if v.get('note_path')}

    stale = []

    # ---- main README ----
    main_path = MAIN_README
    old_main = main_path.read_text(encoding='utf-8')
    new_main, repaired = repair_date_table(old_main, by_note_path)
    new_main, added = complete_date_table(new_main, videos, titles, by_note_path)
    new_main = fix_counts(new_main, videos)
    if new_main != old_main:
        stale.append('README.md')
    if check_only:
        print(f'{"STALE" if "README.md" in stale else "ok":5s} README.md')
    else:
        main_path.write_text(new_main, encoding='utf-8')
        print(f'✅ README.md 已同步（修復 {repaired} 列壞連結 + 補上 {added} 列缺漏 + 分類支數 + 主題支數）')

    # ---- per-category READMEs ----
    for category in CATEGORIES:
        cat_videos = sorted(
            (v for v in videos if v.get('category') == category),
            key=lambda v: (v.get('date') or '', v.get('id') or ''),
            reverse=True,
        )
        new_text = build_category_readme(category, cat_videos, titles)
        path = REPO / category / 'README.md'
        old_text = path.read_text(encoding='utf-8') if path.exists() else None
        if old_text != new_text:
            stale.append(f'{category}/README.md')
        if check_only:
            state = 'STALE' if category in stale else 'ok'
            print(f'{state:5s} {category}/README.md ({len(cat_videos)} 支影片)')
        else:
            path.write_text(new_text, encoding='utf-8')
            print(f'✅ {category}/README.md 已重新生成（{len(cat_videos)} 支影片）')

    if check_only and stale:
        print(f'\n❌ {len(stale)} 個檔案過期: {", ".join(stale)}')
        return 1
    if check_only:
        print('\n✅ 所有索引檔都是最新的')
    return 0


if __name__ == '__main__':
    sys.exit(main())
