"""Plays a recorded session to the live service as if Formula 1 were sending it now, so Live can be rehearsed between races.

    python scripts/rehearse-live.py SOURCE [--speed 20] [--from 3600] [--until 7200] [--drop 5400] [--port 54123] [--no-car-data]

SOURCE is a folder with a session's streams (TimingData.jsonStream and the others, plain or .gz) or a recording of the live client (live-….txt).
Nothing is asked of Formula 1 and nothing outside a new temporary folder is written. The service takes the same path as on a race day: the calendar says a session
is on, it connects by itself, gets the state so far as one snapshot, then every message at its own time. --drop closes the connection at that second of the
session, as Formula 1 does, for the service to come back by itself. Then open Live on the site served from this checkout (scripts/serve-preview.mjs)."""
import argparse
import copy
import gzip
import json
import os
import sys
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('--speed', type=float, default=20)
parser.add_argument('--from', dest='start', type=float, default=0)
parser.add_argument('--until', type=float, default=1e9)
parser.add_argument('--drop', type=float, action='append', default=[])
parser.add_argument('--port', type=int, default=54123)
parser.add_argument('--no-car-data', action='store_true', help='as without an F1 TV sign-in')
args = parser.parse_args()

work = Path(tempfile.mkdtemp(prefix='apex-rehearsal-'))
os.environ.update(APEX_LIVE_DIR=str(work / 'live'), APEX_REPLAY_CACHE=str(work), APEX_CACHE_ROOT=str(work / 'cache'), APEX_RAW_ROOT=str(work / 'raw'), APEX_F1_ARCHIVE='off',
                  APEX_CORS_ORIGINS='http://localhost:54150,http://127.0.0.1:54150,http://localhost:54140,http://127.0.0.1:54140')

import live_timing  # noqa: E402  (the folders above must be set first)


def load(source):
    """[(seconds into the feed, topic, data, stamp)], in order."""
    if source.is_file():
        rows = list(live_timing.recording_messages(source))
        base = rows[0][0]
        return [(at - base, topic, data, at) for at, topic, data in rows]
    found = []
    for file in sorted(source.glob('*.jsonStream*')):
        topic = file.name.split('.jsonStream')[0]
        text = gzip.open(file, 'rt', encoding='utf-8-sig').read() if file.suffix == '.gz' else file.read_text(encoding='utf-8-sig')
        found += [(offset, topic, data) for offset, data in live_timing._replay_packets(text.splitlines())]
    found.sort(key=lambda e: e[0])
    base = live_timing.ReplaySource._utc_base(found) or datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp()
    return [(at, topic, data, base + at) for at, topic, data in found]


iso = lambda at: datetime.fromtimestamp(at, timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f') + 'Z'  # noqa: E731
events = [e for e in load(args.source) if not (args.no_car_data and e[1] in ('CarData.z', 'Position.z'))]
print(f'{len(events)} messages, {events[-1][0] / 60:.0f} minutes, {sorted({e[1] for e in events})}', flush=True)
began = None        # the wall clock at which the session's --from second is
dropped = set()


def now():
    return args.start + (time.monotonic() - began) * args.speed


class Client:
    """Stands in for FastF1's client: the same recording file, the same messages."""

    def __init__(self, filename, timeout=0, no_auth=False, **_):
        self._file, self._connection, self._stop = open(filename, 'w', encoding='utf-8'), None, threading.Event()

    def _on_message(self, msg):
        rows = [[t, json.dumps(d), ''] for t, d in msg.result.items()] if hasattr(msg, 'result') else [msg]
        for row in rows:
            self._file.write(str(list(row)) + '\n')
        self._file.flush()

    def _on_close(self):
        self._file.close()

    def _run(self):
        global began
        from signalrcore.messages.completion_message import CompletionMessage
        if began is None:
            began = time.monotonic()
        joined, so_far = now(), {}
        for at, topic, data, _ in events:
            if at > joined:
                break
            if topic.endswith('.z') or not isinstance(data, dict):
                continue
            live_timing.merge(so_far.setdefault(topic, {}), copy.deepcopy(data)) if topic in so_far else so_far.update({topic: copy.deepcopy(data)})
        self._on_message(CompletionMessage('0', so_far, None) if so_far else ['Heartbeat', {}, iso(events[0][3])])

        def feed():
            for at, topic, data, stamp in events:
                if at <= joined:
                    continue
                if at > args.until:
                    return
                wait = (at - now()) / args.speed
                if wait > 0 and self._stop.wait(wait):
                    return
                due = next((d for d in args.drop if d not in dropped and at >= d > joined), None)
                if due is not None:
                    dropped.add(due)
                    print(f'connection closed at {at:.0f} s', flush=True)
                    self._on_close()
                    return
                self._on_message([topic, data, iso(stamp)])
            print('the feed is over', flush=True)
        self._connection = object()
        threading.Thread(target=feed, daemon=True).start()

    def _exit(self):
        self._stop.set()


import fastf1.livetiming.client as client  # noqa: E402
client.SignalRClient = Client
info = next((d for _, t, d, _ in events if t == 'SessionInfo' and isinstance(d, dict) and d.get('Path')), {})
name, started = info.get('Name') or 'Race', datetime.now(timezone.utc) - timedelta(minutes=5)
live_timing.stored_token_status = lambda: {'available': not args.no_car_data, 'expires_at': time.time() + 86400 * 3}

import server  # noqa: E402
meeting = (info.get('Meeting') or {}).get('Name') or 'Rehearsal'
server.event_calendar = lambda year: [{'round': 1, 'name': meeting, 'location': ((info.get('Meeting') or {}).get('Circuit') or {}).get('ShortName'), 'date': f'{started:%Y-%m-%d}', 'session_dates': {name: started.isoformat()}}]
import local_api  # noqa: E402
import uvicorn  # noqa: E402

local_api.live_timing.archive_sessions = lambda year: []
# The Node server that stands before this one on a PC answers for the site's address (lib/local-server.mjs).
local_api.app.add_middleware(server.CORSMiddleware, allow_origins=server.CORS_ORIGINS, allow_methods=['*'], allow_headers=['*'])
print(f'{meeting}, {name}, from {args.start:.0f} s at {args.speed:g} times real time: http://127.0.0.1:{args.port}', flush=True)
uvicorn.run(local_api.app, host='127.0.0.1', port=args.port, log_level='warning')
