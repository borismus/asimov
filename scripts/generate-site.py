#!/usr/bin/env python3
import argparse
import csv
import dataclasses
import html
import json
import os
import re
import sys
import jinja2

SITE_NAME = "Invention & Discovery Cards"
SITE_DESCRIPTION = """A Civilization-inspired tech tree but for the real life history of science and discovery. Inventions and discoveries presented in illustrated Magic-style cards."""
SITE_ROOT = 'https://invention.cards'
# Sitemap <lastmod>. Bump this (YYYY-MM-DD) whenever card/story page content
# materially changes — it's the signal that tells Google to re-crawl pages it
# last fetched months ago. Keep it a hand-set constant rather than today's date
# so every rebuild doesn't falsely claim every page just changed (which Google
# learns to ignore).
CONTENT_LASTMOD = '2026-12-24'

# Static locales built into the deploy artifact. "en" lives at the root (/),
# while each non-default locale lives under /<code/> (Phase 2 static SEO pages)
# and reads its translations from static/i18n/<code>.json.
STATIC_LOCALES = [
  {
    "code": "en",
    "html_lang": "en",
    "og_locale": "en_US",
    "url_prefix": "",
    "site_name": SITE_NAME,
    "site_description": SITE_DESCRIPTION,
    "label_built_on": "Built on",
    "label_led_to": "Led to",
    "label_stories": "Stories",
    "label_browse_all": "Browse all cards",
    "label_browse_short": "Browse all",
    "switch_lang_code": "id",
    "switch_lang_label": "Bahasa Indonesia",
  },
  {
    "code": "id",
    "html_lang": "id",
    "og_locale": "id_ID",
    "url_prefix": "/id",
    "site_name": "Kartu Penemuan & Temuan",
    "site_description": "Pohon teknologi sejarah nyata sains dan penemuan — ~1.500 penemuan ilmiah Asimov dalam kartu bergambar interaktif.",
    "label_built_on": "Berawal dari",
    "label_led_to": "Melahirkan",
    "label_stories": "Kisah",
    "label_browse_all": "Jelajahi semua kartu",
    "label_browse_short": "Semua kartu",
    "switch_lang_code": "en",
    "switch_lang_label": "English",
  },
]


@dataclasses.dataclass(frozen=True)
class Invention:
  id: str
  year: int
  title: str
  summary: str
  inventor: str = ""
  location: str = ""
  field: str = ""
  # The TSV's "Long Description" column (called "URL" until the sheet renamed
  # it): a fuller prose paragraph (verbatim/near-verbatim source text).
  # Rendered as the card page's SEO body beneath the card when present.
  detail: str = ""
  dependencies: tuple = ()


def _parse_year(raw):
  s = raw.strip().replace(",", "")
  m = re.match(r"^(-?\d+)\s*(BCE|CE)?$", s, flags=re.IGNORECASE)
  if not m:
    raise ValueError(f"unparseable year: {raw!r}")
  n = int(m.group(1))
  return -n if (m.group(2) or "").upper() == "BCE" else n


def format_year(year, locale="en"):
  # Mirror formatYear() in static/utils.js so server-rendered text matches the
  # live client app (and stays 1:1 across Phase 2 /<lang>/ static pages).
  if locale == "id":
    if year < 0:
      return f"{-year:,}".replace(",", ".") + " SM"
    return str(year)
  if locale == "zh-Hans":
    if year < 0:
      abs_y = -year
      if abs_y >= 10000 and abs_y % 10000 == 0:
        return f"公元前{abs_y // 10000}万年"
      return f"公元前{abs_y}年"
    return f"{year}年"
  if year < 0:
    return f"{-year:,} BCE"
  return str(year)


# Card geometry mirrors cardGeom in static/card.js (the single source of truth);
# keep these in sync if the card layout there changes. The SVG below is a Python
# port of the static renderCardSVG() in preview.html, so the no-JS page shows the
# same Magic-the-Gathering card the canvas draws (styled by static/card.css).
_CARD_W = 240
_CARD_MARGIN = 18
_CARD_MARGIN_IN = 16
_CARD_TITLE_BAR_H = 20
_CARD_IMG_W = 208
_CARD_IMG_H = _CARD_IMG_W * 2 / 3                            # 138.667 (locks 3:2)
_CARD_IMG_BOTTOM_Y = _CARD_TITLE_BAR_H + _CARD_IMG_H         # 158.667
_CARD_FULL_H = (_CARD_IMG_H + _CARD_TITLE_BAR_H * 2) + _CARD_IMG_H  # 317.333
_CARD_INVENTOR_Y = _CARD_IMG_BOTTOM_Y + 11                   # 169.667
_CARD_BODY_Y = _CARD_IMG_BOTTOM_Y + 16                       # 174.667
_CARD_FOOTER_H = 20
_CARD_FIELD_ICON_CX = _CARD_W - _CARD_MARGIN - 12 + 6        # 216


