"""Validated public timing fallback; no invented lap times, tyres or flags."""
from datetime import datetime
from types import SimpleNamespace
import math
import re
import gzip
import hashlib
import json
from pathlib import Path
import time

from lap_rules import OPENF1_IN_LAP_RATIO


def retained_bundle(year, gp, code, now=None):
    """Exact, expiring completed-session inputs, never previously calculated scores."""
    path = Path(__file__).with_name('openf1-performance.json.gz')
    if not path.exists():
        return None
    with gzip.open(path, 'rt', encoding='utf-8') as stream:
        record = json.load(stream).get(f'{year}:{gp}:{code}')
    if not record or record['expires'] <= (time.time() if now is None else now):
        return None
    bundle = record['bundle']
    digest = hashlib.sha256(json.dumps(bundle, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    if digest != record['sha256']:
        raise ValueError('Retained OpenF1 source checksum mismatch')
    adapt_performance(year, gp, code, bundle)
    return bundle


def stewards_lap(message, feeds, code):
    """(driver number, lap) that a DELETED or REINSTATED message is about, or None.

    A published time names the lap exactly. Without one, the message's lap number
    has to do, and it only matches timing in a race: in every other session it
    runs one ahead. Cars can be named by number or by three-letter code.
    """
    car = re.search(r'CAR\s+(\d+|[A-Z]{3})\b', message)
    if not car:
        return None
    codes = {str(d.get('name_acronym')).upper(): str(d['driver_number']) for d in feeds['drivers']}
    driver = codes.get(car.group(1), car.group(1))
    counter = re.search(r'\bLAP\s+(\d+)\b', message)
    expected = int(counter.group(1)) - (0 if code in ('R', 'S') else 1) if counter else None
    published = re.search(r'\bTIME\s+(?:(\d+):)?(\d+\.\d+)', message)
    if published:
        seconds = int(published.group(1) or 0) * 60 + float(published.group(2))
        matches = [int(number(r['lap_number'])) for r in feeds['laps']
                   if str(r['driver_number']) == driver and number(r.get('lap_number'))
                   and number(r.get('lap_duration')) and abs(number(r['lap_duration']) - seconds) < .0015]
        if matches:
            return driver, min(matches, key=lambda lap: abs(lap - expected)) if expected is not None else matches[0]
    return (driver, expected) if expected is not None else None


BLANK_LAP_SECONDS = 120  # An untimed lap has no end; long enough for a lap at speed, short of the next run.


# Whole words: "CHEQUERED FLAG" contains the letters "RED FLAG".
RED_FLAG_TEXT = re.compile(r'\bRED FLAG\b')


def qualifying_phase_bounds(laps, knocked_out, red_flags):
    """Two boundaries (epoch seconds) splitting qualifying into Q1, Q2 and Q3, for when race control publishes no phase
    markers. `knocked_out` gives the driver numbers eliminated in Q1 and in Q2 (from the classification: no Q2 or no Q3
    time). Every lap of a driver eliminated in Q1 belongs to Q1, so the Q1/Q2 boundary is the longest spell with no car on
    track in the 15 minutes after the last of those laps ends (the intermission), or failing that the first out-lap from the
    pits in that time; the same for Q2/Q3. Pauses during a red flag are not intermissions. Returns None when either boundary cannot be found that way."""
    spans = sorted((start, start + duration, str(r.get('driver_number'))) for start, duration, r in
                   ((stamp(r.get('date_start')), number(r.get('lap_duration')), r) for r in laps)
                   if start is not None and duration is not None and duration > 0)
    # A lap far slower than a flying lap (a car stopped on track, a slow in-lap) would bridge an intermission: leave it out.
    if spans:
        fastest = min(end - start for start, end, _ in spans)
        spans = [span for span in spans if span[1] - span[0] <= 1.5 * fastest]
    if len(spans) < 3:
        return None
    spans_out = [(stamp(r.get('date_start')), None, str(r.get('driver_number')), bool(r.get('is_pit_out_lap'))) for r in laps
                 if stamp(r.get('date_start')) is not None]
    busy, gaps = [spans[0][0], spans[0][1]], []
    for start, end, _ in spans[1:]:
        if start > busy[1]:
            gaps.append((busy[1], start))
            busy = [start, end]
        else:
            busy[1] = max(busy[1], end)
    gaps = [g for g in gaps if not any(a < g[1] and (b if b is not None else float('inf')) > g[0] for a, b in red_flags)]
    bounds = []
    for drivers in knocked_out:
        ends = [end for _, end, number_id in spans if number_id in drivers]
        if not ends:
            return None
        last = max(ends)
        window = [g for g in gaps if g[1] > last and g[0] < last + 900 and g[1] - g[0] >= 60]
        if window:
            # The intermission is the first long idle spell (a lull later in the next phase can be as long).
            long = [g for g in window if g[1] - g[0] >= 180]
            gap = min(long, key=lambda g: g[0]) if long else max(window, key=lambda g: g[1] - g[0])
            bounds.append((max(gap[0], last) + gap[1]) / 2)
            continue
        # No idle spell (in-laps overlap the intermission): the next phase starts with the first out-lap after that last lap.
        outs = [start for start, _, number_id, out in spans_out if out and last <= start < last + 900]
        if not outs:
            return None
        bounds.append(min(outs) - 1)
    return bounds if len(bounds) == 2 and bounds[0] < bounds[1] else None


def red_flag_periods(controls):
    """(start, end) of each red flag, in epoch seconds.

    Race control reports a red flag either as a RED flag message or only as text ("RED FLAG - RACE SUSPENDED") together with the session
    status "SESSION ABORTED" (Mexico City 2026). When the feed carries session status, the red flag lasts until the session is started again;
    a "TRACK CLEAR" during the stoppage does not end it. Without session status, a green or clear track flag ends it. An unended one runs on.
    """
    rows = sorted(controls, key=lambda r: str(r.get('date') or ''))
    with_status = any(r.get('category') == 'SessionStatus' for r in rows)
    periods, current = [], None
    for row in rows:
        at = stamp(row.get('date'))
        if at is None:
            continue
        category, flag, message = row.get('category'), row.get('flag'), str(row.get('message') or '').upper()
        starts = (category == 'Flag' and flag == 'RED') or RED_FLAG_TEXT.search(message) is not None \
            or (category == 'SessionStatus' and ('ABORTED' in message or 'SUSPENDED' in message))
        ends = (category == 'SessionStatus' and ('STARTED' in message or 'RESUMED' in message)) if with_status \
            else (category == 'Flag' and flag in ('GREEN', 'CLEAR') and row.get('scope') == 'Track')
        if starts and current is None:
            current = at
        elif ends and current is not None:
            periods.append((current, at))
            current = None
    if current is not None:
        periods.append((current, float('inf')))
    return periods


def neutralised_periods(controls):
    """(kind, start, end) of each safety car ('SC'), virtual safety car ('VSC') and red flag ('RED'), in epoch seconds, for labelling laps.

    A safety car runs from DEPLOYED until it is called in (LIGHTS OFF), a track-wide green or clear flag, or a red flag; a VSC from DEPLOYED to
    ENDING or a track-wide green or clear flag. This only says what a lap ran under; which laps count for pace is decided separately and more
    conservatively (adapt_performance).
    """
    rows = sorted(controls, key=lambda r: str(r.get('date') or ''))
    periods, open_ = [], {}
    for row in rows:
        at = stamp(row.get('date'))
        if at is None:
            continue
        category, flag, message = row.get('category'), row.get('flag'), str(row.get('message') or '').upper()
        virtual = 'VSC' in message or 'VIRTUAL' in message
        track_clear = category == 'Flag' and flag in ('GREEN', 'CLEAR') and row.get('scope') == 'Track'
        red = (category == 'Flag' and flag == 'RED') or RED_FLAG_TEXT.search(message) is not None
        if category == 'SafetyCar' and 'DEPLOYED' in message:
            open_.setdefault('VSC' if virtual else 'SC', at)
        elif 'VSC' in open_ and (track_clear or (category == 'SafetyCar' and virtual and 'ENDING' in message)):
            periods.append(('VSC', open_.pop('VSC'), at))
        if 'SC' in open_ and (track_clear or red or 'SAFETY CAR LIGHTS OFF' in message):
            periods.append(('SC', open_.pop('SC'), at))
    periods.extend((kind, began, float('inf')) for kind, began in open_.items())
    periods.extend(('RED', began, ended) for began, ended in red_flag_periods(controls))
    return sorted(periods, key=lambda p: p[1])


def lap_neutralised(start, end, periods):
    """The most serious neutralisation a lap ran under: 'RED', then 'SC', then 'VSC', or None. A lap with no end gets BLANK_LAP_SECONDS."""
    if start is None:
        return None
    finish = start + BLANK_LAP_SECONDS if end is None else end
    kinds = {kind for kind, began, stop in periods if start < stop and finish >= began}
    return next((kind for kind in ('RED', 'SC', 'VSC') if kind in kinds), None)


def lap_in_red_flag(start, end, periods):
    """Whether a lap was running during a red flag. A lap with no recorded end gets BLANK_LAP_SECONDS."""
    if start is None:
        return False
    finish = start + BLANK_LAP_SECONDS if end is None else end
    return any(start < stop and finish >= began for began, stop in periods)


def deleted_laps(controls, feeds, code):
    """(driver number, lap) of laps still deleted after these messages, in the order they are given."""
    deleted = set()
    for row in controls:
        message = row.get('message', '').upper()
        if 'DELETED' in message or 'REINSTATED' in message:
            pair = stewards_lap(message, feeds, code)
            if pair:
                (deleted.discard if 'REINSTATED' in message else deleted.add)(pair)
    return deleted


def pit_entry_laps(feeds, code):
    """(driver number, lap) of each lap into the pits.

    A pit exit always follows the lap before it. Race pit rows agree with that,
    but qualifying rows are numbered unreliably, usually two or more laps early,
    which marks flying laps as in-laps. There a row only says that the car came
    back in: with a later pit exit that lap is already known, and without one it
    is the driver's last lap, unless that lap was itself at flying pace.
    """
    exits, durations = {}, {}
    for row in feeds['laps']:
        driver, lap = str(row['driver_number']), number(row.get('lap_number'))
        if not lap:
            continue
        lap = int(lap)
        durations.setdefault(driver, {})[lap] = number(row.get('lap_duration'))
        if row.get('is_pit_out_lap'):
            exits.setdefault(driver, set()).add(lap)
    entries = {(driver, lap - 1) for driver, laps in exits.items() for lap in laps}
    for row in feeds['pit']:
        driver, lap = str(row['driver_number']), number(row.get('lap_number'))
        if not lap:
            continue
        lap = int(lap)
        if code not in ('Q', 'SQ'):
            entries.add((driver, lap))
            continue
        if any(later > lap for later in exits.get(driver, ())) or driver not in durations:
            continue
        last = max(durations[driver])
        times = [t for at, t in durations[driver].items() if t and at not in exits.get(driver, ())]
        if not durations[driver][last] or not times or durations[driver][last] > min(times) * OPENF1_IN_LAP_RATIO:
            entries.add((driver, last))
    return entries


def session_payload(year, gp, code, bundle):
    """Expose the same validated observations to session/qualifying consumers.

    These elapsed windows use OpenF1's session.date_start clock, not the F1
    archive's t0. UTC starts and the explicit clock label retain that distinction.
    """
    adapted = adapt_performance(year, gp, code, bundle)
    feeds, identity = bundle['feeds'], bundle['session']
    source_drivers = {str(d['driver_number']): d for d in feeds['drivers']}
    results = {str(d['driver_number']): d for d in feeds['session_result']}
    weather = [(stamp(w.get('date')), w) for w in feeds['weather'] if stamp(w.get('date')) is not None]
    drivers = []
    complete = True
    for name in adapted.drivers:
        info = adapted.get_driver(name)
        number_id = info['DriverNumber']
        original = source_drivers[number_id]
        rows = sorted((r for r in adapted.apex_recorded_rows if r['driver'] == name), key=lambda r: r['lap'])
        numbers = {r['lap'] for r in rows}
        missing = sorted(set(range(min(numbers), max(numbers)+1))-numbers) if numbers else []
        complete = complete and not missing
        raw_laps = {int(r['lap_number']): r for r in feeds['laps'] if str(r['driver_number']) == number_id and r.get('lap_number')}
        laps = []
        for r in rows:
            raw = raw_laps[r['lap']]
            start = stamp(r['date_start'])
            middle = start+r['time']/2 if start is not None and r['time'] is not None else start
            nearest = min(weather, key=lambda w: abs(w[0]-middle)) if weather and middle is not None else None
            conditions = None
            if nearest and abs(nearest[0]-middle) <= 120:
                w = nearest[1]
                conditions = {key: number(w.get(key)) for key in ('air_temperature', 'track_temperature', 'wind_speed', 'wind_direction')}
                conditions['rainfall'] = r['rain']
            laps.append({'lap': r['lap'], 'time': r['time'], 'display_time': r['time'],
                         'display_time_estimated': False, 'date_start': r['date_start'],
                         'lap_start_seconds': r['start'], 'lap_end_seconds': r['end'],
                         'timing_clock': 'openf1-session-start', 'timing_source': 'OpenF1',
                         's1': r['sectors'][0], 's2': r['sectors'][1], 's3': r['sectors'][2],
                         'compound': r['compound'], 'tyre_life': r['age'], 'fresh_tyre': r['fresh'],
                         'stint': r['stint'], 'phase': r['phase'], 'accurate': r['accurate'],
                         'deleted': r['deleted'], 'track_status': r['track'], 'red_flag': r['red_flag'], 'neutralised': r.get('neutralised'),
                         'out_lap': raw.get('is_pit_out_lap') is True,
                         'in_lap': r['pit'] and raw.get('is_pit_out_lap') is not True,
                         'conditions': conditions, 'speed_st': r['speed_st'], 'speed_fl': r['speed_fl']})
        drivers.append({'code': name, 'number': number_id,
                        'name': original.get('full_name') or original.get('broadcast_name') or name,
                        'team': info['TeamName'], 'team_color': '#'+str(original.get('team_colour') or '777777').lstrip('#'),
                        'position': info['Position'], 'laps': laps, 'lap_data_complete': not missing, 'missing_laps': missing,
                        'result': {'points': info['Points'], 'status': info['Status'], 'gap': results[number_id].get('gap_to_leader')}})
    drivers.sort(key=lambda d: (d['position'] is None, d['position'] or 999, d['code']))
    return {'event': gp, 'session': adapted.name, 'year': year, 'date': identity['date_start'],
            'drivers': drivers, 'corners': [], 'circuit_rotation': 0,
            'location': identity.get('location'), 'circuit_key': identity.get('circuit_key'),
            'openf1_session_key': identity['session_key'], 'lap_data_complete': complete,
            'timing_clock': 'openf1-session-start'}


def number(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def stamp(value):
    try:
        parsed = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return parsed.timestamp() if parsed.tzinfo else None
    except (TypeError, ValueError):
        return None


def adapt_performance(year, gp, code, bundle):
    session = bundle['session']
    # A sprint is timed and validated like a short race.
    expected = {'Q': 'Qualifying', 'R': 'Race', 'SQ': 'Sprint Qualifying', 'S': 'Sprint'}[code]
    accepted_names = {expected, 'Sprint Shootout'} if code == 'SQ' else {expected}
    if session.get('year') != year or session.get('session_name') not in accepted_names:
        raise ValueError('OpenF1 fallback session identity mismatch')
    key = session['session_key']
    for rows in bundle['feeds'].values():
        if any(r.get('session_key') not in (None, key) or
               r.get('meeting_key') not in (None, session.get('meeting_key')) for r in rows):
            raise ValueError('OpenF1 fallback contains another session')
    feeds = bundle['feeds']
    results = {str(r['driver_number']): r for r in feeds['session_result']}
    controls = sorted((r for r in feeds['race_control'] if stamp(r.get('date')) is not None), key=lambda r: stamp(r['date']))
    weather = [(stamp(r.get('date')), r) for r in feeds['weather'] if stamp(r.get('date')) is not None]
    origin = stamp(session.get('date_start'))
    if origin is None or not feeds['laps'] or not results:
        raise ValueError('OpenF1 fallback lacks timing/classification')

    # Race-control intervals are conservative: any sector yellow excludes the
    # whole lap. SC IN THIS LAP is not green; only a published track clear or
    # green closes the neutralised interval. Unknown controls never mean green.
    active, blocked = {}, []
    deleted = deleted_laps(controls, feeds, code)
    red_flags = red_flag_periods(controls)
    neutral = neutralised_periods(controls)
    for r in controls:
        t, category, flag, scope = stamp(r['date']), r.get('category'), r.get('flag'), r.get('scope')
        message = r.get('message', '').upper()
        name = None
        if category == 'SafetyCar' and 'DEPLOYED' in message:
            name = 'neutralised'
        elif category == 'Flag' and scope in ('Track', 'Sector') and flag in ('YELLOW', 'DOUBLE YELLOW', 'RED'):
            name = (scope, r.get('sector'))
        if name is not None:
            active.setdefault(name, t)
        if category == 'Flag' and flag in ('GREEN', 'CLEAR'):
            names = list(active) if scope == 'Track' else [(scope, r.get('sector'))]
            for name in names:
                if name in active:
                    blocked.append((active.pop(name), t))
    blocked.extend((start, float('inf')) for start in active.values())
    pits = pit_entry_laps(feeds, code)
    # Qualifying phases: race control's phase markers when it publishes them; otherwise the timing gaps between phases.
    has_markers = any(r.get('qualifying_phase') in (1, 2, 3) for r in controls)
    gap_bounds = None
    if code in ('Q', 'SQ') and not has_markers:
        durations = {n: r.get('duration') for n, r in results.items() if isinstance(r.get('duration'), list) and len(r['duration']) >= 3}
        out_q1 = {n for n, d in durations.items() if d[0] is not None and d[1] is None}
        out_q2 = {n for n, d in durations.items() if d[1] is not None and d[2] is None}
        gap_bounds = qualifying_phase_bounds(feeds['laps'], (out_q1, out_q2), red_flags)

    infos, rows = {}, []
    for driver in feeds['drivers']:
        number_id = str(driver['driver_number'])
        result = results.get(number_id)
        if not result or not driver.get('name_acronym') or not driver.get('team_name'):
            continue
        name = driver['name_acronym']
        status = 'Disqualified' if result.get('dsq') else 'Did not start' if result.get('dns') else 'Retired' if result.get('dnf') else 'Finished'
        info = {'Abbreviation': name, 'DriverNumber': number_id, 'LastName': driver.get('last_name'), 'TeamName': driver['team_name'],
                'TeamColor': driver.get('team_colour'), 'Position': result.get('position'),
                'Status': status, 'Points': result.get('points'), 'Laps': result.get('number_of_laps')}
        durations = result.get('duration')
        if code in ('Q', 'SQ') and isinstance(durations, list):
            info.update({f'Q{i+1}': number(value) for i, value in enumerate(durations[:3])})
        infos[name] = info
        stints = [r for r in feeds['stints'] if str(r['driver_number']) == number_id]
        for lap in (r for r in feeds['laps'] if str(r['driver_number']) == number_id):
            lap_no, duration, start = number(lap.get('lap_number')), number(lap.get('lap_duration')), stamp(lap.get('date_start'))
            if lap_no is None:
                continue
            lap_no = int(lap_no)
            end = start + duration if start is not None and duration is not None else None
            sectors = [number(lap.get(f'duration_sector_{i}')) for i in (1, 2, 3)]
            consistent = bool(duration and all(s is not None and s > 0 for s in sectors) and abs(sum(sectors)-duration) <= .006)
            stint = next((s for s in stints if s.get('lap_start') is not None and s.get('lap_end') is not None
                          and s['lap_start'] <= lap_no <= s['lap_end']), {})
            age = number(stint.get('tyre_age_at_start'))
            age = age + lap_no-stint['lap_start']+1 if age is not None else None
            nearby = min(weather, key=lambda w: abs(w[0]-(start+duration/2))) if weather and start is not None and duration else None
            rain = bool(nearby[1]['rainfall']) if nearby and abs(nearby[0]-(start+duration/2)) <= 120 and nearby[1].get('rainfall') is not None else None
            phase = None
            if code in ('Q', 'SQ'):
                matches = [f'Q{i}' for i in (1, 2, 3) if info.get(f'Q{i}') is not None and duration is not None and abs(info[f'Q{i}']-duration) < .005]
                events = [r for r in controls if start is not None and stamp(r['date']) <= start and r.get('qualifying_phase') in (1, 2, 3)]
                phase = f"Q{events[-1]['qualifying_phase']}" if events else matches[-1] if matches else None
                if phase is None and gap_bounds and start is not None:
                    phase = 'Q1' if start < gap_bounds[0] else 'Q2' if start < gap_bounds[1] else 'Q3'
            legal = (number_id, lap_no) not in deleted
            pit = bool(lap.get('is_pit_out_lap') or (number_id, lap_no) in pits)
            track = '1' if controls and start is not None and end is not None and not any(a < end and b > start for a, b in blocked) else ''
            rows.append({'driver': name, 'number': number_id, 'team': driver['team_name'], 'lap': lap_no,
                         'time': duration, 'start': start-origin if start is not None else None,
                         'end': end-origin if end is not None else None, 'compound': str(stint.get('compound') or 'UNKNOWN').upper(),
                         'age': age, 'fresh': None, 'stint': stint.get('stint_number'), 'phase': phase,
                         'pit': pit, 'accurate': consistent and legal and start is not None and not pit,
                         'red_flag': lap_in_red_flag(start, end, red_flags), 'neutralised': lap_neutralised(start, end, neutral),
                         'deleted': not legal, 'track': track, 'rain': rain, 'sectors': sectors,
                         'speed_st': number(lap.get('st_speed')), 'speed_fl': None,
                         'speed_i1': number(lap.get('i1_speed')), 'speed_i2': number(lap.get('i2_speed')),
                         'date_start': lap.get('date_start'), 'timing_source': 'OpenF1'})
    if not rows or not infos:
        raise ValueError('OpenF1 fallback has no identified timing rows')
    return SimpleNamespace(name=expected, year=year, event={'EventName': gp}, drivers=list(infos),
                           get_driver=infos.__getitem__, _QUALI_LIKE_SESSIONS=('Qualifying',), apex_recorded_rows=rows)
