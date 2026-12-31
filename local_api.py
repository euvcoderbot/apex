"""Local-only API adapter: request practice timing directly from OpenF1.

The hosted parser and exported season retain their existing source identity.
All other routes use the shared backend, including native per-lap telemetry.
"""
from datetime import datetime, timezone
import time

from fastapi import FastAPI, HTTPException, Query, Request, Response
import server

app = FastAPI()
@app.middleware('http')
async def guard_local_adapter(request,call_next):
    from api_security import local_request_allowed
    if request.url.path.startswith('/api/') and not local_request_allowed(request,server.CORS_ORIGINS):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=403,content={'detail':'Local API origin or host not allowed'})
    return await call_next(request)

PRACTICE = {'FP1': 'Practice 1', 'FP2': 'Practice 2', 'FP3': 'Practice 3',
            'Practice 1': 'Practice 1', 'Practice 2': 'Practice 2', 'Practice 3': 'Practice 3'}


def practice_data(year, gp, round_number, session, fresh=False):
    identity = server.openf1_session(year, gp, session)
    if not identity or identity.get('session_name') != session or identity.get('year') != year:
        raise HTTPException(404, 'This practice session is not available from OpenF1 yet.')
    if round_number is not None:
        event = next((e for e in server.event_calendar(year) if e.get('round') == round_number), None)
        if not event or event.get('name') != gp:
            raise HTTPException(422, 'Grand Prix and round do not match the calendar.')
    start = server._parse_openf1_datetime(identity.get('date_start'))
    if identity.get('is_cancelled') or not start or start > datetime.now(timezone.utc):
        raise HTTPException(422, 'This practice session has not started or was cancelled.')
    retrieve = server.fetch_openf1_session_drivers.__wrapped__ if fresh else server.fetch_openf1_session_drivers
    drivers = retrieve(year, gp, session, int(time.time() // 120))
    if not drivers or not any(d.get('laps') for d in drivers):
        raise HTTPException(503, 'Practice timing has not been published yet. Retry when source data is available.')
    return {'event': gp, 'session': session, 'date': identity.get('date_start'),
            'drivers': drivers, 'corners': [], 'circuit_rotation': 0,
            'location': identity.get('location', ''), 'circuit_key': identity.get('circuit_key'),
            'openf1_session_key': identity['session_key'],
            'compounds': server.get_tire_nominations(year, gp),
            'lap_data_complete': all(d.get('lap_data_complete', True) for d in drivers),
            'local_compute': {'source': 'OpenF1', 'requested_at': datetime.now(timezone.utc).isoformat()}}


@app.get('/api/session')
def session_data(response: Response, year: int = Query(2025, ge=2014),
                 gp: str = Query('British Grand Prix'), round: int | None = Query(None, ge=1),
                 session: str = Query('Q'), fresh: bool = Query(False)):
    name = PRACTICE.get(session)
    if name and year >= 2023:
        # Recent timing must be revalidated. The local disk cache handles the
        # two-minute TTL; never freeze it in the long-lived prepared cache.
        response.headers['Cache-Control'] = 'no-store' if fresh else 'max-age=120'
        try:
            return practice_data(year, gp, round, name, fresh)
        except HTTPException as error:
            if error.status_code != 404:
                raise
            # Older weekends absent from OpenF1 can still use the archive.
    return server.session_data(response, year, gp, round, session, fresh)


# ---------- Live timing (this machine only; never part of the hosted site) ----------
import asyncio
import json as _json
import logging
import os
import re
import sqlite3
import sys
import threading
from contextlib import closing
from functools import lru_cache
from pathlib import Path

from fastapi import Body
from fastapi.responses import StreamingResponse

import live_timing
from f1tv_login import SavedLogin

# FastF1 asks for a password in the terminal when a stored F1 TV sign-in has lapsed, and the request waits there unseen.
# Without a terminal it carries on without one, and the Live page offers the sign-in instead.
if sys.stdin is not None and sys.stdin.isatty():
    sys.stdin = open(os.devnull)

REPLAY_CACHE = Path(os.environ.get('APEX_REPLAY_CACHE') or server.CACHE)
LIVE = live_timing.LiveManager(Path(os.environ.get('APEX_LIVE_DIR') or Path.home() / 'apex-data' / 'live'), str(REPLAY_CACHE))
# Records every session from its start while this service runs (see live_timing.SessionWatch); APEX_LIVE_AUTO=0 turns it off.
KEPT_LOGIN = SavedLogin(LIVE.recording_dir / 'f1tv-login.bin')
WATCH = live_timing.SessionWatch(LIVE, server.event_calendar, renew=lambda auth: KEPT_LOGIN.renew(auth, _sign_in))
_SESSION_DIR = re.compile(r'^\d{4}-\d{2}-\d{2}_(.+)$')


@lru_cache(maxsize=2)
def replay_sessions(bucket):
    """The cache folders are hints. A replay needs the raw TimingData stream."""
    from requests import Request
    from requests_cache import CachedSession

    database = REPLAY_CACHE / 'fastf1_http_cache.sqlite'
    try:
        with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)) as conn:
            keys = {key for key, in conn.execute('SELECT key FROM responses')}
    except sqlite3.Error:
        return []
    found = []
    with closing(CachedSession(str(database.with_suffix('')), backend='sqlite').cache) as cache:
        for year_dir in REPLAY_CACHE.glob('[12][0-9][0-9][0-9]'):
            for event_dir in year_dir.iterdir() if year_dir.is_dir() else ():
                event = _SESSION_DIR.match(event_dir.name)
                if not event_dir.is_dir() or not event:
                    continue
                for session_dir in event_dir.iterdir():
                    session = _SESSION_DIR.match(session_dir.name)
                    if not session_dir.is_dir() or not session:
                        continue
                    path = f'/static/{year_dir.name}/{event_dir.name}/{session_dir.name}/'
                    url = f'https://livetiming.formula1.com{path}TimingData.jsonStream'
                    if cache.create_key(Request('GET', url).prepare()) in keys:
                        found.append({'path': path, 'year': int(year_dir.name), 'event': event.group(1).replace('_', ' '),
                                      'session': session.group(1).replace('_', ' '), 'date': session_dir.name[:10]})
    return found


