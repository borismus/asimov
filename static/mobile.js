import { loadGraph, formatYear, formatYearShort } from "./utils.js";
import { initFeedback, setFeedbackContext } from "./feedback.js";
import { cardWidth, fullCardHeight, renderFullCard } from "./card.js";
import { searchHelper, minSearchChars } from "./search.js";
import { parseLocation, pushPath, buildShareUrl, isLocalhost } from "./routing.js";
import {
  initI18n,
  initLocaleSwitcher,
  applyLocaleToNodes,
  applyLocaleToStories,
  onLocaleChange,
  getLocale,
  t,
  tField,
} from "./i18n.js";


const DECK_DEPTH = 4;
const SEARCH_MIN_CHARS = 2;
const SEARCH_MAX_RESULTS = 30;

// Number of era ticks on the timeline. Stops are derived at init from the
// data — placed at evenly-spaced percentiles of the chronological sort so the
// bar always reads as "uniformly distributed inventions." 5 ticks at 0/25/
// 50/75/100% gives readable labels without crowding.
const ERA_TICK_COUNT = 5;
// A deliberate, slow swipe commits at SWIPE_DIST. A quick flick commits
// once it crosses SWIPE_FLICK_DIST as long as it's moving fast enough
// (SWIPE_FLICK_VELOCITY in px/ms) — same pattern as Tinder/Stories where
// the user can flick the card off without dragging it half-way across
// the screen.
const SWIPE_DIST = 45;
const SWIPE_FLICK_DIST = 18;
const SWIPE_FLICK_VELOCITY = 0.4;
const SWIPE_MAX_VERT = 100;
const TAP_MAX_MOVE = 8;
const TRANSITION_MS = 320;
const ROTATE_PER_PX = 0.05;
const DRAG_DIP_PER_PX = 0.04;
const DRAG_PROGRESS_RANGE = 200;

// Depth poses must mirror the CSS depth tiers (.slot[data-depth="N"]) in
// mobile.css. We re-encode them here so JS can interpolate between tiers
// during a drag, when CSS transitions are disabled (.slot.dragging).
const DEPTH_POSE = [
  { ty: 0, scale: 1, opacity: 1 },
  { ty: 14, scale: 0.955, opacity: 0.96 },
  { ty: 28, scale: 0.91, opacity: 0.88 },
  { ty: 42, scale: 0.865, opacity: 0.78 },
];
// Off-screen poses for cards introduced mid-drag (mirror the CSS classes
// .entering-bottom and .enter-from-right/left).
const ENTERING_BOTTOM_POSE = { ty: 80, scale: 0.8, opacity: 0 };
const ENTERING_FROM_RIGHT_POSE = { txPct: 130, ty: -8, rot: 14, scale: 0.94, opacity: 0 };
const ENTERING_FROM_LEFT_POSE = { txPct: -130, ty: -8, rot: -14, scale: 0.94, opacity: 0 };

const state = {
  nodes: [],
  links: [],
  nodesById: {},
  parentsById: new Map(),
  childrenById: new Map(),
  allSorted: [],
  sorted: [],
  index: 0,
  // Total count of nodes in the dataset — used to normalize the timeline
  // marker's position. Marker uses each node's chronoIndex so the dot moves
  // by an equal step per swipe regardless of how clustered the years are.
  chronoTotal: 0,
  // Curated stories catalog + active mobile story (null = full timeline deck).
  stories: [],
  storiesById: {},
  storiesByCardId: new Map(),
  story: null,
};

let deckEl = null;
let storyBarEl = null;
let cardBarEl = null;
let drag = null;
let committing = false;
let topWithHandlers = null;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOut(t) {
  return 1 - (1 - t) * (1 - t);
}

function lerpPose(from, to, t) {
  return {
    tx: lerp(from.tx ?? 0, to.tx ?? 0, t),
    txPct: lerp(from.txPct ?? 0, to.txPct ?? 0, t),
    ty: lerp(from.ty ?? 0, to.ty ?? 0, t),
    rot: lerp(from.rot ?? 0, to.rot ?? 0, t),
    scale: lerp(from.scale ?? 1, to.scale ?? 1, t),
    opacity: lerp(from.opacity ?? 1, to.opacity ?? 1, t),
  };
}

function applyPose(slot, p) {
  const tx = p.tx ?? 0;
  const txPct = p.txPct ?? 0;
  const ty = p.ty ?? 0;
  const rot = p.rot ?? 0;
  const scale = p.scale ?? 1;
  slot.style.transform =
    `translate(calc(${txPct}% + ${tx}px), ${ty}px) rotate(${rot}deg) scale(${scale})`;
  slot.style.opacity = String(p.opacity ?? 1);
}

function clearInlinePose(slot) {
  slot.style.transform = "";
  slot.style.opacity = "";
}

function compareYear(a, b) {
  return a.year - b.year || a.id.localeCompare(b.id);
}

// Mobile deck always reads chronologically — randomness is a dedicated button
// (which sets index) rather than a sort mode.
function deriveSorted() {
  return state.nodes.slice().sort(compareYear);
}

