"""Turn what Boris vetted in the curation artifact into additions for the assembly graph.

Reads vetted.json (a snapshot of the artifact's kept effects, gap inventions and Future
Technologies) and link_out*.json (which board cards work by each new effect), and writes
prototypes/assembly-cards/additions.json, which lists.py layers over assemblies.json. Delete
additions.json to get the reviewed board back exactly.

    python3 prototypes/invention-machine/export_graph.py
"""
import csv, glob, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
A = json.load(open(f'{REPO}/prototypes/assembly-cards/assemblies.json'))
ROWS = {r['ID']: r for r in csv.DictReader(open(f'{REPO}/static/asimov.tsv'), delimiter='\t')}
V = json.load(open(f'{HERE}/vetted.json'))
sys.path.insert(0, f'{REPO}/prototypes/assembly-cards')
import pilot_data, batches  # the supporting cards (Boiler, Valve...) that aren't in the deck
SUPPORT = {**pilot_data.NEW_CARDS, **batches.NEW_CARDS, **A['new_cards']}
LINKS = {x['id']: x for f in sorted(glob.glob(f'{HERE}/link_out*.json')) for x in json.load(open(f))}

# Where a new effect card states a gap invention's effect more directly than the card it was given
# (rule 9: one card per effect, the one that states it most directly).
BETTER = {
    'microwave-oven': ('water molecules soak up microwaves and heat up', 'dielectric-heating'),
    'induction-cooktop': ('currents stirred up inside a metal heat it', 'eddy-currents'),
    'hard-disk-drive': ('a magnetized spot stays magnetized', 'magnetic-hysteresis'),
    'video-tape-recorder': ('a magnetized spot stays magnetized', 'magnetic-hysteresis'),
}
FUTURE_YEAR = 2030

effects = {e['id']: e for e in V['effects'] if e['pick'] == 'keep'}
new_cards, cards, types, add, replace, problems = {}, {}, {}, {}, [], []
support_cards = json.load(open(f'{HERE}/support_cards.json'))
support_ids = {c['id'] for c in support_cards}
known = lambda i: i in ROWS or i in SUPPORT or i in support_ids or i in new_cards or i in effects

# Inventions: the 1960-2020 gap ones, then the Future Technologies, numbered in the order kept.
fts = sorted(V['future'], key=lambda c: c.get('decidedAt') or 0)
for n, c in enumerate(V['gap'] + fts):
    fut = c['path'] == 'future'
    cid = c['id']
    num = n - len(V['gap']) + 1
    desc = (f'Future Technology {num}. ' if fut else '') + (c.get('how') or '')
    new_cards[cid] = [c['name'], FUTURE_YEAR if fut else c['year'], desc, '', '']
    types[cid] = 'assembly'
    slots = []
    for p in c.get('parts', []):
        if not known(p['card']): problems.append(f'{cid}: part {p["card"]} not in the deck'); continue
        slots.append({'part': p.get('t') or p['card'], 'job': p.get('job') or '', 'fill': p['card'], 'gap': None, 'kind': 'inside', 'note': p.get('note')})
    cards[cid] = {'job': c['job'], 'slots': slots}
    fx = c.get('effects') or ([{'effect': c['effect'], 'card': c.get('effectCard')}] if c.get('effect') else [])
    if cid in BETTER: fx = [{'effect': BETTER[cid][0], 'card': BETTER[cid][1]}]
    links = []
    for e in fx:
        if e.get('card') and known(e['card']): links.append({'effect': e['effect'], 'card': e['card']})
        else: links.append({'effect': e['effect'], 'gap': e.get('t') or e['effect']})
    if links: add.setdefault(cid, []).extend(links)

# Effects: a card only when something works by it.
used = set()
for eid, L in LINKS.items():
    if eid not in effects: continue
    for l in L.get('links', []):
        if not known(l['card']):
            problems.append(f'{eid}: link to unknown card {l["card"]}'); continue
        link = {'effect': l['effect'], 'card': eid}
        if l.get('op') in ('replace', 'fillGap'): replace.append({'card': l['card'], 'old': l.get('replaces'), 'new': link})
        else: add.setdefault(l['card'], []).append(link)
        used.add(eid)
for cid, links in add.items():
    for l in links:
        if l.get('card') in effects: used.add(l['card'])
