// Path-canonical addressing shared between universe.js and mobile.js.
// /<id>/ pins (or jumps to) that invention; /story/<slug>/ enters that story;
// "/" is the no-pin overview. Optional leading /<lang>/ prefix (e.g. /id/fire/)
// is stripped on parse and preserved on pushPath so Phase 2 static locale pages
// work seamlessly. Hash carries view-specific state (zoom/sort/filter) and
// search carries query params (?lang=...) and both are preserved.

import { getLocale, DEFAULT_LOCALE, isLocaleCode } from "./i18n.js";

// Build a canonical shareable URL for a given route (e.g. "/fire/" or
// "/story/knights/") reflecting the active locale (/id/... on production,
// or ?lang=id on localhost).
export function buildShareUrl(pathname) {
  const locale = getLocale();
  const clean = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const withSlash = clean.endsWith("/") ? clean : `${clean}/`;
  if (isLocalhost()) {
    const u = new URL(window.location.href);
    const nav = parsePath(withSlash);
    const p = new URLSearchParams();
    if (nav && nav.kind === "pin") p.set("pin", nav.id);
    if (nav && nav.kind === "story") p.set("story", nav.slug);
    if (locale !== DEFAULT_LOCALE) u.searchParams.set("lang", locale);
    else u.searchParams.delete("lang");
    u.hash = p.toString() ? `#${p.toString()}` : "";
    return u.toString();
  }
  const path =
    locale !== DEFAULT_LOCALE
      ? `/${locale}${withSlash}`
      : withSlash;
  return `${window.location.origin}${path}`;
}

// Extract leading /<lang>/ segment if it matches a supported locale code.
export function getPathLocale(pathname = window.location.pathname) {
  const parts = pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.length && isLocaleCode(parts[0])) return parts[0];
  return null;
}

// Discriminated parse — null for /, {kind:"pin",id} for /<id>/,
// {kind:"story",slug} for /story/<slug>/.
export function parsePath(pathname) {
  let parts = pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.length && isLocaleCode(parts[0])) {
    parts = parts.slice(1);
  }
  if (parts.length === 0) return null;
  if (parts[0] === "story" && parts[1]) return { kind: "story", slug: parts[1] };
  if (parts.length === 1) return { kind: "pin", id: parts[0] };
  return null;
}

// Compat shim — mobile.js still calls parsePathPin and only cares about pins.
export function parsePathPin(pathname) {
  const r = parsePath(pathname);
  return r && r.kind === "pin" ? r.id : null;
}

export function isLocalhost() {
  const h = window.location.hostname;
  return h === "localhost" || h === "127.0.0.1";
}

// Resolve the current navigation target from window.location. In production
// this reads the pathname; on localhost the path stays at /universe.html
// (a plain dev server can't serve /<id>/) and nav lives in the hash as
// `pin=<id>` or `story=<slug>`. Returns the same shape parsePath does.
export function parseLocation() {
  if (isLocalhost()) {
    const fromHash = parseNavHash(window.location.hash);
    if (fromHash) return fromHash;
    if (!window.location.pathname.endsWith(".html")) {
      return parsePath(window.location.pathname);
    }
    return null;
  }
  return parsePath(window.location.pathname);
}

// Extract just the nav params (pin / story) from a hash string. Story wins
// over pin if both are present (a story is the more-encompassing state, and
// the production scheme treats them as mutually exclusive). View-state
// params x/y/k are ignored here — parseViewHash in universe.js handles those.
function parseNavHash(hash) {
  if (!hash || hash.length <= 1) return null;
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const story = p.get("story");
  if (story) return { kind: "story", slug: story };
  const pin = p.get("pin");
  if (pin) return { kind: "pin", id: pin };
  return null;
}

// pushState only when the URL would actually change. Same call from popstate
// handlers becomes a no-op (the URL already matches), so back/forward don't
// stack extra history entries.
//
// On localhost the path stays put; we translate the requested pathname into
// hash params and pushState with the new hash. View-state params (x/y/k)
// already in the hash are preserved.
export function pushPath(pathname) {
  if (isLocalhost()) {
    const nav = parsePath(pathname);  // null | {kind, id|slug}
    const p = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    // Mutually exclusive: clear both before setting at most one.
    p.delete("pin");
    p.delete("story");
    if (nav && nav.kind === "pin") p.set("pin", nav.id);
    if (nav && nav.kind === "story") p.set("story", nav.slug);
    const hash = p.toString();
    const search = window.location.search || "";
    const next = window.location.pathname + search + (hash ? `#${hash}` : "");
    if (window.location.pathname + search + window.location.hash === next) return;
    try { history.pushState(null, "", next); } catch (e) {}
    return;
  }
  // Preserve any active /<lang>/ prefix when running under Phase 2 static pages.
  const pathLocale = getPathLocale(window.location.pathname);
  const prefixed =
    pathLocale && !pathname.startsWith(`/${pathLocale}/`) && pathname !== `/${pathLocale}`
      ? (pathname === "/" ? `/${pathLocale}/` : `/${pathLocale}${pathname.startsWith("/") ? pathname : "/" + pathname}`)
      : pathname;
  // Ensure a trailing slash so the address-bar URL matches the server's
  // canonical (/<id>/ and /story/<slug>/). Callers pass slashless paths like
  // `/thermometer`; without this the app rewrites the canonical URL to a
  // slashless one that 301-redirects on reload/share and muddies crawler
  // canonicalization. Root "/" already ends in a slash.
  const path = prefixed.endsWith("/") ? prefixed : prefixed + "/";
  const search = window.location.search || "";
  const target = path + search + (window.location.hash || "");
  if (window.location.pathname + search + window.location.hash === target) return;
  try {
    history.pushState(null, "", target);
  } catch (e) {}
}