@lru_cache(maxsize=2048)
def _recording_session(file: Path, changed: int):
    info, first_timing = None, None
    try:
        for at, topic, data in live_timing.recording_messages(file, ('SessionInfo', 'TimingData')):
            if topic == 'SessionInfo' and isinstance(data, dict) and data.get('Path'):
                info = data
            if topic == 'TimingData' and isinstance(data, dict) and data.get('Lines'):
                first_timing = at if first_timing is None else first_timing
                if info and at > first_timing and not data.get('_kf'):
                    return info
    except OSError:
        return None
    return None


@lru_cache(maxsize=2)
def recorded_replays(bucket):
    """Use the largest usable recording for each session. These may start partway through."""
    found = {}
    for file in LIVE.recording_dir.glob('live-*.txt'):
        try:
            stat = file.stat()
        except OSError:
            continue
        if not stat.st_size:
            continue
        info = _recording_session(file, stat.st_mtime_ns)
        if not info:
            continue
        source_path = str(info['Path']).strip('/')
        day = str(info.get('StartDate') or '')[:10]
        if not re.fullmatch(r'[12][0-9]{3}-[0-9]{2}-[0-9]{2}', day) or not info.get('Name'):
            continue
        path = '/static/' + source_path + '/'
        existing = found.get(path)
        if existing is None or stat.st_size > existing['size']:
            found[path] = {'path': path, 'year': int(day[:4]), 'date': day, 'session': info['Name'],
                           'event': (info.get('Meeting') or {}).get('Name'), 'recording': file, 'size': stat.st_size}
    return list(found.values())


_ARCHIVE_INDEX = {'at': 0.0, 'sessions': [], 'state': 'idle'}
_ARCHIVE_FIRST_YEAR = 2018   # the first season Formula 1's timing archive covers
_ARCHIVE_PAST = {}   # finished seasons' indexes do not change, so each is read once
_ARCHIVE_LOCK = threading.Lock()