for eid in sorted(used):
    e, L = effects[eid], LINKS.get(eid, {})
    year = e['year'] if e['year'] is not None else L.get('year')
    if year is None: problems.append(f'{eid}: no year, left off'); continue
    new_cards[eid] = [e['title'], year, e['description'] or '', e.get('inventor') or L.get('inventor') or '', e.get('location') or L.get('location') or '']
    types[eid] = 'phenomenon'
# Links to an effect left off for want of a year fall back to a gap.
for cid, links in add.items():
    for l in links:
        if l.get('card') in effects and l['card'] not in new_cards:
            l['gap'] = effects[l.pop('card')]['title']
replace = [r for r in replace if r['new']['card'] in new_cards]

# Card text can be ready while Boris is still reviewing the card. Apply the same
# decision to root cards, fillers, later alternatives and effects.
review = json.load(open(f'{HERE}/review/newcards.json'))
parts = json.load(open(f'{HERE}/parts_all.json'))
kept = {cid for cid, row in review.items() if row['status'] == 'kept'}
real_cards = json.load(open(f'{HERE}/cardtext_all.json'))
pending = {c['id'] for c in real_cards} - kept
for c in [c for c in real_cards if c['id'] in kept] + support_cards:
    cid = c['id']
    new_cards[cid] = [c['title'], c['year'], c['description'], c['inventor'], c['location']]
    types[cid] = c['type']

def board_slot(slot):
    return {'part': slot.get('part'), 'job': slot['job'], 'fill': slot['fill'], 'gap': None,
            'kind': 'inside', 'note': slot.get('note'),
            **({'later': later} if (later := [i for i in slot.get('later', []) if i not in pending]) else {})}

def add_assembly(cid, assembly):
    cards[cid] = {'job': assembly['job'], 'slots': [
        board_slot(s) for s in assembly['slots'] if s['fill'] not in pending
    ]}
    links = [p for p in assembly.get('phen', []) if p['card'] not in pending]
    if links:
        add.setdefault(cid, []).extend(links)

for cid, assembly in parts.items():
    if cid in kept:
        add_assembly(cid, assembly)
for c in support_cards:
    if 'assembly' in c:
        add_assembly(c['id'], c['assembly'])

# The older recorder now has a card for its recording medium. Its magnetism
# belongs on that medium. Both cards are additions to the canonical deck.
cards['video-tape-recorder']['slots'].append(board_slot({'job': 'records media', 'fill': 'magnetic-tape'}))
add['video-tape-recorder'] = [p for p in add['video-tape-recorder'] if p.get('card') != 'magnetic-hysteresis']

# Apply the agreed changes to the reviewed board as an overlay, keeping the
# original lists available when NO_ADDITIONS=1.
base_fills = {
    'Jet engine': 'jet-engine', 'Soft iron core': 'soft-iron-core', 'Fuel injector': 'fuel-injector',
    'Combustion chamber and nozzle': 'rocket-nozzle', 'Centrifugal governor': 'centrifugal-governor',
    'Tuning fork': 'tuning-fork', 'Movable type': 'movable-type', 'Saltpeter': 'saltpeter',
    'Yeast': 'yeast', 'Plant fiber': 'plant-fibre', 'Phosphor screen': 'phosphor',
}
retired_parts = {
    'Receiving vessel', 'Rocking beam', 'Separate condenser', 'Weight-shift control', 'Wing warping',
    'Floats', 'Tail rotor', 'Metal plate', 'Control grid', 'Contact wires', 'Metal foil', 'Carbon filament',
    'Coherer', 'Quartz transducer', 'Carbon granules',
}
governor_users = {'turbines', 'steam-turbine', 'diesel-engine'}
for cid, original in A['cards'].items():
    if not any(s['gap'] for s in original['slots']) and cid not in governor_users:
        continue
    slots = []
    for slot in original['slots']:
        if not slot['gap']:
            slots.append(slot)
            continue
        fill = base_fills.get(slot['gap'])
        if fill:
            new = dict(slot, fill=fill, gap=None)
            if fill == 'rocket-nozzle':
                new.update(part='nozzle', job='provides thrust')
            slots.append(new)
        elif slot['gap'] not in retired_parts:
            slots.append(slot)
        elif slot.get('later'):
            # The carbon filament gap goes away. Tungsten wire still belongs to the lamp.
            first, *later = slot['later']
            slots.append(dict(slot, fill=first, gap=None, later=later))
    if cid in governor_users:
        slots.append(board_slot({'job': 'regulates speed', 'fill': 'centrifugal-governor'}))
    cards[cid] = dict(original, slots=slots)

