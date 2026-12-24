// Client-side locale overlay for invention.cards.
// Keeps static/asimov.tsv and static/stories.json untouched (canon) and loads
// static/i18n/<lang>.json only when a non-English locale is active.
//
// Resolution order:
//   1. URL path prefix /<lang>/... (Phase 2 static SEO pages)
//   2. Query parameter ?lang=<code>
//   3. Saved preference in localStorage ("invention.locale")
//   4. Browser navigator.languages (e.g. id*, in*, ms* -> id)
//   5. Fallback "en"

const LS_KEY = "invention.locale";

// Locale registry. To activate zh-Hans later, add static/i18n/zh-Hans.json and
// set enabled: true here — fonts, year formatting, and CJK search hooks are ready.
const ALL_LOCALES = [
  {
    code: "en",
    htmlLang: "en",
    shortLabel: "EN",
    nativeName: "English",
    matchPrefixes: ["en"],
    enabled: true,
    cjkFontUrl: null,
  },
  {
    code: "id",
    htmlLang: "id",
    shortLabel: "ID",
    nativeName: "Bahasa Indonesia",
    // Also auto-serve Malay (ms*) and legacy Indonesian code (in*).
    matchPrefixes: ["id", "in", "ms"],
    enabled: true,
    cjkFontUrl: null,
  },
  {
    code: "zh-Hans",
    htmlLang: "zh-Hans",
    shortLabel: "中文",
    nativeName: "简体中文",
    matchPrefixes: ["zh"],
    enabled: false,
    cjkFontUrl:
      "https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;600&display=swap",
  },
];

export const DEFAULT_LOCALE = "en";
export const SUPPORTED_LOCALES = ALL_LOCALES.filter((l) => l.enabled);

const BY_CODE = new Map(
  SUPPORTED_LOCALES.map((l) => [l.code.toLowerCase(), l])
);

// Built-in English UI strings (zero network fetch for English visitors, and
// safe fallback for any missing key in a locale pack).
export const EN_UI = Object.freeze({
  siteTitle: "Invention Cards",
  siteTitleFull: "Invention & Discovery Cards",
  siteSubtitle:
    "A visual chronology of Asimov's ~1500 scientific inventions and discoveries.",
  actionStories: "Stories",
  actionRandom: "Random card",
  actionSearch: "Search",
  actionFeedback: "Say hi",
  actionHelp: "About this project",
  actionLanguage: "Language",
  actionShare: "Share card",
  shareCopied: "Link copied!",
  mobileBuiltOn: "Built on",
  mobileLedTo: "Led to",
  mobileStoryStep: "{current} / {total}",
  mobileStoryExit: "Exit story",
  mobileStoryCta: "Story: {title}",
  searchPlaceholder: "Search…",
  searchNoMatches: "No matches.",
  searchMore: "+{count} more",
  onboardHint: "Drag to pan, scroll to zoom",
  storyPrevStep: "Previous step",
  storyNextStep: "Next step",
  storyNoStories: "No stories yet.",
  storyCloseTitle: "Close (Esc)",
  storyExploreChip: "Explore the {title} story",
  storyExploreChipTitle: 'Open the "{title}" story',
  storyLeaveTitle: 'Leave "{title}"?',
  storyLeaveAction: "Leave story",
  storyLeaveTheStory: "Leave the story",
  storyStay: "Stay",
  storyFallbackName: "this story",
  storyOtherSingle: "This card is part of a different story.",
  storyOtherMulti: "This card is part of {count} other stories.",
  storySwitchTo: 'Switch to "{title}"',
  storyNotPartOf: '{card} isn\'t part of "{story}". Leave the story?',
  eraAsimovEnd: "{year} · end of Asimov's chronology",
  eraToday: "Today · {year}",
  minimapAria: "Minimap: click or drag to move around the timeline",
  feedbackDismiss: "Dismiss",
  feedbackNudgeLede: "This is a passion project",
  feedbackNudgeBody:
    "I built this because I love the history of technology — and I'd love to know if any of it lands for you. A one-tap reaction is plenty; a note is gold.",
  feedbackNudgeFooter: "— Boris (I read everything)",
  feedbackPopoverLede: "Hey — thanks for stopping by",
  feedbackPopoverBody:
    "Invention Cards is a labor of love. I'm passionate about the history of science and technology, and thought it would be fun to visualize. I promise I'll read what you write — a one-tap reaction is plenty, and any note is gold.",
  feedbackPopoverFooter: "— Boris",
  feedbackChipEnjoying: "Enjoying this",
  feedbackChipIssue: "Spotted something off",
  feedbackChipIdea: "Have an idea",
  feedbackStep2Title: "Want to say more?",
  feedbackStep2Placeholder: "Totally optional — even a few words help.",
  feedbackStep2EnjoyingTitle: "Glad you're enjoying it! Anything in particular?",
  feedbackStep2EnjoyingPlaceholder:
    "A favorite card, something that surprised you… totally optional.",
  feedbackEmailPlaceholder: "Email (optional, if you'd like a reply)",
  feedbackSkip: "No thanks",
  feedbackSend: "Send",
  feedbackToastEnjoying: "Thanks — glad you're here.",
  feedbackToastDefault: "Got it — thank you.",
  feedbackToastError: "Couldn't send — try again later.",
});

