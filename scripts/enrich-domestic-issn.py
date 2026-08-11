#!/usr/bin/env python3
"""Enrich domestic journal records with ISSN/CN/sponsor metadata from title lists.

Expected source files:
  scripts/out/domestic-issn/*.xlsx

The East View CAJ/CFJD title lists expose "Journal Title", "ISSN #", "CN #",
and "Sponsor" columns. This script matches domestic journal records by strict
normalized title equality, skips ambiguous title keys, backs up the JSONL input,
and writes a merge report.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INPUT = ROOT / "scripts" / "out" / "journals.import.json"
DEFAULT_SOURCE_DIR = ROOT / "scripts" / "out" / "domestic-issn"
DEFAULT_REPORT = DEFAULT_SOURCE_DIR / "domestic_issn_enrich_report.json"

DOMESTIC_ORDER = {"pku_core": 1, "cssci": 2, "cscd": 3}
SOURCE_NAME = "East View CAJ/CFJD title list"


def compact(value: Any) -> str:
    return re.sub(r"\s+", " ", "" if value is None else str(value)).strip()


def norm_issn(value: Any) -> str:
    raw = re.sub(r"[^0-9Xx]", "", compact(value)).upper()
    if not re.fullmatch(r"\d{7}[0-9X]", raw):
        return ""
    return f"{raw[:4]}-{raw[4:]}"


def norm_title(value: Any) -> str:
    text = compact(value).lower()
    text = (
        text.replace("（", "(")
        .replace("）", ")")
        .replace("·", ".")
        .replace("・", ".")
        .replace("．", ".")
    )
    return re.sub(r"[\s\"'“”‘’《》〈〉【】\[\]{}()（）.,，。:：;；、\-—_/|&]+", "", text)


def has_cjk(value: Any) -> bool:
    return bool(re.search(r"[\u4e00-\u9fff]", compact(value)))


def split_titles(value: Any) -> list[str]:
    return [compact(part) for part in re.split(r"[;&；｜|]", compact(value)) if compact(part)]


def add_alt_title(doc: dict[str, Any], title: Any) -> None:
    value = compact(title)
    if not value or norm_title(value) == norm_title(doc.get("title")):
        return
    items = split_titles(doc.get("alt_title", ""))
    if not any(norm_title(item) == norm_title(value) for item in items):
        items.append(value)
    doc["alt_title"] = "; ".join(items)


def first_nonempty(*values: Any) -> str:
    for value in values:
        text = compact(value)
        if text:
            return text
    return ""


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text("\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n", encoding="utf-8")


def source_rows(source_dir: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for path in sorted(source_dir.glob("*.xlsx")):
        wb = load_workbook(path, read_only=True, data_only=True)
        for ws in wb.worksheets:
            header: list[str] | None = None
            for raw in ws.iter_rows(values_only=True):
                vals = [compact(value) for value in raw]
                if "Journal Title" in vals and "ISSN #" in vals:
                    header = vals
                    continue
                if not header or not any(vals):
                    continue
                item = {header[i]: vals[i] for i in range(min(len(header), len(vals))) if header[i]}
                issn = norm_issn(item.get("ISSN #"))
                title = compact(item.get("Journal Title"))
                if not title or not issn:
                    continue
                item["source_file"] = path.name
                item["source_title"] = title
                item["issn_norm"] = issn
                rows.append(item)
    return rows


def build_title_index(rows: list[dict[str, Any]]) -> tuple[dict[str, dict[str, Any]], dict[str, list[str]]]:
    by_title: dict[str, dict[str, Any]] = {}
    ambiguous: dict[str, set[str]] = {}
    for row in rows:
        titles: list[str] = []
        for field in ("Journal Title", "Other Title", "Previous Title"):
            titles.extend(split_titles(row.get(field)))
        for title in titles:
            key = norm_title(title)
            if not key:
                continue
            prev = by_title.get(key)
            if prev and prev["issn_norm"] != row["issn_norm"]:
                ambiguous.setdefault(key, set()).update([prev["issn_norm"], row["issn_norm"]])
            else:
                by_title[key] = row
    return by_title, {key: sorted(values) for key, values in ambiguous.items()}


def domestic_indexes(doc: dict[str, Any]) -> list[dict[str, Any]]:
    value = doc.get("domestic_indexes")
    return value if isinstance(value, list) else []


def is_domestic(doc: dict[str, Any]) -> bool:
    return bool(doc.get("domestic") or domestic_indexes(doc) or doc.get("domestic_index_labels"))


def match_source(doc: dict[str, Any], by_title: dict[str, dict[str, Any]], ambiguous: dict[str, list[str]]) -> dict[str, Any] | None:
    titles = [doc.get("title"), doc.get("alt_title")]
    titles.extend(item.get("title") for item in domestic_indexes(doc))
    titles.extend(item.get("raw_title") for item in domestic_indexes(doc))
    for title in titles:
        for part in split_titles(title):
            key = norm_title(part)
            if key and key not in ambiguous and key in by_title:
                return by_title[key]
    return None


def rebuild_domestic_summary(doc: dict[str, Any]) -> None:
    indexes = domestic_indexes(doc)
    indexes.sort(
        key=lambda item: (
            DOMESTIC_ORDER.get(str(item.get("code", "")), 99),
            str(item.get("label", "")),
            str(item.get("version", "")),
            str(item.get("serial", "")),
        )
    )
    doc["domestic_indexes"] = indexes
    doc["domestic_index_labels"] = [
        str(item.get("label") or item.get("code"))
        for item in indexes
        if item.get("label") or item.get("code")
    ]
    doc["domestic_index_text"] = " ".join(
        str(value)
        for item in indexes
        for value in (
            item.get("label"),
            item.get("code"),
            item.get("version"),
            item.get("title"),
            item.get("category"),
            item.get("subject"),
            item.get("library"),
        )
        if value
    )
    if indexes:
        doc["domestic"] = True
        doc["category"] = doc.get("category") or "中文期刊"
        doc["domestic_source_note"] = (
            "Domestic journal index labels are for reference; verify with the official/current "
            "directory and local institution rules."
        )


def merge_domestic_indexes(target: dict[str, Any], source: dict[str, Any]) -> int:
    existing = domestic_indexes(target)[:]
    added = 0
    for incoming in domestic_indexes(source):
        key = (
            incoming.get("code"),
            incoming.get("version"),
            incoming.get("serial"),
            norm_title(incoming.get("title")),
        )
        found = False
        for idx, item in enumerate(existing):
            item_key = (
                item.get("code"),
                item.get("version"),
                item.get("serial"),
                norm_title(item.get("title")),
            )
            if item_key == key:
                existing[idx] = {**item, **incoming}
                found = True
                break
        if not found:
            existing.append(dict(incoming))
            added += 1
    target["domestic_indexes"] = existing
    rebuild_domestic_summary(target)
    return added


def apply_source_fields(doc: dict[str, Any], row: dict[str, Any], fill_eissn_from_issn: bool) -> dict[str, Any]:
    before = {
        "issn": doc.get("issn", ""),
        "eissn": doc.get("eissn", ""),
        "cn": doc.get("cn", ""),
        "sponsor": doc.get("sponsor", ""),
    }
    issn = row["issn_norm"]
    if not norm_issn(doc.get("issn")):
        doc["issn"] = issn
    if not norm_issn(doc.get("eissn")) and fill_eissn_from_issn:
        doc["eissn"] = issn
        doc["eissn_source_note"] = "No separate eISSN in source title list; mirrored from ISSN for search/display fallback."
    cn = compact(row.get("CN #"))
    sponsor = compact(row.get("Sponsor"))
    if cn and not compact(doc.get("cn")):
        doc["cn"] = cn
    if sponsor and not compact(doc.get("sponsor")):
        doc["sponsor"] = sponsor
    if compact(row.get("URL - QD Platform")) and not compact(doc.get("cnki_url")):
        doc["cnki_url"] = compact(row.get("URL - QD Platform"))
    doc["domestic_issn_source"] = SOURCE_NAME
    return before


def merge_record(target: dict[str, Any], source: dict[str, Any], row: dict[str, Any], fill_eissn_from_issn: bool) -> dict[str, Any]:
    before = apply_source_fields(target, row, fill_eissn_from_issn)
    merge_domestic_indexes(target, source)
    add_alt_title(target, source.get("title"))
    add_alt_title(target, source.get("alt_title"))
    if has_cjk(source.get("title")):
        if not has_cjk(target.get("title")):
            add_alt_title(target, target.get("title"))
            target["title"] = source["title"]
        elif norm_title(source.get("title")) != norm_title(target.get("title")):
            add_alt_title(target, source.get("title"))
    target["source_note"] = first_nonempty(target.get("source_note"), source.get("source_note"))
    return before


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--source-dir", type=Path, default=DEFAULT_SOURCE_DIR)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--write", action="store_true", help="Write updates. Without this flag, only reports dry-run stats.")
    fallback_group = parser.add_mutually_exclusive_group()
    fallback_group.add_argument(
        "--eissn-fallback",
        action="store_true",
        help="Legacy compatibility: mirror ISSN into missing eISSN fields.",
    )
    fallback_group.add_argument(
        "--no-eissn-fallback",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    args = parser.parse_args()

    if not args.input.exists():
        raise SystemExit(f"Missing input: {args.input}")
    if not args.source_dir.exists():
        raise SystemExit(f"Missing source dir: {args.source_dir}")

    sources = source_rows(args.source_dir)
    by_title, ambiguous = build_title_index(sources)
    journals = read_jsonl(args.input)
    fill_eissn_from_issn = args.eissn_fallback and not args.no_eissn_fallback

    by_issn: dict[str, list[dict[str, Any]]] = {}
    for doc in journals:
        for value in (doc.get("issn"), doc.get("eissn")):
            issn = norm_issn(value)
            if issn:
                by_issn.setdefault(issn, []).append(doc)

    updates: list[dict[str, Any]] = []
    merges: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    remove_ids: set[int] = set()

    for doc in journals:
        if id(doc) in remove_ids or not is_domestic(doc):
            continue
        if norm_issn(doc.get("issn")) and norm_issn(doc.get("eissn")):
            continue
        row = match_source(doc, by_title, ambiguous)
        if not row:
            skipped.append({"title": doc.get("title", ""), "reason": "no safe title match"})
            continue

        target = doc
        if not norm_issn(doc.get("issn")):
            candidates = [item for item in by_issn.get(row["issn_norm"], []) if item is not doc]
            # Prefer an existing non-domestic-placeholder record when a title-list ISSN is already in catalog.
            if candidates:
                target = candidates[0]

        if target is doc:
            before = apply_source_fields(doc, row, fill_eissn_from_issn)
            updates.append(
                {
                    "title": doc.get("title", ""),
                    "id": doc.get("_id", ""),
                    "before": before,
                    "after": {
                        "issn": doc.get("issn", ""),
                        "eissn": doc.get("eissn", ""),
                        "cn": doc.get("cn", ""),
                        "sponsor": doc.get("sponsor", ""),
                    },
                    "source_file": row.get("source_file", ""),
                    "source_title": row.get("source_title", ""),
                }
            )
            for value in (doc.get("issn"), doc.get("eissn")):
                issn = norm_issn(value)
                if issn and doc not in by_issn.get(issn, []):
                    by_issn.setdefault(issn, []).append(doc)
        else:
            before = merge_record(target, doc, row, fill_eissn_from_issn)
            remove_ids.add(id(doc))
            merges.append(
                {
                    "removed_title": doc.get("title", ""),
                    "removed_id": doc.get("_id", ""),
                    "target_title": target.get("title", ""),
                    "target_id": target.get("_id", ""),
                    "matched_issn": row["issn_norm"],
                    "before": before,
                    "after": {
                        "issn": target.get("issn", ""),
                        "eissn": target.get("eissn", ""),
                        "cn": target.get("cn", ""),
                        "sponsor": target.get("sponsor", ""),
                    },
                    "source_file": row.get("source_file", ""),
                    "source_title": row.get("source_title", ""),
                }
            )

    output_rows = [doc for doc in journals if id(doc) not in remove_ids]
    domestic_rows = [doc for doc in output_rows if is_domestic(doc)]
    missing_issn = [doc.get("title", "") for doc in domestic_rows if not norm_issn(doc.get("issn"))]
    missing_eissn = [doc.get("title", "") for doc in domestic_rows if not norm_issn(doc.get("eissn"))]

    report = {
        "mode": "write" if args.write else "dry-run",
        "input": str(args.input.relative_to(ROOT) if args.input.is_relative_to(ROOT) else args.input),
        "source_dir": str(args.source_dir.relative_to(ROOT) if args.source_dir.is_relative_to(ROOT) else args.source_dir),
        "source_files": [path.name for path in sorted(args.source_dir.glob("*.xlsx"))],
        "source_rows": len(sources),
        "title_index_keys": len(by_title),
        "ambiguous_title_keys": len(ambiguous),
        "before_rows": len(journals),
        "after_rows": len(output_rows),
        "updated_records": len(updates),
        "merged_records_removed": len(merges),
        "domestic_rows_after": len(domestic_rows),
        "domestic_missing_issn_after": len(missing_issn),
        "domestic_missing_eissn_after": len(missing_eissn),
        "fill_eissn_from_issn": fill_eissn_from_issn,
        "updates_sample": updates[:25],
        "merges_sample": merges[:25],
        "missing_issn_sample": missing_issn[:100],
        "missing_eissn_sample": missing_eissn[:100],
        "generated_at": datetime.now().isoformat(timespec="seconds"),
    }

    if args.write:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        backup = args.input.with_name(f"{args.input.stem}.pre-domestic-issn-{stamp}{args.input.suffix}")
        shutil.copy2(args.input, backup)
        write_jsonl(args.input, output_rows)
        report["backup"] = str(backup.relative_to(ROOT) if backup.is_relative_to(ROOT) else backup)

    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