# These components take current from the containing device. Remove the old
# source slot after filling gaps so the electromagnet retains its soft iron core.
for cid in ('electric-motors', 'electromagnets', 'simple-electromagnet', 'radio-antennas'):
    original = cards.get(cid, A['cards'][cid])
    cards[cid] = dict(original, slots=[s for s in original['slots'] if s['fill'] != 'electric-battery'])

# Boris approved the material link on the canonical Steel card.
steel = A['cards']['steel']
cards['steel'] = dict(steel, slots=[*steel['slots'], board_slot({'job': 'is an ingredient', 'fill': 'iron'})])

# The Braun display tube is a shared subassembly. The oscilloscope's deflection
# coils sit outside the glass and drive the display, so keep them on the instrument.
for cid in ('television-in-the-home', 'color-television'):
    original = A['cards'][cid]
    cards[cid] = dict(original, slots=[
        dict(s, fill='cathode-ray-display-tube') if s['fill'] == 'oscilloscope' else s
        for s in original['slots']
    ])
scope = cards.get('oscilloscope', A['cards']['oscilloscope'])
display_slot = board_slot({'part': 'display', 'job': 'shows the image', 'fill': 'cathode-ray-display-tube'})
cards['oscilloscope'] = dict(scope, slots=[display_slot] + [
    s for s in scope['slots'] if s['fill'] not in {'glass', 'phosphor', 'electron-gun'}
])

# Omit inherited parts from the two historical snapshots in the current overlay.
# Their owning subassemblies still supply them. New shortcuts are checked in lists.py.
inherited_parts = {
    'steam-turbine': {'ball-bearing', 'centrifugal-governor'},
    'transatlantic-liner': {'boiler'},
    'rayon': {'cellulose'},
    'working-steamboat': {'boiler'},
    'typewriters': {'spring'},
    'home-photography': {'achromatic-lens'},
    'ultracentrifuge': {'ball-bearing'},
    'television-in-the-home': {'loudspeaker'},
    'controlled-fission-reactors': {'boiler'},
    'space-shuttle': {'liquid-oxygen'},
    'couched-lance': {'metal-stirrup'},
    'dram': {'transistor'},
    'ccd': {'silicon'},
    'ft-limestone-heat-battery': {'boiler'},
}
for cid, inherited in inherited_parts.items():
    row = cards[cid] if cid in cards else A['cards'][cid]
    cards[cid] = dict(row, slots=[s for s in row['slots'] if s['fill'] not in inherited])

gap_effects = {
    'Antisepsis': 'antisepsis', 'General anesthesia': 'general-anaesthesia', 'Hydration': 'hydration',
    'Antibody specificity': 'antibody-specificity', 'Restriction enzymes': 'restriction-enzymes',
    'Boiling points': 'boiling-points', 'Plants need water': 'plants-need-water',
}
drop_effects = {'Vacuum insulation', 'Fluoride and teeth', 'Knock suppression', 'Nuclear transfer', 'Impurity segregation'}
remove = []
for cid, links in A['phenomena'].items():
    for link in links:
        gap = link.get('gap')
        if gap in gap_effects:
            replace.append({'card': cid, 'old': gap, 'new': {'effect': link['effect'], 'card': gap_effects[gap]}})
        elif gap in drop_effects:
            remove.append({'card': cid, 'gap': gap})

# New material fillers taken directly from Asimov's chronology need their
# board type in the parts-only view too. Phenomena look up their type at build time.
types['titanium'] = 'assembly'
out = {'new_cards': new_cards, 'cards': cards, 'types': types, 'phenomena_add': add,
       'phenomena_replace': replace, 'phenomena_remove': remove}
with open(f'{REPO}/prototypes/assembly-cards/additions.json', 'w') as dest:
    json.dump(out, dest, indent=1, ensure_ascii=False)
rejected = {cid for cid in pending if review.get(cid, {}).get('status') == 'rejected'}
print(f'{len(kept & parts.keys())} kept inventions, {len(support_cards)} supporting cards, '
      f'{len(rejected)} rejected, {len(pending - rejected)} awaiting review')
for problem in problems:
    print('  !', problem)
