#!/usr/bin/env python3
"""
Fetch and normalize the latest domestic Chinese journal index directories.

Outputs are written under scripts/out/domestic-indexes/ and are intentionally
kept separate from scripts/out/journals.import.json. The source directories use
different evaluation systems, so merge/enrichment should be a later explicit
step.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable

import pdfplumber


ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "scripts" / "out" / "domestic-indexes"
RAW_DIR = OUT_DIR / "raw"


@dataclass(frozen=True)
class Source:
    key: str
    index_name: str
    version: str
    source_url: str
    raw_file: str
    source_kind: str
    latest_note: str
    official_evidence_urls: tuple[str, ...]


SOURCES = [
    Source(
        key="pku_core",
        index_name="北大核心/中文核心期刊要目总览",
        version="2023",
        source_url="https://www.chinagp.net/attached/file/20260114/20260114105255_148.pdf",
        raw_file="pku_core_2023_chinagp.pdf",
        source_kind="third-party PDF compiled from the 2023 printed edition",
        latest_note=(
            "PKU's 2026 edition is still in preparation; the latest published "
            "directory is the 2023 edition."
        ),
        official_evidence_urls=(
            "https://hxqk.lib.pku.edu.cn/?q=news%2F27",
            "https://hxqk.lib.pku.edu.cn/?q=news%2F26",
            "https://www.lib.pku.edu.cn/2xxzzfw/26xwgg/261xwlb/8824048262b04113864b6b14ce47a61f.htm",
        ),
    ),
    Source(
        key="cssci",
        index_name="CSSCI来源期刊",
        version="2025-2026",
        source_url="https://rwskc.zust.edu.cn/__local/3/CB/3F/ADA3D8675FEDE867F8F7B11E39E_8198B043_2A396.pdf?e=.pdf",
        raw_file="cssci_2025_2026_zust.pdf",
        source_kind="public PDF mirror of the CSSCI 2025-2026 source journal list",
        latest_note="The latest confirmed CSSCI source journal cycle is 2025-2026.",
        official_evidence_urls=(
            "https://cssrac.nju.edu.cn/gywm/zxjj/index.html",
            "https://cssrac.nju.edu.cn/xwdt/20251108/i348736.html",
        ),
    ),
    Source(
        key="cscd",
        index_name="CSCD来源期刊",
        version="2025-2026",
        source_url="http://sciencechina.cn/scichina2/style/sourcelist25_26.pdf",
        raw_file="cscd_2025_2026_sciencechina.pdf",
        source_kind="official ScienceChina/CSCD PDF",
        latest_note="The latest confirmed CSCD source journal cycle is 2025-2026.",
        official_evidence_urls=(
            "https://sciencechina.cn/",
            "http://sciencechina.cn/scichina2/style/sourcelist25_26.pdf",
        ),
    ),
    Source(
        key="cstpcd",
        index_name="中国科技核心期刊/科技统计源期刊",
        version="2025",
        source_url=(
            "https://journal-platform-1305836431.cos.ap-beijing.myqcloud.com"
            "//zhongnan/article_attachment/2025/1103/P37e0d0RZpOP2-BmGh6CR.pdf"
        ),
        raw_file="cstpcd_2025_academic_csu.pdf",
        source_kind=(
            "official ISTIC PDF (2025年版学术卷) mirrored by the Central South "
            "University journals site"
        ),
        latest_note=(
            "The 2025 edition was released on 2025-10-30 and is valid through "
            "2026-12. From this edition the former 自然科学卷/社会科学卷 are "
            "merged into a single 学术卷 (2693 journals); the separate 科普卷 "
            "(52 journals) is not captured here."
        ),
        official_evidence_urls=(
            "https://www.istic.ac.cn/",
            "https://journals.csu.edu.cn/news-detail/532",
            "https://kyc.cnsnvc.edu.cn/info/1046/2807.htm",
        ),
    ),
    Source(
        key="ami",
        index_name="AMI综合评价(中国人文社会科学期刊)",
        version="2022",
        source_url=(
            "https://journals.xmu.edu.cn/"
            "2022nianzhongguorenwenshehuikexueqikanpingjiajieguogongshiban-20230112.pdf"
        ),
        raw_file="ami_2022_gongshi_xmu.pdf",
        source_kind=(
            "official CASSES pre-publication PDF (预公布版, 2023-01) mirrored by "
            "the Xiamen University journals site; the final report was released "
            "2023-03-17"
        ),
        latest_note=(
            "AMI is evaluated roughly every four years (2014/2018/2022); the "
            "2022 edition is the latest as of 2026-07. Covers 老牌刊 1924 + "
            "新刊 117 + 外文刊 148 (51 with CN + 97 ISSN-only). The source "
            "PDF's 表10 duplicates its first row (Built Heritage); the parser "
            "dedupes it."
        ),
        official_evidence_urls=(
            "http://casses.cssn.cn/kycg/202303/t20230320_5614234.shtml",
            "http://ling.cass.cn/keyan/xueshuchengguo/cgqt/202303/t20230321_5614700.html",
        ),
    ),
]


ISSN_RE = re.compile(r"^\d{4}-\d{3}[\dXx]$")


def clean_cell(value: object) -> str:
    text = "" if value is None else str(value)
    text = text.replace("\u3000", " ").replace("\n", " ")
    return re.sub(r"\s+", " ", text).strip()


def norm_title(value: str) -> str:
    text = clean_cell(value)
    text = text.replace("（", "(").replace("）", ")")
    text = text.replace("·", ".").replace("・", ".")
    return re.sub(r"\s+", "", text).lower()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def download(source: Source, force: bool = False) -> Path:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    path = RAW_DIR / source.raw_file
    if path.exists() and path.stat().st_size > 0 and not force:
        return path

    req = urllib.request.Request(
        source.source_url,
        headers={
            "User-Agent": "Mozilla/5.0 (MiraResearch data fetcher)",
            "Accept": "application/pdf,*/*",
        },
    )
    with urllib.request.urlopen(req, timeout=90) as response:
        data = response.read()
    if not data.startswith(b"%PDF"):
        raise RuntimeError(f"{source.key}: downloaded file is not a PDF")
    path.write_bytes(data)
    return path


def table_rows(pdf_path: Path) -> Iterable[tuple[int, list[str]]]:
    with pdfplumber.open(pdf_path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            for table in page.extract_tables() or []:
                for row in table:
                    yield page_no, [clean_cell(cell) for cell in row]


def parse_pku_core(pdf_path: Path, source: Source) -> list[dict[str, object]]:
    word_rows = parse_pku_core_from_words(pdf_path)
    rows_by_seq: dict[int, dict[str, object]] = {}
    current_category = ""

    for page_no, cells in table_rows(pdf_path):
        if not cells or not cells[0].isdigit():
            continue
        seq = int(cells[0])
        category = cells[1] or current_category if len(cells) > 1 else current_category
        title = cells[2] if len(cells) > 2 else ""
        category_rank = cells[3] if len(cells) > 3 else ""
        if (not title or not category_rank) and seq in word_rows:
            title = word_rows[seq]["title"]
            category_rank = word_rows[seq]["category_rank"]
            page_no = int(word_rows[seq]["page"])
        if not title or not category_rank:
            continue
        current_category = category
        rows_by_seq[seq] = {
            "index": source.key,
            "index_name": source.index_name,
            "version": source.version,
            "serial": seq,
            "title": title,
            "category": category,
            "category_rank": int(category_rank) if str(category_rank).isdigit() else category_rank,
            "source_url": source.source_url,
            "page": page_no,
        }

    return [rows_by_seq[i] for i in sorted(rows_by_seq)]


def parse_pku_core_from_words(pdf_path: Path) -> dict[int, dict[str, object]]:
    words: list[dict[str, object]] = []
    with pdfplumber.open(pdf_path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            for word in page.extract_words(x_tolerance=2, y_tolerance=3, keep_blank_chars=False):
                word = dict(word)
                word["page_no"] = page_no
                words.append(word)

    seq_words = sorted(
        [
            word for word in words
            if str(word.get("text", "")).isdigit() and float(word.get("x0", 9999)) < 90
        ],
        key=lambda word: (float(word["doctop"]), float(word["x0"])),
    )

    rows: dict[int, dict[str, object]] = {}
    for i, seq_word in enumerate(seq_words):
        serial = int(str(seq_word["text"]))
        start = float(seq_word["doctop"]) - 7
        end = (
            float(seq_words[i + 1]["doctop"]) - 3
            if i + 1 < len(seq_words)
            else float(seq_word["doctop"]) + 35
        )
        row_words = [word for word in words if start <= float(word["doctop"]) < end]
        title_words = [
            word for word in row_words
            if 210 <= float(word["x0"]) < 480
        ]
        rank_words = [
            word for word in row_words
            if float(word["x0"]) >= 480 and str(word.get("text", "")).isdigit()
        ]
        title = clean_cell("".join(
            str(word["text"]) for word in sorted(title_words, key=lambda word: (float(word["doctop"]), float(word["x0"])))
        ))
        category_rank = clean_cell("".join(
            str(word["text"]) for word in sorted(rank_words, key=lambda word: (float(word["doctop"]), float(word["x0"])))
        ))
        if title and category_rank:
            rows[serial] = {
                "title": title,
                "category_rank": category_rank,
                "page": int(seq_word["page_no"]),
            }

    return rows


def parse_cssci(pdf_path: Path, source: Source) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for page_no, cells in table_rows(pdf_path):
        if not cells or not cells[0].isdigit() or len(cells) < 3:
            continue
        rows.append(
            {
                "index": source.key,
                "index_name": source.index_name,
                "version": source.version,
                "serial": int(cells[0]),
                "title": cells[1],
                "subject": cells[2],
                "source_url": source.source_url,
                "page": page_no,
            }
        )
    return rows


def parse_cscd(pdf_path: Path, source: Source) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for page_no, cells in table_rows(pdf_path):
        values = [cell for cell in cells if cell]
        if not values or values[0] == "序号":
            continue
        if len(values) >= 4 and values[0].isdigit():
            serial, title, issn, library = values[:4]
        elif len(values) >= 5 and values[1].isdigit():
            serial, title, issn, library = values[1:5]
        else:
            continue
        rows.append(
            {
                "index": source.key,
                "index_name": source.index_name,
                "version": source.version,
                "serial": int(serial),
                "title": title,
                "issn": issn.upper(),
                "library": library,
                "source_url": source.source_url,
                "page": page_no,
            }
        )
    return rows


CJK_GAP_RE = re.compile(r"([一-鿿（）·；、，：《》—])\s+(?=[一-鿿（）·；、，：《》—])")


def cjk_squeeze(value: object) -> str:
    """clean_cell + remove residual spaces between CJK characters (PDF line wraps)."""
    text = clean_cell(value)
    prev = None
    while prev != text:
        prev = text
        text = CJK_GAP_RE.sub(r"\1", text)
    return text


CSTPCD_ROW_RE = re.compile(r"^(\d{1,4})\s+([A-Z][A-Z0-9]{2,5})\s+(\S.*)$")
CSTPCD_SERIAL_CODE_RE = re.compile(r"^(\d{1,4})\s+([A-Z][A-Z0-9]{2,5})$")
CSTPCD_FOOTER_RE = re.compile(r"^中国科学技术信息研究所\s+\d+/\d+\s+")
CSTPCD_HEADER_LINES = {"序号 期刊代码 期刊名称", "2025年中国科技核心期刊目录"}


def parse_cstpcd(pdf_path: Path, source: Source) -> list[dict[str, object]]:
    rows_by_serial: dict[int, dict[str, object]] = {}
    with pdfplumber.open(pdf_path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            lines = [clean_cell(line) for line in (page.extract_text() or "").splitlines()]
            lines = [
                line for line in lines
                if line and line not in CSTPCD_HEADER_LINES and not CSTPCD_FOOTER_RE.match(line)
            ]
            i = 0
            while i < len(lines):
                match = CSTPCD_ROW_RE.match(lines[i])
                if match:
                    serial, code, title = int(match.group(1)), match.group(2), match.group(3)
                    rows_by_serial[serial] = {"code": code, "title": title, "page": page_no}
                    i += 1
                    continue
                match = CSTPCD_SERIAL_CODE_RE.match(lines[i])
                if match:
                    # Long (English) titles wrap onto the lines around the
                    # serial+code line; stitch the adjacent orphan lines back.
                    parts: list[str] = []
                    if i > 0 and not CSTPCD_ROW_RE.match(lines[i - 1]) and not CSTPCD_SERIAL_CODE_RE.match(lines[i - 1]):
                        parts.append(lines[i - 1])
                    j = i + 1
                    while j < len(lines) and not CSTPCD_ROW_RE.match(lines[j]) and not CSTPCD_SERIAL_CODE_RE.match(lines[j]):
                        parts.append(lines[j])
                        j += 1
                    rows_by_serial[int(match.group(1))] = {
                        "code": match.group(2),
                        "title": " ".join(parts),
                        "page": page_no,
                    }
                    i = j
                    continue
                i += 1

    return [
        {
            "index": source.key,
            "index_name": source.index_name,
            "version": source.version,
            "serial": serial,
            "title": cjk_squeeze(rows_by_serial[serial]["title"]),
            "journal_code": rows_by_serial[serial]["code"],
            "source_url": source.source_url,
            "page": rows_by_serial[serial]["page"],
        }
        for serial in sorted(rows_by_serial)
    ]


AMI_GRADES = {"顶级", "权威", "核心", "扩展", "入库"}
AMI_HEADING_RE = re.compile(r"^（[一二三四五六七八九十]+）\s*(\S.*)$")
AMI_OLD_HEADER = ["序号", "刊名", "主办单位", "等级"]
AMI_NEW_HEADER = ["序号", "期刊名称", "学科", "学科大类", "主办单位", "等级"]
AMI_FOREIGN_HEADER_PREFIX = ["序号", "一级学科", "英文刊名", "中文刊名", "主办单位"]


def parse_ami(pdf_path: Path, source: Source) -> list[dict[str, object]]:
    old_rows: list[dict[str, object]] = []
    new_rows: list[dict[str, object]] = []
    foreign_rows: list[dict[str, object]] = []

    def en_text(value: object) -> str:
        return clean_cell(str(value or "").replace("\n", " "))

    with pdfplumber.open(pdf_path) as pdf:
        current_discipline = ""
        for page_no, page in enumerate(pdf.pages, start=1):
            if page_no < 21:
                continue
            events: list[tuple[float, str, object]] = []
            for line in page.extract_text_lines():
                text = clean_cell(line.get("text"))
                match = AMI_HEADING_RE.match(text)
                if match and ".." not in text:
                    events.append((float(line["top"]), "heading", cjk_squeeze(match.group(1))))
            for table in page.find_tables():
                events.append((float(table.bbox[1]), "table", table.extract()))
            events.sort(key=lambda event: event[0])

            for _, kind, payload in events:
                if kind == "heading":
                    current_discipline = str(payload)
                    continue
                data = payload or []
                if not data:
                    continue
                header = [cjk_squeeze(cell) for cell in data[0]]
                if header == AMI_OLD_HEADER:
                    for raw in data[1:]:
                        cells = [cjk_squeeze(cell) for cell in raw]
                        if len(cells) >= 4 and cells[0].isdigit():
                            old_rows.append({
                                "section": "老牌刊",
                                "section_serial": int(cells[0]),
                                "subject": current_discipline,
                                "title": cells[1],
                                "sponsor": cells[2],
                                "grade": cells[3],
                                "page": page_no,
                            })
                        elif old_rows and any(cells):
                            # row split across a page break: first cell empty
                            if len(cells) > 1 and cells[1]:
                                old_rows[-1]["title"] = cjk_squeeze(str(old_rows[-1]["title"]) + cells[1])
                            if len(cells) > 2 and cells[2]:
                                old_rows[-1]["sponsor"] = cjk_squeeze(str(old_rows[-1]["sponsor"]) + cells[2])
                            if len(cells) > 3 and cells[3]:
                                old_rows[-1]["grade"] = cjk_squeeze(str(old_rows[-1]["grade"]) + cells[3])
                elif header == AMI_NEW_HEADER:
                    for raw in data[1:]:
                        cells = [cjk_squeeze(cell) for cell in raw]
                        if len(cells) >= 6 and cells[0].isdigit():
                            new_rows.append({
                                "section": "新刊",
                                "section_serial": int(cells[0]),
                                "title": cells[1],
                                "subject": cells[2],
                                "subject_group": cells[3],
                                "sponsor": cells[4],
                                "grade": cells[5],
                                "page": page_no,
                            })
                elif header[:5] == AMI_FOREIGN_HEADER_PREFIX:
                    sub = "有CN号" if header[-1] == "期刊级别" else "仅ISSN号"
                    for raw in data[1:]:
                        serial_text = clean_cell(raw[0]).rstrip(".")
                        if serial_text.isdigit():
                            foreign_rows.append({
                                "section": "外文刊",
                                "sub": sub,
                                "section_serial": int(serial_text),
                                "subject": cjk_squeeze(raw[1]),
                                "title": en_text(raw[2]),
                                "title_cn": cjk_squeeze(raw[3]),
                                "sponsor": cjk_squeeze(raw[4]),
                                "grade": cjk_squeeze(raw[5]),
                                "page": page_no,
                            })
                        elif foreign_rows and any(raw):
                            row = foreign_rows[-1]
                            if raw[2]:
                                row["title"] = clean_cell(f"{row['title']} {en_text(raw[2])}")
                            if raw[3]:
                                row["title_cn"] = cjk_squeeze(str(row["title_cn"]) + str(raw[3]))
                            if raw[4]:
                                row["sponsor"] = cjk_squeeze(str(row["sponsor"]) + str(raw[4]))
                            if raw[5]:
                                row["grade"] = cjk_squeeze(str(row["grade"]) + str(raw[5]))

    # The source PDF's 表10 (有CN号) appends a duplicate of its first row
    # (Built Heritage); drop exact title duplicates within each sub-list.
    seen: set[tuple[str, str]] = set()
    deduped_foreign: list[dict[str, object]] = []
    for row in foreign_rows:
        key = (str(row["sub"]), norm_title(str(row["title"])))
        if key in seen:
            continue
        seen.add(key)
        deduped_foreign.append(row)

    rows: list[dict[str, object]] = []
    for row in old_rows + new_rows + deduped_foreign:
        rows.append({
            "index": source.key,
            "index_name": source.index_name,
            "version": source.version,
            "serial": len(rows) + 1,
            **row,
            "source_url": source.source_url,
        })
    return rows


PARSERS: dict[str, Callable[[Path, Source], list[dict[str, object]]]] = {
    "pku_core": parse_pku_core,
    "cssci": parse_cssci,
    "cscd": parse_cscd,
    "cstpcd": parse_cstpcd,
    "ami": parse_ami,
}


def validate_rows(key: str, rows: list[dict[str, object]]) -> list[str]:
    errors: list[str] = []
    serials = [int(row["serial"]) for row in rows]
    if len(serials) != len(set(serials)):
        errors.append("duplicate serial numbers")
    if serials:
        missing = sorted(set(range(1, max(serials) + 1)) - set(serials))
        if missing:
            errors.append(f"missing serial numbers: {missing[:20]}")

    if key == "pku_core":
        if len(rows) != 1987:
            errors.append(f"expected 1987 rows, got {len(rows)}")
        if any(not row.get("title") or not row.get("category") for row in rows):
            errors.append("blank title/category in PKU core rows")
    elif key == "cssci":
        if len(rows) != 674:
            errors.append(f"expected 674 rows, got {len(rows)}")
        if any(not row.get("title") or not row.get("subject") for row in rows):
            errors.append("blank title/subject in CSSCI rows")
    elif key == "cscd":
        if len(rows) < 1400:
            errors.append(f"CSCD row count looks too low: {len(rows)}")
        bad_issn = [row for row in rows if not ISSN_RE.match(str(row.get("issn", "")))]
        if bad_issn:
            errors.append(f"invalid ISSN rows: {bad_issn[:5]}")
        bad_library = [row for row in rows if row.get("library") not in {"核心库", "扩展库"}]
        if bad_library:
            errors.append(f"invalid library rows: {bad_library[:5]}")
    elif key == "cstpcd":
        if len(rows) != 2693:
            errors.append(f"expected 2693 rows, got {len(rows)}")
        bad_code = [row for row in rows if not re.match(r"^[A-Z][A-Z0-9]{3}$", str(row.get("journal_code", "")))]
        if bad_code:
            errors.append(f"invalid journal_code rows: {bad_code[:5]}")
        if any(not row.get("title") for row in rows):
            errors.append("blank title in CSTPCD rows")
    elif key == "ami":
        sections = {"老牌刊": 0, "新刊": 0, "外文刊": 0}
        for row in rows:
            sections[str(row.get("section"))] = sections.get(str(row.get("section")), 0) + 1
        if sections != {"老牌刊": 1924, "新刊": 117, "外文刊": 148}:
            errors.append(f"unexpected AMI section counts: {sections}")
        bad_grade = [row for row in rows if row.get("grade") not in AMI_GRADES]
        if bad_grade:
            errors.append(f"invalid grade rows: {bad_grade[:5]}")
        old = [row for row in rows if row.get("section") == "老牌刊"]
        grade_totals: dict[str, int] = {}
        for row in old:
            grade_totals[str(row["grade"])] = grade_totals.get(str(row["grade"]), 0) + 1
        expected = {"顶级": 22, "权威": 55, "核心": 605, "扩展": 779, "入库": 463}
        if grade_totals != expected:
            errors.append(f"unexpected 老牌刊 grade totals: {grade_totals}")
        disciplines = {row.get("subject") for row in old}
        if len(disciplines) != 33:
            errors.append(f"expected 33 老牌刊 disciplines, got {len(disciplines)}")
        if any(not row.get("title") or not row.get("subject") for row in rows):
            errors.append("blank title/subject in AMI rows")
    return errors


def write_json(path: Path, data: object) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_csv(path: Path, rows: list[dict[str, object]]) -> None:
    fields: list[str] = []
    for row in rows:
        for key in row:
            if key not in fields:
                fields.append(key)
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def write_combined_csv(path: Path, rows: list[dict[str, object]]) -> None:
    fields = [
        "index",
        "index_name",
        "version",
        "serial",
        "title",
        "category",
        "subject",
        "issn",
        "library",
        "category_rank",
        "journal_code",
        "section",
        "section_serial",
        "subject_group",
        "sponsor",
        "grade",
        "title_cn",
        "sub",
        "source_url",
        "page",
    ]
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)

    all_rows: list[dict[str, object]] = []
    metadata: dict[str, object] = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": (
            "Domestic index directories are captured as separate evidence files. "
            "Do not treat them as JCR/CAS/EI fields without an explicit merge step."
        ),
        "sources": [],
    }

    for source in SOURCES:
        try:
            raw_path = download(source)
            rows = PARSERS[source.key](raw_path, source)
            errors = validate_rows(source.key, rows)
            if errors:
                raise RuntimeError("; ".join(errors))

            json_path = OUT_DIR / f"{source.key}_{source.version.replace('-', '_')}.json"
            csv_path = OUT_DIR / f"{source.key}_{source.version.replace('-', '_')}.csv"
            write_json(json_path, rows)
            write_csv(csv_path, rows)
            all_rows.extend(rows)

            metadata["sources"].append(
                {
                    "key": source.key,
                    "index_name": source.index_name,
                    "version": source.version,
                    "source_url": source.source_url,
                    "source_kind": source.source_kind,
                    "latest_note": source.latest_note,
                    "official_evidence_urls": list(source.official_evidence_urls),
                    "raw_file": str(raw_path.relative_to(ROOT)),
                    "raw_sha256": sha256_file(raw_path),
                    "rows": len(rows),
                    "json": str(json_path.relative_to(ROOT)),
                    "csv": str(csv_path.relative_to(ROOT)),
                }
            )
            print(f"{source.key}: {len(rows)} rows -> {csv_path.relative_to(ROOT)}")
        except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
            print(f"{source.key}: failed: {exc}")
            return 1

    write_json(OUT_DIR / "metadata.json", metadata)
    write_combined_csv(OUT_DIR / "domestic_journal_indexes_latest.csv", all_rows)
    write_json(OUT_DIR / "domestic_journal_indexes_latest.json", all_rows)
    print(f"combined: {len(all_rows)} rows")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
