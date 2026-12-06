"""Validate the board's direct parts after all editorial overlays have been applied."""
from collections import deque
from graphlib import CycleError, TopologicalSorter


def fillers(slot):
    return [card for card in [slot['fill'], *slot.get('later', [])] if card]


def alternate_paths(cards):
    """Find direct fillers reachable through a different slot. Include later versions.

    Alternative fillers of one slot represent different versions of a card. They
    cannot supply one another's parts. A diamond through two independent slots
    is fine if there is no shortcut from the root.
    """
    edges = {card: [target for slot in row['slots'] for target in fillers(slot)]
             for card, row in cards.items()}
    try:
        tuple(TopologicalSorter(edges).static_order())
    except CycleError as exc:
        raise ValueError('Part cycle: ' + ' -> '.join(exc.args[1])) from exc
    for card, row in cards.items():
        slots = [fillers(slot) for slot in row['slots']]
        flat = edges[card]
        if len(set(flat)) != len(flat):
            raise ValueError(f'{card}: repeated direct part in its slots or later alternatives')
        for group in slots:
            others = set(flat).difference(group)
            if not others:
                continue
            for branch in group:
                # One shortest witness through this branch for each outside filler.
                via = {branch: card}
                queue = deque([branch])
                while queue:
                    node = queue.popleft()
                    for child in edges.get(node, ()):
                        if child in via:
                            continue
                        via[child] = node
                        queue.append(child)
                        if child in others:
                            path = [child]
                            while path[-1] != card:
                                path.append(via[path[-1]])
                            yield card, child, path[::-1]


def check_board(cards, phenomena, distinct_uses):
    errors = []
    for card, child, path in alternate_paths(cards):
        use = distinct_uses.get(card, {}).get(child, {})
        slot = next(s for s in cards[card]['slots'] if child in fillers(s))
        same_role = (use.get('part'), use.get('job')) == (slot.get('part') or '', slot['job'])
        if not same_role or not use.get('reason') or path[1] not in use.get('through', []):
            errors.append(f'{card} lists {child} directly and through {" -> ".join(path[1:])}')
    for card, links in phenomena.items():
        parts = {part for slot in cards.get(card, {}).get('slots', []) for part in fillers(slot)}
        seen = set()
        for link in links:
            target = link.get('card')
            if not target:
                continue
            if card == target or target in parts:
                errors.append(f'{card}: {target} cannot also be a works-by link')
            key = (target, link['effect'])
            if key in seen:
                errors.append(f'{card}: repeated effect {key}')
            seen.add(key)
    if errors:
        raise ValueError('Assembly graph rules:\n' + '\n'.join(errors))
