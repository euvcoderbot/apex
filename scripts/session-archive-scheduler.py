"""Plan and run short, session-driven OpenF1 archive jobs on Windows.

The schedule refresh is lightweight; only completed sessions are downloaded.
This script does not publish the website.
"""
import argparse
from contextlib import redirect_stdout
import gzip
import importlib.util
import json
import os
import re
import subprocess
import shutil
import sys
from urllib.request import urlopen
from argparse import Namespace
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server
from start_archive import START_SESSIONS, capture_start

spec = importlib.util.spec_from_file_location('apex_mirror', ROOT / 'scripts' / 'mirror-openf1.py')
mirror = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mirror)
from season_rollover import calendar_for, publication_gaps, TEST_DAYS
WANTED = TEST_DAYS | set(mirror.SESSIONS) | {'Practice 1', 'Practice 2', 'Practice 3'}
COMPUTE_STATE = 'local-compute-state.json'
# One check per session, this long after it was scheduled to end. OpenF1's free tier is locked from 30 minutes before a
# session starts until 30 minutes after it ends, so this leaves ten minutes of margin. Sessions that were missed (the PC was
# off) or not ready yet are picked up by the next session's check, which looks back three days; nothing repeats on a timer.
CHECK_DELAY = timedelta(minutes=40)
# Catch-up: a finished session of this season older than the three-day window that has no published capture (the PC was off
# for longer, or the session type was added later) is prepared too, oldest first, a few per run so one run stays short.
CATCH_UP_PER_RUN = 3