export const EN_FIELDS = Object.freeze({
  general: "General",
  science: "Science",
  space: "Space",
  math: "Math",
  culture: "Culture",
  war: "War",
  design: "Design",
  geography: "Geography",
  unknown: "Other",
});

let activeLocale = DEFAULT_LOCALE;
let activePack = null;
const packCache = new Map();
const listeners = new Set();
const loadedFontUrls = new Set();

export function getLocale() {
  return activeLocale;
}

export function getLocaleConfig(code = activeLocale) {
  return BY_CODE.get(String(code || "").toLowerCase()) || SUPPORTED_LOCALES[0];
}

export function isLocaleCode(segment) {
  if (!segment) return false;
  return BY_CODE.has(String(segment).toLowerCase());
}

function matchLocaleTag(tag) {
  if (!tag) return null;
  const clean = String(tag).trim().toLowerCase().replace(/_/g, "-");
  if (!clean) return null;
  if (BY_CODE.has(clean)) return BY_CODE.get(clean).code;
  const primary = clean.split("-")[0];
  for (const cfg of SUPPORTED_LOCALES) {
    if (cfg.matchPrefixes.includes(primary)) return cfg.code;
  }
  return null;
}

function getPathLocaleFromWindow() {
  const parts = window.location.pathname
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean);
  if (parts.length && isLocaleCode(parts[0])) {
    return BY_CODE.get(parts[0].toLowerCase()).code;
  }
  return null;
}

function getSavedLocale() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const cfg = BY_CODE.get(raw.toLowerCase());
    return cfg ? cfg.code : null;
  } catch {
    return null;
  }
}

function saveLocale(code) {
  try {
    localStorage.setItem(LS_KEY, code);
  } catch {
    /* private browsing */
  }
}

export function detectInitialLocale() {
  const fromPath = getPathLocaleFromWindow();
  if (fromPath) return { locale: fromPath, source: "path" };

  const params = new URLSearchParams(window.location.search);
  const queryLang = params.get("lang");
  if (queryLang) {
    const matched = matchLocaleTag(queryLang);
    if (matched) return { locale: matched, source: "query" };
  }

  const saved = getSavedLocale();
  if (saved) return { locale: saved, source: "storage" };

  const browserLangs =
    Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
  for (const tag of browserLangs) {
    const matched = matchLocaleTag(tag);
    if (matched) {
      return {
        locale: matched,
        source: matched === DEFAULT_LOCALE ? "browser-default" : "browser",
      };
    }
  }

  return { locale: DEFAULT_LOCALE, source: "default" };
}

function ensureLocaleFont(cfg) {
  if (!cfg || !cfg.cjkFontUrl || loadedFontUrls.has(cfg.cjkFontUrl)) return;
  loadedFontUrls.add(cfg.cjkFontUrl);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = cfg.cjkFontUrl;
  document.head.appendChild(link);
}

