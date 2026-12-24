#!/usr/bin/env python3
"""Validate a locale pack (static/i18n/<lang>.json) against static/asimov.tsv,
static/stories.json, and static/i18n.js.

Checks:
  - 100% coverage of UI keys, field keys, unique TSV locations, stories + edge notes,
    and card IDs (unless --allow-missing-cards is passed).
  - Interpolation placeholders ({title}, {count}, etc.) match English UI keys.
  - Card-box & sticky-note length guardrails so translated text fits cleanly.
  - Suspicious untranslated strings (identical to English on long descriptions).

Usage:
  python3 scripts/validate-i18n.py id
  python3 scripts/validate-i18n.py id --allow-missing-cards
  python3 scripts/validate-i18n.py id --json-report /tmp/id_report.json
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TSV_PATH = ROOT / "static" / "asimov.tsv"
STORIES_PATH = ROOT / "static" / "stories.json"
I18N_JS_PATH = ROOT / "static" / "i18n.js"
I18N_DIR = ROOT / "static" / "i18n"

# Length guardrails (hard max / soft warn) matched to card.js & stories.js box geometry.
LIMITS = {
    "id": {
        "title_warn": 30,
        "title_max": 36,
        "desc_warn": 315,
        "desc_max": 345,
        "location_max": 30,
        "sticky_max": 180,
    },
    "zh-Hans": {
        "title_warn": 12,
        "title_max": 14,
        "desc_warn": 140,
        "desc_max": 155,
        "location_max": 14,
        "sticky_max": 85,
    },
}
DEFAULT_LIMITS = LIMITS["id"]


def load_tsv():
    cards = {}
    locations = set()
    with open(TSV_PATH, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE, escapechar="\\"):
            cid = (row.get("ID") or "").strip()
            if not cid:
                continue
            loc = (row.get("Location") or "").strip()
            if loc:
                locations.add(loc)
            cards[cid] = {
                "title": (row.get("Title") or "").strip(),
                "description": (row.get("Description") or "").strip(),
                "inventor": (row.get("Inventor") or "").strip(),
                "location": loc,
            }
    return cards, sorted(locations)


def load_en_keys_from_js():
    text = I18N_JS_PATH.read_text(encoding="utf-8")

    def extract_object(name):
        m = re.search(rf"export const {name}\s*=\s*Object\.freeze\(\{{(.*?)\}}\);", text, re.S)
        if not m:
            raise RuntimeError(f"Could not locate {name} in {I18N_JS_PATH}")
        block = m.group(1)
        out = {}
        # Match key: "value" or key:\n "value" (single or double quoted)
        pat = re.compile(r"^\s*([a-zA-Z0-9_]+)\s*:\s*\n?\s*(['\"])((?:\\.|(?!\2).)*)\2", re.M)
        for km in pat.finditer(block):
            out[km.group(1)] = km.group(3)
        return out

    return extract_object("EN_UI"), extract_object("EN_FIELDS")


def placeholders(s: str) -> set[str]:
    return set(re.findall(r"\{(\w+)\}", s or ""))


def validate(locale: str, allow_missing_cards: bool = False):
    pack_path = I18N_DIR / f"{locale}.json"
    if not pack_path.exists():
        raise FileNotFoundError(f"Missing locale pack: {pack_path}")

    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    cards_en, locations_en = load_tsv()
    stories_en = json.loads(STORIES_PATH.read_text(encoding="utf-8"))
    en_ui, en_fields = load_en_keys_from_js()
    lim = LIMITS.get(locale, DEFAULT_LIMITS)

    errors: list[str] = []
    warnings: list[str] = []
    overflow_cards: list[dict] = []

    # 1. UI strings & placeholder parity
    ui = pack.get("ui") or {}
    for k, en_val in en_ui.items():
        if k not in ui or not str(ui[k]).strip():
            errors.append(f"ui.{k}: missing")
            continue
        ph_en = placeholders(en_val)
        ph_tr = placeholders(str(ui[k]))
        if ph_en != ph_tr:
            errors.append(f"ui.{k}: placeholder mismatch expected={sorted(ph_en)} got={sorted(ph_tr)}")

    # 2. Fields
    fields = pack.get("fields") or {}
    for k in en_fields:
        if k not in fields or not str(fields[k]).strip():
            errors.append(f"fields.{k}: missing")

    # 3. Locations
    locs = pack.get("locations") or {}
    for loc in locations_en:
        if loc not in locs or not str(locs[loc]).strip():
            errors.append(f"locations[{loc!r}]: missing")
        elif len(locs[loc]) > lim["location_max"]:
            errors.append(f"locations[{loc!r}]: too long ({len(locs[loc])} > {lim['location_max']}): {locs[loc]!r}")

    # 4. Stories & edge notes
    stories = pack.get("stories") or {}
    for s in stories_en:
        slug = s["slug"]
        tr_s = stories.get(slug)
        if not tr_s:
            errors.append(f"stories.{slug}: missing")
            continue
        if not (tr_s.get("title") or "").strip():
            errors.append(f"stories.{slug}.title: missing")
        if not (tr_s.get("blurb") or "").strip():
            errors.append(f"stories.{slug}.blurb: missing")
        tr_notes = tr_s.get("edgeNotes") or {}
        for st in s.get("steps", []):
            if not st.get("edge_note"):
                continue
            sid = st["id"]
            note = (tr_notes.get(sid) or "").strip()
            if not note:
                errors.append(f"stories.{slug}.edgeNotes.{sid}: missing")
            elif len(note) > lim["sticky_max"]:
                errors.append(
                    f"stories.{slug}.edgeNotes.{sid}: sticky too long ({len(note)} > {lim['sticky_max']}): {note!r}"
                )

    # 5. Cards
    tr_cards = pack.get("cards") or {}
    missing_card_ids = [cid for cid in cards_en if cid not in tr_cards]
    extra_card_ids = [cid for cid in tr_cards if cid not in cards_en]
    if extra_card_ids:
        warnings.append(f"{len(extra_card_ids)} extra card IDs not in TSV: {extra_card_ids[:5]}")
    if missing_card_ids and not allow_missing_cards:
        errors.append(f"{len(missing_card_ids)} missing card IDs (first 5: {missing_card_ids[:5]})")

    title_lens = []
    desc_lens = []
    for cid, tr in tr_cards.items():
        if cid not in cards_en:
            continue
        en = cards_en[cid]
        title = (tr.get("title") or "").strip()
        desc = (tr.get("description") or "").strip()
        if not title:
            errors.append(f"cards.{cid}.title: empty")
        if not desc:
            errors.append(f"cards.{cid}.description: empty")
        title_lens.append(len(title))
        desc_lens.append(len(desc))

        reasons = []
        if len(title) > lim["title_max"]:
            errors.append(f"cards.{cid}.title: too long ({len(title)} > {lim['title_max']}): {title!r}")
            reasons.append(f"title_len={len(title)}>{lim['title_max']}")
        elif len(title) > lim["title_warn"]:
            warnings.append(f"cards.{cid}.title: long ({len(title)}): {title!r}")

        if len(desc) > lim["desc_max"]:
            errors.append(f"cards.{cid}.description: too long ({len(desc)} > {lim['desc_max']})")
            reasons.append(f"desc_len={len(desc)}>{lim['desc_max']}")
        elif len(desc) > lim["desc_warn"]:
            warnings.append(f"cards.{cid}.description: long ({len(desc)})")

        if len(en["description"]) > 25 and desc.lower() == en["description"].lower():
            errors.append(f"cards.{cid}.description: identical to English")
            reasons.append("identical_to_en")

        if reasons:
            overflow_cards.append({
                "id": cid,
                "reasons": reasons,
                "en_title": en["title"],
                "en_description": en["description"],
                "title": title,
                "description": desc,
            })

    stats = {
        "locale": locale,
        "cards_total": len(cards_en),
        "cards_translated": len(cards_en) - len(missing_card_ids),
        "cards_missing": len(missing_card_ids),
        "title_max": max(title_lens) if title_lens else 0,
        "desc_max": max(desc_lens) if desc_lens else 0,
        "error_count": len(errors),
        "warning_count": len(warnings),
        "overflow_cards": overflow_cards,
    }
    return stats, errors, warnings


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("locale", help="Locale code, e.g. id or zh-Hans")
    ap.add_argument("--allow-missing-cards", action="store_true")
    ap.add_argument("--json-report", type=Path, default=None)
    args = ap.parse_args()

    stats, errors, warnings = validate(args.locale, allow_missing_cards=args.allow_missing_cards)
    print(
        f"[{stats['locale']}] cards={stats['cards_translated']}/{stats['cards_total']} "
        f"max_title={stats['title_max']} max_desc={stats['desc_max']} "
        f"errors={stats['error_count']} warnings={stats['warning_count']}"
    )
    if errors:
        print("\nErrors (first 30):")
        for e in errors[:30]:
            print("  -", e)
    if warnings:
        print(f"\nWarnings ({len(warnings)} total, first 10):")
        for w in warnings[:10]:
            print("  -", w)

    if args.json_report:
        args.json_report.write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")

    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
