#!/usr/bin/env python3
"""
video-notes metadata extractor

從 .md frontmatter + 檔名 + 資料夾 + audio/ 自動抽出影片 metadata
輸出到 data/video-notes.json

未來新增影片 SOP：
1. 跑 SOP 自動產生 .md / 口播稿 / 音檔
2. commit + push
3. 跑 python3 scripts/extract_metadata.py
4. git add data/video-notes.json && commit -m "更新 metadata"
5. 重新部署（GitHub Pages 自動從 docs/ build）

Author: Ryo 🐱
Created: 2026-06-28
"""
import json
import re
import subprocess
import sys
from pathlib import Path
from datetime import datetime

REPO_ROOT = Path(__file__).resolve().parent.parent
CATEGORIES = ['人物訪談', '國際局勢', '財經分析', '技術講座']
AUDIO_DIR = REPO_ROOT / 'audio'
TRANSCRIPTS_DIR = REPO_ROOT / 'transcripts'
README_PATH = REPO_ROOT / 'README.md'
OUTPUT_PATH = REPO_ROOT / 'data' / 'video-notes.json'

# 講者 slug → 展開後的顯示名稱（針對無 frontmatter「講者」欄位的影片）
# 2026-07-06 整理：把 "MattPocock" 展開成 "Matt Pocock"，避免 filter dropdown 出現
# slug 形式（"AndrewNg"、"MarieHaynes" 等）的選項，跟 frontmatter 寫的展開形式重複
SPEAKER_NAME_OVERRIDES = {
    'MattPocock': 'Matt Pocock',
    'DrDarrenCandow': 'Dr. Darren Candow',
    'AndrewNg': 'Andrew Ng',
    'MarieHaynes': 'Marie Haynes',
    'MartinFowler': 'Martin Fowler',
    'YannLeCun': 'Yann LeCun',
    'RyanLopopolo': 'Ryan Lopopolo',
    'PiotrIndyk': 'Piotr Indyk',
    'JelaniNelson': 'Jelani Nelson',
    'TaraAgyemang': 'Tara Agyemang',
    '朱學恆': '朱學恆',
}


def parse_speaker_field(speaker_full: str, speaker_slug: str) -> tuple[str, str | None]:
    """解析講者欄位 → (clean_name, description)

    2026-07-06 新增：把 'name（description）' / 'name，description' 拆成 name + description，
    避免同一個講者因為描述文字不同而出現在 filter dropdown 好幾次
    （例：林軒田原來有 3 個變體 → 合併為 1 個「林軒田」）。

    處理順序：
    1. 多位講者（含 ' × ' 或 '／'）→ 保持原樣（拆 multi-speaker 太複雜）
    2. 'name（desc）' / 'name(desc)' → 用 regex 切
    3. 'name，desc' 或 'name, desc' → rest 含中文才視為描述
    4. 無 frontmatter 時用 SPEAKER_NAME_OVERRIDES 或 CamelCase split

    Examples:
        ('Matt Pocock（TypeScript 教育者...）', 'MattPocock') → ('Matt Pocock', 'TypeScript 教育者...')
        ('Matt Pocock，知名 TypeScript 教育者...', 'Matt') → ('Matt Pocock', '知名 TypeScript 教育者...')
        ('陳文茜（TVBS 文茜的世界周報主持人）', 'TVBS') → ('陳文茜', 'TVBS 文茜的世界周報主持人')
        ('', 'MattPocock') → ('Matt Pocock', None)
        ('Percy Liang, Tatsu Hashimoto', 'CS336') → ('Percy Liang, Tatsu Hashimoto', None)  # 英文逗號兩位講者，不切
    """
    if not speaker_full:
        if speaker_slug in SPEAKER_NAME_OVERRIDES:
            return (SPEAKER_NAME_OVERRIDES[speaker_slug], None)
        # CamelCase split: MattPocock → Matt Pocock
        name = re.sub(r'([a-z])([A-Z])', r'\1 \2', speaker_slug)
        return (name, None)

    text = speaker_full.strip()

    # 1. 多位講者：任何形式的 '×' 都視為 multi-speaker（保持原樣）
    # 例：'Dr. X（desc）× Steven Y（desc）'、'Nick A（desc） × Daniel B（desc）'
    if '×' in text:
        return (text, None)
    # 也處理 '／'（Pooja Trivedi ／Craig 形式）
    if '／' in text:
        return (text, None)

    # 2. 嘗試在中/全形括號處切 'name（description）'
    m = re.match(r'^(.+?)\s*([（(])(.+?)([)）])\s*$', text)
    if m:
        name = m.group(1).strip()
        description = m.group(3).strip()
        # sanity check: name 不應太長（< 30 字元），description 至少 2 字元
        if 0 < len(name) <= 30 and len(description) >= 2:
            return (name, description)

    # 3. 嘗試「，」或 ', ' 切（必須 rest 含中文 → 視為描述）
    # 排除條件（multi-speaker）：rest 含 '；' / '×' / '（' → 表示還有另一位講者，不要切
    # 不排除 '，'（Anne Applebaum 描述本身含多個「，」逗號，應讓它能切）
    for sep_char, sep_len in [('，', 1), (', ', 2)]:
        idx = text.find(sep_char)
        if 0 < idx <= 30:
            name = text[:idx].strip()
            rest = text[idx + sep_len:].strip()
            if (len(name) >= 2 and len(rest) >= 5
                    and re.search(r'[\u4e00-\u9fff]', rest)
                    and not re.search(r'[；×(（]', rest)):
                return (name, rest)

    # 4. 整個當 name（單一講者、沒有 description）
    return (text, None)