function parseHash() {
  const h = location.hash.replace(/^#/, "");
  if (!h) return null;
  const params = new URLSearchParams(h);
  const i = parseInt(params.get("i") || "", 10);
  const out = {};
  if (Number.isFinite(i) && i >= 0) out.index = i;
  return out;
}

function writeHash() {
  if (isLocalhost()) return;
  const params = new URLSearchParams();
  params.set("i", String(state.index));
  const next = "#" + params.toString();
  if (next !== location.hash) {
    history.replaceState(null, "", location.pathname + (location.search || "") + next);
  }
}

function updateDocumentTitle() {
  const siteName = t("siteTitleFull");
  if (state.story) {
    document.title = `${state.story.title} — ${siteName}`;
    return;
  }
  const node = state.sorted[state.index];
  document.title = node ? `${node.title} (${formatYear(node.year)}) — ${siteName}` : siteName;
}

// pushState the canonical /<id> or /story/<slug> path so back/forward
// navigates cleanly and reload restores you.
function pushCurrentPath() {
  if (state.story) {
    pushPath(`/story/${state.story.slug}`);
  } else {
    const node = state.sorted[state.index];
    if (node) pushPath(`/${node.id}`);
  }
  updateDocumentTitle();
}

// Position the timeline marker on a specific node — independent of
// state.index so the scrubber can drive it during a drag without a full
// deck rebuild on every pointermove.
function updateMarkerForNode(node) {
  const marker = document.getElementById("mobile-timeline-marker");
  if (!marker || !node) return;
  const pct = state.chronoTotal > 1
    ? (node.chronoIndex / (state.chronoTotal - 1)) * 100
    : 0;
  marker.style.left = pct + "%";
  const mlabel = marker.querySelector(".marker-label");
  if (!mlabel) return;
  mlabel.textContent = formatYearShort(node.year);
  // Edge-anchor the label when the dot is near 0% or 100% so the text doesn't
  // get clipped off the side of the timeline.
  if (pct < 8) {
    mlabel.style.left = "0";
    mlabel.style.right = "auto";
    mlabel.style.transform = "translateX(-4px)";
  } else if (pct > 92) {
    mlabel.style.left = "auto";
    mlabel.style.right = "0";
    mlabel.style.transform = "translateX(4px)";
  } else {
    mlabel.style.left = "50%";
    mlabel.style.right = "auto";
    mlabel.style.transform = "translateX(-50%)";
  }
}

function updateCounter() {
  const node = state.sorted[state.index];
  if (node) updateMarkerForNode(node);
  renderStoryBar();
  renderCardBar();
}

function showMobileToast(text) {
  const toastEl = document.getElementById("feedback-toast");
  if (!toastEl) return;
  toastEl.textContent = text;
  toastEl.hidden = false;
  requestAnimationFrame(() => toastEl.classList.add("feedback-toast--visible"));
  window.setTimeout(() => {
    toastEl.classList.remove("feedback-toast--visible");
    window.setTimeout(() => {
      toastEl.hidden = true;
    }, 220);
  }, 1600);
}

async function shareCurrentCard() {
  const node = state.sorted[state.index];
  if (!node) return;
  const route = state.story ? `/story/${state.story.slug}` : `/${node.id}`;
  const url = buildShareUrl(route);
  const title = state.story
    ? `${state.story.title} — ${t("siteTitleFull")}`
    : `${node.title} (${formatYear(node.year)}) — ${t("siteTitleFull")}`;
  const text = state.story ? (state.story.blurb || node.description) : node.description;

  const logShare = (method) => {
    if (typeof window.gtag === "function") {
      window.gtag("event", "share_card", {
        card_id: node.id,
        story_slug: state.story ? state.story.slug : "",
        locale: getLocale(),
        method,
      });
    }
  };

  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text, url });
      logShare("web_share");
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showMobileToast(t("shareCopied"));
    logShare("clipboard");
  } catch {
    showMobileToast(url);
    logShare("fallback");
  }
}

function buildStoryBar() {
  const header = document.getElementById("site-header");
  storyBarEl = document.createElement("div");
  storyBarEl.id = "mobile-story-bar";
  storyBarEl.hidden = true;
  if (header && header.parentNode) {
    header.parentNode.insertBefore(storyBarEl, header.nextSibling);
  }
}

function renderStoryBar() {
  if (!storyBarEl) return;
  if (!state.story) {
    storyBarEl.hidden = true;
    storyBarEl.innerHTML = "";
    return;
  }
  const step = state.story.resolvedSteps[state.index];
  const total = state.story.resolvedSteps.length;
  storyBarEl.hidden = false;
  storyBarEl.innerHTML = "";

  const head = document.createElement("div");
  head.className = "mobile-story-head";

  const title = document.createElement("span");
  title.className = "mobile-story-title";
  title.textContent = state.story.title;
  head.appendChild(title);

  const counter = document.createElement("span");
  counter.className = "mobile-story-step";
  counter.textContent = t("mobileStoryStep", { current: state.index + 1, total });
  head.appendChild(counter);

  const exitBtn = document.createElement("button");
  exitBtn.type = "button";
  exitBtn.className = "mobile-story-exit";
  exitBtn.setAttribute("aria-label", t("mobileStoryExit"));
  exitBtn.title = t("mobileStoryExit");
  exitBtn.textContent = "×";
  exitBtn.addEventListener("click", () => exitMobileStory());
  head.appendChild(exitBtn);
  storyBarEl.appendChild(head);

  const note = step && step.edgeNote;
  if (note) {
    const noteEl = document.createElement("p");
    noteEl.className = "mobile-story-note";
    noteEl.textContent = note;
    storyBarEl.appendChild(noteEl);
  }
}

function buildCardBar() {
  const container = document.getElementById("container");
  if (!container) return;
  cardBarEl = document.createElement("div");
  cardBarEl.id = "mobile-card-bar";
  container.appendChild(cardBarEl);
}

