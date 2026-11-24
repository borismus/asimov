# AGENTS.md — handoff for coding agents (Codex, Claude)

Owner: Boris. Repo: invention.cards — a visual chronology of Isaac Asimov's ~1,500 inventions and
discoveries (`static/asimov.tsv`), plus the **assembly board** prototype (`prototypes/assembly-cards/`,
live at invention.cards/assembly) that links each invention to its parts and the effects it works by.

## Standing rules from Boris (follow these)
- **Asimov's cards are canon.** Never change the title, year, text, inventor or place of a card in
  `static/asimov.tsv`. New cards, supporting cards and links on the board layer are fine; adding a part
  or link *on* an Asimov card's parts list needs his OK (he approved Jet planes → Jet engine, and the
  Centrifugal governor links below).
- **Show him only judgment calls.** Settle clear cases with the approved rules yourself; list what the
  rules settled so he can overturn it. Don't make him click through everything.
- **Generic names, never brands** (LASIK → laser eye surgery, MP3 → compressed media, Wi-Fi → wireless network).
- **Pictures are accepted by default.** Draw one version per card, spot-check montages yourself, and
  only redraw what he marks Redo in the art picker. Write precise "draw" lines (geometry; no gore; no
  flesh cutaways; mechanism physically right).
- Commit only when asked. Push/deploy only when asked. Plain, short, honest replies.

## How to run things
- Board, local: `python3 prototypes/invention-machine/export_graph.py && python3 prototypes/assembly-cards/build.py`
  then serve `prototypes/assembly-cards/site/` (Boris uses port 8000, no-cache server).
- Art picker: `python3 prototypes/assembly-cards/art_review.py` → http://localhost:8001 (accept by
  default; Redo + note writes `prototypes/assembly-cards/art_candidates/redo.json`).
- Images: `uv run scripts/regenerate-images.py --cards-json <file> [--ids a,b] [--n 1] --out-dir prototypes/assembly-cards/art_candidates`
  Default provider is **codex** (ChatGPT subscription, $0). Era style by year; after 1993 →
  `scripts/prompts/contemporary.md` (flat vector). Card JSON may carry `draw`. Copy accepted pictures
  to `static/images/entries-v2/<id>.jpg`.
- Deploy (only when asked): main site `uv run scripts/generate-site.py -o ~/Projects/invention.cards/`;
  board `uv run prototypes/assembly-cards/build.py --deploy`; then commit + push in ~/Projects/invention.cards.
  **SSH to GitHub is blocked on Boris's network**: push over HTTPS with
  `git -c credential.helper= -c credential.helper='!gh auth git-credential' push https://github.com/borismus/<repo>.git <branch>`.

## Board rules
`prototypes/assembly-cards/RULES.md` (rules 1–28) is the authority for parts and effects. Approved
selection rules for missing inventions (also in `prototypes/invention-machine/review/rules.json`):
- m1 keep what's in everyday use worldwide or the standard way its field works (incl. war, farming, practices)
- m2 drop what's only in labs/trials and research instruments
- m3 drop only if it isn't in most people's daily life (niche conveniences go; zipper, spandex, drywall stay)
- m4 drop a version of an existing card (scaled up, shrunk, moved) — when it changed who can use it or how it works, it's a judgment call
- m5 recent is fine once used by hundreds of millions or field-reshaping
- m6 generic names, never brands
Parts lessons: rule 23 (an effect a part has isn't repeated on the whole — "smartphone works by Hooke's
law" was wrong); rule 28 (no general laws, no material properties); rule 5 (needed ≠ made of).

## Data map
- `prototypes/invention-machine/cardtext_all.json` — text for 204 new real inventions (id, title, year, inventor, location, type, description, draw, flag).
- `parts_all.json` — parts/effects for the first 126 (on the board). `parts_out4.json`, `parts_out5.json` — parts for the other 78 (**not yet merged or exported**).
- `support_cards.json` — supporting cards earned under rule 16 (3+ users): Jet engine, Accelerometer, Centrifugal pump, Phosphor, Boiling points, Plants need water.
- `export_graph.py` → `prototypes/assembly-cards/additions.json` (layered over `assemblies.json` by `lists.py`; `slot_fills` fill a gap on an existing card).
- `review/` — export of the old claude.ai review artifact (which agents other than Claude can't reach):
  `newcards.json` (card statuses), `missing.json` (all candidates + verdicts), `rules.json`, and
  `claude-memory-notes.md` (Claude's running project notes — read this for history and reasoning).
- Agent briefs reusable for batch work: `CARDTEXT.md`, `PARTS.md` (incl. lessons), `ROUND4.md`.

## Where we left off (2026-11-23)
Board live with 774 cards (126 new inventions + supporting cards). Waiting on Boris:
1. The 52 batch-2 cards still `proposed` in `review/newcards.json` — approve all, or is he still reviewing? (He stopped me auto-approving them; ask.)
2. "Ready-to-use therapeutic food" (peanut paste for malnutrition) — keep, rename, or drop?
3. USB — keep or drop (he doubts its importance)?

Decided, to apply next (no further input needed):
- **Key-parts triage** (Boris finds "key part, no card" rows confusing): promote to supporting cards —
  soft iron core, fuel injector, rocket (de Laval) nozzle, tuning fork, movable type, saltpeter, yeast,
  plant fibre, **centrifugal governor** (1787 Mead / 1788 Watt; fills Improved steam engine's gap and is
  added as a part, job "regulates speed", to Turbines, Steam turbine and Diesel engine); fill
  Oscilloscope's phosphor screen with the Phosphor card. Promote effects antisepsis, general anaesthesia,
  hydration, antibody specificity, restriction enzymes, carbon nanotubes. **Remove** all other key-part
  and key-effect gaps (wing warping, carbon filament, tail rotor, weight-shift control, metal foil, carbon
  granules, receiving vessel, rocking beam, coherer, floats, quartz transducer, separate condenser,
  contact wires, control grid; vacuum insulation, fluoride/teeth, knock suppression, nuclear transfer,
  impurity segregation). Then triage the ~57 gaps on the new cards the same way (promote if it matters
  beyond one card, else remove).
- **Software as layers** (Boris: software isn't assembled from the hardware it runs on). Add foundation
  cards: packet switching, hypertext, operating system, artificial neuron/perceptron, backpropagation,
  public-key encryption, compression; bring Asimov's own Cybernetics (1948) and Probability (1654) onto
  the board. Strip "runs on" hardware (microchips, hard disk, PC, DRAM, oscilloscope) from ~30 software
  cards and link each one layer down (social media ← Web ← internet ← packet switching + physical
  network). Keep hardware on hybrid cards (internet, LAN, Wi-Fi, 2G, cloud data centre, online maps' GPS,
  facial recognition's camera). Give the smartphone an operating-system part (job "controls").
  Break Deep learning into its foundations (neuron, perceptron, backprop, cybernetics).
- Supporting cards earned by the 78: enzyme inhibition, antibody specificity, packet switching, high
  explosive (and drug receptors if beta blockers/GLP-1 switch over). New jobs to settle: "identifies
  people", "draws pictures".
Open for later: standards (Unicode, emoji, USB), services (ride-hailing, shopping, payments), cyberweapons.