def _num(v):
  # Compact SVG coordinate (drop trailing zeros so 138.667 not 138.66666...).
  return f"{v:.3f}".rstrip("0").rstrip(".")


def _field_key(field):
  # Mirrors formatField() in static/utils.js (text before ':', lowercased) with
  # an 'unknown' fallback so the field-<key> class is never empty.
  return (field.split(":")[0] or "unknown").lower()


def render_card_svg(inv, locale="en"):
  W = _CARD_W
  H = _CARD_FULL_H
  body_h = H - _CARD_BODY_Y - _CARD_FOOTER_H
  f = _field_key(inv.field)

  def e(s):
    return html.escape(s or "", quote=True)

  image_href = f"/static/images/entries-v2/{inv.id}.jpg"
  field_icon_href = f"/static/images/fields/{f}.png"
  # One card per page, so a fixed clipPath id can't collide.
  clip_id = "card-fold-clip"
  return f'''<svg class="card field-{e(f)}" viewBox="0 0 {_num(W)} {_num(H)}" width="{_num(W)}" height="{_num(H)}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <clipPath id="{clip_id}" clipPathUnits="userSpaceOnUse">
      <rect x="0" y="{_num(_CARD_IMG_BOTTOM_Y)}" width="{_num(W)}" height="{_num(H - _CARD_IMG_BOTTOM_Y)}"/>
    </clipPath>
  </defs>
  <rect class="container" x="1" y="1" width="{_num(W - 2)}" height="{_num(H - 2)}" fill="white" stroke="black" stroke-width="2" rx="4"/>
  <g class="fold-clip" clip-path="url(#{clip_id})">
    <g class="fold-panel">
      <rect class="body-rect" x="{_num(_CARD_MARGIN_IN)}" y="{_num(_CARD_BODY_Y)}" width="{_num(_CARD_IMG_W)}" height="{_num(body_h)}" fill="transparent" stroke="black"/>
      <foreignObject class="body-text" x="{_num(_CARD_MARGIN_IN + 2)}" y="{_num(_CARD_BODY_Y + 2)}" width="{_num(_CARD_IMG_W - 4)}" height="{_num(body_h - 4)}" font-size="9">
        <div xmlns="http://www.w3.org/1999/xhtml" style="padding:1px;height:100%;font-family:Lora,serif;font-size:9px;line-height:1.35;color:#1a1a1a;hyphens:auto">{e(inv.summary)}</div>
      </foreignObject>
      <text class="middle-text" x="{_num(_CARD_MARGIN_IN)}" y="{_num(_CARD_INVENTOR_Y)}" font-size="10" fill="#111" font-family="Lora, serif">{e(inv.inventor)}</text>
      <text class="bottom-left" x="{_num(_CARD_MARGIN_IN)}" y="{_num(H - _CARD_FOOTER_H + 14)}" font-size="12" fill="#111" font-family="Lora, serif">{e(inv.location)}</text>
      <text class="bottom-right" x="{_num(W - _CARD_MARGIN_IN)}" y="{_num(H - _CARD_FOOTER_H + 14)}" font-size="12" text-anchor="end" fill="#111" font-family="Lora, serif">{e(format_year(inv.year, locale))}</text>
    </g>
  </g>
  <g class="image-layer">
    <rect class="image-rect" x="{_num(_CARD_MARGIN_IN)}" y="{_num(_CARD_TITLE_BAR_H)}" width="{_num(_CARD_IMG_W)}" height="{_num(_CARD_IMG_H)}" fill="transparent" stroke="black"/>
    <image x="{_num(_CARD_MARGIN_IN)}" y="{_num(_CARD_TITLE_BAR_H)}" width="{_num(_CARD_IMG_W)}" height="{_num(_CARD_IMG_H)}" preserveAspectRatio="xMidYMid slice" href="{e(image_href)}"/>
    <text class="title" x="{_num(_CARD_MARGIN_IN)}" y="13" font-size="13" fill="#111" font-family="DM Serif Display, serif">{e(inv.title or inv.id)}</text>
    <circle class="field-icon-bg" cx="{_num(_CARD_FIELD_ICON_CX)}" cy="10" r="6" fill="white" stroke="black"/>
    <image class="field-icon" x="{_num(_CARD_FIELD_ICON_CX - 5)}" y="5" width="10" height="10" href="{e(field_icon_href)}"/>
  </g>
</svg>'''