def archive_replays(available):
    """Refresh without blocking entry to Live or starting a local replay."""
    with _ARCHIVE_LOCK:
        if available and _ARCHIVE_INDEX['state'] == 'sign-in-required':
            _ARCHIVE_INDEX['at'] = 0.0   # signed in since: ask again now
        if _ARCHIVE_INDEX['state'] != 'loading' and time.monotonic() >= _ARCHIVE_INDEX['at']:
            _ARCHIVE_INDEX['state'] = 'loading'

            def load():
                this_year, failed, refused = datetime.now(timezone.utc).year, False, False
                try:
                    current = live_timing.archive_sessions(this_year)
                except PermissionError:
                    # F1 wants a sign-in: the other seasons would be refused as well.
                    with _ARCHIVE_LOCK:
                        _ARCHIVE_INDEX.update(state='sign-in-required', at=time.monotonic() + 300)
                    return
                except Exception:
                    current, failed = [s for s in _ARCHIVE_INDEX['sessions'] if s['year'] == this_year], True
                # This season is offered as soon as it is known; the earlier ones join it one by one.
                for year in range(this_year - 1, _ARCHIVE_FIRST_YEAR - 2, -1):
                    with _ARCHIVE_LOCK:
                        _ARCHIVE_INDEX['sessions'] = [*current, *(s for rows in _ARCHIVE_PAST.values() for s in rows)]
                    if year < _ARCHIVE_FIRST_YEAR or year in _ARCHIVE_PAST:
                        continue
                    try:
                        _ARCHIVE_PAST[year] = live_timing.archive_sessions(year)
                    except PermissionError:
                        refused = True
                    except Exception:
                        failed = True
                with _ARCHIVE_LOCK:
                    _ARCHIVE_INDEX.update(state='unavailable' if failed else 'sign-in-required' if refused else 'ready', at=time.monotonic() + (30 if failed else 600))

            threading.Thread(target=load, daemon=True, name='live-replay-index').start()
        return _ARCHIVE_INDEX['sessions'], _ARCHIVE_INDEX['state']


_SESSION_ORDER = {name: i for i, name in enumerate(
    ('Practice 1', 'Practice 2', 'Practice 3', 'Sprint Shootout', 'Sprint Qualifying', 'Sprint', 'Qualifying', 'Race'))}


