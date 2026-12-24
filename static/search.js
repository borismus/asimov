// Bilingual, diacritic-insensitive substring match across active localized
// fields AND canonical English fields (title, description, inventor, location,
// field label, year, id). Shared by universe.js and mobile.js.
import { formatYear } from "./utils.js";
import { tField } from "./i18n.js";

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

function norm(s) {
  if (!s) return "";
  return String(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

// CJK characters encode whole words/morphemes, so lower the query threshold
// when the user types Chinese characters.
export function minSearchChars(query, defaultMin = 3) {
  return CJK_RE.test(query || "") ? 1 : defaultMin;
}

export function searchHelper(node, query) {
  const q = norm(query);
  if (!q) return false;
  if (
    norm(node.title).includes(q) ||
    norm(node.description).includes(q) ||
    norm(node.inventor).includes(q) ||
    norm(node.location).includes(q) ||
    norm(tField(node.field)).includes(q) ||
    norm(formatYear(node.year)).includes(q) ||
    String(node.year).includes(q) ||
    norm(node.id).includes(q)
  ) {
    return true;
  }
  const en = node.en;
  if (!en) return false;
  return (
    norm(en.title).includes(q) ||
    norm(en.description).includes(q) ||
    norm(en.inventor).includes(q) ||
    norm(en.location).includes(q) ||
    norm(node.field).includes(q) ||
    norm(formatYear(node.year, "en")).includes(q)
  );
}
