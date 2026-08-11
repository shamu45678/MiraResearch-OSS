#!/usr/bin/env python3
"""Enrich domestic journal records with CNKI journal-navigation metadata.

Source: scripts/out/cnki-journal-info-2023-11-30.csv
(GitHub doublessay/cnki-journal-info, scraped from CNKI journal navigation,
10860 rows; columns include 期刊名称/曾用刊名/主办单位/出版周期/ISSN/CN/出版地/
创刊时间/code/url).

Fills ONLY missing fields on domestic journal records:
  - issn (title-matched records that lack any ISSN)
  - cn (CN 刊号), sponsor (主办单位)
  - publication_period (出版周期), founded (创刊时间), publication_place (出版地)
  - cnki_code (刊码, enables c61.cnki.net cover CDN)

Matching: ISSN exact first; records without ISSN fall back to strict
normalized-title equality over 期刊名称+曾用刊名 (ambiguous keys skipped).
If a title-matched ISSN already exists on another record, domestic indexes are
merged into that record and the placeholder is dropped (same behavior as
enrich-domestic-issn.py). Dry-run by default; --write backs up the JSONL first.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INPUT = ROOT / "scripts" / "out" / "journals.import.json"
DEFAULT_SOURCE = ROOT / "scripts" / "out" / "cnki-journal-info-2023-11-30.csv"
DEFAULT_REPORT = ROOT / "scripts" / "out" / "domestic_cnki_enrich_report.json"

SOURCE_NAME = "CNKI journal navigation dataset (2023-11-30)"

DOMESTIC_ORDER = {"pku_core": 1, "cssci": 2, "cscd": 3}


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
    return bool(re.search(r"[一-鿿]", compact(value)))


def split_titles(value: Any) -> list[str]:
    return [compact(part) for part in re.split(r"[;&；｜|]", compact(value)) if compact(part)]


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text("\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n", encoding="utf-8")


def source_rows(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open(encoding="utf-8", newline="") as fh:
        for item in csv.DictReader(fh):
            title = compact(item.get("期刊名称"))
            if not title:
                continue
            item = {key: compact(value) for key, value in item.items() if key}
            item["issn_norm"] = norm_issn(item.get("ISSN"))
            item["source_title"] = title
            rows.append(item)
    return rows


def strip_paren_suffix(value: str) -> str:
    return re.sub(r"[（(][^）)]*[）)]\s*$", "", compact(value))


def build_indexes(rows: list[dict[str, Any]]):
    """Tiered title indexes: current name > paren-stripped base name > former names.

    Former names poison a flat index (a defunct title often equals another
    journal's current title), so each tier keeps its own ambiguity set and is
    only consulted when earlier tiers miss.
    """
    by_issn: dict[str, dict[str, Any]] = {}
    tiers: list[tuple[dict[str, dict[str, Any]], set[str]]] = [({}, set()), ({}, set()), ({}, set())]

    def add(tier: int, title: str, row: dict[str, Any]) -> None:
        key = norm_title(title)
        if not key:
            return
        index, ambiguous = tiers[tier]
        prev = index.get(key)
        if prev is not None and prev["issn_norm"] != row["issn_norm"]:
            ambiguous.add(key)
        else:
            index[key] = row

    for row in rows:
        if row["issn_norm"] and row["issn_norm"] not in by_issn:
            by_issn[row["issn_norm"]] = row
        name = row.get("期刊名称", "")
        add(0, name, row)
        base = strip_paren_suffix(name)
        if base and norm_title(base) != norm_title(name):
            add(1, base, row)
        for former in split_titles(row.get("曾用刊名")):
            add(2, former, row)
    return by_issn, tiers


def domestic_indexes(doc: dict[str, Any]) -> list[dict[str, Any]]:
    value = doc.get("domestic_indexes")
    return value if isinstance(value, list) else []


def is_domestic(doc: dict[str, Any]) -> bool:
    return bool(doc.get("domestic") or domestic_indexes(doc) or doc.get("domestic_index_labels"))


# Suffixes that mark a distinct journal identity (different region/language
# edition), not a mere disambiguator — never strip these from a record title.
IDENTITY_SUFFIX = re.compile(r"(台湾|臺灣|香港|澳门|澳門|藏文|维文|哈文|蒙文|(?<!中)英文)")

# Known OCR/parse glitches and renames in the domestic-index titles, mapped to
# the CNKI catalog name. Affects matching only — record titles are untouched.
MATCH_ALIASES = {
    "学术前沿": "人民论坛·学术前沿",
    "中华烧伤与创面修复杂志": "中华烧伤杂志",
    "介人放射学杂志": "介入放射学杂志",
    "南京师大学报(社会科学段)": "南京师大学报(社会科学版)",
    "深圳大学报(人文社会科学版)": "深圳大学学报(人文社会科学版)",
    "南昌大学学报(人大社会科学版)": "南昌大学学报(人文社会科学版)",
    "科技与：版": "科技与出版",
}
MATCH_ALIASES_NORM = {norm_title(k): v for k, v in MATCH_ALIASES.items()}


def doc_stripped_variants(title: str) -> list[str]:
    """Record-side fallback keys: drop a trailing paren note or dot-suffix."""
    text = compact(title)
    variants: list[str] = []
    m = re.search(r"[（(]([^）)]*)[）)]\s*$", text)
    if m and not IDENTITY_SUFFIX.search(m.group(1)):
        variants.append(re.sub(r"[（(][^）)]*[）)]\s*$", "", text))
    m = re.search(r"[.·．・]([^.·．・]{2,12})$", text)
    if m and not IDENTITY_SUFFIX.search(m.group(1)):
        variants.append(text[: m.start()])
    return [v for v in variants if compact(v)]


def match_by_title(doc: dict[str, Any], tiers) -> tuple[dict[str, Any] | None, int]:
    titles = [doc.get("title"), doc.get("alt_title")]
    titles.extend(item.get("title") for item in domestic_indexes(doc))
    titles.extend(item.get("raw_title") for item in domestic_indexes(doc))
    keys: list[str] = []
    stripped_keys: list[str] = []
    for title in titles:
        for part in split_titles(title):
            key = norm_title(part)
            if key and key not in keys:
                keys.append(key)
            alias = MATCH_ALIASES_NORM.get(key)
            if alias:
                alias_key = norm_title(alias)
                if alias_key and alias_key not in keys:
                    keys.append(alias_key)
            for variant in doc_stripped_variants(part):
                key = norm_title(variant)
                if key and key not in stripped_keys:
                    stripped_keys.append(key)
    for tier, (index, ambiguous) in enumerate(tiers):
        for key in keys:
            if key not in ambiguous and key in index:
                return index[key], tier
    # Stripped record titles only consult exact CNKI names (tier 0/1); former
    # names are too loose for a lossy key.
    for tier, (index, ambiguous) in enumerate(tiers[:2]):
        for key in stripped_keys:
            if key not in keys and key not in ambiguous and key in index:
                return index[key], 3 + tier
    return None, -1


# CSV column -> journal record field, filled only when the record field is empty.
INFO_FIELDS = [
    ("CN", "cn"),
    ("主办单位", "sponsor"),
    ("出版周期", "publication_period"),
    ("创刊时间", "founded"),
    ("出版地", "publication_place"),
    ("code", "cnki_code"),
]


def apply_info_fields(doc: dict[str, Any], row: dict[str, Any]) -> list[str]:
    filled: list[str] = []
    for src, dst in INFO_FIELDS:
        value = compact(row.get(src))
        if value and not compact(doc.get(dst)):
            doc[dst] = value
            filled.append(dst)
    if filled:
        doc["domestic_info_source"] = SOURCE_NAME
    return filled


def apply_issn(doc: dict[str, Any], row: dict[str, Any]) -> list[str]:
    filled: list[str] = []
    issn = row["issn_norm"]
    if issn and not norm_issn(doc.get("issn")):
        doc["issn"] = issn
        filled.append("issn")
    return filled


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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--write", action="store_true", help="Write updates. Default is dry-run stats only.")
    args = parser.parse_args()

    if not args.input.exists():
        raise SystemExit(f"Missing input: {args.input}")
    if not args.source.exists():
        raise SystemExit(f"Missing source: {args.source}")

    rows = source_rows(args.source)
    by_issn, tiers = build_indexes(rows)
    journals = read_jsonl(args.input)

    catalog_by_issn: dict[str, list[dict[str, Any]]] = {}
    for doc in journals:
        for value in (doc.get("issn"), doc.get("eissn")):
            issn = norm_issn(value)
            if issn:
                catalog_by_issn.setdefault(issn, []).append(doc)

    updates: list[dict[str, Any]] = []
    merges: list[dict[str, Any]] = []
    skipped_no_match: list[str] = []
    remove_ids: set[int] = set()
    field_counts: dict[str, int] = {}

    for doc in journals:
        if id(doc) in remove_ids or not is_domestic(doc):
            continue

        row = None
        tier = -1
        for value in (doc.get("issn"), doc.get("eissn")):
            issn = norm_issn(value)
            if issn and issn in by_issn:
                row = by_issn[issn]
                break

        had_issn = bool(norm_issn(doc.get("issn")) or norm_issn(doc.get("eissn")))
        if row is None:
            row, tier = match_by_title(doc, tiers)
            if row is not None and had_issn and row["issn_norm"]:
                doc_issns = {norm_issn(doc.get("issn")), norm_issn(doc.get("eissn"))}
                if row["issn_norm"] not in doc_issns:
                    row = None  # title collides but ISSNs disagree — do not trust
        if row is None:
            if not had_issn:
                skipped_no_match.append(compact(doc.get("title")))
            continue

        target = doc
        if not had_issn and row["issn_norm"]:
            candidates = [item for item in catalog_by_issn.get(row["issn_norm"], []) if item is not doc]
            if candidates:
                target = candidates[0]

        if target is doc:
            filled = apply_info_fields(doc, row)
            if not had_issn:
                filled += apply_issn(doc, row)
                for value in (doc.get("issn"), doc.get("eissn")):
                    issn = norm_issn(value)
                    if issn and doc not in catalog_by_issn.get(issn, []):
                        catalog_by_issn.setdefault(issn, []).append(doc)
            if filled:
                for field in filled:
                    field_counts[field] = field_counts.get(field, 0) + 1
                updates.append(
                    {
                        "title": compact(doc.get("title")),
                        "id": doc.get("_id", ""),
                        "filled": filled,
                        "source_title": row["source_title"],
                        "match": "issn" if tier < 0 else f"title-tier{tier}",
                    }
                )
        else:
            filled = apply_info_fields(target, row)
            merge_domestic_indexes(target, doc)
            remove_ids.add(id(doc))
            for field in filled:
                field_counts[field] = field_counts.get(field, 0) + 1
            merges.append(
                {
                    "placeholder_title": compact(doc.get("title")),
                    "placeholder_id": doc.get("_id", ""),
                    "merged_into": target.get("_id", ""),
                    "target_title": compact(target.get("title")),
                    "filled": filled,
                    "source_title": row["source_title"],
                }
            )

    kept = [doc for doc in journals if id(doc) not in remove_ids]

    report = {
        "mode": "write" if args.write else "dry-run",
        "input": str(args.input),
        "source": str(args.source),
        "source_rows": len(rows),
        "ambiguous_title_keys": [len(t[1]) for t in tiers],
        "before_rows": len(journals),
        "after_rows": len(kept),
        "updated_records": len(updates),
        "merged_records_removed": len(merges),
        "field_fill_counts": field_counts,
        "skipped_no_match": skipped_no_match,
        "merges": merges,
        "updates_sample": updates[:20],
    }

    if args.write:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        backup = args.input.with_name(f"journals.import.pre-cnki-enrich-{stamp}.json")
        shutil.copy2(args.input, backup)
        report["backup"] = str(backup)
        write_jsonl(args.input, kept)

    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k not in ("skipped_no_match", "merges", "updates_sample")}, ensure_ascii=False, indent=1))
    print("skipped_no_match:", len(skipped_no_match))
    print("report:", args.report)


if __name__ == "__main__":
    main()
