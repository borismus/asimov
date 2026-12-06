"""Serve the local assembly board and its editorial note backlog."""
import argparse
import json
import os
import tempfile
import threading
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

HERE = Path(__file__).resolve().parent
SITE = HERE / 'site'
BACKLOG = HERE.parent / 'invention-machine/review/board_notes.json'


class Notes:
    def __init__(self, path, cards):
        self.path = path
        self.cards = cards
        self.lock = threading.Lock()

    def read(self):
        return json.loads(self.path.read_text()) if self.path.exists() else {}

    def save(self, data):
        note_id = str(UUID(data['id']))
        with self.lock:
            notes = self.read()
            if data.get('action') == 'set-status':
                if note_id not in notes or data['status'] not in ('open', 'resolved'):
                    raise ValueError('Unknown note or status.')
                notes[note_id]['status'] = data['status']
            elif data.get('action') == 'add':
                card, text = data['card'], data['text'].strip()
                if card not in self.cards or not 1 <= len(text) <= 4000:
                    raise ValueError('Choose a card and write a note of up to 4,000 characters.')
                if note_id in notes:
                    if (notes[note_id]['card'], notes[note_id]['text']) != (card, text):
                        raise ValueError('This note was already saved with different text.')
                    return notes[note_id]
                notes[note_id] = dict(card=card, title=self.cards[card], text=text, status='open',
                                      created=datetime.now(timezone.utc).isoformat(timespec='seconds'))
            else:
                raise ValueError('Unknown action.')
            with tempfile.NamedTemporaryFile('w', dir=self.path.parent, delete=False) as f:
                tmp = Path(f.name)
                try:
                    json.dump(notes, f, indent=2, ensure_ascii=False)
                    f.write('\n')
                    f.close()
                    os.replace(tmp, self.path)
                finally:
                    tmp.unlink(missing_ok=True)
            return notes[note_id]


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        origin = self.headers.get('Origin')
        if origin in self.server.origins:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def json_reply(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        hosts = {f'{host}:{self.server.server_port}' for host in ('localhost', '127.0.0.1')}
        return self.headers.get('Host') in hosts and self.headers.get('Origin') in self.server.origins

    def do_OPTIONS(self):
        if self.path != '/api/notes' or not self.authorized():
            return self.json_reply({'error': 'Use the local assembly board.'}, 403)
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'GET, POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_GET(self):
        if urlsplit(self.path).path != '/api/notes':
            return super().do_GET()
        host = self.headers.get('Host')
        if f'http://{host}' not in self.server.origins or (self.headers.get('Origin') and not self.authorized()):
            return self.json_reply({'error': 'Use the local assembly board.'}, 403)
        self.json_reply(self.server.notes.read())

    def do_POST(self):
        if self.path != '/api/notes' or not self.authorized():
            return self.json_reply({'error': 'Use the local assembly board.'}, 403)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if self.headers.get_content_type() != 'application/json' or not 0 < size <= 32000:
                raise ValueError('Invalid note request.')
            note = self.server.notes.save(json.loads(self.rfile.read(size)))
        except (ValueError, KeyError, AttributeError, TypeError):
            return self.json_reply({'error': 'Check the card, note text, and status.'}, 400)
        except OSError:
            return self.json_reply({'error': 'Could not write the backlog.'}, 500)
        self.json_reply(note)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8003)
    args = parser.parse_args()
    cards = json.loads((SITE / 'static/cards-phen.json').read_text())
    server = ThreadingHTTPServer(('127.0.0.1', args.port), partial(Handler, directory=str(SITE)))
    server.notes = Notes(BACKLOG, {c['ID']: c['Title'] for c in cards})
    server.origins = {f'http://{host}:{port}' for host in ('localhost', '127.0.0.1')
                      for port in (8000, server.server_port)}
    print(f'Board and notes at http://localhost:{server.server_port}/', flush=True)
    server.serve_forever()