async function fetchLocalePack(code) {
  if (code === DEFAULT_LOCALE) return null;
  if (packCache.has(code)) return packCache.get(code);
  const url = `/static/i18n/${encodeURIComponent(code)}.json`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to load locale pack ${url}: HTTP ${resp.status}`);
  const data = await resp.json();
  packCache.set(code, data);
  return data;
}

function gtagEvent(name, params) {
  if (typeof window.gtag === "function") window.gtag("event", name, params || {});
}

function setGtagLocale(locale) {
  if (typeof window.gtag === "function") {
    window.gtag("set", "user_properties", { site_locale: locale });
  }
}

export async function initI18n() {
  const { locale, source } = detectInitialLocale();
  await activateLocale(locale, { persist: false, notify: false });
  if (source === "browser" && locale !== DEFAULT_LOCALE) {
    gtagEvent("locale_auto", { locale });
  }
  return { locale: activeLocale, source };
}

async function activateLocale(code, { persist = true, notify = true } = {}) {
  const cfg = getLocaleConfig(code);
  const target = cfg.code;
  let pack = null;
  if (target !== DEFAULT_LOCALE) {
    try {
      pack = await fetchLocalePack(target);
    } catch (e) {
      console.warn("i18n: falling back to English:", e);
      activeLocale = DEFAULT_LOCALE;
      activePack = null;
      document.documentElement.lang = DEFAULT_LOCALE;
      setGtagLocale(DEFAULT_LOCALE);
      applyStaticDomI18n();
      return activeLocale;
    }
  }
  activeLocale = target;
  activePack = pack;
  ensureLocaleFont(cfg);
  document.documentElement.lang = cfg.htmlLang;
  setGtagLocale(activeLocale);
  if (persist) saveLocale(target);
  applyStaticDomI18n();
  if (notify) {
    for (const fn of listeners) {
      try {
        await fn(activeLocale);
      } catch (e) {
        console.error("i18n listener error:", e);
      }
    }
  }
  return activeLocale;
}

export async function setLocale(code) {
  const cfg = getLocaleConfig(code);
  if (cfg.code === activeLocale) return activeLocale;
  // Sync URL with the selected locale: on production rewrite between /... and
  // /<lang>/... so shared links carry localized OG tags and canonical URLs;
  // on localhost keep the pathname intact and sync ?lang= if present.
  try {
    const u = new URL(window.location.href);
    const isLocal =
      u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (isLocal) {
      if (u.searchParams.has("lang")) {
        if (cfg.code === DEFAULT_LOCALE) u.searchParams.delete("lang");
        else u.searchParams.set("lang", cfg.code);
      }
      history.replaceState(null, "", u.pathname + u.search + u.hash);
    } else {
      let parts = u.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
      if (parts.length && isLocaleCode(parts[0])) {
        parts = parts.slice(1);
      }
      const basePath = parts.length ? `/${parts.join("/")}/` : "/";
      const nextPath =
        cfg.code === DEFAULT_LOCALE
          ? basePath
          : `/${cfg.code}${basePath}`;
      u.searchParams.delete("lang");
      history.replaceState(null, "", nextPath + u.search + u.hash);
    }
  } catch {
    /* ignore */
  }
  const prev = activeLocale;
  await activateLocale(cfg.code, { persist: true, notify: true });
  gtagEvent("locale_change", { from: prev, to: activeLocale });
  return activeLocale;
}

export function onLocaleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function t(key, vars = null) {
  let str =
    (activePack && activePack.ui && activePack.ui[key]) ||
    EN_UI[key] ||
    key;
  if (vars) {
    str = str.replace(/\{(\w+)\}/g, (_, k) =>
      vars[k] != null ? String(vars[k]) : `{${k}}`
    );
  }
  return str;
}

export function tField(fieldRaw) {
  const key = (String(fieldRaw || "").split(":")[0] || "unknown")
    .trim()
    .toLowerCase();
  return (
    (activePack && activePack.fields && activePack.fields[key]) ||
    EN_FIELDS[key] ||
    key
  );
}

export function tLocation(locRaw) {
  if (!locRaw) return "";
  const trimmed = String(locRaw).trim();
  if (!activePack || !activePack.locations) return trimmed;
  return activePack.locations[trimmed] || trimmed;
}

export function tInventor(invRaw) {
  if (!invRaw) return "";
  const trimmed = String(invRaw).trim();
  if (!activePack) return trimmed;
  if (activePack.inventors && activePack.inventors[trimmed]) {
    return activePack.inventors[trimmed];
  }
  let out = trimmed;
  const rules = activePack.inventorRules;
  if (Array.isArray(rules)) {
    for (const [pattern, replacement] of rules) {
      out = out.replace(new RegExp(pattern, "g"), replacement);
    }
  }
  return out;
}

export function getCardTranslation(id) {
  if (!activePack || !activePack.cards) return null;
  return activePack.cards[id] || null;
}

export function getStoryTranslation(slug) {
  if (!activePack || !activePack.stories) return null;
  return activePack.stories[slug] || null;
}

// Overlay localized fields onto graph nodes while preserving node.en for
// bilingual search and instant switching back to English.
export function applyLocaleToNodes(nodes) {
  for (const n of nodes) {
    if (!n.en) {
      n.en = {
        title: n.title,
        description: n.description,
        inventor: n.inventor,
        location: n.location,
      };
    }
    if (activeLocale === DEFAULT_LOCALE || !activePack) {
      n.title = n.en.title;
      n.description = n.en.description;
      n.inventor = n.en.inventor;
      n.location = n.en.location;
    } else {
      const tr = getCardTranslation(n.id);
      n.title = (tr && tr.title) || n.en.title;
      n.description = (tr && tr.description) || n.en.description;
      n.location = (tr && tr.location) || tLocation(n.en.location);
      n.inventor = (tr && tr.inventor) || tInventor(n.en.inventor);
    }
  }
}

export function applyLocaleToStories(stories) {
  for (const s of stories) {
    if (!s.en) {
      s.en = {
        title: s.title,
        blurb: s.blurb,
        edgeNotes: s.resolvedSteps.map((st) => st.edgeNote),
      };
    }
    if (activeLocale === DEFAULT_LOCALE || !activePack) {
      s.title = s.en.title;
      s.blurb = s.en.blurb;
      s.resolvedSteps.forEach((st, i) => {
        st.edgeNote = s.en.edgeNotes[i];
      });
    } else {
      const tr = getStoryTranslation(s.slug);
      s.title = (tr && tr.title) || s.en.title;
      s.blurb = (tr && tr.blurb) || s.en.blurb;
      const notes = (tr && tr.edgeNotes) || {};
      s.resolvedSteps.forEach((st, i) => {
        const id = st.node && st.node.id;
        st.edgeNote = (id && notes[id]) || s.en.edgeNotes[i];
      });
    }
  }
}

export function getTitleMeasureFont() {
  if (activeLocale === "zh-Hans") {
    return '13px "DM Serif Display", "Noto Serif SC", "Songti SC", "PingFang SC", "Microsoft YaHei", serif';
  }
  return '13px "DM Serif Display", serif';
}

export function applyStaticDomI18n() {
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll("[data-i18n-title]")) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of document.querySelectorAll("[data-i18n-aria]")) {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  }
  for (const el of document.querySelectorAll("[data-i18n-placeholder]")) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }
  const btn = document.getElementById("action-lang");
  if (btn) {
    const cfg = getLocaleConfig();
    const label = btn.querySelector(".lang-code");
    if (label) label.textContent = cfg.shortLabel;
    btn.title = `${t("actionLanguage")}: ${cfg.nativeName}`;
    btn.setAttribute("aria-label", `${t("actionLanguage")}: ${cfg.nativeName}`);
  }
  const menu = document.getElementById("lang-menu");
  if (menu) {
    for (const item of menu.querySelectorAll(".lang-option")) {
      const active = item.dataset.locale === activeLocale;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-checked", active ? "true" : "false");
    }
  }
}

let switcherBound = false;

export function initLocaleSwitcher() {
  if (switcherBound) return;
  const btn = document.getElementById("action-lang");
  const menu = document.getElementById("lang-menu");
  if (!btn || !menu) return;
  switcherBound = true;

  menu.innerHTML = "";
  for (const cfg of SUPPORTED_LOCALES) {
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = "lang-option";
    opt.dataset.locale = cfg.code;
    opt.setAttribute("role", "menuitemradio");
    opt.innerHTML = `<span class="lang-option-code">${cfg.shortLabel}</span><span class="lang-option-name">${cfg.nativeName}</span>`;
    opt.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.dataset.open = "false";
      btn.setAttribute("aria-expanded", "false");
      setLocale(cfg.code);
    });
    menu.appendChild(opt);
  }

  const closeMenu = () => {
    menu.dataset.open = "false";
    btn.setAttribute("aria-expanded", "false");
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const nextOpen = menu.dataset.open !== "true";
    // Close stories menu if open so dropdowns don't stack.
    const storiesMenu = document.getElementById("stories-menu");
    if (nextOpen && storiesMenu) storiesMenu.dataset.open = "false";
    menu.dataset.open = nextOpen ? "true" : "false";
    btn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
    if (nextOpen) {
      const r = btn.getBoundingClientRect();
      menu.style.top = `${Math.round(r.bottom + 8)}px`;
      menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    }
  });

  document.addEventListener("click", (e) => {
    if (menu.dataset.open === "true" && !menu.contains(e.target) && !btn.contains(e.target)) {
      closeMenu();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.dataset.open === "true") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    }
  }, true);

  applyStaticDomI18n();
}
