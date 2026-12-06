"""Run Boris's local card review desk with python3 prototypes/invention-machine/review_cards.py."""
import argparse
import csv
import json
import os
import sys
import tempfile
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'assembly-cards'))
from graph_rules import check_board
from lists import A as board_assemblies, DIRECT_USES
ROOT = HERE.parents[1]
ART = ROOT / 'static/images/entries-v2'
UI = HERE / 'tool'
SOFTWARE = """
world-wide-web social-media search-engine internet deep-learning smartphone online-maps-and-navigation
email public-key-encryption compressed-media streaming-video video-calling relational-database
graphical-user-interface online-shopping wi-fi transformer-neural-network machine-translation voice-assistants
mobile-money online-banking cloud-data-centres self-driving-cars spreadsheet computer-aided-design
computer-generated-imagery digital-cellular-network-2g qr-code short-video-feed-apps ai-image-generation
unicode-text-encoding text-messaging-sms mobile-broadband-3g-data podcasting end-to-end-encrypted-messaging
geographic-information-system local-area-network-ethernet desktop-publishing emoji software-containers
facial-recognition word-processor-software open-source-operating-system secure-web-connection-ssl-tls
online-encyclopedia-wiki distributed-version-control biometric-digital-id ride-hailing-apps
universal-serial-port-usb fly-by-wire-airliner cyberweapons mobile-phone home-broadband-dsl-and-cable-modem
packet-switching hypertext operating-system artificial-neuron perceptron data-compression hash-table
cryptographic-hash error-correcting-codes flight-control-software network-router multiplexing
cybernetics probability prime-numbers analytic-geometry
""".split()
VERDICTS = {'unreviewed', 'keep', 'revise', 'drop'}
LINK_VERDICTS = {'keep', 'question', 'remove'}


def read(path):
    return json.loads(path.read_text())