def all_replays(available):
    """Prefer the local timing stream, then the official archive, then a saved recording."""
    bucket = int(time.monotonic() // 20)
    archive, state = archive_replays(available)
    choices = {}
    for candidate in (*recorded_replays(bucket), *archive, *replay_sessions(bucket), *LIVE.store.sessions()):
        path = candidate['path']
        previous = choices.get(path)
        fallbacks = ((bool(previous.get('archive')), previous.get('recording')), *previous['fallbacks']) if previous else ()
        # The archive names a session as the calendar does; a copy on this PC keeps that name.
        names = {k: previous[k] for k in ('event', 'session', 'date') if previous and previous.get(k)}
        choices[path] = {**candidate, **names, 'fallbacks': fallbacks}
    ordered = sorted(choices.values(), key=lambda s: (s['date'], _SESSION_ORDER.get(s['session'], -1), s['path']), reverse=True)
    return ordered, state


@app.get('/api/live/status')
def live_status(replays: bool = True):
    """replays=0 skips the replay catalogue (a scan of the FastF1 cache and recordings): the site polls with it from
    other pages only to keep the Live dot current."""
    browser = {'waiting': _BROWSER_SIGNIN['server'] is not None, 'url': _BROWSER_SIGNIN['url'], 'error': _BROWSER_SIGNIN['error']}
    status = {**LIVE.status(), 'recording': WATCH.status(), 'keep': KEPT_LOGIN.describe()}
    if not replays:
        return {**status, 'browser_signin': browser}
    replays, archive = all_replays(status['auth'].get('available'))
    public = [{**{k: v for k, v in row.items() if k not in ('recording', 'size', 'fallbacks')}, 'recorded': 'recording' in row} for row in replays]
    return {**status, 'replays': public, 'replay_archive': archive, 'browser_signin': browser}


@app.get('/api/live/state')
def live_state():
    return LIVE.state.snapshot()


@app.get('/api/live/outline')
def live_outline():
    return LIVE.state.outline()


@app.get('/api/live/telemetry')
def live_telemetry(drivers: str = Query('', max_length=200), seconds: float = Query(60, gt=0, le=live_timing.TELEMETRY_SECONDS)):
    numbers = [d for d in drivers.split(',') if d.isdigit()][:6]
    return LIVE.state.telemetry_for(numbers, seconds)


@app.get('/api/live/laps')
def live_laps():
    return LIVE.state.lap_list()


@app.get('/api/live/lap')
def live_lap(driver: str = Query(..., pattern=r'^\d{1,3}$'), lap: str = Query('fastest', pattern=r'^(fastest|latest|last|\d{1,3})$'),
             code: str = Query('', pattern=r'^[A-Za-z]{0,3}$')):
    state = LIVE.state
    official, recorded = None, lap
    if lap == 'fastest':
        with state.lock:
            line = ((state.topics.get('TimingData') or {}).get('Lines') or {}).get(driver) or {}
            official = (line.get('BestLapTime') or {}).get('Value')
            if official:
                target = live_timing.lap_seconds(official)
                recorded = next((number for number, row in state.laps.get(driver, {}).items()
                                 if row.get('seconds') == target and not row.get('pit') and row.get('d')), None)
    trace = state.lap_trace(driver, recorded) if recorded is not None else None
    if official and (not trace or live_timing.lap_seconds(trace.get('time')) != live_timing.lap_seconds(official)):
        trace = None
    # Where the samples came from: this PC's live recording, or published session data (OpenF1, FastF1) for a lap from
    # before the recording started.
    trace = {**trace, 'origin': 'live'} if trace else _session_lap_trace(driver, lap, official, code.upper() if isinstance(code, str) else '')
    if not trace:
        raise HTTPException(404, 'Telemetry for this lap is not available yet.')
    return trace


def _archived_best_lap(year: int, gp: str, session: str, code: str, official: str) -> dict | None:
    target = live_timing.lap_seconds(official)
    if target is None:
        return None
    data = server.load_session(year, gp, session)
    for _, row in data.laps.pick_drivers(code).iterrows():
        duration = server.seconds(row.get('LapTime'))
        if duration is None or abs(duration - target) >= .0005 or str(row.get('Deleted')).lower() == 'true':
            continue
        if server.seconds(row.get('PitInTime')) is not None or server.seconds(row.get('PitOutTime')) is not None:
            continue
        lap_number = server.seconds(row.get('LapNumber'))
        if lap_number and lap_number >= 1 and float(lap_number).is_integer():
            return {'lap': int(lap_number), 'time': official, 'seconds': target, 'pit': False,
                    'sectors': [{'seconds': server.seconds(row.get(f'Sector{i}Time'))} for i in range(1, 4)]}
    return None


def _session_lap_trace(number: str, lap: str, official: str | None = None, known: str = '') -> dict | None:
    """A completed lap the live feed holds without car data (a replay, or live without an F1 TV sign-in): the same lap from
    session analysis's telemetry (OpenF1, then FastF1), in the live trace's shape, so the comparison works either way."""
    state = LIVE.state
    info = state.topics.get('SessionInfo') or {}
    gp, session, start = (info.get('Meeting') or {}).get('Name'), info.get('Name'), str(info.get('StartDate') or '')
    laps = state.lap_list().get(number) or []
    if not (gp and session and start[:4].isdigit() and (laps or official)):
        return None
    timed = [l for l in laps if l.get('seconds') and not l.get('pit')]
    entry = (next((l for l in timed if l['seconds'] == live_timing.lap_seconds(official)), None) if official
             else min(timed, key=lambda l: l['seconds']) if lap == 'fastest' and timed
             else ([l for l in laps if l.get('push')] or [None])[-1] if lap == 'latest'
             else (laps[-1] if laps else None) if lap == 'last'
             else next((l for l in laps if str(l['lap']) == lap), None))
    code = ((state.topics.get('DriverList') or {}).get(number) or {}).get('Tla') or known
    if not code:
        return None
    try:
        if not entry and official:
            entry = _archived_best_lap(int(start[:4]), gp, session, code, official)
        if not entry:
            return None
        payload = server.telemetry(Response(), year=int(start[:4]), gp=gp, round=None, session=session, driver=code, lap=int(entry['lap']),
                                   driver_number=number, session_key=None, fresh=False, geometry=False, lap_start=None,
                                   lap_time=entry.get('seconds') if entry.get('seconds') and 20 < entry['seconds'] < 300 else None,
                                   next_start=None, lap_start_seconds=None, lap_end_seconds=None, pit_out=False)
    except Exception:
        return None
    samples = [s for s in (payload or {}).get('samples') or [] if s.get('Distance') is not None]
    if len(samples) < 20:
        return None
    t0 = samples[0].get('ElapsedSeconds') or 0
    return {'driver': number, 'origin': 'published', 'lap': entry['lap'], 'time': entry.get('time'), 'seconds': entry.get('seconds'), 'pit': entry.get('pit'),
            'sectors': entry.get('sectors'), 'tyre': entry.get('tyre'),
            'x': [s['Distance'] for s in samples], 't': [(s.get('ElapsedSeconds') or 0) - t0 for s in samples],
            'speed': [s.get('Speed') for s in samples], 'throttle': [s.get('Throttle') for s in samples],
            'brake': [s.get('Brake') for s in samples], 'gear': [s.get('nGear') for s in samples],
            'rpm': [s.get('RPM') for s in samples], 'drs': [s.get('DRS') for s in samples],
            'distance': samples[-1]['Distance'], 'reference': samples[-1]['Distance'], 'shift': 0.0, 'aligned_by': 'session telemetry',
            'source': payload.get('source'), 'sector_marks': state.sector_marks(), 'corners': payload.get('corners') or [],
            'posX': [s.get('X') for s in samples], 'posY': [s.get('Y') for s in samples]}


@app.post('/api/live/start')
def live_start(body: dict = Body(...)):
    mode = body.get('mode')
    if mode == 'live':
        return LIVE.start_live()
    if mode == 'replay':
        path = str(body.get('path') or '')
        replays, _ = all_replays(live_timing.stored_token_status().get('available'))
        choice = next((s for s in replays if s['path'] == path), None)
        if choice is None:
            raise HTTPException(404, 'That session is not available to replay.')
        try:
            speed, start = float(body.get('speed', 1)), float(body.get('start', 0))
        except (TypeError, ValueError):
            raise HTTPException(422, 'Speed and start must be numbers.')
        return LIVE.start_replay(path, min(max(speed, .1), 200), max(start, 0), archive=bool(choice.get('archive')), recording=choice.get('recording'), fallbacks=choice['fallbacks'],
                                 saved=bool(choice.get('saved')), session=choice)
    raise HTTPException(422, 'mode must be live or replay')


@app.post('/api/live/replay')
def live_replay(body: dict = Body(...)):
    """Seek ({position}), change speed ({speed}) or pause ({paused}) the replay that is playing, without reloading it."""
    try:
        position = None if body.get('position') is None else float(body['position'])
        speed = None if body.get('speed') is None else min(max(float(body['speed']), .1), 200)
    except (TypeError, ValueError):
        raise HTTPException(422, 'Position and speed must be numbers.')
    paused = body.get('paused')
    if paused is not None and not isinstance(paused, bool):
        raise HTTPException(422, 'paused must be true or false.')
    try:
        return LIVE.control_replay(position, speed, paused)
    except ValueError as exc:
        raise HTTPException(409, str(exc))


def _sign_in(email: str, password: str) -> None:
    """FastF1's own sign-in, which talks only to Formula 1. It stores the token on this PC; the live connection then uses it."""
    from fastf1.internals.f1account import token_manager
    from fastf1.internals.f1account.login import login
    token_manager.get(force_renew=True, auth_func=lambda: login(email, password))
    LIVE.refresh_live_auth()


@app.post('/api/live/signin')
def live_signin(body: dict = Body(...)):
    """Sign in to the F1 TV account. The email and password are used for this one request and never logged. They are kept
    only when the person asks to stay signed in ({keep: true}), encrypted by Windows (f1tv_login.py)."""
    # Copy-paste often brings a line break or tab along; those are never part of a password.
    email, password = str(body.get('email') or '').strip(), str(body.get('password') or '').strip('\r\n\t')
    if not email or not password:
        raise HTTPException(422, 'Enter your F1 TV email and password.')
    try:
        from fastf1.exceptions import F1AuthError
    except Exception:
        raise HTTPException(501, 'FastF1 3.9.2 or newer is needed to sign in.')
    kept = False
    try:
        _sign_in(email, password)
        if body.get('keep') is True:
            try:
                kept = KEPT_LOGIN.save(email, password)
            except Exception:
                logging.getLogger(__name__).exception('Could not keep the F1 TV sign-in')
        else:
            KEPT_LOGIN.forget()
    except F1AuthError as exc:
        raise HTTPException(401, str(exc) or 'Formula 1 did not accept the sign-in.')
    except Exception as exc:
        raise HTTPException(502, f'Formula 1\u2019s sign-in did not answer: {type(exc).__name__}. Try again, or sign in on F1\u2019s page.')
    finally:
        password = None
    return {'auth': live_timing.stored_token_status(), 'kept': kept}


_BROWSER_SIGNIN = {'server': None, 'url': None, 'error': None, 'started': 0.0}


@app.post('/api/live/signin-browser')
def live_signin_browser(body: dict = Body({})):
    """FastF1's browser sign-in, without blocking: start its short-lived local receiver, return the sign-in page address
    for the person to open, and finish in the background once FastF1's Companion add-on hands over the sign-in. The
    person signs in on Formula 1's own page in their own browser; nothing here sees the password."""
    import threading
    try:
        from fastf1.internals.f1account import browser as f1browser, token_manager
        from fastf1.internals.f1account.tokens import SubscriptionToken
    except Exception:
        raise HTTPException(501, 'FastF1 3.9.2 or newer is needed to sign in.')
    state = _BROWSER_SIGNIN
    if body.get('cancel'):
        if state['server'] is not None:
            state['server'].received.set()   # the receiver stops waiting; no sign-in came
        state.update(cancelled=True, error=None)
        return {'url': None, 'waiting': False}
    if state['server'] is not None and time.time() - state['started'] < 600:
        return {'url': state['url'], 'waiting': True}
    server = f1browser._AuthServer()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    state.update(server=server, url=f'{f1browser.LOGIN_URL}?port={server.server_port}', error=None, cancelled=False, started=time.time())

    def receive():
        received = server.received.wait(timeout=600)
        server.shutdown(); server.server_close()
        if not received or not server.token:
            return 'The browser sign-in timed out or returned no F1 TV subscription.'
        f1browser._verify_jwt(server.token)
        return SubscriptionToken.from_jwt(server.token)

    def finish():
        try:
            result = receive()
            if isinstance(result, str):
                state['error'] = None if state.get('cancelled') else result
            else:
                token_manager.get(force_renew=True, auth_func=lambda: result)
                LIVE.refresh_live_auth()
        except Exception as exc:
            state['error'] = f'Browser sign-in failed: {exc}'
        finally:
            state['server'] = None

    threading.Thread(target=finish, daemon=True, name='f1tv-browser-signin').start()
    return {'url': state['url'], 'waiting': True}


@app.post('/api/live/signout')
def live_signout():
    """Forget the F1 TV sign-in stored on this PC."""
    try:
        from fastf1.internals.f1account import clear_token
        clear_token()
    except Exception as exc:
        raise HTTPException(500, f'Could not clear the stored sign-in: {exc}')
    KEPT_LOGIN.forget()
    LIVE.refresh_live_auth()
    return {'auth': live_timing.stored_token_status()}


@app.post('/api/live/backfill')
def live_backfill():
    """Load the current session's completed laps from Formula 1's archive (laps from before connecting)."""
    try:
        return LIVE.backfill()
    except ValueError as exc:
        raise HTTPException(409, str(exc))


@app.post('/api/live/stop')
def live_stop():
    """Closes a replay. A session being recorded goes on."""
    if getattr(LIVE.source, 'kind', None) == 'live':
        return LIVE.status()
    return LIVE.stop()


@app.get('/api/live/stream')
async def live_stream(request: Request, drivers: str = Query('', max_length=200)):
    """Server-sent events: the timing snapshot at most twice a second (and after every jump), telemetry for chosen drivers, the outline when it changes."""
    numbers = [d for d in drivers.split(',') if d.isdigit()][:6]

    async def events():
        seen, seen_source, outline_seen, beat = None, None, None, 0.0
        yield 'retry: 2000\n\n'
        while not await request.is_disconnected():
            version = (id(LIVE.state), LIVE.state.version)   # the state itself changes between a replay and the live session
            now = time.monotonic()
            source = LIVE.source
            status = source.describe() if source else None
            if version != seen or status != seen_source:
                if seen and seen[0] != version[0]:
                    outline_seen = None
                seen, seen_source = version, status
                payload = {'state': LIVE.state.snapshot(), 'source': status}
                if numbers:
                    payload['telemetry'] = LIVE.state.telemetry_for(numbers, 20)
                    payload['current'] = LIVE.state.current_laps(numbers)
                outline = LIVE.state.outline()
                if outline['complete'] != outline_seen:
                    outline_seen = outline['complete']
                    payload['outline'] = outline
                yield f'data: {_json.dumps(payload, separators=(",", ":"), default=str)}\n\n'
                beat = now
            elif now - beat > 10:
                yield ': alive\n\n'
                beat = now
            jumps = status.get('jumps') if status else None
            for _ in range(10):   # twice a second, and at once when a jump in a replay has landed
                await asyncio.sleep(.05)
                if jumps is not None and LIVE.source is source and source.detail.get('jumps') != jumps:
                    break

    return StreamingResponse(events(), media_type='text/event-stream', headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})


# Last, when everything it calls is there: started earlier, its first look failed, and a service started during a session missed a minute of it.
threading.Thread(target=WATCH.run_forever, daemon=True, name='live-session-watch').start()

app.mount('/', server.app)