def load_stories(json_path):
  with open(json_path, encoding="utf-8") as f:
    return json.load(f)


def load_locale_pack(code):
  if code == "en":
    return None
  path = os.path.join("static", "i18n", f"{code}.json")
  if not os.path.exists(path):
    return None
  with open(path, encoding="utf-8") as f:
    return json.load(f)


def localize_inventor(inv_raw, pack):
  if not inv_raw or not pack:
    return inv_raw
  trimmed = inv_raw.strip()
  exact = (pack.get("inventors") or {}).get(trimmed)
  if exact:
    return exact
  out = trimmed
  for pattern, repl in (pack.get("inventorRules") or []):
    out = re.sub(pattern, repl, out)
  return out


def localize_invention(inv, pack, locale):
  if not pack:
    return inv
  card_tr = (pack.get("cards") or {}).get(inv.id) or {}
  title = card_tr.get("title") or inv.title
  summary = card_tr.get("description") or inv.summary
  location = card_tr.get("location") or (pack.get("locations") or {}).get(inv.location, inv.location)
  inventor = card_tr.get("inventor") or localize_inventor(inv.inventor, pack)
  # Keep non-English pages 100% in the target language (avoid mixing English
  # Long Description prose onto lang="id" pages). Append a clean localized
  # provenance sentence when inventor/location are known.
  detail = card_tr.get("detail") or summary
  if locale == "id" and not card_tr.get("detail"):
    year_s = format_year(inv.year, locale)
    meta_bits = []
    if inventor:
      meta_bits.append(f"Tokoh: {inventor}")
    if location:
      meta_bits.append(f"Lokasi: {location}")
    meta_bits.append(f"Tahun: {year_s}")
    detail = f"{summary} ({'; '.join(meta_bits)}.)"
  return dataclasses.replace(
    inv,
    title=title,
    summary=summary,
    inventor=inventor,
    location=location,
    detail=detail,
  )


def localize_stories(stories, pack):
  if not pack:
    return stories
  tr_stories = pack.get("stories") or {}
  out = []
  for s in stories:
    slug = (s.get("slug") or "").strip()
    tr = tr_stories.get(slug) or {}
    notes = tr.get("edgeNotes") or {}
    steps = []
    for st in s.get("steps", []):
      sid = (st.get("id") or "").strip()
      steps.append({
        "id": sid,
        "edge_note": notes.get(sid) if sid in notes else st.get("edge_note"),
      })
    out.append({
      "slug": slug,
      "title": tr.get("title") or s.get("title") or slug,
      "blurb": tr.get("blurb") or s.get("blurb") or "",
      "steps": steps,
    })
  return out


def localize_field_label(field_raw, pack):
  key = _field_key(field_raw)
  if pack and (pack.get("fields") or {}).get(key):
    return pack["fields"][key]
  return (field_raw.split(":", 1)[0].strip() or "Other")


def load_inventions(tsv_path):
  out = []
  with open(tsv_path, newline="", encoding="utf-8") as f:
    for row in csv.DictReader(
        f,
        delimiter="\t",
        quoting=csv.QUOTE_NONE,
        escapechar="\\",
    ):
      iid = (row.get("ID") or "").strip()
      if not iid:
        continue
      try:
        year = _parse_year((row.get("Year") or "").strip())
      except ValueError as e:
        print(f"  skipping {iid}: {e}", file=sys.stderr)
        continue
      deps = tuple(
        d.strip()
        for d in (row.get("Dependencies") or "").split(",")
        if d.strip()
      )
      out.append(Invention(
        id=iid,
        year=year,
        title=(row.get("Title") or "").strip(),
        summary=(row.get("Description") or "").strip(),
        inventor=(row.get("Inventor") or "").strip(),
        location=(row.get("Location") or "").strip(),
        field=(row.get("Field") or "").strip(),
        detail=(row.get("Long Description") or row.get("URL") or "").strip(),
        dependencies=deps,
      ))
  return out