def decade_coverage():
    board = HERE.parent / 'assembly-cards/site/static/cards-phen.json'
    if not board.exists():
        return {}
    totals = {decade: dict(target=target, onBoard=0) for decade, target in
              [(1980, 44), (1990, 47), (2000, 51), (2010, 55), (2020, 36)]}
    for card in read(board):
        raw_year = str(card['Year'])
        if not raw_year.isdecimal():
            continue
        year = int(raw_year)
        if 1980 <= year <= 2025:
            totals[year // 10 * 10]['onBoard'] += 1
    return totals


def drafts(pattern):
    for path in sorted((HERE / 'effects').glob(pattern)):
        rows = read(path)
        yield from rows if isinstance(rows, list) else [rows]


def future_cards(vetted):
    cards = {c['id']: c for pattern in ('docs/ft-*.json', 'novel_docs/ft-*.json', 'triz_docs/ft-*.json')
             for c in drafts(pattern)}
    for c in drafts('rewrite_out*.json'):
        cards[c['id']] = {**cards.get(c['id'], {}), **c}
        if c.get('drop'):
            cards[c['id']]['status'] = 'rejected'
    checks = {x['id']: x for x in drafts('bigchk_out*.json')}
    for pattern in ('chain_out*.json', 'big_out*.json'):
        for c in drafts(pattern):
            cid = 'ft-' + c['id']
            check = checks.get(c['id'], {})
            cards[cid] = dict(c, id=cid, status='rejected' if check.get('verdict') == 'drop' else 'proposed',
                              ruleNote=check.get('why', ''), real=check.get('found') or c.get('real', ''),
                              realUrl=check.get('url', ''))
    cards.update({c['id']: c for c in vetted['future']})
    return cards


def catalog():
    with (ROOT / 'static/asimov.tsv').open() as f:
        canon = {c['ID']: c for c in csv.DictReader(f, delimiter='\t')}
    text = {c['id']: c for c in read(HERE / 'cardtext_all.json')}
    support = {c['id']: c for c in read(HERE / 'support_cards.json')}
    reviews = read(HERE / 'review/newcards.json')
    parts = read(HERE / 'parts_all.json')
    # Include links filtered from publication while their targets await selection.
    check_board({**board_assemblies['cards'], **parts},
                {**board_assemblies['phenomena'], **{k: v.get('phen', []) for k, v in parts.items()}}, DIRECT_USES)
    original = {k: v for n in range(1, 6) for k, v in read(HERE / f'parts_out{n}.json').items()}
    vetted = read(HERE / 'vetted.json')
    future = future_cards(vetted)
    gaps = {c['id']: c for c in read(HERE / 'candidates.json') + vetted['gap']}
    titles = {k: c['Title'] for k, c in canon.items()}
    titles.update({c['id']: c['title'] for c in read(HERE / 'parts_ref.json')['board_cards']})
    titles.update({c['id']: c['title'] for c in vetted['effects']})
    titles.update({k: c['name'] for k, c in {**gaps, **future}.items()})
    titles.update({k: c['title'] for k, c in {**text, **support}.items()})
    records = {}

    def links(assembly):
        out = []
        for kind, values in [('part', assembly.get('slots', assembly.get('parts', []))),
                             ('effect', assembly.get('phen', assembly.get('effects', [])))]:
            for v in values:
                if isinstance(v, str):
                    v = {'card': v}
                target = v.get('fill') or v.get('card')
                title = titles.get(target) or v.get('t') or v.get('gap') or target or v.get('effect')
                label = v.get('job') or v.get('effect') or ''
                row = dict(kind=kind, target=target, title=title, label=label,
                           part=v.get('part'), note=v.get('note'),
                           later=[titles.get(i, i) for i in v.get('later', [])])
                # Stable across sorting. Distinguish two jobs filled by the same card.
                row['key'] = json.dumps([kind, target or title, label, row['part']], ensure_ascii=False)
                out.append(row)
        return out

    def record(c, group, assembly, previous=None):
        cid = c['id']
        if group in ('future', 'early') and cid in board_assemblies['cards']:
            assembly = dict(assembly, slots=board_assemblies['cards'][cid]['slots'])
        rows = links(assembly)
        keys = {row['key'] for row in rows}
        removed = [row for row in links(previous or {}) if row['key'] not in keys]
        existing = reviews.get(cid, {})
        key = group + '/' + cid
        records[key] = dict(key=key, id=cid, group=group, software=bool(c.get('software') or cid in SOFTWARE),
                            title=c.get('title') or c['name'], year=c.get('year'),
                            description=c.get('description') or c.get('how') or '', job=assembly.get('job'),
                            inventor=c.get('inventor'), location=c.get('location'),
                            batch=existing.get('batch'), recommendation=existing.get('recommendation'),
                            significance=existing.get('significance') if group == 'inventions' else None,
                            selectionRule=existing.get('selectionRule'), prior=existing.get('status') or c.get('status'), priorNote=existing.get('note') or c.get('ruleNote'),
                            obstacle=c.get('obstacle'), evidence=c.get('real') or c.get('evidence'),
                            source=c.get('realUrl') or c.get('source'), image=(ART / (cid+'.jpg')).is_file(),
                            links=rows, removed=removed)
    for k,c in text.items():
        record(c, 'inventions', parts[k], original.get(k))
    for c in support.values():
        record(c, 'support', c.get('assembly', {}))
    batch = read(HERE / 'review/assembly_rules.json')
    canonical = {'cybernetics','probability','analytic-geometry'}
    canonical.update(key.split('/',1)[1] for key in batch['cards'] if key.startswith('canon/'))
    for k in sorted(canonical):
        c = canon[k]
        assembly = dict(board_assemblies['cards'].get(k, {}), phen=board_assemblies['phenomena'].get(k, []))
        record(dict(id=k,title=c['Title'],year=c['Year'],description=c['Description'],
                    inventor=c['Inventor'],location=c['Location']), 'canon', assembly)
    for group, candidates in [('future', future), ('early', gaps)]:
        for c in candidates.values():
            a = dict(c)
            if not a.get('effects') and a.get('effect'):
                a['effects'] = [dict(card=a.get('effectCard'),effect=a['effect'],t=a.get('effectCardTitle'))]
            record(c, group, a)
    for key, case in batch['cards'].items():
        records[key]['ruleReview'] = {**case, 'decisions': [
            {**decision, 'text': batch['rules'][decision['rule']]['text']}
            for decision in case['decisions']
        ]}
    return records


class Desk:
    def __init__(self, path, cards):
        self.path, self.cards = path, cards
        self.lock = threading.Lock()

    def decisions(self):
        return read(self.path) if self.path.exists() else {}

    def save(self, data):
        key, vote, note, votes = (data.get(k) for k in ('key', 'vote', 'note', 'links'))
        if not isinstance(key, str) or key not in self.cards or not isinstance(vote, str) or vote not in VERDICTS:
            raise ValueError('Unknown card or decision.')
        if not isinstance(note, str) or len(note) > 12000 or not isinstance(votes, dict):
            raise ValueError('Check the note and link decisions.')
        valid = {row['key']: LINK_VERDICTS for row in self.cards[key]['links']}
        valid.update({row['key']: {'restore', 'omit'} for row in self.cards[key]['removed']})
        with self.lock:
            all_votes = self.decisions()
            rev = all_votes.get(key, {}).get('revision', 0)
            if rev != data.get('revision'):
                raise FileExistsError('This card was saved in another tab. Reload before changing it.')
            # A revision can retire a link Boris already voted on. Keep that historical
            # vote when saving a new note, and validate all new or changed votes.
            previous = all_votes.get(key, {}).get('links', {})
            for link, choice in votes.items():
                if not isinstance(choice, str) or (choice != previous.get(link) and choice not in valid.get(link, ())):
                    raise ValueError('A link on this card has changed. Reload to see the current proposal.')
            rulings = dict(all_votes.get(key, {}).get('rulings', {}))
            if 'answer' in data:
                question = self.cards[key].get('ruleReview', {}).get('question', {})
                answer = data['answer']
                if not question or data.get('question') != question['id'] or answer not in question['options'] + ['']:
                    raise ValueError('This rule question has changed. Reload to see the current choices.')
                if answer:
                    rulings[question['id']] = answer
                else:
                    rulings.pop(question['id'], None)
            result = dict(vote=vote, note=note, links=votes, revision=rev+1)
            if rulings:
                result['rulings'] = rulings
            all_votes[key] = result
            with tempfile.NamedTemporaryFile(mode='w', dir=self.path.parent, delete=False) as tmp:
                json.dump(all_votes, tmp, indent=1, ensure_ascii=False)
                tmp.write('\n')
            try:
                os.replace(tmp.name, self.path)
            finally:
                Path(tmp.name).unlink(missing_ok=True)
            return result


class Handler(BaseHTTPRequestHandler):
    def reply(self, body, mime, code=200):
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(body)

    def jsend(self, data, code=200):
        self.reply(json.dumps(data, ensure_ascii=False).encode(), 'application/json; charset=utf-8', code)

    def do_GET(self):
        path = urlsplit(self.path).path
        desk = self.server.desk
        files = {'/': ('review.html','text/html'), '/review.js': ('review.js','text/javascript'),
                 '/review.css': ('review.css','text/css')}
        if path in files:
            name, mime = files[path]
            self.reply((UI/name).read_bytes(), mime+'; charset=utf-8')
        elif path == '/api/cards':
            self.jsend(dict(cards=list(desk.cards.values()), decisions=desk.decisions(), softwareOrder=SOFTWARE,
                            coverage=decade_coverage()))
        elif path.startswith('/art/') and path[5:] in self.server.art:
            self.reply((ART/path[5:]).read_bytes(), 'image/jpeg')
        else:
            self.send_error(HTTPStatus.NOT_FOUND)

    def do_POST(self):
        host = self.headers.get('Host', '')
        if host not in {f'127.0.0.1:{self.server.server_port}', f'localhost:{self.server.server_port}'} or self.headers.get('Origin', 'http://'+host) != 'http://'+host:
            return self.jsend({'error':'Open the review desk on localhost to save.'}, 403)
        if self.path != '/api/decision' or self.headers.get_content_type() != 'application/json':
            return self.jsend({'error':'Unknown request.'}, 400)
        try:
            length = int(self.headers.get('Content-Length',0))
            if not 0 < length <= 100000:
                raise ValueError('Invalid decision size.')
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError('Expected a card decision.')
            self.jsend(self.server.desk.save(data))
        except FileExistsError as exc:
            self.jsend({'error':str(exc)},409)
        except (ValueError, UnicodeError) as exc:
            self.jsend({'error':str(exc)},400)
        except OSError:
            self.jsend({'error':'Could not write the review file. Your changes are still on screen.'},500)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', default=8002, type=int)
    args = parser.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    server.desk = Desk(HERE/'review/manual.json', catalog())
    server.art = {c['id']+'.jpg' for c in server.desk.cards.values() if c['image']}
    print(f'Card review desk at http://127.0.0.1:{server.server_port}/', flush=True)
    server.serve_forever()