def parse_filename(stem: str) -> dict:
    """從檔名 <date>_<speaker>_<title> 抽出 metadata"""
    parts = stem.split('_', 2)  # 只切前兩個底線，剩餘當 title
    if len(parts) < 3:
        return None
    date_str, speaker, title = parts
    if not re.match(r'^\d{8}$', date_str):
        return None
    date_iso = f"{date_str[:4]}-{date_str[4:6]}-{date_str[6:8]}"
    # 抽 Lecture 編號（課程系列用：CS224 / Harvard / MIT 等 _LectureN_ pattern）
    # 例如：AdvancedAlgorithmsCS224_Lecture12 → 12
    lec_match = re.search(r'Lecture(\d+)', title)
    lec_num = int(lec_match.group(1)) if lec_match else None

    # 抽 Part 編號（Stanford CS329A 等 _PartN_ pattern，2026-08-05 加）
    # 例如：20260803_StanfordCS329A_Part4LearningFromFeedbackWithToolsCode → 4
    # 課程排序順序：依 Part 編號 1, 2, 3, ...（Part 1 課程介紹 → Part 9 未來方向）
    if lec_num is None:
        part_match = re.search(r'Part(\d+)', title)
        if part_match:
            lec_num = int(part_match.group(1))

    # 抽 NTU FAI 編號（2026-07-06 加）：FAI 0 → 0, FAI 1.1 → 11, FAI 6.3 → 63
    # 例如：20260429_NTUFAI_FAI1.1_監督式機器學習之線性模型 → 11
    # 課程排序順序：FAI 0 (0), FAI 1.1-1.6 (11-16), FAI 2.1-2.4 (21-24), FAI 3.1-3.5 (31-35),
    #              FAI 4.1-4.8 (41-48), FAI 5.1-5.4 (51-54), FAI 6.1-6.3 (61-63),
    #              Sharing (700, course 收尾), Final Project (800, 學生 showcase)
    if lec_num is None:
        fai_match = re.search(r'FAI(\d+)(?:\.(\d+))?', title)
        if fai_match:
            major = int(fai_match.group(1))
            minor = int(fai_match.group(2) or 0)
            lec_num = major * 10 + minor
        elif 'Sharing' in title:
            lec_num = 700
        elif 'FinalProject' in title:
            lec_num = 800

    return {'date': date_iso, 'speaker_slug': speaker, 'title_slug': title, 'lec_num': lec_num}


# 原始來源影片（中文改編片的原片）的 frontmatter label（2026-11-30 新增）
# 別名：EO 原片 / 原片影片 / 原始影片
_ORIGINAL_VIDEO_URL_LABELS = ['EO 原片', '原片影片', '原始影片']

