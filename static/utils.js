import { getLocale } from "./i18n.js";

export function formatYear(yearNumber, locale = getLocale()) {
  if (locale === "id") {
    if (yearNumber < 0) {
      return `${formatWithSep(-yearNumber, ".")} SM`;
    }
    return String(yearNumber);
  }
  if (locale === "zh-Hans") {
    if (yearNumber < 0) {
      const abs = -yearNumber;
      if (abs >= 10000 && abs % 10000 === 0) {
        return `公元前${abs / 10000}万年`;
      }
      return `公元前${abs}年`;
    }
    return `${yearNumber}年`;
  }
  if (yearNumber < 0) {
    return `${formatWithSep(-yearNumber, ",")} BCE`;
  }
  return String(yearNumber);
}

// Compact year label for mobile timeline ticks and scrubber pill.
export function formatYearShort(yearNumber, locale = getLocale()) {
  if (locale === "id") {
    if (yearNumber <= -1000000) return `${Math.round(-yearNumber / 1000000)} jt SM`;
    if (yearNumber <= -1000) return `${Math.round(-yearNumber / 1000)} rb SM`;
    if (yearNumber < 0) return `${-yearNumber} SM`;
    return String(yearNumber);
  }
  if (locale === "zh-Hans") {
    if (yearNumber <= -10000) return `前${Math.round(-yearNumber / 10000)}万`;
    if (yearNumber <= -1000) return `前${Math.round(-yearNumber / 1000)}千`;
    if (yearNumber < 0) return `前${-yearNumber}`;
    return String(yearNumber);
  }
  if (yearNumber <= -1000000) return Math.round(yearNumber / 1000000) + "M";
  if (yearNumber <= -1000) return Math.round(yearNumber / 1000) + "K";
  if (yearNumber < 0) return Math.abs(yearNumber) + " BCE";
  return String(yearNumber);
}

function formatWithSep(num, sep) {
  return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

export function parseYear(date) {
  let [year, suffix] = date.split(" ");
  suffix = suffix ? suffix.toLowerCase() : "";
  const isBce = suffix.indexOf("bc") >= 0;
  year = Number(year);
  return year * (isBce ? -1 : 1);
}

export function formatField(field) {
  return field.split(":")[0].toLowerCase();
}

const VALID_FIELDS = [
  "general",
  "science",
  "space",
  "math",
  "culture",
  "war",
  "design",
  "geography",
];

// Card kinds. `legacy` (Asimov's corpus) and `added` (verified gap-fillers /
// post-1993 entries that actually happened) are fixed; speculative future
// cards use `scenario-<slug>` so each "cone of possibilities" has its own
// kind. isSpeculative() is the catch-all predicate.
const FIXED_KINDS = new Set(["legacy", "added"]);
const seenUnknownKinds = new Set();

export function normalizeKind(raw) {
  const k = (raw || "").trim() || "legacy";
  if (FIXED_KINDS.has(k) || k.startsWith("scenario-")) return k;
  if (!seenUnknownKinds.has(k)) {
    console.warn(`Unknown Kind value "${k}" — treating as legacy.`);
    seenUnknownKinds.add(k);
  }
  return "legacy";
}

export const isSpeculative = (n) => n.kind && n.kind.startsWith("scenario-");

export const scenarioOf = (n) =>
  isSpeculative(n) ? n.kind.slice("scenario-".length) : null;

export function validateData(nodes) {
  let isValid = true;
  // Check for duplicate IDs.
  const ids = nodes.map((row) => row.id);
  const dupes = ids.filter((e, i, a) => a.indexOf(e) !== i);
  if (dupes.length > 0) {
    console.warn(`Found ${dupes.length} duplicate IDs.`);
    console.warn(dupes);
    isValid = false;
  }
  // Check for missing dependencies.
  for (const node of nodes) {
    for (const dep of node.deps) {
      if (!ids.includes(dep)) {
        console.warn(`Found missing dependency ${dep} for node ${node.id}.`);
        isValid = false;
        continue;
      }
      if (dep === node.id) {
        console.warn(`Found self-referencing dependency for node ${node.id}.`);
        isValid = false;
      }
      // Ensure the dependency came before the node.
      const depIndex = ids.indexOf(dep);
      const depYear = nodes[depIndex].year;
      if (depYear > node.year) {
        console.warn(
          `Node ${node.id} (${node.year}) has dependency from the future ${dep} (${depYear}).`
        );
        isValid = false;
      }
    }
  }

  // Soft hint: a speculative card with a year already in the past is
  // probably mislabeled and should be `added` (it actually happened).
  const nowYear = new Date().getFullYear();
  for (const node of nodes) {
    if (isSpeculative(node) && node.year < nowYear) {
      console.warn(
        `Speculative node ${node.id} (${node.kind}) has year ${node.year} (in the past) — should it be 'added'?`
      );
    }
  }

  // Check for nonsensical fields.
  const fields = nodes.map((node) => formatField(node.field));
  for (const field of new Set(fields)) {
    if (!VALID_FIELDS.includes(field)) {
      console.warn(`Found invalid field ${field}.`);
      isValid = false;
    }
  }

  // Warn about nodes that don't depend on anything and are not linked.
  const independentNodes = nodes.filter((node) => node.deps.length === 0);
  for (const node of independentNodes) {
    let linked = false;
    for (const otherNode of nodes) {
      if (otherNode.deps.includes(node.id)) {
        linked = true;
      }
    }
    if (!linked) {
      console.warn(
        `Card #${node.id} has no dependencies and nothing depends on it.`
      );
    }
  }

  return isValid;
}

// fetch-tsv.py writes with escapechar="\\"; d3.tsv does not unescape on read.
function unescapeTsvCell(value) {
  if (value == null || value === "") return value ?? "";
  return String(value).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

export async function loadGraph(tsvUrl) {
  const rows = await d3.tsv(tsvUrl);

  // Get all nodes.
  const nodes = rows.map((row) => ({
    id: row.ID,
    year: parseYear(row.Year),
    deps: parseDeps(row.Dependencies),
    title: unescapeTsvCell(row.Title),
    description: unescapeTsvCell(row.Description),
    inventor: unescapeTsvCell(row.Inventor),
    location: unescapeTsvCell(row.Location),
    field: (unescapeTsvCell(row.Field) || "unknown").toLowerCase(),
    url: unescapeTsvCell(row.URL),
    kind: normalizeKind(row.Kind),
  }));

  if (!validateData(nodes)) {
    console.error("Data is invalid.");
  }

  // Get all links from the raw data.
  const links = [];
  const ids = nodes.map((node) => node.id);
  const deps = nodes.map((node) => node.deps);

  for (let [targetIndex, depIds] of deps.entries()) {
    if (!depIds) {
      continue;
    }
    // If an ID of a row is also listed as a dependency of the row (there can
    // only be one for now), the nodes are linked.
    for (const depId of depIds) {
      const sourceIndex = ids.indexOf(depId);
      if (sourceIndex >= 0) {
        links.push({
          source: nodes[sourceIndex],
          target: nodes[targetIndex],
        });
      } else {
        const dependingNode = nodes[targetIndex];
        console.warn(`Found no entry for ${depId}.`, dependingNode);
      }
    }
  }
  console.log(`Found ${links.length} links.`);
  return {
    nodes,
    links,
  };
}

function parseDeps(depsString) {
  if (!depsString) {
    return [];
  }
  return depsString.split(",").map((dep) => dep.trim());
}

export function isMobile() {
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}