def copy_static(out_dir):
  # Mirror static/ into out_dir/static/. rsync with --exclude=originals/ keeps
  # the multi-GB image-gen originals (static/images/entries-v2/originals/) out
  # of the deploy artifact — the site only serves the 720x480 JPGs alongside.
  os.makedirs(os.path.join(out_dir, "static"), exist_ok=True)
  os.system(f"rsync -a --delete --exclude='originals/' ./static/ {out_dir}/static/")


def load_template(template_path):
  templateLoader = jinja2.FileSystemLoader(searchpath="./")
  # autoescape so card titles/descriptions with &, <, or quotes are safe in
  # both attributes (e.g. <meta content="...">) and the body content block.
  # The JSON-LD block opts out via the `| safe` filter.
  templateEnv = jinja2.Environment(loader=templateLoader, autoescape=True)
  template = templateEnv.get_template(template_path)
  return template


def hreflang_alternates(rel_path):
  # rel_path is "/" or "/fire/" or "/story/knights/" or "/browse/".
  clean = rel_path if rel_path.startswith("/") else f"/{rel_path}"
  if not clean.endswith("/"):
    clean += "/"
  alts = []
  for loc in STATIC_LOCALES:
    prefix = loc["url_prefix"]
    href = f"{SITE_ROOT}{prefix}{clean}"
    alts.append({"hreflang": loc["html_lang"], "href": href})
  alts.append({"hreflang": "x-default", "href": f"{SITE_ROOT}{clean}"})
  return alts


def switch_lang_href(loc_cfg, rel_path):
  clean = rel_path if rel_path.startswith("/") else f"/{rel_path}"
  if not clean.endswith("/"):
    clean += "/"
  target_code = loc_cfg["switch_lang_code"]
  target = next((l for l in STATIC_LOCALES if l["code"] == target_code), None)
  if not target:
    return ""
  return f"{target['url_prefix']}{clean}"


def generate_sitemap(inventions, stories):
  # Multilingual sitemap with reciprocal xhtml:link hreflang alternates on
  # every canonical URL (en at /, id at /id/).
  out = '''<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
  xmlns:xhtml="http://www.w3.org/1999/xhtml"
  xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
'''

  def url_block(rel_path, image_id=None):
    alts = hreflang_alternates(rel_path)
    alt_xml = "".join(
      f'    <xhtml:link rel="alternate" hreflang="{a["hreflang"]}" href="{a["href"]}"/>\n'
      for a in alts
    )
    img_xml = (
      f'    <image:image>\n'
      f'      <image:loc>{SITE_ROOT}/static/images/entries-v2/{image_id}.jpg</image:loc>\n'
      f'    </image:image>\n'
      if image_id else ""
    )
    blocks = []
    for loc in STATIC_LOCALES:
      loc_url = f"{SITE_ROOT}{loc['url_prefix']}{rel_path}"
      blocks.append(
        f'  <url>\n'
        f'    <loc>{loc_url}</loc>\n'
        f'    <lastmod>{CONTENT_LASTMOD}</lastmod>\n'
        f'{alt_xml}{img_xml}'
        f'  </url>\n'
      )
    return "".join(blocks)

  out += url_block("/")
  out += url_block("/browse/")
  for story in stories:
    slug = (story.get("slug") or "").strip()
    if not slug:
      continue
    out += url_block(f"/story/{slug}/")
  for invention in inventions:
    out += url_block(f"/{invention.id}/", image_id=invention.id)
  out += '</urlset>\n'
  return out