# 原始來源影片行的偵測 regex（2026-11-30 新增）
# 用途：掃 video_url 之前先把這些行排除，確保原片連結不會搶走 canonical 影片連結。
# 要求 label 後面一定要有分隔符（：/:/|｜），避免誤砍正文（例如「原始影片是英文版」）。
_ORIGINAL_VIDEO_LINE_RE = re.compile(r'^(?:>\s*)?(?:[-*]\s*)?(?:\*\*)?(?:EO 原片|原片影片|原始影片)(?:\*\*)?\s*[：:|｜]')


def strip_original_video_lines(content: str) -> str:
    """把 `原始來源影片` 相關的 frontmatter 行移除（2026-11-30 新增）

    只餵給 video_url 的 label 掃描用，確保 '影片連結' 的優先權不受影響。
    """
    return '\n'.join(
        line for line in content.split('\n')
        if not _ORIGINAL_VIDEO_LINE_RE.match(line.strip())
    )


def extract_labeled_url(content: str, labels: list[str]) -> str | None:
    """依 label 優先序從 markdown 內容抽出第一個符合的 URL

    2026-11-30 新增（給 `原始來源影片` 標籤用，規則跟原本 video_url 的 label 掃描一致）：
    - label 由上到下依序試，第一個「有抽到 URL」的 label 勝出
    - 每個 label 試多種 format（SEP 在 ** 內 / SEP 在 ** 外 / 整段 bold / 裸文字）
    - 值優先取 markdown link [text](url) 的 url，fallback 取第一個 raw URL
    - 找不到回傳 None
    """
    url_from_md_link = re.compile(r'\[([^\]]+)\]\((https?://[^\s\)]+)\)')
    url_raw = re.compile(r'(https?://[^\s\)]+)')
    for label in labels:
        for pattern in [
            # 寬鬆匹配各種位置
            rf'(?:>|[> ]?)[ ]?\*\*{re.escape(label)}[：:|｜\*]*\*\*[ ]?([^\n*]+?)(?:\*\*|$)',
            rf'(?:>|[> ]?)[ ]?\*\*{re.escape(label)}\*\*[：:|｜][ ]?([^\n*]+?)(?:\*\*|$)',
            rf'(?:>|[> ]?)[ ]?\*\*{re.escape(label)}\*\*[ ]?([^\n*]+?)(?:\*\*|$)',
            # **label[SEP]URL** （URL 也在 bold 內）
            rf'\*\*{re.escape(label)}[：:|｜]([^\n*]+?)\*\*',
            # 裸文字 label（沒用 **）後接 SEP 跟 URL：'> 影片連結：URL' 或 '- 影片網址：URL'
            rf'(?:>|^|\n)\s*[-*]?\s*{re.escape(label)}\s*[：:|｜]\s*(https?://\S+)',
        ]:
            m = re.search(pattern, content, re.MULTILINE)
            if not m:
                continue
            text = m.group(1).strip().rstrip('*').strip()
            # 優先抽 markdown link [text](url)
            link_m = url_from_md_link.search(text)
            if link_m:
                return link_m.group(2).rstrip(')')
            # fallback：抽第一個 raw URL
            url_m = url_raw.search(text)
            if url_m:
                return url_m.group(1).rstrip('*)')
    return None