function renderCardBar() {
  if (!cardBarEl) return;
  const node = state.sorted[state.index];
  cardBarEl.innerHTML = "";
  if (!node) return;

  if (!state.story) {
    const stories = state.storiesByCardId.get(node.id) || [];
    const parents = state.parentsById.get(node.id) || [];
    const children = state.childrenById.get(node.id) || [];

    if (stories.length || parents.length || children.length) {
      const strip = document.createElement("div");
      strip.className = "mobile-relations";

      for (const s of stories) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mobile-rel-chip story";
        chip.textContent = t("mobileStoryCta", { title: s.title });
        chip.addEventListener("click", () => enterMobileStory(s.slug, { cardId: node.id }));
        strip.appendChild(chip);
      }

      for (const p of parents) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mobile-rel-chip parent";
        chip.title = `${t("mobileBuiltOn")}: ${p.title}`;
        chip.textContent = `← ${p.title}`;
        chip.addEventListener("click", () => jumpToNode(p));
        strip.appendChild(chip);
      }

      for (const c of children) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mobile-rel-chip child";
        chip.title = `${t("mobileLedTo")}: ${c.title}`;
        chip.textContent = `${c.title} →`;
        chip.addEventListener("click", () => jumpToNode(c));
        strip.appendChild(chip);
      }
      cardBarEl.appendChild(strip);
    }
  }

  const actions = document.createElement("div");
  actions.className = "mobile-card-actions";
  const shareBtn = document.createElement("button");
  shareBtn.type = "button";
  shareBtn.id = "mobile-share-btn";
  shareBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg><span></span>`;
  shareBtn.querySelector("span").textContent = t("actionShare");
  shareBtn.addEventListener("click", shareCurrentCard);
  actions.appendChild(shareBtn);
  cardBarEl.appendChild(actions);
}

function renderMobileStoriesMenu() {
  const menu = document.getElementById("stories-menu");
  if (!menu) return;
  menu.innerHTML = "";
  if (!state.stories.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = t("storyNoStories");
    menu.appendChild(empty);
    return;
  }
  for (const story of state.stories) {
    const btn = document.createElement("button");
    btn.className = "story-link";
    btn.type = "button";
    btn.textContent = story.title;
    if (story.blurb) {
      const blurb = document.createElement("span");
      blurb.className = "story-link-blurb";
      blurb.textContent = story.blurb;
      btn.appendChild(blurb);
    }
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.dataset.open = "false";
      enterMobileStory(story.slug);
    });
    menu.appendChild(btn);
  }
}

function enterMobileStory(slug, { keepUrl = false, cardId = null } = {}) {
  const story = state.storiesById[slug];
  if (!story || !story.resolvedSteps.length) return;
  state.story = story;
  state.sorted = story.resolvedSteps.map((s) => s.node);
  let idx = 0;
  if (cardId) {
    const found = state.sorted.findIndex((n) => n.id === cardId);
    if (found >= 0) idx = found;
  }
  state.index = idx;
  document.body.classList.add("mobile-story");
  closeSearch();
  rebuildDeck();
  if (!keepUrl) pushCurrentPath();
  else updateDocumentTitle();
}

function exitMobileStory({ keepUrl = false, targetCardId = null } = {}) {
  if (!state.story) return;
  const currentId = targetCardId || state.sorted[state.index]?.id || null;
  state.story = null;
  state.sorted = state.allSorted;
  const idx = currentId ? state.sorted.findIndex((n) => n.id === currentId) : -1;
  state.index = idx >= 0 ? idx : 0;
  document.body.classList.remove("mobile-story");
  rebuildDeck();
  writeHash();
  if (!keepUrl) pushCurrentPath();
  else updateDocumentTitle();
}

async function loadMobileStories() {
  let rawList = [];
  try {
    const resp = await fetch("/static/stories.json", { cache: "no-store" });
    if (resp.ok) rawList = await resp.json();
  } catch (e) {
    console.warn("mobile loadStories failed:", e);
  }
  state.stories = [];
  state.storiesById = {};
  state.storiesByCardId = new Map();
  for (const raw of rawList) {
    if (!raw || !raw.slug) continue;
    const resolvedSteps = [];
    for (const s of raw.steps || []) {
      const id = typeof s === "string" ? s : s && s.id;
      const node = id && state.nodesById[id];
      if (!node) continue;
      const edgeNote = typeof s === "string" ? null : (s.edge_note || s.edgeNote || null);
      resolvedSteps.push({ node, edgeNote });
    }
    if (!resolvedSteps.length) continue;
    const story = {
      slug: raw.slug,
      title: raw.title || raw.slug,
      blurb: raw.blurb || null,
      resolvedSteps,
    };
    state.stories.push(story);
    state.storiesById[story.slug] = story;
    for (const st of resolvedSteps) {
      let bucket = state.storiesByCardId.get(st.node.id);
      if (!bucket) {
        bucket = [];
        state.storiesByCardId.set(st.node.id, bucket);
      }
      bucket.push(story);
    }
  }
  applyLocaleToStories(state.stories);
  renderMobileStoriesMenu();
}

function buildHeader() {
  document.getElementById("action-random")?.addEventListener("click", jumpToRandom);
  document.getElementById("action-search")?.addEventListener("click", (e) => {
    e.preventDefault();
    openSearch();
  });
  const storiesBtn = document.getElementById("action-stories");
  const storiesMenu = document.getElementById("stories-menu");
  if (storiesBtn && storiesMenu) {
    storiesBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const nextOpen = storiesMenu.dataset.open !== "true";
      const langMenu = document.getElementById("lang-menu");
      if (nextOpen && langMenu) langMenu.dataset.open = "false";
      storiesMenu.dataset.open = nextOpen ? "true" : "false";
      if (nextOpen) {
        const r = storiesBtn.getBoundingClientRect();
        storiesMenu.style.top = `${Math.round(r.bottom + 8)}px`;
      }
    });
    document.addEventListener("click", (e) => {
      if (storiesMenu.dataset.open === "true" && !storiesMenu.contains(e.target) && !storiesBtn.contains(e.target)) {
        storiesMenu.dataset.open = "false";
      }
    });
  }

  // Timeline strip lives INSIDE the header (#site-timeline placeholder).
  // Era ticks for orientation, plus a movable marker that shows the
  // current card's year. Position is by year across the full dataset
  // (piecewise-linear over ERA_STOPS) so the dot moves by an equal step
  // per swipe regardless of clustering — antiquity vs. modernity at a glance.
  const slot = document.getElementById("site-timeline");
  const tl = document.createElement("div");
  tl.id = "mobile-timeline";
  const inner = document.createElement("div");
  inner.className = "inner";
  tl.appendChild(inner);
  const track = document.createElement("div");
  track.className = "track";
  inner.appendChild(track);
  for (const stop of state.eraStops) {
    const tick = document.createElement("div");
    tick.className = "tick";
    tick.style.left = stop.pct + "%";
    const tlabel = document.createElement("span");
    tlabel.className = "tick-label";
    tlabel.textContent = stop.label;
    tick.appendChild(tlabel);
    inner.appendChild(tick);
  }
  const marker = document.createElement("div");
  marker.id = "mobile-timeline-marker";
  const mlabel = document.createElement("span");
  mlabel.className = "marker-label";
  marker.appendChild(mlabel);
  inner.appendChild(marker);
  if (slot) {
    slot.appendChild(tl);
  } else {
    document.body.appendChild(tl);
  }
}

let searchInputEl = null;
let searchResultsEl = null;

function initSearch() {
  searchInputEl = document.getElementById("search-input");
  searchResultsEl = document.getElementById("search-results");
  if (!searchInputEl || !searchResultsEl) return;
  searchInputEl.addEventListener("input", renderSearchResults);
  searchInputEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeSearch();
    }
  });
  // Tap outside the results / input to dismiss. Listening on results' parent
  // would miss the "tap on faded deck" case, so we listen on the document and
  // gate on whether the target is inside the search UI.
  document.addEventListener("click", (e) => {
    if (!document.body.classList.contains("mobile-searching")) return;
    if (
      e.target === searchInputEl ||
      searchInputEl.contains(e.target) ||
      searchResultsEl.contains(e.target) ||
      e.target.closest("#action-search")
    ) return;
    closeSearch();
  });
}

function openSearch() {
  if (!searchInputEl) return;
  document.body.classList.add("mobile-searching");
  searchInputEl.value = "";
  renderSearchResults();
  // Focus must run in the same turn as the search-button click or iOS Safari
  // won't open the keyboard (requestAnimationFrame breaks the user-gesture
  // chain). Force layout so display:block from .mobile-searching is applied
  // before focus — focus on display:none is a no-op.
  void searchInputEl.offsetWidth;
  searchInputEl.focus({ preventScroll: true });
}

function closeSearch() {
  if (!searchInputEl) return;
  document.body.classList.remove("mobile-searching");
  searchInputEl.value = "";
  searchInputEl.blur();
  searchResultsEl.innerHTML = "";
}

function renderSearchResults() {
  if (!searchResultsEl || !searchInputEl) return;
  const q = searchInputEl.value.trim();
  searchResultsEl.innerHTML = "";
  if (q.length < minSearchChars(q, SEARCH_MIN_CHARS)) return;

  const matches = [];
  for (const n of state.nodes) {
    if (searchHelper(n, q)) {
      matches.push(n);
      if (matches.length >= SEARCH_MAX_RESULTS) break;
    }
  }
  if (matches.length === 0) {
    const empty = document.createElement("div");
    empty.className = "mobile-result empty";
    empty.textContent = t("searchNoMatches");
    searchResultsEl.appendChild(empty);
    return;
  }
  for (const n of matches) {
    const row = document.createElement("div");
    row.className = "mobile-result";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = n.title;
    const meta = document.createElement("div");
    meta.className = "meta";
    const fieldLabel = tField(n.field);
    meta.textContent = `${formatYear(n.year)} · ${fieldLabel}`;
    row.appendChild(title);
    row.appendChild(meta);
    row.addEventListener("click", () => jumpToNode(n));
    searchResultsEl.appendChild(row);
  }
}

// Drag-to-scrub on the timeline. The dot follows the finger; on release we
// commit the deck to the chosen card. We don't rebuild the deck mid-drag —
// rendering 4 SVG cards every pointermove would jank — so the marker label
// is the live preview during the gesture.
let scrubbing = false;
let scrubbedIndex = -1;
let scrubInner = null;

function attachTimelineScrubber() {
  const inner = document.querySelector("#mobile-timeline .inner");
  if (!inner) return;
  scrubInner = inner;
  inner.style.touchAction = "none";
  inner.addEventListener("pointerdown", onScrubDown);
}

function onScrubDown(e) {
  if (committing) return;
  e.preventDefault();
  scrubbing = true;
  scrubbedIndex = -1;
  scrubInner.setPointerCapture?.(e.pointerId);
  document.body.classList.add("mobile-scrubbing");
  scrubInner.addEventListener("pointermove", onScrubMove);
  scrubInner.addEventListener("pointerup", onScrubUp);
  scrubInner.addEventListener("pointercancel", onScrubCancel);
  onScrubMove(e);
}

function onScrubMove(e) {
  if (!scrubbing || !state.sorted.length) return;
  const rect = scrubInner.getBoundingClientRect();
  if (rect.width <= 0) return;
  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  // Map screen position → chronoIndex of full dataset → nearest card in the
  // current filtered + sorted view. Filter-aware: scrubbing inside Field —
  // Space lands on space cards.
  const target = pct * (state.chronoTotal - 1);
  let best = 0;
  let bestDelta = Infinity;
  for (let i = 0; i < state.sorted.length; i++) {
    const d = Math.abs(state.sorted[i].chronoIndex - target);
    if (d < bestDelta) {
      bestDelta = d;
      best = i;
    }
  }
  scrubbedIndex = best;
  updateMarkerForNode(state.sorted[scrubbedIndex]);
}

function onScrubUp() {
  detachScrub();
  if (scrubbedIndex >= 0 && scrubbedIndex !== state.index) {
    state.index = scrubbedIndex;
    writeHash();
    pushCurrentPath();
    rebuildDeck();
  } else {
    // No-op release (didn't move): snap marker back to authoritative state.
    updateCounter();
  }
  scrubbedIndex = -1;
}

function onScrubCancel() {
  detachScrub();
  scrubbedIndex = -1;
  updateCounter();
}

function detachScrub() {
  scrubbing = false;
  document.body.classList.remove("mobile-scrubbing");
  if (!scrubInner) return;
  scrubInner.removeEventListener("pointermove", onScrubMove);
  scrubInner.removeEventListener("pointerup", onScrubUp);
  scrubInner.removeEventListener("pointercancel", onScrubCancel);
}

// Pick a uniform random card within the full timeline (exiting story if active).
function jumpToRandom() {
  if (committing) return;
  if (state.story) {
    state.story = null;
    state.sorted = state.allSorted;
    document.body.classList.remove("mobile-story");
  }
  if (!state.sorted.length) return;
  let next = Math.floor(Math.random() * state.sorted.length);
  if (state.sorted.length > 1 && next === state.index) {
    // Avoid the no-op "random" that lands on the card you're already viewing.
    next = (next + 1) % state.sorted.length;
  }
  state.index = next;
  writeHash();
  pushCurrentPath();
  rebuildDeck();
}

function jumpToNode(node) {
  if (state.story) {
    state.story = null;
    state.sorted = state.allSorted;
    document.body.classList.remove("mobile-story");
  }
  const idx = state.sorted.findIndex((n) => n.id === node.id);
  if (idx < 0) return;
  state.index = idx;
  closeSearch();
  writeHash();
  pushCurrentPath();
  rebuildDeck();
}

function buildDeck() {
  const container = document.getElementById("container");
  deckEl = document.createElement("div");
  deckEl.id = "deck";
  // Aspect ratio mirrors the card geometry so the deck box matches the
  // SVG viewBox without letterboxing — keep it in sync with card.js.
  deckEl.style.aspectRatio = `${cardWidth} / ${fullCardHeight}`;
  container.appendChild(deckEl);
}

function makeSlot(node, depth) {
  const slot = document.createElement("div");
  slot.className = "slot";
  slot.dataset.depth = String(depth);

  const svg = d3
    .select(slot)
    .append("svg")
    .attr("class", "mobile-card")
    .attr("viewBox", `0 0 ${cardWidth} ${fullCardHeight}`)
    .attr("preserveAspectRatio", "xMidYMid meet");
  const stage = svg
    .append("g")
    .attr("transform", `translate(${cardWidth / 2}, ${fullCardHeight / 2})`);
  const enter = stage.selectAll("g.card").data([node]).enter();
  renderFullCard(enter, 1);

  return slot;
}

function rebuildDeck() {
  if (!deckEl) return;
  detachDragHandlers();
  deckEl.innerHTML = "";
  for (let d = 0; d < DECK_DEPTH; d++) {
    const idx = state.index + d;
    if (idx >= state.sorted.length) break;
    deckEl.appendChild(makeSlot(state.sorted[idx], d));
  }
  attachDragHandlers();
  updateCounter();
}

function attachDragHandlers() {
  detachDragHandlers();
  const top = deckEl?.querySelector('.slot[data-depth="0"]');
  if (!top) return;
  top.addEventListener("pointerdown", onPointerDown);
  topWithHandlers = top;
}

// After a commit's CSS transition finishes the in-DOM slots are already at the
// right depths (we promote/demote during the transition). Just drop the slot
// that's now off-deck and re-bind drag handlers — no full rebuild, so the new
// top card keeps the same <image> element it had at depth=1 and doesn't blink.
function cleanupAfterCommit(disposed) {
  if (disposed && disposed.parentNode) disposed.remove();
  detachDragHandlers();
  attachDragHandlers();
  updateCounter();
}

function detachDragHandlers() {
  if (!topWithHandlers) return;
  topWithHandlers.removeEventListener("pointerdown", onPointerDown);
  topWithHandlers = null;
}

// All slots that aren't drag-spawned (no data-role), ordered by depth.
function realSlotsByDepth() {
  return [...deckEl.querySelectorAll(".slot:not([data-role])")].sort(
    (a, b) => Number(a.dataset.depth) - Number(b.dataset.depth)
  );
}

function onPointerDown(e) {
  if (!e.isPrimary || drag || committing) return;
  const slot = e.currentTarget;
  drag = {
    slot,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    moved: false,
    direction: 0, // +1 forward, -1 backward (set on first move past TAP_MAX_MOVE)
    enteringBottom: null,
    prev: null,
    // Trailing window of the last few pointer samples; used to compute
    // release velocity for the flick threshold (a single pointermove's
    // dx/dt is too noisy to use directly).
    samples: [{ x: e.clientX, t: performance.now() }],
  };
  slot.setPointerCapture?.(e.pointerId);
  slot.addEventListener("pointermove", onPointerMove);
  slot.addEventListener("pointerup", onPointerUp);
  slot.addEventListener("pointercancel", onPointerCancel);
}

// On the first pointermove past the tap threshold, lock the drag direction
// and pre-spawn the card that should be coming into view from off-screen
// (next card from below for forward, previous card from the right for
// backward) so it can track the finger live during the drag instead of
// only appearing on commit.
function lockDragDirection(dx) {
  drag.direction = dx < 0 ? +1 : -1;
  // Disable transitions on every existing slot so they all track the
  // finger 1:1 during the drag.
  for (const s of deckEl.querySelectorAll(".slot")) {
    s.classList.add("dragging");
  }
  if (drag.direction > 0) {
    const newIdx = state.index + DECK_DEPTH;
    if (newIdx < state.sorted.length) {
      const n = makeSlot(state.sorted[newIdx], DECK_DEPTH - 1);
      n.classList.add("entering-bottom", "dragging");
      n.dataset.role = "entering-bottom";
      // Force this below the existing deepest slot during the drag —
      // both share the same CSS z-index from .slot[data-depth="N"], and
      // DOM order would otherwise paint the new (later-inserted) one on
      // top. z-index 0 sits below depth-3's CSS z-index 1. Cleared on
      // commit so the standard deepest-tier z-index from CSS takes back
      // over.
      n.style.zIndex = "0";
      deckEl.appendChild(n);
      applyPose(n, ENTERING_BOTTOM_POSE);
      drag.enteringBottom = n;
    }
  } else {
    if (state.index > 0) {
      const p = makeSlot(state.sorted[state.index - 1], 0);
      p.classList.add("enter-from-left", "dragging");
      p.dataset.role = "prev";
      p.style.zIndex = "5";
      deckEl.appendChild(p);
      applyPose(p, ENTERING_FROM_LEFT_POSE);
      drag.prev = p;
    }
  }
}

function onPointerMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  // Keep a short trailing window of pointer samples so onPointerUp can
  // compute release velocity. 5 samples is enough to smooth out jitter
  // without dragging in stale data from earlier in the gesture.
  drag.samples.push({ x: e.clientX, t: performance.now() });
  if (drag.samples.length > 5) drag.samples.shift();
  if (!drag.moved && Math.hypot(dx, dy) > TAP_MAX_MOVE) {
    drag.moved = true;
    lockDragDirection(dx);
  }
  if (!drag.moved) return;

  const absDx = Math.abs(dx);
  const t = easeOut(Math.min(1, absDx / DRAG_PROGRESS_RANGE));

  if (drag.direction > 0) {
    // FORWARD: top tracks finger; cards beneath rise toward the next tier.
    const rot = dx * ROTATE_PER_PX;
    const dip = absDx * DRAG_DIP_PER_PX;
    drag.slot.style.transform = `translate(${dx}px, ${dip}px) rotate(${rot}deg)`;
    drag.slot.style.opacity = "";

    const real = realSlotsByDepth();
    for (let i = 1; i < real.length; i++) {
      applyPose(real[i], lerpPose(DEPTH_POSE[i], DEPTH_POSE[i - 1], t));
    }
    if (drag.enteringBottom) {
      applyPose(
        drag.enteringBottom,
        lerpPose(ENTERING_BOTTOM_POSE, DEPTH_POSE[DECK_DEPTH - 1], t)
      );
    }
  } else {
    // BACKWARD: previous card slides in from off-screen-right; top
    // sinks toward depth-1 with a damped horizontal follow so it
    // doesn't feel pinned.
    if (drag.prev) {
      applyPose(drag.prev, lerpPose(ENTERING_FROM_LEFT_POSE, DEPTH_POSE[0], t));
    }
    const sinkPose = lerpPose(DEPTH_POSE[0], DEPTH_POSE[1], t);
    const fingerDx = dx * 0.5;
    const rot = dx * ROTATE_PER_PX * 0.4;
    drag.slot.style.transform =
      `translate(${fingerDx}px, ${sinkPose.ty}px) rotate(${rot}deg) scale(${sinkPose.scale})`;
    drag.slot.style.opacity = String(sinkPose.opacity);
  }
}

function detachPointerHandlers(slot) {
  slot.removeEventListener("pointermove", onPointerMove);
  slot.removeEventListener("pointerup", onPointerUp);
  slot.removeEventListener("pointercancel", onPointerCancel);
}

function snapBackAndCleanup() {
  for (const s of deckEl.querySelectorAll(".slot")) {
    s.classList.remove("dragging");
    if (!s.dataset.role) {
      clearInlinePose(s);
    }
  }
  // Drag-spawned slots: clear inline so the .entering-bottom /
  // .enter-from-right CSS class re-takes the off-screen pose, then
  // remove after the transition completes.
  if (drag?.enteringBottom) {
    const el = drag.enteringBottom;
    clearInlinePose(el);
    setTimeout(() => el.remove(), TRANSITION_MS);
  }
  if (drag?.prev) {
    const el = drag.prev;
    clearInlinePose(el);
    setTimeout(() => el.remove(), TRANSITION_MS);
  }
}

function onPointerUp(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const slot = drag.slot;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  const wasTap = !drag.moved;
  detachPointerHandlers(slot);

  if (wasTap) {
    drag = null;
    const rect = slot.getBoundingClientRect();
    const xRel = e.clientX - rect.left;
    // Middle band of the card is inert so a tap to read doesn't flip cards.
    const deadLo = rect.width * 0.35;
    const deadHi = rect.width * 0.65;
    if (xRel >= deadLo && xRel <= deadHi) return;
    // Screen halves (chronological prev/next), not card halves.
    const screenMid = window.innerWidth / 2;
    if (e.clientX >= screenMid) tapCommit(+1, "left");
    else tapCommit(-1, "right");
    return;
  }

  // Velocity from the trailing pointer-sample window — first vs last is
  // robust to a brief pause at release that can otherwise zero out the
  // velocity even after a clear flick.
  const tail = drag.samples;
  const head = tail[0];
  const last = tail[tail.length - 1];
  const dt = Math.max(1, last.t - head.t);
  const velocity = Math.abs(last.x - head.x) / dt;
  const absDx = Math.abs(dx);

  const verticalOk = Math.abs(dy) <= SWIPE_MAX_VERT;
  const longSwipe = absDx >= SWIPE_DIST;
  const flick = absDx >= SWIPE_FLICK_DIST && velocity >= SWIPE_FLICK_VELOCITY;
  const horizontalSwipe = verticalOk && (longSwipe || flick);
  if (!horizontalSwipe) {
    snapBackAndCleanup();
    drag = null;
    return;
  }

  const direction = dx < 0 ? +1 : -1;
  // If the user reversed direction past threshold from the locked one,
  // snap back rather than commit a confused state.
  if (drag.direction !== 0 && drag.direction !== direction) {
    snapBackAndCleanup();
    drag = null;
    return;
  }
  finalizeDragCommit(direction, dx < 0 ? "left" : "right");
}

function onPointerCancel() {
  if (!drag) return;
  detachPointerHandlers(drag.slot);
  snapBackAndCleanup();
  drag = null;
}

function finalizeDragCommit(direction, exitSide) {
  if (committing) {
    snapBackAndCleanup();
    drag = null;
    return;
  }
  if (direction > 0 && state.index >= state.sorted.length - 1) {
    snapBackAndCleanup();
    drag = null;
    return;
  }
  if (direction < 0 && state.index <= 0) {
    snapBackAndCleanup();
    drag = null;
    return;
  }
  committing = true;
  const snap = drag;
  drag = null;
  if (direction > 0) commitForward(exitSide, snap);
  else commitBackward(exitSide, snap);
}

function tapCommit(direction, exitSide) {
  if (committing) return;
  if (direction > 0 && state.index >= state.sorted.length - 1) return;
  if (direction < 0 && state.index <= 0) return;
  committing = true;
  if (direction > 0) commitForward(exitSide, null);
  else commitBackward(exitSide, null);
}

function nextFrame(fn) {
  return requestAnimationFrame(() => requestAnimationFrame(fn));
}

function commitForward(exitSide, snap) {
  // Re-enable transitions across the deck, then steer each slot to its
  // final pose. CSS transitions on .slot animate from the current
  // computed style (whatever the drag interpolation last set) to the
  // new resting pose.
  for (const s of deckEl.querySelectorAll(".slot")) {
    s.classList.remove("dragging");
  }

  const real = realSlotsByDepth();
  const top = real[0];

  const exitDx =
    (exitSide === "left" ? -1 : 1) * Math.max(window.innerWidth, 600) * 1.1;
  const exitRot = exitSide === "left" ? -16 : 16;
  top.style.transform = `translate(${exitDx}px, -10px) rotate(${exitRot}deg)`;
  top.style.opacity = "0";

  for (let i = 1; i < real.length; i++) {
    clearInlinePose(real[i]);
    real[i].dataset.depth = String(i - 1);
  }

  if (snap?.enteringBottom) {
    const e = snap.enteringBottom;
    e.classList.remove("entering-bottom");
    delete e.dataset.role;
    e.dataset.depth = String(DECK_DEPTH - 1);
    e.style.zIndex = "";
    clearInlinePose(e);
  } else {
    const newIdx = state.index + DECK_DEPTH;
    if (newIdx < state.sorted.length) {
      const newSlot = makeSlot(state.sorted[newIdx], DECK_DEPTH - 1);
      newSlot.classList.add("entering-bottom");
      deckEl.appendChild(newSlot);
      nextFrame(() => newSlot.classList.remove("entering-bottom"));
    }
  }

  setTimeout(() => {
    state.index += 1;
    writeHash();
    pushCurrentPath();
    cleanupAfterCommit(top);
    committing = false;
  }, TRANSITION_MS);
}

function commitBackward(_enterSide, snap) {
  // Backward always brings the previous card in from off-screen-left
  // (the side it was thrown to on its forward exit).
  for (const s of deckEl.querySelectorAll(".slot")) {
    s.classList.remove("dragging");
  }

  const real = realSlotsByDepth();
  // Only the slot that demotes past DECK_DEPTH gets pushed out and
  // disposed. Near the end of the deck (when there are < DECK_DEPTH
  // real slots) every existing slot stays in the deck — picking
  // real[real.length-1] unconditionally would drop the visible card
  // and leave a smaller-than-correct deck after the next swipe.
  let exiting = null;
  for (let i = 0; i < real.length; i++) {
    clearInlinePose(real[i]);
    const newDepth = i + 1;
    if (newDepth >= DECK_DEPTH) {
      real[i].classList.add("exit-bottom");
      exiting = real[i];
    } else {
      real[i].dataset.depth = String(newDepth);
    }
  }

  if (snap?.prev) {
    const p = snap.prev;
    p.classList.remove("enter-from-right", "enter-from-left");
    delete p.dataset.role;
    p.dataset.depth = "0";
    p.style.zIndex = "";
    clearInlinePose(p);
  } else {
    const newIdx = state.index - 1;
    if (newIdx >= 0) {
      const newSlot = makeSlot(state.sorted[newIdx], 0);
      newSlot.classList.add("enter-from-left");
      deckEl.appendChild(newSlot);
      nextFrame(() => newSlot.classList.remove("enter-from-left"));
    }
  }

  setTimeout(() => {
    state.index -= 1;
    writeHash();
    pushCurrentPath();
    cleanupAfterCommit(exiting);
    committing = false;
  }, TRANSITION_MS);
}

function attachKeyboard() {
  window.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === " ") {
      e.preventDefault();
      tapCommit(+1, "left");
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      tapCommit(-1, "right");
    }
  });
}

async function init() {
  const [, { nodes, links }] = await Promise.all([
    initI18n(),
    loadGraph("/static/asimov.tsv"),
  ]);
  initLocaleSwitcher();
  applyLocaleToNodes(nodes);
  state.nodes = nodes;
  state.links = links;
  for (const n of nodes) state.nodesById[n.id] = n;
  for (const l of links) {
    let ps = state.parentsById.get(l.target.id);
    if (!ps) { ps = []; state.parentsById.set(l.target.id, ps); }
    ps.push(l.source);
    let cs = state.childrenById.get(l.source.id);
    if (!cs) { cs = []; state.childrenById.set(l.source.id, cs); }
    cs.push(l.target);
  }

  const fromHash = parseHash();

  // Each node's chronoIndex is its rank in the chronologically-sorted full
  // dataset. The timeline marker uses this so consecutive swipes always move
  // the dot by exactly 1/(N-1) of the bar.
  const byYear = state.nodes.slice().sort(compareYear);
  byYear.forEach((n, i) => { n.chronoIndex = i; });
  state.chronoTotal = byYear.length;

  // Era ticks derived from the data, at evenly-spaced percentile points. The
  // tick years come straight out of the chronological sort, so e.g. the 50%
  // tick is the year of the median invention — labels never crowd because
  // their bar positions are 0/25/50/75/100% by construction.
  state.eraStops = [];
  for (let i = 0; i < ERA_TICK_COUNT; i++) {
    const t = i / (ERA_TICK_COUNT - 1);
    const idx = Math.min(byYear.length - 1, Math.round(t * (byYear.length - 1)));
    state.eraStops.push({
      year: byYear[idx].year,
      label: formatYearShort(byYear[idx].year),
      pct: t * 100,
    });
  }

  state.allSorted = deriveSorted();
  state.sorted = state.allSorted;

  await loadMobileStories();

  // Route is canonical: /story/<slug>/ enters mobile story mode, /<id>/ jumps
  // to that card, hash index is fallback, bare / lands on a random card.
  const loc = parseLocation();
  if (loc?.kind === "story" && state.storiesById[loc.slug]) {
    state.story = state.storiesById[loc.slug];
    state.sorted = state.story.resolvedSteps.map((s) => s.node);
    state.index = 0;
    document.body.classList.add("mobile-story");
  } else {
    const pathId = loc?.kind === "pin" ? loc.id : null;
    const pathIdx = pathId ? state.sorted.findIndex((n) => n.id === pathId) : -1;
    if (pathIdx >= 0) {
      state.index = pathIdx;
    } else if (fromHash?.index != null) {
      state.index = Math.min(
        Math.max(0, fromHash.index),
        state.sorted.length - 1
      );
    } else if (state.sorted.length) {
      // Nothing pointed us at a card → land somewhere random so / always feels
      // alive. The path push at the end of init reflects the choice in the URL.
      state.index = Math.floor(Math.random() * state.sorted.length);
    }
  }

  setFeedbackContext(() => {
    const node = state.sorted[state.index];
    const out = {};
    if (node) {
      out.card_id = node.id;
      out.card_title = node.title || "";
    }
    if (state.story) {
      out.story_slug = state.story.slug;
      out.story_title = state.story.title;
      out.story_step = String(state.index);
    }
    return out;
  });

  buildHeader();
  buildStoryBar();
  buildDeck();
  buildCardBar();
  initSearch();
  initFeedback();
  attachKeyboard();
  attachTimelineScrubber();
  rebuildDeck();
  writeHash();
  pushCurrentPath();

  onLocaleChange(() => {
    applyLocaleToNodes(state.nodes);
    applyLocaleToStories(state.stories);
    const tickLabels = document.querySelectorAll("#mobile-timeline .tick-label");
    state.eraStops.forEach((stop, i) => {
      stop.label = formatYearShort(stop.year);
      if (tickLabels[i]) tickLabels[i].textContent = stop.label;
    });
    renderMobileStoriesMenu();
    rebuildDeck();
    if (document.body.classList.contains("mobile-searching")) {
      renderSearchResults();
    }
    updateDocumentTitle();
  });

  // Browser back/forward navigates between visited cards and stories.
  window.addEventListener("popstate", () => {
    const r = parseLocation();
    if (r?.kind === "story" && state.storiesById[r.slug]) {
      enterMobileStory(r.slug, { keepUrl: true });
      return;
    }
    if (state.story) {
      exitMobileStory({ keepUrl: true, targetCardId: r?.kind === "pin" ? r.id : null });
      return;
    }
    const id = r?.kind === "pin" ? r.id : null;
    if (!id) return;
    const currentId = state.sorted[state.index]?.id || null;
    if (id === currentId) return;
    const idx = state.sorted.findIndex((n) => n.id === id);
    if (idx < 0) return;
    state.index = idx;
    writeHash();
    rebuildDeck();
    updateDocumentTitle();
  });
}

init();