def captured_sessions(root=None):
    """(year, gp, session) of every published session capture (local captures and prerendered)."""
    from urllib.parse import parse_qs, urlsplit
    found = set()
    for folder in ('local-captures', 'prerendered'):
        try:
            index = json.loads((Path(root or ROOT) / 'assets' / 'data' / folder / 'index.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        for key in index.get('entries', {}):
            if key.startswith('/api/session?'):
                query = parse_qs(urlsplit(key).query)
                found.add((query.get('year', [''])[0], query.get('gp', [''])[0], query.get('session', [''])[0]))
    return found


def parse_date(value):
    try:
        value = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return value if value.tzinfo else None
    except (ValueError, TypeError):
        return None


def planned_starts(sessions, now):
    """One trigger per session, CHECK_DELAY after its scheduled end; never infer completion."""
    starts = set()
    for session in sessions:
        end = parse_date(session.get('date_end'))
        if session.get('is_cancelled') or session.get('session_name') not in WANTED or end is None:
            continue
        due = end + CHECK_DELAY
        # Keep a trigger that fell due in the last nine hours when the daily schedule refresh runs, so a check the PC slept
        # through is still run (Task Scheduler starts it when the PC is next available) instead of being cancelled.
        if now - timedelta(hours=9) < due <= now + timedelta(days=8):
            starts.add(due)
    return sorted(starts)


def finished(session):
    key = session['session_key']
    try:
        messages = server.openf1('race_control', session_key=key)
    except Exception:
        messages = []
    if any(str(m.get('flag') or '').upper() == 'CHEQUERED' or
           str(m.get('message') or '').upper() in {'CHEQUERED FLAG', 'SESSION FINISHED'} for m in messages):
        return True
    try:
        results = server.openf1('session_result', session_key=key)
    except Exception:
        results = []
    return len(results) >= 3 and any(row.get('position') is not None for row in results)


def event_for_session(session, events):
    """Match the exact calendar session timestamp, not just a circuit name."""
    start = parse_date(session.get('date_start'))
    name = session.get('session_name')
    if name == 'Sprint Shootout':
        name = 'Sprint Qualifying'
    matches = [event for event in events if start is not None and
               parse_date((event.get('session_dates') or {}).get(name)) == start]
    # Testing start times are provisional. A retained source key may confirm a
    # time adjustment on the same day, never a different week or another day.
    if not matches and name in TEST_DAYS and start and session.get('session_key'):
        matches = [event for event in events if event.get('testing')
                   and (event.get('testing_keys') or {}).get(name) == session['session_key']
                   and str(event.get('session_dates', {}).get(name))[:10] == start.date().isoformat()]
    if len(matches) != 1 or not matches[0].get('name') or not matches[0].get('round'):
        raise ValueError(f'Cannot uniquely match session {session.get("session_key")} to an event')
    return matches[0], name


def schedule(year):
    """The year's session list. OpenF1 answers 401 to the free tier while a session is live
    (from 30 minutes before it starts to 30 minutes after it ends), which is exactly when these
    jobs run, so the last good list is kept on disk and used when the live one is refused."""
    cache = server.RAW_ROOT / f'schedule-{year}.json'
    try:
        # Metadata fallback diagnostics must not corrupt `plan`'s JSON stdout.
        with redirect_stdout(sys.stderr):
            sessions = server.openf1('sessions', year=year)
    except Exception as error:
        if cache.exists():
            print(f'Schedule unavailable ({error}); using the saved one.', file=sys.stderr, flush=True)
            return json.loads(cache.read_text(encoding='utf-8'))
        raise
    if sessions:
        cache.parent.mkdir(parents=True, exist_ok=True)
        temporary = cache.with_suffix('.tmp')
        temporary.write_text(json.dumps(sessions), encoding='utf-8')
        temporary.replace(cache)
    return sessions


def load_compute_state():
    try:
        return json.loads((server.RAW_ROOT / COMPUTE_STATE).read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {'sessions': {}}


def save_compute_state(state):
    path = server.RAW_ROOT / COMPUTE_STATE
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(state, indent=1), encoding='utf-8')
    temporary.replace(path)


def revisions():
    source = (ROOT / 'lib' / 'cache-revision.mjs').read_text(encoding='utf-8')
    result = {}
    for field, name in [('sourceRevision', 'SOURCE_REVISION'), ('backendRevision', 'BACKEND_REVISION'),
                        ('measurementRevision', 'RACE_REVISION')]:
        found = re.search(name + r'\s*=\s*["\']([^"\']+)', source)
        if not found:
            raise ValueError(f'Missing {name} in local checkout')
        result[field] = found.group(1)
    return result


def sync_prepared():
    """Stage prepared snapshots in a separate Site checkout, when one is configured; never publish.
    Data now reaches the Site through publish_prepared (R2); this only serves a Site still built from a checkout."""
    configured = os.environ.get('APEX_SITE_CHECKOUT')
    target = Path(configured or ROOT.parent / 'site-claude-latest-release').resolve()
    if not configured and not target.exists():
        return
    if target == ROOT.resolve():
        raise ValueError('Prepared-data source and Site checkout must differ')
    try:
        source_project = json.loads((ROOT / '.openai' / 'hosting.json').read_text(encoding='utf-8'))['project_id']
        target_project = json.loads((target / '.openai' / 'hosting.json').read_text(encoding='utf-8'))['project_id']
    except (OSError, KeyError, ValueError) as error:
        raise RuntimeError(f'Site checkout is missing or invalid: {target}') from error
    script = target / 'scripts' / 'sync-prepared-sessions.mjs'
    if source_project != target_project or not script.is_file():
        raise RuntimeError(f'Site checkout does not match this project: {target}')
    node = shutil.which('node.exe') or shutil.which('node')
    if not node:
        raise RuntimeError('Node.js is unavailable for prepared-data sync')
    subprocess.run([node, str(script), '--from', str(ROOT), '--to', str(target), '--apply'],
                   cwd=target, check=True, stdout=sys.stdout, stderr=sys.stderr,
                   creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    print(f'Staged prepared sessions in {target}. Publication is still separate.', flush=True)


def publish_prepared(node=None, env=None, flags=None):
    """Merge validated session and derived data into R2 when this PC holds the signing key.
    Uploads only what the Site lacks; a failure is logged and the next run publishes again."""
    key = Path(os.environ.get('APEX_PUBLISH_KEY') or Path.home() / 'apex-data' / 'publish-key.json')
    if not key.is_file():
        print('No publishing key on this PC; prepared data stays local.', flush=True)
        return False
    node = node or shutil.which('node.exe') or shutil.which('node')
    try:
        subprocess.run([node, str(ROOT / 'scripts' / 'publish-prepared-delta.mjs'), '--scheduled', '--publish'], cwd=ROOT, env=env or os.environ.copy(), check=True,
                       stdout=sys.stdout, stderr=sys.stderr, creationflags=flags if flags is not None else getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        print('Published prepared data to the live Site.', flush=True)
        return True
    except (subprocess.CalledProcessError, OSError) as error:
        print(f'Publishing failed ({error}); the next run publishes again.', flush=True)
        return False


def prepare_session(session, final):
    """Export native laps, then warm the same local calculations the site uses."""
    year = int(session['year'])
    event, name = event_for_session(session, calendar_for(year, server.event_calendar))
    node = shutil.which('node.exe') or shutil.which('node')
    if not node:
        raise RuntimeError('Node.js is unavailable')
    env = {**os.environ, 'APEX_LAUNCHER_NO_BROWSER': '1'}
    # The scheduled job must not block on FastF1's interactive sign-in. The
    # current-season OpenF1 pipeline still has its native saved streams.
    from live_timing import stored_token_status
    if not stored_token_status().get('available'):
        env.setdefault('APEX_F1_ARCHIVE', 'off')
    flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
    subprocess.run([node, str(ROOT / 'scripts' / 'launch-local.mjs'), 'apex-local://start'],
                   cwd=ROOT, env=env, check=True, stdout=sys.stdout, stderr=sys.stderr, creationflags=flags)
    with urlopen('http://127.0.0.1:54123/api/local-status', timeout=5) as response:
        status = json.load(response)
    if status.get('mode') != 'local' or any(status.get(k) != v for k, v in revisions().items()):
        raise RuntimeError('Local server revision does not match this checkout; restart local compute')
    subprocess.run([sys.executable, str(ROOT / 'scripts' / 'export-local-session.py'),
                    '--year', str(year), '--gp', event['name'], '--round', str(event['round']), '--session', name],
                   cwd=ROOT, env=env, check=True, stdout=sys.stdout, stderr=sys.stderr, creationflags=flags)
    profile_error = None
    if name == 'Qualifying':
        try:
            subprocess.run([node, str(ROOT / 'scripts' / 'build-track-profiles.mjs'), str(year), '--gp', event['name']],
                           cwd=ROOT, env=env, check=True, stdout=sys.stdout, stderr=sys.stderr, creationflags=flags)
        except subprocess.CalledProcessError as error:
            profile_error = error
            print(f'Track profile build failed ({error.returncode}); the next session retries it.', flush=True)
    try:
        if name in {'Qualifying', 'Race'}:
            command = [node, str(ROOT / 'scripts' / 'precompute-local.mjs'), '--year', str(year),
                       '--gp', event['name'], '--capture', '--fresh', '--require-complete',
                       '--confirmed-local-qualifying', '--confirmed-local-race']
            command += ['--race'] if name == 'Race' else ['--qualifying-only']
            subprocess.run(command, cwd=ROOT, env=env, check=True, stdout=sys.stdout, stderr=sys.stderr, creationflags=flags)
    finally:
        # Season hub snapshot (standings, results, stats) for this year, so the published Season pages follow each
        # weekend instead of waiting for a manual `npm run snapshot:season`. Compute's Python API runs on :8000.
        if name in {'Qualifying', 'Sprint', 'Race'}:
            try:
                subprocess.run([node, str(ROOT / 'scripts' / 'snapshot-season.mjs'), str(year)], cwd=ROOT,
                               env={**env, 'APEX_LOCAL_API_PORT': '8000'}, check=True, stdout=sys.stdout, stderr=sys.stderr,
                               creationflags=flags)
            except subprocess.CalledProcessError as error:
                print(f'Season snapshot failed ({error.returncode}); the next session retries it.', flush=True)
        # Export has succeeded: even if derived results are partial, stage the
        # validated captures and let the failed preparation remain retryable.
        sync_prepared()
        publish_prepared(node, env, flags)
    if profile_error:
        raise profile_error
    print(f'Prepared {event["name"]} {name} ({"settled" if final else "provisional"}).', flush=True)
    from urllib.parse import urlencode
    key='/api/session?'+urlencode(sorted({'year':year,'gp':event['name'],'round':event['round'],'session':name}.items()))
    folder=ROOT/'assets/data/local-captures'
    index=json.loads((folder/'index.json').read_text(encoding='utf-8'))
    payload=json.loads(gzip.decompress((folder/index['entries'][key]['file']).read_bytes()))
    return payload.get('lap_data_complete') is False or payload.get('telemetry_complete') is False


def run_due(sessions, now):
    if mirror.acquire_watch_lock():
        print('Another archive job is running; leaving it alone.', flush=True)
        return None
    failures = []
    captured, calendars, caught_up = None, {}, 0
    for session in sorted(sessions, key=lambda item: str(item.get('date_end') or '')):
        end = parse_date(session.get('date_end'))
        key = session.get('session_key')
        if key is None or end is None or session.get('is_cancelled') or session.get('session_name') not in WANTED:
            continue
        age = now - end
        if age < CHECK_DELAY:
            continue
        if age > timedelta(days=3):
            if caught_up >= CATCH_UP_PER_RUN:
                continue
            year = int(session.get('year') or now.year)
            try:
                captured = captured_sessions() if captured is None else captured
                calendar = calendars.setdefault(year, calendar_for(year, server.event_calendar))
                event, name = event_for_session(session, calendar)
            except Exception:
                continue
            if (str(year), event['name'], name) in captured:
                continue
            caught_up += 1
            print(f"Session {key}: {event['name']} {name} has no published capture; catching up.", flush=True)
        state = mirror.load_state()
        try:
            if not finished(session):
                print(f"Session {key}: no confirmed finish at the check; the next session's check looks again.", flush=True)
                continue
            provisional = state.get('provisional_sessions', {}).get(str(key), {})
            if str(key) not in state['sessions'] and not (provisional.get('ready') and age < timedelta(hours=mirror.SETTLE_HOURS, minutes=5)):
                args = Namespace(year=int(session.get('year') or now.year), gp=None, session_key=key,
                                 workers=3, dry_run=False, include_recent=True, refresh=False)
                mirror.run_once(args, {session['session_name']})
                state = mirror.load_state()
            final = str(key) in state['sessions']
            ready = final or state.get('provisional_sessions', {}).get(str(key), {}).get('ready')
            if not ready:
                continue
            compute = load_compute_state()
            phase = 'final' if final else 'provisional'
            recorded = compute['sessions'].get(str(key), {})
            if isinstance(recorded, dict) and not recorded.get('incomplete') and recorded.get('revisions') == revisions() and (recorded.get('phase') == phase or recorded.get('phase') == 'final'):
                continue
            incomplete=prepare_session(session, final) is True
            compute['sessions'][str(key)] = {'phase': phase, 'revisions': revisions(), 'incomplete': incomplete}
            save_compute_state(compute)
            if incomplete:
                failures.append({'session_key':key,'session':session.get('session_name'),
                                 'error':'Prepared supported laps; source lap history or telemetry remains incomplete; retry required'})
        except Exception as error:
            failures.append({'session_key': key, 'session': session.get('session_name'), 'error': str(error)})
            print(f"Session {key}: failed, will retry: {error}", flush=True)
    failures.extend(capture_due_starts(sessions, now, calendars))
    return failures


def capture_due_starts(sessions, now, calendars):
    """Retry launches independently, even when the native session was already published."""
    failures = []
    data = ROOT / 'assets/data'
    for session in sessions:
        end = parse_date(session.get('date_end'))
        name = session.get('session_name')
        if (name not in START_SESSIONS or session.get('session_key') is None or session.get('is_cancelled')
                or end is None or now - end < CHECK_DELAY):
            continue
        try:
            year = int(session['year'])
            if year not in calendars:
                calendars[year] = calendar_for(year, server.event_calendar)
            event, _ = event_for_session(session, calendars[year])
            if capture_start(session, event, data, server.openf1):
                print(f'Recorded {event["name"]} {name} launches.', flush=True)
        except Exception as error:
            failures.append({'session_key': session['session_key'], 'session': name, 'error': f'Starts: {error}'})
            print(f'Session {session["session_key"]}: starts unavailable, will retry: {error}', flush=True)
    return failures


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['plan', 'run', 'refresh'])
    args = parser.parse_args()
    if args.mode == 'refresh':
        subprocess.run(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                        str(ROOT / 'scripts' / 'install-session-archive-task.ps1'), '-Refresh'],
                       cwd=ROOT, check=True, stdout=sys.stdout, stderr=sys.stderr,
                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return
    now = datetime.now(timezone.utc)
    sessions = schedule(now.year)
    if args.mode == 'plan':
        print(json.dumps([d.astimezone().isoformat() for d in planned_starts(sessions, now)]))
    else:
        print(f"[{now.isoformat(timespec='seconds')}] checking recently finished sessions", flush=True)
        failures = run_due(sessions, now)
        if failures is None:
            return  # Busy is not a successful health check; retain the owner's report.
        # Reconcile work prepared before this scheduler update, or after an
        # interrupted sync or publish. A failure must be visible to Task Scheduler.
        sync_prepared()
        if not publish_prepared():
            failures.append({'stage': 'publish', 'error': 'Automatic publication did not complete'})
        if now.year >= 2027:
            try:
                calendar = calendar_for(now.year, server.event_calendar)
                checked = []
                for session in sessions:
                    if session.get('session_name') not in WANTED or session.get('is_cancelled'):
                        continue
                    try:
                        event, name = event_for_session(session, calendar)
                        checked.append({**session, 'apex_event':event['name'], 'session_name':name})
                    except ValueError:
                        checked.append(session)
                failures.extend(publication_gaps(checked, now))
            except Exception as error:
                failures.append({'stage':'coverage', 'error':str(error)})
        health = {'checked_at': now.isoformat(), 'failures': failures}
        from capture_storage import atomic_bytes
        atomic_bytes(server.RAW_ROOT / 'pipeline-health.json', json.dumps(health).encode())
        if failures:
            raise SystemExit(1)


if __name__ == '__main__':
    if sys.stdout is None:  # pythonw has no console; preserve diagnostics in a log.
        log = Path.home() / 'apex-data' / 'session-archive.log'
        log.parent.mkdir(parents=True, exist_ok=True)
        sys.stdout = sys.stderr = log.open('a', encoding='utf-8', buffering=1)
    try:
        main()
    except Exception as error:
        from capture_storage import atomic_bytes
        health={'checked_at':datetime.now(timezone.utc).isoformat(),
                'failures':[{'stage':'scheduler','error':str(error)}]}
        atomic_bytes(server.RAW_ROOT/'pipeline-health.json',json.dumps(health).encode())
        raise