def render_locale_site(out_dir, template, base_inventions, base_stories, loc_cfg):
  code = loc_cfg["code"]
  prefix = loc_cfg["url_prefix"]
  locale_root = os.path.join(out_dir, code) if prefix else out_dir
  os.makedirs(locale_root, exist_ok=True)

  pack = load_locale_pack(code)
  inventions = [localize_invention(inv, pack, code) for inv in base_inventions]
  stories = localize_stories(base_stories, pack)

  by_id = {inv.id: inv for inv in inventions}
  reverse_deps = {}
  for inv in inventions:
    for dep in inv.dependencies:
      reverse_deps.setdefault(dep, []).append(inv.id)

  def link_list(ids):
    return [{"id": i, "title": by_id[i].title} for i in ids if i in by_id]

  story_membership = {}
  for story in stories:
    slug = (story.get("slug") or "").strip()
    title = (story.get("title") or slug).strip()
    if not slug:
      continue
    seen = set()
    for step in story.get("steps", []):
      sid = (step.get("id") or "").strip()
      if sid in seen:
        continue
      seen.add(sid)
      story_membership.setdefault(sid, []).append({"slug": slug, "title": title})

  common = {
    "html_lang": loc_cfg["html_lang"],
    "og_locale": loc_cfg["og_locale"],
    "url_prefix": prefix,
    "site_name": loc_cfg["site_name"],
    "label_built_on": loc_cfg["label_built_on"],
    "label_led_to": loc_cfg["label_led_to"],
    "label_stories": loc_cfg["label_stories"],
    "label_browse_all": loc_cfg["label_browse_all"],
    "label_browse_short": loc_cfg["label_browse_short"],
    "switch_lang_code": loc_cfg["switch_lang_code"],
    "switch_lang_label": loc_cfg["switch_lang_label"],
  }

  root_image = f"{SITE_ROOT}/static/images/entries-v2/fire.jpg"
  site_name = loc_cfg["site_name"]
  site_desc = loc_cfg["site_description"]

  print(f"[{code}] Generating {len(inventions)} card pages in {locale_root}...")
  for invention in inventions:
    invention_dir = os.path.join(locale_root, invention.id)
    os.makedirs(invention_dir, exist_ok=True)

    rel_path = f"/{invention.id}/"
    year_display = format_year(invention.year, code)
    page_title = f"{invention.title} ({year_display}) — {site_name}"
    canonical = f"{SITE_ROOT}{prefix}{rel_path}"
    image_url = f"{SITE_ROOT}/static/images/entries-v2/{invention.id}.jpg"
    jsonld = {
      "@context": "https://schema.org",
      "@type": "Article",
      "inLanguage": loc_cfg["html_lang"],
      "headline": f"{invention.title} ({year_display})",
      "description": invention.summary,
      "image": image_url,
      "url": canonical,
      "author": {"@type": "Person", "name": "Boris Smus"},
      "publisher": {"@type": "Organization", "name": site_name},
    }
    data = {
      **common,
      "content_kind": "card",
      "title": page_title,
      "heading": invention.title,
      "description": invention.summary,
      "canonical_url": canonical,
      "alternates": hreflang_alternates(rel_path),
      "switch_lang_href": switch_lang_href(loc_cfg, rel_path),
      "card_image_url": image_url,
      "og_type": "article",
      "jsonld": json.dumps(jsonld, ensure_ascii=False),
      "year_display": year_display,
      "field": localize_field_label(invention.field, pack),
      "inventor": invention.inventor,
      "location": invention.location,
      "detail": invention.detail,
      "built_on": link_list(invention.dependencies),
      "led_to": link_list(reverse_deps.get(invention.id, [])),
      "part_of": story_membership.get(invention.id, []),
      "card_svg": render_card_svg(invention, code),
    }
    with open(os.path.join(invention_dir, "index.html"), "w", encoding="utf-8") as f:
      f.write(template.render(data))

  # Root index (and 404.html for the default locale)
  print(f"[{code}] Creating root index.html...")
  root_canonical = f"{SITE_ROOT}{prefix}/"
  root_jsonld = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "inLanguage": loc_cfg["html_lang"],
    "name": site_name,
    "description": site_desc,
    "url": root_canonical,
  }
  root_data = {
    **common,
    "content_kind": "root",
    "title": site_name,
    "heading": site_name,
    "description": site_desc,
    "canonical_url": root_canonical,
    "alternates": hreflang_alternates("/"),
    "switch_lang_href": switch_lang_href(loc_cfg, "/"),
    "card_image_url": root_image,
    "og_type": "website",
    "jsonld": json.dumps(root_jsonld, ensure_ascii=False),
    "stories": [
      {
        "slug": (s.get("slug") or "").strip(),
        "title": (s.get("title") or "").strip(),
        "blurb": (s.get("blurb") or "").strip(),
      }
      for s in stories
      if (s.get("slug") or "").strip()
    ],
  }
  root_html = template.render(root_data)
  with open(os.path.join(locale_root, "index.html"), "w", encoding="utf-8") as f:
    f.write(root_html)
  if not prefix:
    with open(os.path.join(out_dir, "404.html"), "w", encoding="utf-8") as f:
      f.write(root_html)

  # Story deep links
  for story in stories:
    slug = (story.get("slug") or "").strip()
    if not slug:
      continue
    title = (story.get("title") or slug).strip()
    blurb = (story.get("blurb") or site_desc).strip()
    story_dir = os.path.join(locale_root, "story", slug)
    os.makedirs(story_dir, exist_ok=True)
    rel_path = f"/story/{slug}/"
    canonical = f"{SITE_ROOT}{prefix}{rel_path}"
    steps = []
    for step in story.get("steps", []):
      sid = (step.get("id") or "").strip()
      if sid not in by_id:
        continue
      steps.append({
        "id": sid,
        "title": by_id[sid].title,
        "edge_note": (step.get("edge_note") or "").strip(),
      })
    story_image = (
      f"{SITE_ROOT}/static/images/entries-v2/{steps[0]['id']}.jpg"
      if steps else root_image
    )
    story_jsonld = {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "inLanguage": loc_cfg["html_lang"],
      "name": title,
      "description": blurb,
      "url": canonical,
      "isPartOf": {"@type": "WebSite", "name": site_name, "url": root_canonical},
    }
    story_data = {
      **common,
      "content_kind": "story",
      "title": f"{title} — {site_name}",
      "heading": title,
      "description": blurb,
      "canonical_url": canonical,
      "alternates": hreflang_alternates(rel_path),
      "switch_lang_href": switch_lang_href(loc_cfg, rel_path),
      "card_image_url": story_image,
      "og_type": "website",
      "jsonld": json.dumps(story_jsonld, ensure_ascii=False),
      "steps": steps,
    }
    with open(os.path.join(story_dir, "index.html"), "w", encoding="utf-8") as f:
      f.write(template.render(story_data))

  # Browse index
  print(f"[{code}] Creating {prefix}/browse/index.html...")
  groups = {}
  for inv in inventions:
    top_field = localize_field_label(inv.field, pack)
    groups.setdefault(top_field, []).append(inv)
  browse_groups = [
    {
      "field": field,
      "cards": [
        {"id": inv.id, "title": inv.title, "year_display": format_year(inv.year, code)}
        for inv in sorted(items, key=lambda i: i.year)
      ],
    }
    for field, items in sorted(groups.items())
  ]
  rel_path = "/browse/"
  browse_canonical = f"{SITE_ROOT}{prefix}{rel_path}"
  browse_heading = loc_cfg["label_browse_all"]
  browse_jsonld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "inLanguage": loc_cfg["html_lang"],
    "name": f"{browse_heading} — {site_name}",
    "description": site_desc,
    "url": browse_canonical,
    "isPartOf": {"@type": "WebSite", "name": site_name, "url": root_canonical},
  }
  browse_data = {
    **common,
    "content_kind": "browse",
    "title": f"{browse_heading} — {site_name}",
    "heading": browse_heading,
    "description": site_desc,
    "canonical_url": browse_canonical,
    "alternates": hreflang_alternates(rel_path),
    "switch_lang_href": switch_lang_href(loc_cfg, rel_path),
    "card_image_url": root_image,
    "og_type": "website",
    "jsonld": json.dumps(browse_jsonld, ensure_ascii=False),
    "browse_groups": browse_groups,
  }
  browse_dir = os.path.join(locale_root, "browse")
  os.makedirs(browse_dir, exist_ok=True)
  with open(os.path.join(browse_dir, "index.html"), "w", encoding="utf-8") as f:
    f.write(template.render(browse_data))


if __name__ == "__main__":
  parser = argparse.ArgumentParser()
  parser.add_argument(
    "--out_dir", "-o", help="The path to the output directory.", default="/tmp/asimov"
  )
  args = parser.parse_args()

  inventions = load_inventions("static/asimov.tsv")
  stories = load_stories("static/stories.json")

  print(f"Deploying to {args.out_dir}...")
  os.makedirs(args.out_dir, exist_ok=True)

  print("Copying static assets...")
  copy_static(args.out_dir)

  template = load_template("index.jinja")

  for loc_cfg in STATIC_LOCALES:
    render_locale_site(args.out_dir, template, inventions, stories, loc_cfg)

  with open(os.path.join(args.out_dir, "sitemap.xml"), "w", encoding="utf-8") as f:
    f.write(generate_sitemap(inventions, stories))

  with open(os.path.join(args.out_dir, "robots.txt"), "w", encoding="utf-8") as f:
    f.write(f"Sitemap: {SITE_ROOT}/sitemap.xml\n")
