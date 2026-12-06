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
- Manual card review: `python3 prototypes/invention-machine/review_cards.py` → http://127.0.0.1:8002/
  (opens on the decade judgment calls while any remain, then remaining invention selections). Each explicit card decision, rule answer, link vote and note is saved in
  `prototypes/invention-machine/review/manual.json`. Use these votes for the next board revision.
- Inline assembly notes: run `python3 prototypes/assembly-cards/serve_notes.py` after the board build. Open http://localhost:8003/ or use the existing board at http://localhost:8000/ while the notes server is running. Flip a card and choose **Leave a note**. The pencil opens the backlog. Boris and agents triage `prototypes/invention-machine/review/board_notes.json` by note ID and open/resolved status. The local build includes these controls.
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
`prototypes/assembly-cards/RULES.md` (rules 1–29) is the authority for parts and effects. Approved
selection rules for missing inventions (also in `prototypes/invention-machine/review/rules.json`):
- m1 keep what's in everyday use worldwide or the standard way its field works (incl. war, farming, practices)
- m2 drop what's only in labs/trials and research instruments
- m3 drop only if it isn't in most people's daily life (niche conveniences go; zipper, spandex, drywall stay)
- m4 drop a version of an existing card (scaled up, shrunk, moved) — when it changed who can use it or how it works, it's a judgment call
- m5 recent is fine once used by hundreds of millions or field-reshaping
- m6 generic names, never brands
Parts lessons: rule 29 (list each constituent on its direct owner; document distinct uses in overlapping branches); rule 23 (an effect a part has isn't repeated on the whole — "smartphone works by Hooke's
law" was wrong); rule 28 (no general laws, no material properties); rule 5 (needed ≠ made of).

## Data map
- `prototypes/invention-machine/cardtext_all.json` — text for 279 real invention candidates, including the retired language-model card.
- `parts_all.json` — curated parts and effects for all candidates. The five `parts_out*.json`
  files are the original drafts. Edit the combined file for board changes.
- `support_cards.json` — descriptions, draw prompts and any assemblies for 47 supporting cards.
- `export_graph.py` reads the kept decisions in `review/newcards.json` and writes
  `prototypes/assembly-cards/additions.json`. The overlay also applies the approved edits to older
  parts lists. `NO_ADDITIONS=1` loads the original reviewed board.
- `review/` — export of the old claude.ai review artifact (which agents other than Claude can't reach):
  `newcards.json` (card statuses), `missing.json` (all candidates + verdicts), `rules.json`, and
  `claude-memory-notes.md` (Claude's running project notes — read this for history and reasoning).
- Agent briefs reusable for batch work: `CARDTEXT.md`, `PARTS.md` (incl. lessons), `ROUND4.md`.

## Where we left off (2026-11-24)
The November 29 assembly release has 910 cards, including 214 kept inventions
(126 from the first round, 62 from batch 2 and 26 from batch 3). The exporter holds unapproved cards
out of both board views, including when another invention names one as a part or later alternative.

Assembly and Phenomenon are the two board types. Materials and methods are assemblies, including leaves. In the November 29 connection audit, eleven noncanonical cards received changes. Boris answered all five canonical questions. Alternating currents is the AC power assembly. Refrigerators keeps its current list. Electric motors loses its external battery, Improved steam engine inherits centrifugal force through its governor, and both TV cards and Oscilloscope use the shared Cathode-ray display tube. The tube owns the screen, glass envelope and beam source. The rover now lists its own backup lithium cells.

The assembly Stories menu includes the 15-step steam story and the 16-step Knights story from `static/stories.json`. Standing army supplies the final Knights step.
Gas state and Gas volume temperature appear as historical context. Both board views keep the
full story order. Tapping the focused story card opens its assembly.

Boris calibrates on a few new cards, especially software. Read the latest notes and link votes in
`review/manual.json`, apply the inferred rules to comparable cards, and record each outcome in
`review/assembly_rules.json`. Queue only unresolved interpretations as judgment calls. Read the
saved rulings before the next pass. Boris can inspect or overturn any rule decision in the desk.
All 205 earlier real-invention candidates have selection decisions. Boris kept 188 and dropped or folded 17.
In the final ten he kept eight and dropped Distributed version control and End-to-end encryption by default in messaging. Boris dropped therapeutic food
and USB. Boris kept the eight clinical advances and the CMOS camera chip, and folded active-matrix
addressing into the LCD card. Digital cellular network covers 2G and 3G. Personal text messaging covers SMS and internet messaging. Per-card evidence and editorial changes are in the Rule decisions tab.

The November 25 decade pass added 74 illustrated, sourced real-invention proposals (batch 3).
The initial pass flagged 23 selection judgment calls and suggested 51 keeps. All 74 are inspectable under All decade proposals. Apply later feedback in the usual way.
From the 879-card local board the full-view counts are 38, 36, 15, 17 and 5 for the 1980s,
1990s, 2000s, 2010s and 2020–25. Targets are 44, 47, 51, 55 and 36. An isolated all-kept
build gave 44, 49, 42, 36 and 15, including the newly visible Cryptographic hash in the 1990s.
The two canonical link judgments have since been applied.

On November 28 the first pass settled 12 cards and the second pass settled 17 more. Boris then kept Robotic milking and dropped Dual-clutch transmission. Batch 3 now has 26 kept, 5 dropped and 43 without a selection vote. Of those 43, the desk flags 21 judgment calls and suggests 22 keeps. Report impact with a denominator, date and geography or a concrete field outcome. Conveyor belt earned a supporting card through sorting, tunnelling and double-belt freezing.

Applied locally:
- A completeness pass checked the 876-card board and revised 38 existing assembly lists. The new
  Heat exchanger and Hash table each have three direct users. Boris approved Glass on Contact lenses and Paper on Xerography. Both links are on the local board.
- Filled or removed every old key-part and key-effect gap. The governor regulates speed on the
  Improved steam engine, Turbines, Steam turbine and Diesel engine. Electric light keeps tungsten
  wire as an added-later part after removal of the carbon-filament row.
- Applied the same triage to all 204 new inventions. Reused canon for Probability, Cartesian geometry,
  Titanium, Fingerprints, DNA base pairing and radioactive heat in the Earth. Reusable additions
  from the drafts include magnetic tape, PET polyester, natural gas, sodium–glucose cotransport,
  haemoglobin light absorption, error-correcting codes, the power inverter, multiplexing, prime
  numbers and cryptographic hashes. One-off rows were removed. The original drafts retain their names.
- Software now links to the next layer. Social media uses the Web, the Web
  uses hypertext and the internet, and the internet uses network routers and physical lines. Packet switching is listed on the router. The smartphone uses an operating system. Deep learning links to the perceptron,
  artificial neuron through the perceptron, Calculus and Asimov’s Cybernetics. Boris chose to explain
  backpropagation on Deep learning itself. He kept Transformer neural network (2017) in place of
  Large language models (2022). Boris also kept Machine translation and AI image generation. Later
  versions of Search engine, Voice assistant, Machine translation and AI image generation use the Transformer.
- Drug receptors has three users across the full set. “Identifies people” applies to DNA
  fingerprinting, facial recognition and biometric digital ID. “Draws pictures” applies to
  computer-aided design, computer-generated imagery and AI image generation.
- New supporting art is in `static/images/entries-v2/`. The voting machine and 3D printer redraws
  are installed, with earlier versions retained in the local art picker.
USB and cyberweapons received explicit Drop votes. Emoji, ride-hailing and shopping remain kept.