def parse_md_frontmatter(content: str) -> dict:
    """從 .md 內容抽出 metadata blockquote (兩種格式都支援)

    格式 A（舊版）: > **講者**：xxx     (全形冒號 U+FF1A)
    格式 B（新版）: **講者｜xxx**     (FULLWIDTH VERTICAL BAR U+FF5C)
    格式 C（混合）: **講者｜xxx**     (半形冒號 U+003A，罕見)
    + `**key** ：value` ( ** 後有空格)

    分隔符統一支援三種: [｜：:], 並允許 ** 後有空格
    """
    md = {}

    # 分隔符統一三種: 全形垂直線｜、全形冒號：、半形冒號:
    SEP = '[｜：:]'

    # 影片連結（支援多種格式與 label）
    # Markdown 重要特性：`**影片連結：** https://youtu.be/...` → 整個 `**影片連結：**` 是 bold
    # 不是我們以為的 `**影片連結**` + SEP，所以 label regex 要允許 SEP 在 ** 內。
    #
    # 支援格式：
    # - `> **影片連結：** https://youtu.be/...`（標準，SEP 在 ** 內）
    # - `> **影片**: [title](url)` markdown link 格式（SEP 在 ** 外）
    # - `**來源**: https://youtu.be/...`（Podcast/TBBS 格式，SEP 在 ** 外）
    # - `**來源網址｜https://...**`（Apple Developer 格式，SEP 在 ** 內）
    # - `**文章來源**：[title](url)` 雖然不是影片但可以連出去
    #
    # 策略：長 label 先試，每個 label 試多個 pattern
    _VIDEO_URL_LABELS = ['影片連結', '連結', '影片來源', '文章來源', '來源網址', '影片 URL', '影片網址', 'YouTube', '來源', '影片']
    _URL_FROM_MD_LINK = re.compile(r'\[([^\]]+)\]\((https?://[^\s\)]+)\)')
    _URL_RAW = re.compile(r'(https?://[^\s\)]+)')
    # 2026-11-30：掃 video_url 之前先把 `EO 原片` 相關的行排除，
    # 確保 EO 原片絕對不會搶走 canonical 影片連結（'影片連結' 優先權不變）
    _video_scan_content = strip_original_video_lines(content)
    for _label in _VIDEO_URL_LABELS:
        # SEP 在 ** 內（label 與 SEP 一起 bold）→ `**label[SEP]**` 後接 url
        # SEP 在 ** 外（label 單獨 bold）→ `**label**` + SEP + url
        # **label[SEP]URL** （SEP + url 一起 bold，例如 Apple Developer 格式）
        for _pattern in [
            # 寬鬆匹配各種位置
            rf'(?:>|[> ]?)[ ]?\*\*{re.escape(_label)}[：:|｜\*]*\*\*[ ]?([^\n*]+?)(?:\*\*|$)',
            rf'(?:>|[> ]?)[ ]?\*\*{re.escape(_label)}\*\*[：:|｜][ ]?([^\n*]+?)(?:\*\*|$)',
            rf'(?:>|[> ]?)[ ]?\*\*{re.escape(_label)}\*\*[ ]?([^\n*]+?)(?:\*\*|$)',
            # **label[SEP]URL** （URL 也在 bold 內）
            rf'\*\*{re.escape(_label)}[：:|｜]([^\n*]+?)\*\*',
            # 裸文字 label（沒用 **）後接 SEP 跟 URL：'> 影片連結：URL' 或 '- 影片網址：URL'
            rf'(?:>|^|\n)\s*[-*]?\s*{re.escape(_label)}\s*[：:|｜]\s*(https?://\S+)',
        ]:
            m = re.search(_pattern, _video_scan_content, re.MULTILINE)
            if m:
                text = m.group(1).strip().rstrip('*').strip()
                # 優先抽 markdown link [text](url)
                link_m = _URL_FROM_MD_LINK.search(text)
                if link_m:
                    md['video_url'] = link_m.group(2).rstrip(')')
                    break
                # fallback：抽第一個 raw URL
                url_m = _URL_RAW.search(text)
                if url_m:
                    md['video_url'] = url_m.group(1).rstrip('*)')
                    break
        if 'video_url' in md:
            break

    # 原始來源影片（中文改編片的原片）— 2026-11-30 新增
    # 獨立欄位 original_video_url：跟 canonical video_url 分開，不會互相覆蓋。
    # 優先序上 '影片連結' 仍優先（這裡掃的是另外一組 label）。
    _original_video_url = extract_labeled_url(content, _ORIGINAL_VIDEO_URL_LABELS)
    if _original_video_url:
        md['original_video_url'] = _original_video_url

    # 影片長度（支援多種格式）
    m = re.search(rf'\*\*影片長度\*\*\s*{SEP}\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'\*\*影片長度{SEP}\*\*\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> \*\*影片長度\*\*\s*{SEP}\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> \*\*影片長度{SEP}\*\*\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> 影片長度{SEP}\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> 影片時長{SEP}\s*([^\n]+)', content)
    if m:
        s = m.group(1).strip()
        secs = parse_duration(s)
        if secs:
            md['duration_seconds'] = secs

    # 整理日期
    m = re.search(rf'\*\*整理日期\*\*\s*{SEP}\s*(\d{{4}}-\d{{2}}-\d{{2}})', content)
    if not m:
        m = re.search(rf'\*\*整理日期{SEP}\*\*\s*(\d{{4}}-\d{{2}}-\d{{2}})', content)
    if m:
        md['note_date'] = m.group(1)

    # 講者（詳細版）
    m = re.search(rf'\*\*講者\*\*\s*{SEP}\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'\*\*講者{SEP}\*\*\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> \*\*講者\*\*\s*{SEP}\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> \*\*講者{SEP}\*\*\s*([^\n]+)', content)
    if m:
        md['speaker_full'] = m.group(1).strip()

    # 主題（primary_topic）— 可選，override README 自動分類
    # 格式: `> **主題**：🤖 AI 安全 / 末日論 / 政策` 或 `> 主題：xxx`
    m = re.search(rf'\*\*主題\*\*\s*{SEP}\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'\*\*主題{SEP}\*\*\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> \*\*主題\*\*\s*{SEP}\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> \*\*主題{SEP}\*\*\s*([^\n]+)', content)
    if not m:
        m = re.search(rf'> 主題{SEP}\s*([^\n]+)', content)
    if m:
        md['topic'] = m.group(1).strip()

    # Module 標籤（2026-09-10 新增，支援 Google ADK 完整教學 playlist 分類）
    # 格式：**Module｜A Multi-agent 基礎 (Ep.1)**
    # 解析：module='A'、module_name='Multi-agent 基礎'、module_order=1
    m = re.search(rf'\*\*Module\s*{SEP}\s*([^*\n]+?)\*\*', content)
    if not m:
        m = re.search(rf'\*\*Module\s*{SEP}\s*([^*\n]+)', content)
    if not m:
        m = re.search(rf'> \*\*Module\s*{SEP}\s*([^*\n]+?)\*\*', content)
    if not m:
        m = re.search(rf'> \*\*Module\s*{SEP}\s*([^*\n]+)', content)
    if m:
        module_text = m.group(1).strip()
        mm = re.match(r'^([A-Z])\s+(.+?)\s*\(Ep\.(\d+)\)\s*$', module_text)
        if mm:
            md['module'] = mm.group(1)
            md['module_name'] = mm.group(2).strip()
            md['module_order'] = int(mm.group(3))
        else:
            mm = re.match(r'^([A-Z])(?:\s+(.+?))?$', module_text)
            if mm:
                md['module'] = mm.group(1)
                if mm.group(2):
                    md['module_name'] = mm.group(2).strip()

    # Course 標籤（2026-09-11 新增）
    # 格式：**Course｜Google ADK 完整教學**
    # 解析：course='Google ADK 完整教學'（用於 modules_by_course 與 Course dropdown）
    m = re.search(r'\*\*Course\s*' + SEP + r'\s*([^*\n]+?)\*\*', content)
    if not m:
        m = re.search(r'\*\*Course\s*' + SEP + r'\s*([^*\n]+)', content)
    if not m:
        m = re.search(r'> \*\*Course\s*' + SEP + r'\s*([^*\n]+?)\*\*', content)
    if not m:
        m = re.search(r'> \*\*Course\s*' + SEP + r'\s*([^*\n]+)', content)
    if m:
        md['course'] = m.group(1).strip()

    # 標題（H1）
    m = re.search(r'^# (.+)$', content, re.MULTILINE)
    if m:
        md['title'] = m.group(1).strip()

    return md


def parse_duration(s: str):
    """解析 '30 分 54 秒' / '13:26（806s）' / '1 小時 56 分 40 秒' / '28 分 50 秒' → 秒數"""
    # "X 小時 Y 分 Z 秒"
    m = re.search(r'(\d+)\s*小時\s*(\d+)\s*分(?:\s*(\d+)\s*秒)?', s)
    if m:
        h = int(m.group(1))
        mi = int(m.group(2))
        se = int(m.group(3) or 0)
        return h * 3600 + mi * 60 + se
    # "X 分 Y 秒"
    m = re.search(r'(\d+)\s*分(?:\s*(\d+)\s*秒)?', s)
    if m:
        mi = int(m.group(1))
        se = int(m.group(2) or 0)
        return mi * 60 + se
    # "MM:SS" or "H:MM:SS"
    m = re.search(r'(\d+):(\d{2})(?::(\d{2}))?', s)
    if m:
        if m.group(3):
            return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
        return int(m.group(1)) * 60 + int(m.group(2))
    # "(NNNs)"
    m = re.search(r'(\d+)\s*s', s)
    if m:
        return int(m.group(1))
    return None


def format_duration(seconds):
    """秒數 → 'MM:SS' 或 'H:MM:SS'"""
    if seconds is None:
        return None
    h = seconds // 3600
    m = (seconds % 3600) // 60
    s = seconds % 60
    if h:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"


def parse_readme_topics(readme: str) -> dict:
    """從 README「按主題」表格抽出 primary_topic (檔路徑 → 主題)

    嚴格限定在 <a id="by-topic"> 與 <a id="by-speaker"> 之間，
    避免「按日期」/「按講者」section 的 markdown links 混淆。

    統一格式：去除 `**` markdown 強調標記，跟 .md frontmatter 抽出的格式一致。
    """
    topics = {}
    in_topic_section = False
    current_topic = None
    for line in readme.split('\n'):
        # 進入「按主題」section
        if 'id="by-topic"' in line or '## 🏷️ 按主題' in line:
            in_topic_section = True
            continue
        # 離開「按主題」section（下一個主要 section）
        if in_topic_section and ('id="by-speaker"' in line or '## 👥 按講者' in line):
            in_topic_section = False
            break
        if not in_topic_section:
            continue
        # 主題標題
        m = re.match(r'### (.+?)（\d+ 支）', line)
        if m:
            # 去除 markdown ** 強調（與 .md frontmatter 抽出的格式一致）
            current_topic = m.group(1).strip().replace('**', '')
            continue
        # 主題下的條目（包含 markdown link）
        if current_topic and '[' in line and '.md)' in line:
            for m in re.finditer(r'\[([^\]]+)\]\(([^)]+\.md)\)', line):
                topics[m.group(2)] = current_topic
    return topics


def _is_git_tracked(rel_path: str) -> bool:
    """檢查檔案是否在 git tracked。

    2026-07-25 教訓 11：m4a 被 .gitignore 排除的大檔，video-notes.json 仍會列路徑，
    但 jsDelivr 抓不到 → Pages 卡片 404。用 git ls-files 過濾，避免「顯示但拿不到」。
    """
    try:
        subprocess.run(
            ['git', 'ls-files', '--error-unmatch', rel_path],
            cwd=REPO_ROOT,
            capture_output=True,
            check=True,
        )
        return True
    except subprocess.CalledProcessError:
        return False


def find_audio_files(base_name: str) -> dict:
    """找對應音檔是否存在，回傳 {opus, m4a, mp3} 路徑
    支援兩種命名：(1) base_name.ext  (2) base_name_口播稿.ext (CS336 系列)

    2026-07-25：m4a 加 git-tracked 檢查。.gitignore `audio/*.m4a` 排除 > 100MB 大檔，
    但 extract_metadata.py 原本會把 working tree 內的 m4a 路徑塞進 video-notes.json
    → Pages 卡片顯示 m4a 連結但 jsDelivr 404。修正：m4a 若不在 git tracked 就 None。
    """
    # CS336 系列用「口播稿」後綴（2026-04-14 後所有 CS336 lecture 一致採用）
    candidates = [base_name, f'{base_name}_口播稿']
    out = {}
    for ext in ('opus', 'm4a', 'mp3'):
        out[ext] = None
        for c in candidates:
            p = AUDIO_DIR / f'{c}.{ext}'
            if p.exists():
                rel_path = f'audio/{c}.{ext}'
                # 教訓 11：m4a 必須在 git tracked 才回傳路徑
                if ext == 'm4a' and not _is_git_tracked(rel_path):
                    continue
                out[ext] = rel_path
                break
    return out


def find_transcripts(base_name: str) -> dict:
    """找對應 transcript + spoken script"""
    return {
        'transcript': f'transcripts/{base_name}_逐字稿.txt' if (TRANSCRIPTS_DIR / f'{base_name}_逐字稿.txt').exists() else None,
        'spoken_script': f'transcripts/{base_name}_口播稿.txt' if (TRANSCRIPTS_DIR / f'{base_name}_口播稿.txt').exists() else None,
        'spoken_script_tts': f'transcripts/{base_name}_口播稿_TTS_zh_CN.txt' if (TRANSCRIPTS_DIR / f'{base_name}_口播稿_TTS_zh_CN.txt').exists() else None,
    }


def derive_course_slug(filename_stem: str) -> str | None:
    """從檔名推導 course slug（B3 scheme 2026-07-05）。

    Returns:
        'Stanford CS336' / 'Harvard CS224' / 'NTU 人工智慧導論' / None
    """
    if 'StanfordCS329A' in filename_stem:
        return 'Stanford CS329A'
    if 'StanfordCS336' in filename_stem:
        return 'Stanford CS336'
    if 'HarvardCS224' in filename_stem or 'AdvancedAlgorithmsCS224' in filename_stem or 'HarvardCS224AdvancedAlgorithms' in filename_stem:
        return 'Harvard CS224'
    # NTU FAI (2026-07-05)：用 '林軒田' / '陳縕儂' 等 NTU 教授 + FAI 章節編號
    # 2026-07-06：移除 '陳上則' — 陳上則不是 FAI 系列授課者，是講者提到的 reference 教授
    if '林軒田' in filename_stem or '陳縕儂' in filename_stem or 'NTUFAI' in filename_stem:
        return 'NTU 人工智慧導論'
    return None


def main():
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    readme = README_PATH.read_text(encoding='utf-8')
    topics_map = parse_readme_topics(readme)

    videos = []
    for category in CATEGORIES:
        cat_dir = REPO_ROOT / category
        if not cat_dir.exists():
            continue
        for md_path in sorted(cat_dir.glob('*.md'), reverse=True):
            # 跳過 README.md（子資料夾的索引檔）
            if md_path.name == 'README.md':
                continue
            filename_meta = parse_filename(md_path.stem)
            if not filename_meta:
                print(f"⚠️  跳過無效檔名: {md_path.name}", file=sys.stderr)
                continue

            content = md_path.read_text(encoding='utf-8')
            fm = parse_md_frontmatter(content)

            base_name = md_path.stem
            note_rel_path = f'{category}/{md_path.name}'
            primary_topic = fm.get('topic') or topics_map.get(note_rel_path)

            # 2026-07-06：用 parse_speaker_field 拆解 'name（description）'，
            # 把同一個講者的不同描述變體合併成一個 clean name
            speaker_name, speaker_description = parse_speaker_field(
                fm.get('speaker_full', ''),
                filename_meta['speaker_slug'],
            )
            video = {
                'id': base_name,
                'title': fm.get('title') or filename_meta['title_slug'].replace('_', ' '),
                'speaker': speaker_name,
                'speaker_description': speaker_description,
                'speaker_slug': filename_meta['speaker_slug'],
                'course_slug': derive_course_slug(md_path.stem),
                'category': category,
                'primary_topic': primary_topic,
                # 修 2026-07-03：note_date 優先（frontmatter 整理日期權威），
                # Lecture 23-26 filename 用 20160712_ prefix 但實際 frontmatter 寫 2016-07-11，
                # 不然前端 sort 會把 Lecture 23-26 排在 Lecture 1-22 前面
                'date': fm.get('note_date', filename_meta['date']),
                'note_date': fm.get('note_date', filename_meta['date']),
                'duration_seconds': fm.get('duration_seconds'),
                'duration_display': format_duration(fm.get('duration_seconds')),
                'video_url': fm.get('video_url'),
                # 2026-11-30 新增：原始來源影片 — 從 frontmatter `**EO 原片**` 等 label 解析
                'original_video_url': fm.get('original_video_url'),
                'lec_num': filename_meta.get('lec_num'),
                'audio': find_audio_files(base_name),
                'transcripts': find_transcripts(base_name),
                'note_path': note_rel_path,
                'note_github_url': f'https://github.com/travisebill/video-notes/blob/main/{note_rel_path}',
                # 2026-09-10 新增：Module 標籤（從 frontmatter `**Module｜X Name (Ep.N)**` 解析）
                'module': fm.get('module'),
                'module_name': fm.get('module_name'),
                'module_order': fm.get('module_order'),
                # 2026-09-11 新增：Course 標籤（從 frontmatter `**Course｜Google ADK 完整教學**` 解析）
                'course': fm.get('course') or fm.get('course_slug'),
            }
            videos.append(video)

    # 計算 meta
    speakers = sorted({v['speaker'] for v in videos})
    modules = sorted({v['module'] for v in videos if v.get('module')})
    categories = sorted({v['category'] for v in videos})
    topics = sorted({t for t in (v['primary_topic'] for v in videos) if t})

    # 2026-09-11 新增：Course → Module cascade map（Stanford/Coursera 風格 UI 用）
    # 結構：{course_name: [{id, name, count, first_date}, ...]}
    # 前端只列出當前 course 的 modules，不再放頂層獨立 filter
    modules_by_course = {}
    # 收集每個 (course, module) 的最早影片日期（決定 module 在課程中的章節順序）
    module_first_date = {}
    for v in videos:
        course = v.get('course')
        module = v.get('module')
        if course and module:
            key = (course, module)
            d = v.get('date') or v.get('note_date') or '9999-99-99'
            if key not in module_first_date or d < module_first_date[key]:
                module_first_date[key] = d
            if course not in modules_by_course:
                modules_by_course[course] = {}
            if module not in modules_by_course[course]:
                modules_by_course[course][module] = {
                    'id': module,
                    'name': v.get('module_name', ''),
                    'count': 0,
                    'first_date': module_first_date[key],
                }
            modules_by_course[course][module]['count'] += 1
    # 按 module 最早影片日期排序（同日期用 module id 字母當 tiebreaker）
    modules_by_course = {
        course: sorted(mods.values(), key=lambda m: (m['first_date'], m['id']))
        for course, mods in modules_by_course.items()
    }
    courses_with_modules = sorted(modules_by_course.keys())

    # 統計：含音檔的影片數
    videos_with_audio = sum(1 for v in videos if any(v['audio'].values()))
    videos_with_transcript = sum(1 for v in videos if v['transcripts']['transcript'])
    videos_with_spoken = sum(1 for v in videos if v['transcripts']['spoken_script'])

    output = {
        'meta': {
            'total_videos': len(videos),
            'total_with_audio': videos_with_audio,
            'total_with_transcript': videos_with_transcript,
            'total_with_spoken_script': videos_with_spoken,
            'speakers_count': len(speakers),
            'categories_count': len(categories),
            'topics_count': len(topics),
            'courses': sorted({
                v.get('course') or v.get('course_slug')
                for v in videos
                if v.get('course') or v.get('course_slug')
            }),
            'modules_count': len(modules),
            'last_updated': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
            'speakers': speakers,
            'categories': categories,
            'topics': topics,
            'modules': modules,
            'modules_by_course': modules_by_course,
            'courses_with_modules': courses_with_modules,
        },
        'videos': videos,
    }

    OUTPUT_PATH.write_text(
        json.dumps(output, ensure_ascii=False, indent=2),
        encoding='utf-8',
    )

    # 輸出統計
    print(f"✅ {OUTPUT_PATH.relative_to(REPO_ROOT)}")
    print(f"   總影片數:    {len(videos)}")
    print(f"   含音檔:      {videos_with_audio}")
    print(f"   含逐字稿:    {videos_with_transcript}")
    print(f"   含口播稿:    {videos_with_spoken}")
    print(f"   講者數:      {len(speakers)}")
    print(f"   主題數:      {len(topics)}")
    print(f"   Module 數:   {len(modules)}")
    print(f"   分類:        {', '.join(categories)}")


if __name__ == '__main__':
    main()