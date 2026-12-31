"""Live session data from Formula 1's live timing feed, for the local app.

Formula 1 streams every session over SignalR: timing (positions, gaps, sectors, laps), tyres, race control, track status, weather,
the session clock, and two compressed high-rate feeds (car telemetry and car positions). Each message is either a full snapshot of a
topic or a partial update to merge into it. LiveState holds the merged state and short telemetry/position histories; a source feeds
it messages:

- LiveSource connects to the live stream through FastF1's SignalR client and also records it to disk, so the finished session can be
  loaded by FastF1 from the recording straight after the flag. Since October 2026 Formula 1 requires an F1 TV Access (or higher)
  login for its data; FastF1 stores that login's token. Without a valid stored token the client connects unauthenticated and the
  feed may be incomplete. This module never starts an interactive sign-in: the person signs in once with FastF1's CLI.
- ReplaySource feeds a finished session's archived streams (the same messages, from FastF1's local cache) through the same state
  at real or faster speed, so the live view can be used and tested outside race weekends.

This runs only in the local app (start-local). The published site has no live data: that would need an always-on server holding
someone's F1 TV account and redistributing Formula 1's live data.
"""
from __future__ import annotations

import base64
import bisect
import collections
import copy
import itertools
import json
import math
import logging
import sqlite3
import threading
import os
import time
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

logger = logging.getLogger(__name__)

TELEMETRY_SECONDS = 300          # rolling telemetry kept per car
POSITION_SECONDS = 240           # rolling position history kept per car (for trails)
TRAIL_SECONDS = 4.0             # recent fixes sent with each snapshot, so the map can play them back at an even pace
OUTLINE_STEP = 25.0              # position units (decimetres) between kept outline points
OUTLINE_JUMP = 900.0             # a larger step between samples is a gap, not a path
OUTLINE_MIN_LAP = 15000.0        # a lap is at least this long (1.5 km)
OUTLINE_CLOSE = 250.0            # back within this distance of the first point closes the loop
RACE_CONTROL_KEEP = 60
CHANNELS = {'0': 'rpm', '2': 'speed', '3': 'gear', '4': 'throttle', '5': 'brake', '45': 'drs'}
TRACE_CHANNELS = tuple(CHANNELS.values())
TRACK_STATUS = {'1': 'Track clear', '2': 'Yellow flag', '3': 'Flag', '4': 'Safety car', '5': 'Red flag',
                '6': 'Virtual safety car', '7': 'VSC ending'}


def decode_z(payload: str) -> Any:
    """CarData.z / Position.z payloads: base64 of raw deflate JSON."""
    return json.loads(zlib.decompress(base64.b64decode(payload), -zlib.MAX_WBITS))


def merge(target: dict, patch: dict) -> None:
    """Merge a partial update into a topic. Dicts merge recursively; F1 sends array updates as dicts keyed by index."""
    for key, value in patch.items():
        if key == '_kf':
            continue
        current = target.get(key)
        if isinstance(value, dict) and isinstance(current, dict):
            merge(current, value)
        elif isinstance(value, dict) and isinstance(current, list):
            for index_key, item in value.items():
                try:
                    index = int(index_key)
                except (TypeError, ValueError):
                    continue
                while len(current) <= index:
                    current.append({})
                if isinstance(item, dict) and isinstance(current[index], dict):
                    merge(current[index], item)
                else:
                    current[index] = copy.deepcopy(item)
        elif isinstance(value, list) and isinstance(current, list) and key == 'Messages':
            current.extend(copy.deepcopy(value))  # race control appends whole messages
        else:
            target[key] = copy.deepcopy(value)


def _utc_seconds(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    try:
        text = str(value).replace('Z', '+00:00')
        if '.' in text:  # F1 sends 7 fractional digits; Python accepts at most 6
            head, tail = text.split('.', 1)
            digits = ''.join(ch for ch in tail if ch.isdigit())
            zone = tail[len(digits):]
            text = f'{head}.{digits[:6]}{zone}'
        stamp = datetime.fromisoformat(text)
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return stamp.timestamp()
    except (TypeError, ValueError):
        return None


def _replay_markers(events):
    """Use archive offsets only. Initial pit occupancy is not a recorded stop."""
    markers, pit, last_status = [], {}, None
    flags = {'4': 'Safety car', '5': 'Red flag', '6': 'Virtual safety car'}
    for offset, topic, data in events:
        if not isinstance(data, dict):
            continue
        at = round(offset, 1)
        if topic == 'SessionStatus':
            if data.get('Status') == 'Started':
                markers.append([at, 'Session started', None])
        elif topic == 'TrackStatus':
            status = str(data.get('Status', ''))
            if status != last_status and status in flags:
                markers.append([at, flags[status], None])
            elif status == '1' and last_status in ('4', '5', '6', '7'):
                markers.append([at, 'Green track', None])
            if status:
                last_status = status
        elif topic == 'TimingData' and isinstance(data.get('Lines'), dict):
            for number, line in data['Lines'].items():
                if isinstance(line, dict) and isinstance(line.get('InPit'), bool):
                    if line['InPit'] and pit.get(number) is False:
                        markers.append([at, 'Pit entry', str(number)])
                    pit[number] = line['InPit']
        elif topic == 'RaceControlMessages':
            for msg in _seq(data.get('Messages') or []):
                if isinstance(msg, dict) and msg.get('Category') == 'Other':
                    text = str(msg.get('Message') or '')
                    if 'INCIDENT' in text.upper() or 'RESUM' in text.upper():
                        markers.append([at, text[:140], None])
    return markers


def _seq(value: Any) -> list:
    """Topic arrays may arrive as lists or as dicts keyed by index."""
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        return [value[k] for k in sorted(value, key=lambda k: int(k) if str(k).isdigit() else 0)]
    return []


def sector_slots(value: Any) -> list[dict]:
    """Keep sector numbers stable when the feed only sends some slots."""
    if isinstance(value, dict):
        values = [value.get(str(i), value.get(i)) for i in range(3)]
    else:
        values = value[:3] if isinstance(value, list) else []
    return [(v if isinstance(v, dict) else {}) for v in (values + [None] * 3)[:3]]


def lap_seconds(value: Any) -> float | None:
    """'1:25.418' or '58.301' as seconds."""
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        minutes, _, rest = value.strip().rpartition(':')
        return round((int(minutes) * 60 if minutes else 0) + float(rest), 3)
    except ValueError:
        return None


ALIGN_POINTS = 400
ALIGN_SHIFT = 0.25   # at most a quarter lap


def _resample(lap: dict, points: int = ALIGN_POINTS) -> list[float]:
    """Speed at `points` even fractions of the lap's own distance."""
    d, v, total = lap['d'], lap['speed'], lap['distance'] or 1
    out, j = [], 0
    for i in range(points):
        target = total * i / points
        while j < len(d) - 2 and d[j + 1] < target:
            j += 1
        span = (d[j + 1] - d[j]) or 1
        f = min(1.0, max(0.0, (target - d[j]) / span))
        # Corners repeat lap to lap; 2026 straight-line speeds do not (energy deployment), so speeds above 200 km/h count as 200.
        out.append(min(200.0, (v[j] or 0) + f * ((v[j + 1] or 0) - (v[j] or 0))))
    return out


def _interp(xs: list[float], ys: list[float], x: float) -> float:
    """Linear interpolation on increasing xs, clamped at both ends."""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    i = bisect.bisect_right(xs, x)
    x0, x1 = xs[i - 1], xs[i]
    return ys[i - 1] + (ys[i] - ys[i - 1]) * ((x - x0) / ((x1 - x0) or 1))


def anchor_to_timing(trace: dict, marks: list[float] | None) -> dict:
    """Pin a live lap to its official timing, so two drivers' laps compare as the timing screens do.

    Car data reaches the feed a few times a second and its clock drifts against the timing messages, so a lap measured
    from the samples alone can be a few tenths long or short, and differently for each driver (Abu Dhabi 2026
    qualifying: VER 0.497 s behind HAD at the line by the samples, 0.208 s officially). The official sector times are
    exact, so each sector of the trace is stretched to take exactly its official time, and within a sector the samples
    are placed along the track by the car's own speed (smoother than its position fixes), pinned to the sector lines.
    Against the published telemetry this brings the median error of a driver-to-driver gap from about 0.2 s to 0.02 s.
    Without all three sector times the lap is only scaled to its official lap time. `anchored` says which was done."""
    x, t, speed = trace.get('x') or [], trace.get('t') or [], trace.get('speed') or []
    if len(x) < 20 or len(t) != len(x) or any(b < a for a, b in zip(t, t[1:])):
        return trace
    # A rough position fix can put a slow car a few metres back; one such step is no reason to leave the lap untimed.
    if any(b < a - 60 for a, b in zip(x, x[1:])):
        return trace
    x = list(itertools.accumulate(x, max))
    sectors = [s.get('seconds') if isinstance(s, dict) else None for s in (trace.get('sectors') or [])]
    total, length = trace.get('seconds'), x[-1]
    out = {**trace, 'x': x}
    # The first metres can be missing from the feed: the lap still starts on the line, at nought.
    late = x[0] > 0 and t[0] > 0
    if late and speed:
        x, t, speed = [0.0, *x], [0.0, *t], [speed[0], *speed]
    complete = len(sectors) == 3 and all(isinstance(v, (int, float)) and v > 0 for v in sectors)
    if complete and total and abs(sum(sectors) - total) > .05:
        complete = False   # the sectors do not add up to this lap: keep to the lap time
    usable = bool(marks) and len(marks) == 2 and 0 < marks[0] < marks[1] < length
    if complete and usable and len(speed) == len(x) and all(isinstance(v, (int, float)) for v in speed):
        edges = [0.0, marks[0], marks[1], length]
        official = [0.0, sectors[0], sectors[0] + sectors[1], sum(sectors)]
        own = [_interp(x, t, edge) for edge in edges]
        if all(b > a for a, b in zip(own, own[1:])):
            new_t = []
            for xi, ti in zip(x, t):
                k = 0 if xi <= edges[1] else 1 if xi <= edges[2] else 2
                f = (ti - own[k]) / (own[k + 1] - own[k])
                new_t.append(official[k] + f * (official[k + 1] - official[k]))
            run = [0.0]
            for i in range(1, len(new_t)):
                run.append(run[-1] + (speed[i - 1] + speed[i]) / 2 / 3.6 * (new_t[i] - new_t[i - 1]))
            at_edges = [_interp(new_t, run, edge) for edge in official]
            if all(b > a for a, b in zip(at_edges, at_edges[1:])):
                new_x = []
                for r in run:
                    k = 0 if r <= at_edges[1] else 1 if r <= at_edges[2] else 2
                    f = (r - at_edges[k]) / (at_edges[k + 1] - at_edges[k])
                    new_x.append(edges[k] + f * (edges[k + 1] - edges[k]))
                out['t'] = [round(v, 3) for v in new_t[late:]]
                out['x'] = [round(min(max(v, 0.0), length), 1) for v in new_x[late:]]
                out['anchored'] = 'sectors'
                return out
    if total and t[-1] > 0:
        scale = total / t[-1]
        out['t'] = [round(v * scale, 3) for v in trace['t']]
        out['anchored'] = 'lap'
    return out


def align_lap(lap: dict, reference: dict | None) -> dict:
    """Line a lap up with the reference lap for comparison.

    The live feed's car-data clock drifts by seconds against its timing messages, so a lap cut by time starts at a
    slightly different point of the circuit each time. The lap is rotated (wrapping its end to its start) by the shift
    that best matches the reference lap's speed trace, then scaled to the reference length. `x` is the aligned
    distance; `t` restarts at the aligned start; `shift` is the rotation applied, as a fraction of the lap."""
    if lap.get('spatial'):
        out = {k: v for k, v in lap.items() if k != 'd'}
        out.update({'x': lap['d'], 'reference': lap['distance'], 'shift': 0.0, 'aligned_by': 'position'})
        return out
    length = (reference or lap)['distance'] or lap['distance'] or 1
    count, total, duration = len(lap['d']), lap['distance'] or 1, lap['t'][-1] if lap['t'] else 0
    shift = 0
    if reference is not None and reference is not lap and count > 20 and len(reference['d']) > 20:
        a, r = _resample(lap), _resample(reference)
        limit = int(ALIGN_POINTS * ALIGN_SHIFT)
        shift = min(range(-limit, limit + 1), key=lambda k: sum((a[(i + k) % ALIGN_POINTS] - r[i]) ** 2 for i in range(0, ALIGN_POINTS, 2)))
    offset = total * shift / ALIGN_POINTS
    order = sorted(range(count), key=lambda i: (lap['d'][i] - offset) % total)
    t_offset = 0.0
    if shift:
        first = order[0]
        t_offset = lap['t'][first]
    out = {k: v for k, v in lap.items() if k not in ('t', 'd', *TRACE_CHANNELS)}
    out['t'] = [round((lap['t'][i] - t_offset) % (duration or 1), 3) for i in order]
    out['x'] = [round((lap['d'][i] - offset) % total / total * length, 1) for i in order]
    for name in TRACE_CHANNELS:
        if name in lap:
            out[name] = [lap[name][i] for i in order]
    out.update({'reference': round(length, 1), 'shift': round(shift / ALIGN_POINTS, 3),
                'reference_lap': {'driver': reference.get('driver'), 'lap': reference.get('lap')} if reference else None})
    return out


def _clock_shift(stamps: list[float | None], received: float | None) -> float:
    """Samples are timed on the feed's message clock, as FastF1 does: the batch's newest sample is placed at the time the
    message was sent and the others keep their spacing. The cars' own UTC stamps drift by seconds against the timing
    messages, which would put lap boundaries at different points of the circuit."""
    known = [t for t in stamps if t is not None]
    return received - max(known) if received is not None and known else 0.0


def _median_point(points) -> list[float] | None:
    if len(points) < 5:
        return None
    xs, ys = sorted(p[0] for p in points), sorted(p[1] for p in points)
    return [round(xs[len(xs) // 2], 1), round(ys[len(ys) // 2], 1)]


def _session_year(info: dict) -> int | None:
    path = str(info.get('Path') or '')
    return int(path[:4]) if path[:4].isdigit() else None


def _remaining(clock: dict, now: float | None) -> str | None:
    """Session time left. While the clock runs ('Extrapolating'), F1 sends Remaining only at its last change, so it is
    counted down from that message's time to the newest feed time (which also works in a replay)."""
    value = clock.get('Remaining')
    if not value or not clock.get('Extrapolating') or now is None:
        return value
    since = _utc_seconds(clock.get('Utc'))
    try:
        h, m, sec = (float(x) for x in str(value).split(':'))
    except ValueError:
        return value
    left = max(0.0, h * 3600 + m * 60 + sec - max(0.0, now - since)) if since else h * 3600 + m * 60 + sec
    return f'{int(left // 3600):02d}:{int(left % 3600 // 60):02d}:{int(left % 60):02d}'


class LiveState:
    """Merged live state plus rolling telemetry and positions. Thread-safe."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.reset()

    def reset(self) -> None:
        with getattr(self, 'lock', threading.RLock()):
            self.topics: dict[str, Any] = {}
            self.telemetry: dict[str, collections.deque] = collections.defaultdict(lambda: collections.deque(maxlen=TELEMETRY_SECONDS * 5))
            self.positions: dict[str, collections.deque] = collections.defaultdict(lambda: collections.deque(maxlen=POSITION_SECONDS * 5))
            # The track outline is learned from one car's path: every car's on-track points are kept (thinned to OUTLINE_STEP apart)
            # until one of them comes back to where it started after a full lap; that loop is the outline.
            self.paths: dict[str, list[tuple[float, float]]] = collections.defaultdict(list)
            self.path_lengths: dict[str, float] = collections.defaultdict(float)
            self.outline_loop: list[tuple[float, float]] | None = None
            self.data_time: float | None = None       # feed time of the newest message (UTC seconds)
            # Completed laps, cut from each car's telemetry between consecutive lap-count changes (see _check_laps).
            self.laps: dict[str, dict[int, dict]] = collections.defaultdict(dict)
            self.observed_sector_bests: dict[str, list[str | None]] = {}
            self.observed_top: dict[str, int] = {}   # best speed at the trap, for a feed without TimingStats
            self.lap_counts: dict[str, int] = {}
            self.lap_marks: dict[str, float] = {}
            self.lap_pit: dict[str, bool] = collections.defaultdict(bool)
            self.lap_waiting: dict[str, int] = {}
            self.lap_pending: list[dict] = []   # laps waiting for their last telemetry to arrive
            self.line_points: collections.deque = collections.deque(maxlen=400)   # car positions at lap-count changes
            self.sector_points: list[collections.deque] = [collections.deque(maxlen=400), collections.deque(maxlen=400)]  # at sector 1 and 2 times
            self.version = 0
            self.messages = 0

    # ---------- applying messages ----------
    def apply(self, topic: str, data: Any, stamp: Any = None) -> None:
        with self.lock:
            self.messages += 1
            moment = _utc_seconds(stamp) if stamp else None
            if topic.endswith('.z'):
                if isinstance(data, str):
                    try:
                        data = decode_z(data)
                    except (ValueError, zlib.error):
                        return
                topic = topic[:-2]
            if topic == 'CarData':
                self._car_data(data, moment)
            elif topic == 'Position':
                self._positions(data, moment)
            elif isinstance(data, dict):
                if topic == 'SessionInfo':
                    old = (self.topics.get('SessionInfo') or {}).get('Path')
                    if old and data.get('Path') and data.get('Path') != old:
                        self.reset()   # the feed moved on to the next session; never mix two sessions' laps
                        self.messages = 1
                existing = self.topics.get(topic)
                if isinstance(existing, dict) and not data.get('_kf'):
                    merge(existing, data)
                else:
                    self.topics[topic] = copy.deepcopy(data)
                if topic == 'TimingData':
                    self._check_laps(data, moment)
            elif data is not None:
                self.topics[topic] = data
            if moment and (self.data_time is None or moment > self.data_time):
                self.data_time = moment
            self.version += 1

    def _car_data(self, data: Any, received: float | None = None) -> None:
        entries = (data or {}).get('Entries', [])
        shift = _clock_shift([_utc_seconds(e.get('Utc')) for e in entries], received)
        for entry in entries:
            moment = _utc_seconds(entry.get('Utc'))
            moment = moment + shift if moment is not None else None
            if moment is None:
                continue
            for number, car in (entry.get('Cars') or {}).items():
                channels = car.get('Channels') or {}
                sample = {'t': moment}
                for key, name in CHANNELS.items():
                    if key in channels:
                        sample[name] = channels[key]
                # As FastF1 reads them: 104 marks a pedal value that is unavailable; brake is on or off.
                if isinstance(sample.get('throttle'), (int, float)) and sample['throttle'] > 100:
                    sample['throttle'] = None
                if 'brake' in sample:
                    sample['brake'] = None if sample['brake'] == 104 else (100 if sample['brake'] else 0)
                self.telemetry[str(number)].append(sample)
            if self.data_time is None or moment > self.data_time:
                self.data_time = moment
        if self.lap_pending:
            self._flush_laps()

    def _positions(self, data: Any, received: float | None = None) -> None:
        frames = (data or {}).get('Position', [])
        shift = _clock_shift([_utc_seconds(f.get('Timestamp')) for f in frames], received)
        for frame in frames:
            moment = _utc_seconds(frame.get('Timestamp'))
            moment = moment + shift if moment is not None else None
            if moment is None:
                continue
            for number, car in (frame.get('Entries') or {}).items():
                x, y = car.get('X'), car.get('Y')
                if x is None or y is None:
                    continue
                self.positions[str(number)].append((moment, float(x), float(y), car.get('Status')))
                if self.outline_loop is None and car.get('Status') == 'OnTrack' and (x or y):
                    self._learn_outline(str(number), float(x), float(y))
            if self.data_time is None or moment > self.data_time:
                self.data_time = moment

    # ---------- checkpoints (replays) ----------
    TIMING_ONLY = ('topics', 'observed_sector_bests', 'observed_top', 'lap_counts', 'lap_marks', 'lap_pit', 'lap_waiting', 'data_time')
    TRACE_KEYS = ('t', 'd', *TRACE_CHANNELS, 'distance', 'spatial')

    def checkpoint(self) -> dict[str, Any]:
        """Everything the timing messages have built so far, without car data: a replay restores it to jump."""
        with self.lock:
            saved = {name: copy.deepcopy(getattr(self, name)) for name in self.TIMING_ONLY}
            saved['laps'] = {number: {lap: {k: v for k, v in record.items() if k not in self.TRACE_KEYS} for lap, record in laps.items()}
                             for number, laps in self.laps.items()}
            return saved

    def restore(self, saved: dict[str, Any] | None) -> None:
        """Back to a checkpoint (or to the very start). What was learned about the circuit stays: it does not change."""
        with self.lock:
            geometry = (self.outline_loop, self.line_points, self.sector_points)
            version = self.version
            self.reset()
            self.outline_loop, self.line_points, self.sector_points = geometry
            self.version = version + 1
            if saved:
                for name in self.TIMING_ONLY:
                    value = copy.deepcopy(saved[name])
                    getattr(self, name).update(value) if name == 'lap_pit' else setattr(self, name, value)
                for number, laps in saved['laps'].items():
                    self.laps[number] = {lap: dict(record) for lap, record in laps.items()}

    def adopt(self, index: 'ReplayIndex') -> None:
        """Give the laps completed so far the telemetry the replay's index cut for them, and the circuit it learned."""
        with self.lock:
            if self.outline_loop is None and index.outline:
                self.outline_loop = index.outline
                self.paths.clear()
            if len(self.line_points) < 5:
                self.line_points.extend(index.line_points)
            for mine, theirs in zip(self.sector_points, index.sector_points):
                if len(mine) < 5:
                    mine.extend(theirs)
            for number, laps in self.laps.items():
                whole = index.laps.get(number) or {}
                for lap, record in laps.items():
                    # A lap already under way where the car data begins after a jump was cut from its second half only.
                    if len((whole.get(lap) or {}).get('d') or ()) > len(record.get('d') or ()):
                        record.update({k: whole[lap][k] for k in self.TRACE_KEYS if k in whole[lap]})
            self.version += 1

    # ---------- completed laps ----------
    def _check_laps(self, patch: dict, moment: float | None = None) -> None:
        """A driver's lap count going from k-1 to k completes lap k. The lap is the car's telemetry between this change and
        the previous one: both marks carry the same feed delay, so it cancels out. Without a previous mark (the first lap
        seen) the lap time sets the start instead."""
        # The boundary is the timing message's own time when there is one: every driver's boundary then carries the same
        # feed delay, so laps line up with each other. Car telemetry can arrive after the timing message, so the lap is cut
        # once samples past its end are in (see _flush_laps).
        lines = (patch or {}).get('Lines') or {}
        timing = (self.topics.get('TimingData') or {}).get('Lines') or {}
        for number, change in lines.items():
            if not isinstance(change, dict):
                continue
            number = str(number)
            trap = (change.get('Speeds') or {}).get('ST') if isinstance(change.get('Speeds'), dict) else None
            if isinstance(trap, dict) and str(trap.get('Value') or '').isdigit():
                self.observed_top[number] = max(self.observed_top.get(number, 0), int(trap['Value']))
            sectors = change.get('Sectors')
            if sectors:
                best = self.observed_sector_bests.setdefault(number, [None] * 3)
                for index, sector in enumerate(sector_slots(sectors)):
                    for key in ('Value', 'PreviousValue'):
                        value = sector.get(key)
                        seconds = lap_seconds(value)
                        if seconds and seconds > 0 and (best[index] is None or seconds < lap_seconds(best[index])):
                            best[index] = value
            if moment is not None and isinstance(sectors, (dict, list)):
                items = sectors.items() if isinstance(sectors, dict) else enumerate(sectors)
                for index, sector in items:
                    if str(index) in ('0', '1') and isinstance(sector, dict) and sector.get('Value'):
                        near = self._position_at(number, moment)
                        if near:
                            self.sector_points[int(index)].append(near)
            if change.get('InPit') is True or change.get('PitOut') is True:
                self.lap_pit[number] = True
            new_time = (change.get('LastLapTime') or {}).get('Value') if isinstance(change.get('LastLapTime'), dict) else None
            waiting = self.lap_waiting.pop(number, None) if new_time and 'NumberOfLaps' not in change else None
            if waiting is not None:  # the lap time (and the last sector) came after the lap count
                for lap in [self.laps.get(number, {}).get(waiting), *[p for p in self.lap_pending if p['number'] == number and p['lap'] == waiting]]:
                    if lap:
                        lap.update({'time': new_time, 'seconds': lap_seconds(new_time), 'sectors': self._sector_times(number)})
            count = change.get('NumberOfLaps')
            if not isinstance(count, int):
                self._late_sector(number, sectors, moment)
                continue
            previous = self.lap_counts.get(number)
            self.lap_counts[number] = count
            mark = moment if moment is not None else self._newest_sample(number)
            near = self._position_at(number, mark) if mark is not None else None
            if near:
                self.line_points.append(near)
            if previous is None or count != previous + 1 or mark is None:
                if previous is None and count == 1 and moment is not None and (self.topics.get('SessionInfo') or {}).get('Type') == 'Race' and 1 not in self.laps[number]:
                    # A race's first lap has no time in the feed, but the place, the gap and the tyre at its end are known.
                    line = timing.get(number) or {}
                    self.laps[number][1] = {'lap': 1, 'time': None, 'seconds': None, 'pit': bool(line.get('InPit')), 'sectors': [], 'tyre': self._tyre(number),
                                            'gap': line.get('GapToLeader') if isinstance(line.get('GapToLeader'), str) else None,
                                            'position': int(line['Position']) if str(line.get('Position') or '').isdigit() else None}
                if mark is not None:
                    self.lap_marks[number] = mark
                self.lap_pit[number] = False
                continue
            line = timing.get(number) or {}
            seconds = lap_seconds(new_time)
            start = self.lap_marks.get(number)
            if start is None and seconds:
                start = mark - seconds
            if start is not None and mark - start > 20:
                lap_number = count - self._lap_offset()
                timing_lap = {'lap': lap_number, 'time': new_time, 'seconds': seconds,
                              'pit': self.lap_pit[number] or bool(line.get('InPit')) or bool(line.get('PitOut')),
                              'sectors': self._sector_times(number), 'tyre': self._tyre(number),
                              # F1's own gap to the leader and place as the lap completes, for the race gap chart (summing
                              # lap times would drift, and break on a lap missed before the connection started).
                              'gap': line.get('GapToLeader') if isinstance(line.get('GapToLeader'), str) else None,
                              'position': int(line['Position']) if str(line.get('Position') or '').isdigit() else None}
                self.laps[number][lap_number] = timing_lap
                self.lap_pending.append({'number': number, 'start': start, 'end': mark, **timing_lap})
                if not new_time:
                    self.lap_waiting[number] = lap_number
                self._flush_laps()
            self.lap_marks[number] = mark
            self.lap_pit[number] = bool(line.get('InPit'))

    def _late_sector(self, number: str, sectors: Any, moment: float | None) -> None:
        """The last sector time can follow the lap count: the lap just completed then still holds the lap before's."""
        if not sectors or moment is None or moment - self.lap_marks.get(number, 0) > 5 or not self.laps.get(number):
            return
        lap, times = self.laps[number][max(self.laps[number])], self._sector_times(number)
        fits = lambda rows: all(r.get('seconds') for r in rows) and abs(sum(r['seconds'] for r in rows) - lap['seconds']) <= .05
        if lap.get('seconds') and not fits(lap.get('sectors') or [{}]) and fits(times):
            lap['sectors'] = times

    def _lap_offset(self) -> int:
        """Outside races F1's lap counter also counts the first exit from the pit lane, so its count runs one ahead of the
        lap numbers FastF1 and OpenF1 use (checked against OpenF1 for every driver in Brazil FP2)."""
        kind = str((self.topics.get('SessionInfo') or {}).get('Type') or '')
        return 1 if kind in ('Practice', 'Qualifying') else 0

    def _tyre(self, number: str) -> dict | None:
        """The tyre a lap was driven on, read as the lap completes: compound, laps on that set (F1's TotalLaps, which counts
        laps from earlier sessions on a used set) and which stint of the session it is (1 for the first)."""
        stints = _seq(((self.topics.get('TimingAppData') or {}).get('Lines') or {}).get(number, {}).get('Stints'))
        stint = stints[-1] if stints else None
        if not isinstance(stint, dict) or not stint.get('Compound'):
            return None
        age = stint.get('TotalLaps')
        return {'compound': stint.get('Compound'), 'age': int(age) if str(age or '').isdigit() else None,
                'new': str(stint.get('New')).lower() == 'true', 'stint': len(stints)}

    def _sector_times(self, number: str) -> list[dict]:
        line = ((self.topics.get('TimingData') or {}).get('Lines') or {}).get(number) or {}
        return [{'time': sector.get('Value') or None, 'seconds': lap_seconds(sector.get('Value')),
                 'personal': bool(sector.get('PersonalFastest')), 'overall': bool(sector.get('OverallFastest'))}
                for sector in sector_slots(line.get('Sectors'))]

    def _flush_laps(self, force: bool = False) -> None:
        keep = []
        for pending in self.lap_pending:
            newest = self._newest_sample(pending['number'])
            # Timing is already available. Attach a trace when the car samples cover this lap.
            if newest is None and not force:
                continue
            if not force and newest < pending['end'] + 1.0:
                keep.append(pending)
                continue
            start, end = self._snap(pending['number'], pending['start']), self._snap(pending['number'], pending['end'])
            lap = self._cut_lap(pending['number'], start, end)
            if lap:
                self.laps[pending['number']][pending['lap']].update(lap)
        self.lap_pending = keep

    def _reference_lap(self) -> dict | None:
        timed = [l for laps in self.laps.values() for l in laps.values() if l.get('seconds') and not l.get('pit') and l.get('d')]
        return min(timed, key=lambda l: l['seconds']) if timed else None

    def _position_at(self, number: str, moment: float) -> tuple[float, float] | None:
        history = self.positions.get(number)
        if not history:
            return None
        best = min(history, key=lambda p: abs(p[0] - moment))
        return (best[1], best[2]) if abs(best[0] - moment) < 3 and (best[1] or best[2]) else None

    def _snap(self, number: str, moment: float) -> float:
        """Move a lap boundary to when the car actually passed the timing line. The line is where cars are when their lap
        count changes (the median of those positions, so a few late messages do not move it). Timing messages reach the
        feed with a delay that differs between drivers; the car's own position does not."""
        if len(self.line_points) < 5:
            return moment
        xs, ys = sorted(p[0] for p in self.line_points), sorted(p[1] for p in self.line_points)
        lx, ly = xs[len(xs) // 2], ys[len(ys) // 2]
        track = [p for p in self.positions.get(number, ()) if abs(p[0] - moment) <= 12 and (p[1] or p[2])]
        best, best_distance = None, None
        for a, b in zip(track, track[1:]):
            dx, dy = b[1] - a[1], b[2] - a[2]
            span = dx * dx + dy * dy
            f = 0.0 if not span else max(0.0, min(1.0, ((lx - a[1]) * dx + (ly - a[2]) * dy) / span))
            distance = ((a[1] + f * dx - lx) ** 2 + (a[2] + f * dy - ly) ** 2) ** .5
            if best_distance is None or distance < best_distance:
                best, best_distance = a[0] + f * (b[0] - a[0]), distance
        return best if best is not None and best_distance < 600 else moment   # within 60 m of the line

    def _newest_sample(self, number: str) -> float | None:
        samples = self.telemetry.get(number)
        return samples[-1]['t'] if samples else None

    def _cut_lap(self, number: str, start: float, end: float) -> dict | None:
        history = list(self.telemetry.get(number, ()))
        samples = [s for s in history if start <= s['t'] <= end]
        if len(samples) < 20:
            return None
        spatial_lap = self._cut_on_track(number, history, start, end)
        if spatial_lap:
            return spatial_lap
        distance, out = 0.0, {name: [] for name in ('t', 'd', *TRACE_CHANNELS)}
        for index, sample in enumerate(samples):
            if index:
                previous = samples[index - 1]
                distance += ((previous.get('speed') or 0) + (sample.get('speed') or 0)) / 2 / 3.6 * (sample['t'] - previous['t'])
            out['t'].append(round(sample['t'] - samples[0]['t'], 3))
            out['d'].append(round(distance, 1))
            for name in TRACE_CHANNELS:
                out[name].append(sample.get(name))
        out['distance'] = round(distance, 1)
        spatial = self._track_distances(number, [s['t'] for s in samples], [s.get('speed') for s in samples])
        if spatial:
            out['d'], out['distance'], out['spatial'] = spatial[0], spatial[1], True
        return out

    def _cut_on_track(self, number: str, history: list[dict], start: float, end: float) -> dict | None:
        """The lap from timing line to timing line by track position. One sample either side of the window is kept, so
        a sample can be interpolated exactly on the line at each end (the main page's laps start and end there too)."""
        inside = [i for i, s in enumerate(history) if start <= s['t'] <= end]
        if not inside:
            return None
        first, last = inside[0], inside[-1]
        # A neighbour from the far side of a gap in the feed says nothing about when this car passed the line.
        first -= first > 0 and history[first]['t'] - history[first - 1]['t'] <= 2
        last += last + 1 < len(history) and history[last + 1]['t'] - history[last]['t'] <= 2
        chosen = history[first: last + 1]
        measured = self._track_distances(number, [s['t'] for s in chosen], [s.get('speed') for s in chosen])
        if not measured:
            return None
        xs, length = measured
        names = TRACE_CHANNELS
        rows = []
        for i, sample in enumerate(chosen):
            x = xs[i]
            if i and xs[i - 1] < 0 <= x:   # crossing the line at the start
                f = (0 - xs[i - 1]) / ((x - xs[i - 1]) or 1)
                rows.append(self._between(chosen[i - 1], sample, f, 0.0, names))
            if 0 <= x <= length:
                rows.append({'t': sample['t'], 'x': x, **{n: sample.get(n) for n in names}})
            if i and xs[i - 1] <= length < x:   # crossing it at the end
                f = (length - xs[i - 1]) / ((x - xs[i - 1]) or 1)
                rows.append(self._between(chosen[i - 1], sample, f, length, names))
                break
        if len(rows) < 20:
            return None
        t0, opening = rows[0]['t'], rows[0].get('speed') or 0
        if 0 < rows[0]['x'] <= 200 and opening > 50:
            t0 -= rows[0]['x'] / (opening / 3.6)   # its first metres are missing: the clock still starts on the line
        out = {'t': [round(r['t'] - t0, 3) for r in rows], 'd': [round(r['x'], 1) for r in rows],
               **{n: [r[n] for r in rows] for n in names}, 'distance': length, 'spatial': True}
        return out

    @staticmethod
    def _between(a: dict, b: dict, f: float, x: float, names) -> dict:
        row = {'t': a['t'] + f * (b['t'] - a['t']), 'x': x}
        for n in names:
            va, vb = a.get(n), b.get(n)
            row[n] = round(va + f * (vb - va), 2) if n in ('speed', 'throttle') and va is not None and vb is not None else (va if f < .5 else vb)
        return row

    def sector_marks(self) -> list[float] | None:
        """Where sectors 1 and 2 end, in metres from the timing line along the learned outline."""
        geometry = self._geometry()
        points = [_median_point(p) for p in self.sector_points]
        if not geometry or not all(points):
            return None
        return [round(((self._project(geometry, x, y)[0] - geometry['origin']) % geometry['length']) / 10, 1) for x, y in points]

    # ---------- distance along the track, from car positions (as the main site lines laps up by GPS) ----------
    def _geometry(self) -> dict | None:
        """The learned outline as a polyline measured in metres from the timing line."""
        line = _median_point(self.line_points)
        if not self.outline_loop or not line:
            return None
        key = (id(self.outline_loop), tuple(line))
        if getattr(self, '_geometry_cache', None) and self._geometry_cache['key'] == key:
            return self._geometry_cache
        points = list(self.outline_loop) + [self.outline_loop[0]]
        cumulative = [0.0]
        for (x0, y0), (x1, y1) in zip(points, points[1:]):
            cumulative.append(cumulative[-1] + ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** .5)
        geometry = {'key': key, 'points': points, 'cum': cumulative, 'length': cumulative[-1]}
        geometry['origin'] = self._project(geometry, line[0], line[1])[0]
        self._geometry_cache = geometry
        return geometry

    @staticmethod
    def _project(geometry: dict, x: float, y: float, hint: int | None = None, window: int = 25) -> tuple[float, int, float]:
        """Nearest point of the outline: (distance along it, segment index, distance from it). With a hint only the
        segments near it are searched, since consecutive samples move forward a little."""
        points, cumulative, count = geometry['points'], geometry['cum'], len(geometry['points']) - 1
        indices = range(count) if hint is None else ((hint + k) % count for k in range(-window // 3, window))
        best = (0.0, 0, float('inf'))
        for i in indices:
            (x0, y0), (x1, y1) = points[i], points[i + 1]
            dx, dy = x1 - x0, y1 - y0
            span = dx * dx + dy * dy
            f = 0.0 if not span else max(0.0, min(1.0, ((x - x0) * dx + (y - y0) * dy) / span))
            gap = ((x0 + f * dx - x) ** 2 + (y0 + f * dy - y) ** 2) ** .5
            if gap < best[2]:
                best = (cumulative[i] + f * (cumulative[i + 1] - cumulative[i]), i, gap)
        return best

    POSITION_BRACKET_S = .6   # the same rule as Session analysis (telemetry_sources.interpolate_positions)

    def _track_distances(self, number: str, times: list[float], speeds: list | None = None) -> tuple[list[float], float] | None:
        """Distance from the timing line in metres for each sample time, from the car's position at that moment
        projected onto the outline. None when the outline or line is not known yet, or positions are missing.

        A position is interpolated only between two packets that bracket the sample and are at most 0.6 s apart; it is
        never held past the observed interval or stretched across a longer gap. A sample without one takes its distance
        from the nearest projected neighbour plus the distance its speed covers (speed integration), and when that
        applies to more than a third of the samples the whole result is None (the callers then integrate speed)."""
        geometry = self._geometry()
        if not geometry or not times:
            return None
        track = [p for p in self.positions.get(number, ()) if times[0] - 2 <= p[0] <= times[-1] + 2 and (p[1] or p[2])]
        if len(track) < 10:
            return None
        stamps = [p[0] for p in track]
        length, origin, raw, hint = geometry['length'], geometry['origin'], [], None
        for t in times:
            i = bisect.bisect_left(stamps, t)
            value = None
            if i < len(stamps) and abs(stamps[i] - t) <= .001:
                a = b = track[i]
                f = 0.0
            elif 0 < i < len(stamps) and 0 < stamps[i] - stamps[i - 1] <= self.POSITION_BRACKET_S:
                a, b = track[i - 1], track[i]
                f = (t - a[0]) / (b[0] - a[0])
            else:
                a = None
            if a is not None:
                along, hint, gap = self._project(geometry, a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2]), hint)
                if gap > 600:   # off the outline (pit lane): fall back to a full search next time
                    hint = None
                value = (along - origin) % length
            raw.append(value)
        known = [k for k, v in enumerate(raw) if v is not None]
        if not known or len(known) < len(raw) * 2 / 3:
            return None
        # Laps start a moment either side of the line: unwrap the projected values, so distance runs on from about 0.
        out = list(raw)
        if out[known[0]] > length / 2:
            out[known[0]] -= length
        for previous, k in zip(known, known[1:]):
            while out[k] < out[previous] - length / 2:
                out[k] += length
            while out[k] > out[previous] + length / 2:
                out[k] -= length
        # Fill the unbracketed samples from their neighbours by the distance their speed covers (decimetres, as projected).
        speed = lambda k: float((speeds[k] if speeds and k < len(speeds) else None) or 0)
        for k in range(known[0] + 1, len(out)):
            if out[k] is None:
                out[k] = out[k - 1] + (speed(k - 1) + speed(k)) / 2 / 3.6 * (times[k] - times[k - 1]) * 10
        for k in range(known[0] - 1, -1, -1):
            out[k] = out[k + 1] - (speed(k) + speed(k + 1)) / 2 / 3.6 * (times[k + 1] - times[k]) * 10
        return [round(v / 10, 1) for v in out], round(length / 10, 1)

    PUSH_MARGIN = 1.07   # within 107% of the session's best lap: a push lap, not a cool-down, in- or out-lap

    def _is_push(self, lap: dict) -> bool:
        if not lap.get('seconds') or lap.get('pit'):
            return False
        timed = [l['seconds'] for laps in self.laps.values() for l in laps.values() if l.get('seconds') and not l.get('pit')]
        return bool(timed) and lap['seconds'] <= min(timed) * self.PUSH_MARGIN

    def lap_list(self) -> dict[str, list[dict]]:
        """Completed laps per driver, without samples. `fastest` marks each driver's quickest lap that did not touch the pit lane."""
        with self.lock:
            result = {}
            for number, laps in self.laps.items():
                timed = [l for l in laps.values() if l.get('seconds') and not l.get('pit')]
                best = min(timed, key=lambda l: l['seconds'])['lap'] if timed else None
                result[number] = [{'lap': l['lap'], 'time': l.get('time'), 'seconds': l.get('seconds'), 'pit': l.get('pit'), 'sectors': l.get('sectors'), 'tyre': l.get('tyre'),
                                   'gap': l.get('gap'), 'position': l.get('position'),
                                   'distance': l.get('distance'), 'fastest': l['lap'] == best, 'push': self._is_push(l)}
                                  for l in sorted(laps.values(), key=lambda l: l['lap'])]
            return result

    def lap_trace(self, number: str, lap: str | int) -> dict | None:
        """One completed lap with samples; `lap` is a lap number, 'fastest' or 'last'."""
        with self.lock:
            laps = self.laps.get(str(number)) or {}
            if not laps:
                return None
            if lap == 'fastest':
                timed = [l for l in laps.values() if l.get('seconds') and not l.get('pit')]
                chosen = min(timed, key=lambda l: l['seconds']) if timed else None
            elif lap == 'last':
                chosen = laps[max(laps)]
            elif lap == 'latest':   # the most recent push lap (see _is_push)
                flying = [l for l in laps.values() if self._is_push(l)]
                chosen = max(flying, key=lambda l: l['lap']) if flying else None
            else:
                try:
                    chosen = laps.get(int(lap))
                except (TypeError, ValueError):
                    chosen = None
            if not chosen or not chosen.get('d'):   # a lap kept from timing alone has no samples here
                return None
            reference, marks = self._reference_lap(), self.sector_marks()
            return {'driver': str(number), **anchor_to_timing(align_lap(chosen, reference), marks), 'sector_marks': marks}


    def _learn_outline(self, number: str, x: float, y: float) -> None:
        path = self.paths[number]
        if path:
            px, py = path[-1]
            step = ((x - px) ** 2 + (y - py) ** 2) ** .5
            if step < OUTLINE_STEP:
                return
            if step > OUTLINE_JUMP:  # a gap in the feed (or the pit lane exit): start this car's path again
                path.clear(); self.path_lengths[number] = 0.0
            else:
                self.path_lengths[number] += step
        path.append((x, y))
        fx, fy = path[0]
        if self.path_lengths[number] > OUTLINE_MIN_LAP and len(path) > 60 and ((x - fx) ** 2 + (y - fy) ** 2) ** .5 < OUTLINE_CLOSE:
            self.outline_loop = list(path)
            self.paths.clear()

    # ---------- views ----------
    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            t = self.topics
            info, status = t.get('SessionInfo') or {}, t.get('SessionStatus') or {}
            timing = (t.get('TimingData') or {}).get('Lines') or {}
            app = (t.get('TimingAppData') or {}).get('Lines') or {}
            stats = (t.get('TimingStats') or {}).get('Lines') or {}
            drivers_meta = t.get('DriverList') or {}
            numbers = set(timing) | {k for k in drivers_meta if isinstance(drivers_meta.get(k), dict)}
            rows = []
            for number in numbers:
                meta = drivers_meta.get(number) or {}
                line = timing.get(number) or {}
                stints = _seq((app.get(number) or {}).get('Stints'))
                stint = stints[-1] if stints else {}
                sectors = []
                for sector in sector_slots(line.get('Sectors')):
                    # Mini-sectors as F1 colours them: 2048 yellow, 2049 green (personal best), 2051 purple (overall), 2064 pit
                    # lane, 0 not yet run.
                    segments = [int(seg.get('Status') or 0) if isinstance(seg, dict) else 0 for seg in _seq(sector.get('Segments'))]
                    sectors.append({'time': sector.get('Value') or None, 'personal': bool(sector.get('PersonalFastest')),
                                    'overall': bool(sector.get('OverallFastest')), 'segments': segments,
                                    'previous_time': sector.get('PreviousValue') or None})
                official = sector_slots((stats.get(number) or {}).get('BestSectors'))
                observed = self.observed_sector_bests.get(str(number), [None] * 3)
                best_sectors = [sector.get('Value') or observed[i] for i, sector in enumerate(official)]
                grid = (app.get(number) or {}).get('GridPos')
                last, best = line.get('LastLapTime') or {}, line.get('BestLapTime') or {}
                interval = line.get('IntervalToPositionAhead')
                position = line.get('Position') or meta.get('Line')
                speeds = (stats.get(number) or {}).get('BestSpeeds') or {}
                rows.append({
                    'number': str(number), 'code': meta.get('Tla') or str(number), 'name': meta.get('FullName') or meta.get('BroadcastName'),
                    'team': meta.get('TeamName'), 'color': ('#' + str(meta.get('TeamColour')).lstrip('#')) if meta.get('TeamColour') else None,
                    'position': int(position) if str(position or '').isdigit() else None,
                    'gap': line.get('GapToLeader') if isinstance(line.get('GapToLeader'), str) else (line.get('TimeDiffToFastest') or None),
                    'interval': interval.get('Value') if isinstance(interval, dict) else interval if isinstance(interval, str) else (line.get('TimeDiffToPositionAhead') or None),
                    'last': {'time': last.get('Value') or None, 'personal': bool(last.get('PersonalFastest')), 'overall': bool(last.get('OverallFastest'))},
                    'best': best.get('Value') or None,
                    'sectors': sectors, 'best_sectors': best_sectors,
                    'grid': int(grid) if str(grid or '').strip().isdigit() else None,
                    'laps': line.get('NumberOfLaps'),
                    'pits': line.get('NumberOfPitStops'),
                    'in_pit': bool(line.get('InPit')), 'pit_out': bool(line.get('PitOut')),
                    'retired': bool(line.get('Retired')), 'stopped': bool(line.get('Stopped')), 'knocked_out': bool(line.get('KnockedOut')),
                    'stint': {'compound': stint.get('Compound'), 'new': str(stint.get('New')).lower() == 'true', 'laps': stint.get('TotalLaps')} if stint else None,
                    'top_speed': ((speeds.get('ST') or {}).get('Value') if isinstance(speeds.get('ST'), dict) else None) or self.observed_top.get(str(number)),
                })
            rows.sort(key=lambda r: (r['position'] is None, r['position'] or 99, r['number']))
            race_control = []
            for message in _seq((t.get('RaceControlMessages') or {}).get('Messages'))[-RACE_CONTROL_KEEP:]:
                if isinstance(message, dict) and message.get('Message'):
                    race_control.append({'utc': message.get('Utc'), 'lap': message.get('Lap'), 'category': message.get('Category'),
                                         'flag': message.get('Flag'), 'message': message.get('Message')})
            race_control.reverse()
            track = t.get('TrackStatus') or {}
            clock, laps, weather = t.get('ExtrapolatedClock') or {}, t.get('LapCount') or {}, t.get('WeatherData') or {}
            positions = {}
            for number, history in self.positions.items():
                if history:
                    moment, x, y, state = history[-1]
                    # F1 sends fixes in bursts. Each goes out with its age in seconds before data_time, oldest first.
                    trail = []
                    for at, px, py, _ in reversed(history):
                        if moment - at > TRAIL_SECONDS:
                            break
                        trail.append([round((self.data_time or moment) - at, 3), px, py])
                    positions[number] = {'x': x, 'y': y, 'status': state, 'trail': trail[::-1]}
            meeting = info.get('Meeting') or {}
            return {
                'version': self.version, 'messages': self.messages,
                'data_time': self.data_time,
                'session': {'name': info.get('Name'), 'type': info.get('Type'), 'meeting': meeting.get('Name') or meeting.get('OfficialName'),
                            'circuit': (meeting.get('Circuit') or {}).get('ShortName'), 'path': info.get('Path'),
                            'circuit_key': (meeting.get('Circuit') or {}).get('Key'), 'year': _session_year(info),
                            'country': (meeting.get('Country') or {}).get('Name'),
                            'status': status.get('Status') or (info.get('ArchiveStatus') or {}).get('Status'),
                            # 1, 2 or 3 in qualifying; absent in every other session.
                            'part': (t.get('TimingData') or {}).get('SessionPart') or None},
                'track_status': {'code': str(track.get('Status')) if track.get('Status') is not None else None,
                                 'label': TRACK_STATUS.get(str(track.get('Status')), track.get('Message'))},
                'clock': {'remaining': _remaining(clock, self.data_time), 'extrapolating': bool(clock.get('Extrapolating')), 'utc': clock.get('Utc')},
                'lap': {'current': laps.get('CurrentLap'), 'total': laps.get('TotalLaps')},
                'weather': {k: weather.get(v) for k, v in (('air', 'AirTemp'), ('track', 'TrackTemp'), ('humidity', 'Humidity'),
                                                          ('rain', 'Rainfall'), ('wind_speed', 'WindSpeed'), ('wind_direction', 'WindDirection'))},
                'drivers': rows,
                'race_control': race_control,
                'positions': positions,
                'outline': 'complete' if self.outline_loop else 'learning',
            }

    def outline(self) -> dict[str, Any]:
        """The learned track outline: the closed loop once a car has lapped, else the longest partial path so far."""
        with self.lock:
            points = self.outline_loop or max(self.paths.values(), key=len, default=[])
            return {'complete': self.outline_loop is not None, 'points': [[round(x, 1), round(y, 1)] for x, y in points],
                    # Where the timing line and the two sector boundaries are (medians of car positions when those times arrived).
                    'line': _median_point(self.line_points), 'sectors': [_median_point(p) for p in self.sector_points]}

    def telemetry_for(self, numbers: list[str], seconds: float = 60) -> dict[str, list[dict]]:
        with self.lock:
            out = {}
            for number in numbers:
                history = self.telemetry.get(str(number))
                if not history:
                    out[str(number)] = []
                    continue
                cutoff = history[-1]['t'] - seconds
                times = [s['t'] for s in history]
                out[str(number)] = list(history)[bisect.bisect_left(times, cutoff):]
            return out

    def current_laps(self, numbers: list[str]) -> dict[str, Any]:
        """The lap each chosen car is on, from the timing line to now, measured along the track (as completed laps are),
        plus the track length for a full-lap scale. Falls back to integrated speed before the circuit is learned."""
        with self.lock:
            geometry = self._geometry()
            reference = self._reference_lap()
            length = round(geometry['length'] / 10, 1) if geometry else (reference or {}).get('distance')
            out = {'length': length, 'laps': {}, 'sector_marks': self.sector_marks()}
            for number in numbers:
                number = str(number)
                history = self.telemetry.get(number)
                start = self.lap_marks.get(number)
                if not history or start is None:
                    out['laps'][number] = None
                    continue
                samples = [sample for sample in history if sample['t'] >= start - 1]
                if len(samples) < 2:
                    out['laps'][number] = None
                    continue
                spatial = self._track_distances(number, [sample['t'] for sample in samples], [sample.get('speed') for sample in samples])
                if spatial:
                    xs = spatial[0]
                else:
                    xs, total = [], 0.0
                    for i, sample in enumerate(samples):
                        if i:
                            total += ((samples[i - 1].get('speed') or 0) + (sample.get('speed') or 0)) / 2 / 3.6 * (sample['t'] - samples[i - 1]['t'])
                        xs.append(round(total, 1))
                out['laps'][number] = {'lap': (self.lap_counts.get(number) or 0) + 1, 'x': xs,
                                       't': [round(sample['t'] - start, 3) for sample in samples],
                                       **{name: [sample.get(name) for sample in samples] for name in TRACE_CHANNELS}}
            return out

    def missing_laps(self) -> bool:
        """Whether any car has completed laps that were not captured (from before connecting, or a gap in the feed)."""
        with self.lock:
            offset = self._lap_offset()
            for number, count in self.lap_counts.items():
                have = self.laps.get(number) or {}
                if any(lap not in have for lap in range(2 - offset, count - offset + 1)):
                    return True
            return False


# ---------- sources ----------
class Source(threading.Thread):
    kind = 'source'

    def __init__(self, state: LiveState) -> None:
        super().__init__(daemon=True, name=f'live-{self.kind}')
        self.state = state
        self.stop_event = threading.Event()
        self.error: str | None = None
        self.started_at = time.time()
        self.detail: dict[str, Any] = {}

    def stop(self) -> None:
        self.stop_event.set()

    def describe(self) -> dict[str, Any]:
        return {'kind': self.kind, 'running': self.is_alive() and not self.stop_event.is_set(), 'error': self.error,
                'started_at': self.started_at, **self.detail}


def stored_token_status() -> dict[str, Any]:
    """The FastF1 F1 TV login stored on this machine, without signing in."""
    try:
        from fastf1.internals.f1account import token_manager
    except Exception:  # FastF1 older than 3.9
        return {'available': False, 'reason': 'FastF1 3.9 or newer is required for F1 TV sign-in.'}
    try:
        token = token_manager.get_stored()
    except Exception as exc:
        return {'available': False, 'reason': f'Could not read the stored sign-in: {exc}'}
    if token is None:
        return {'available': False, 'reason': 'Not signed in.'}
    claims = getattr(token, 'claims', {}) or {}
    return {'available': bool(token.is_valid()), 'expires_at': getattr(token, 'expires_at', None),
            'subscription': claims.get('SubscribedProduct'), 'status': claims.get('SubscriptionStatus'),
            'reason': None if token.is_valid() else 'The stored sign-in has expired.'}


class LiveSource(Source):
    """The live SignalR stream, through FastF1's client (which also records the session to a file)."""
    kind = 'live'

    def __init__(self, state: LiveState, recording_dir: Path) -> None:
        super().__init__(state)
        recording_dir.mkdir(parents=True, exist_ok=True)
        self.recording = recording_dir / f"live-{datetime.now(timezone.utc):%Y%m%d-%H%M%S}.txt"
        self.auth = stored_token_status()
        self.detail = {'recording': str(self.recording), 'authenticated': self.auth.get('available', False), 'auth': self.auth}
        self.client = None
        self.auth_changed = threading.Event()

    def stop(self) -> None:
        super().stop()
        self.auth_changed.set()

    def run(self) -> None:
        try:
            from fastf1.livetiming.client import SignalRClient
            from signalrcore.messages.completion_message import CompletionMessage
        except Exception as exc:
            self.error = f'FastF1 live client unavailable: {exc}'
            return
        allow_unauthenticated_connection()
        state = self.state
        self.detail['restored'] = restore_recordings(state, self.recording.parent, exclude=self.recording)

        class Client(SignalRClient):
            def _access_token_factory(self):  # never prompt; use the stored token or connect without one
                if not authenticated:
                    return None
                from fastf1.internals.f1account import token_manager
                return lambda: token_manager.get_stored().value

            def _on_message(self, msg):
                super()._on_message(msg)
                try:
                    if isinstance(msg, CompletionMessage):
                        for topic, data in (msg.result or {}).items():
                            state.apply(topic, data, None)
                    elif isinstance(msg, list) and len(msg) >= 2:
                        state.apply(str(msg[0]), msg[1], msg[2] if len(msg) > 2 else None)
                except Exception:
                    logger.exception('Could not apply a live timing message')

            def _on_close(self):
                # Formula 1 closes the feed between sessions; note it and let the loop reconnect, never end the process.
                try:
                    super()._on_close()
                except Exception:
                    pass
                closed.set()

        closed = threading.Event()
        attempt = 0
        while not self.stop_event.is_set():
            self.auth_changed.clear()
            closed.clear()
            self.auth = stored_token_status()
            authenticated = bool(self.auth.get('available'))
            self.detail.update(authenticated=authenticated, auth=self.auth)
            recording = self.recording if not attempt else self.recording.with_name(f'{self.recording.stem}-{attempt}.txt')
            try:
                self.client = Client(str(recording), timeout=0, no_auth=not authenticated)
                self.client._run()
                self.detail.update(connected=True, reconnects=attempt)
                self.detail.pop('waiting', None)
                self.error = None
                while not self.auth_changed.wait(1) and not closed.is_set() and not self.stop_event.is_set():
                    pass
            except Exception as exc:
                self.error = f'Live connection failed: {exc}'
                logger.warning('Live timing connection failed: %s', exc)
            finally:
                self.detail['connected'] = False
                try:
                    if self.client and self.client._connection:
                        self.client._exit()
                except Exception:
                    pass
            if self.stop_event.is_set():
                break
            # The feed closed (session over) or the connection failed: try again in 30 s, keeping everything captured.
            self.detail['waiting'] = 'Formula 1 closed the live feed; reconnecting every 30 s until the next session.'
            attempt += 1
            self.auth_changed.wait(30)
        self.detail.pop('waiting', None)


def allow_unauthenticated_connection() -> None:
    """FastF1 3.9.2 passes `access_token_factory=None` to signalrcore when it connects without a sign-in, and signalrcore
    refuses that option unless it is a function ("access_token_factory is not function"), so live timing could not connect
    before the person signed in (FastF1 issue #991, fixed after 3.9.2). Leave the option out when it is empty, as the fix
    does; with a fixed FastF1 the option is never None and this changes nothing."""
    try:
        import fastf1.livetiming.client as client
    except Exception:
        return
    builder = getattr(client, 'HubConnectionBuilder', None)
    if builder is None or getattr(builder, '_apex_drops_empty_token', False):
        return

    class Builder(builder):
        _apex_drops_empty_token = True

        def with_url(self, hub_url, options=None):
            if isinstance(options, dict) and 'access_token_factory' in options and options['access_token_factory'] is None:
                options = {k: v for k, v in options.items() if k != 'access_token_factory'}
            return super().with_url(hub_url, options=options)

    client.HubConnectionBuilder = Builder


def recording_lines(file: Path):
    """Lines of a live recording as text. FastF1's client writes them in the system's default encoding (cp1252 on
    Windows), so a name such as São Paulo is not UTF-8 there; each line is read as UTF-8 when it is, otherwise as cp1252."""
    with file.open('rb') as handle:
        for raw in handle:
            try:
                yield raw.decode('utf-8')
            except UnicodeDecodeError:
                yield raw.decode('cp1252', errors='replace')


def restore_recordings(state: LiveState, folder: Path, exclude: Path | None = None, hours: float = 4.0) -> int:
    """Replay today's recent recordings into the state before connecting, so a reconnect (or restarting the app)
    keeps the laps already captured. A recording of an earlier session is replaced as soon as the newer session's
    SessionInfo arrives (LiveState never mixes sessions). Returns the number of messages restored."""
    import ast
    cutoff, count = time.time() - hours * 3600, 0
    for path in sorted(folder.glob('live-*.txt')):
        if path == exclude or path.stat().st_mtime < cutoff or not path.stat().st_size:
            continue
        for line in recording_lines(path):
            try:
                topic, data, stamp = ast.literal_eval(line)
                if isinstance(data, str) and not topic.endswith('.z'):
                    data = json.loads(data)   # snapshot lines store the topic as JSON
                state.apply(str(topic), data, stamp or None)
                count += 1
            except (ValueError, SyntaxError, TypeError):
                continue
    state._flush_laps(force=True)
    return count


def recording_messages(file: Path, topics: tuple[str, ...] = ()):
    """Read the recorded F1 timing messages with their original feed timestamps."""
    import ast
    prefixes = tuple(f'{start}{topic}{quote}' for topic in topics for start, quote in (
        ("['", "'"), ("('", "'"), ('["', '"'), ('("', '"')))
    for line in recording_lines(file):
        if prefixes and not line.startswith(prefixes):
            continue
        try:
            topic, data, stamp = ast.literal_eval(line)
            at = _utc_seconds(stamp)
            if isinstance(data, str) and not topic.endswith('.z'):
                data = json.loads(data)
            if at is not None:
                yield at, topic, data
        except (AttributeError, ValueError, SyntaxError, TypeError):
            continue


def cached_stream_reader(cache_dir: str | None) -> Callable[[str, str], list[str] | None]:
    """Read archived `.jsonStream` files from FastF1's HTTP cache file, read-only and never over the network.
    This deliberately leaves FastF1's own global cache settings alone, so session analysis keeps working normally."""
    import requests
    import requests_cache
    if not cache_dir:
        raise RuntimeError('No FastF1 cache folder is configured.')
    cache = requests_cache.CachedSession(str(Path(cache_dir) / 'fastf1_http_cache'), backend='sqlite').cache

    def read(path: str, topic: str) -> list[str] | None:
        url = 'https://livetiming.formula1.com' + path + topic + '.jsonStream'
        response = cache.get_response(cache.create_key(requests.Request('GET', url).prepare()))
        if response is None or response.status_code != 200:
            return None
        return response.content.decode('utf-8-sig').splitlines()
    return read


def _replay_packets(lines, *, strict=False):
    for line in lines:
        stamp, body = line[:12], line[12:].strip()
        if not line.strip():
            continue
        try:
            if not body or len(stamp) != 12 or stamp[2] != ':' or stamp[5] != ':' or stamp[8] != '.' or not stamp.replace(':', '').replace('.', '').isdigit():
                raise ValueError('invalid stream record')
            yield _offset(stamp), json.loads(body)
        except ValueError:
            if strict:
                raise RuntimeError('Invalid Formula 1 timing stream record.') from None


def _has_driver_timing(data):
    return isinstance(data, dict) and bool(data.get('Lines'))


def _timing_coverage(events, laps):
    latest, completed = None, None
    for offset, topic, data in events:
        if topic != 'TimingData' or not _has_driver_timing(data):
            continue
        latest = offset
        lines = data['Lines']
        for row in lines.values() if isinstance(lines, dict) else ():
            count = row.get('NumberOfLaps') if isinstance(row, dict) else None
            if str(count).isdigit():
                completed = max(completed or 0, int(count))
    if latest is None:
        return False, False
    # Some shortened races report one fewer completed lap than the lap counter reached.
    covers_laps = not laps or (latest >= laps[-1][1] - .05 and (completed is None or completed >= laps[-1][0] - 1))
    return True, covers_laps


def archive_session():
    """An HTTP session for F1's archive that sends the stored F1 TV sign-in when there is one. FastF1's own adapter signs in
    again when the token has lapsed, which asks for a password in the terminal and waits there with nothing on the page;
    this one never asks, and a refusal is reported so the page can offer the sign-in."""
    import requests
    from requests.adapters import HTTPAdapter

    class StoredSignIn(HTTPAdapter):
        def send(self, request, **kwargs):
            try:
                from fastf1.internals.f1account import token_manager
                token = token_manager.get_stored()
                if token is not None and token.is_valid():
                    request = request.copy()
                    request.headers['Authorization'] = token.authorization_header
            except Exception:
                logger.debug('No stored F1 TV sign-in to send', exc_info=True)
            return super().send(request, **kwargs)

    session = requests.Session()
    session.mount('https://livetiming.formula1.com/', StoredSignIn(pool_connections=8, pool_maxsize=8))
    return session


def _archive_lines(session, path, topic):
    import requests

    url = 'https://livetiming.formula1.com' + path + topic + '.jsonStream'
    for attempt in range(4):
        try:
            with session.get(url, headers={'Accept-Encoding': 'identity'}, timeout=(8, 20)) as response:
                if response.status_code in (404, 410):
                    if topic == 'TimingData' and response.status_code == 404:
                        raise RuntimeError('Formula 1 has not returned the timing stream yet.')
                    return None
                if 400 <= response.status_code < 500 and response.status_code not in (408, 425, 429):
                    raise PermissionError('Sign in to F1 TV to replay this session.' if response.status_code in (401, 403)
                                          else f'Formula 1 archive returned HTTP {response.status_code}.')
                response.raise_for_status()
                lines = response.content.decode('utf-8-sig').splitlines()
                if topic == 'TimingData':
                    # Consume the whole feed before returning it. A broken final record must also trigger a retry.
                    updates = sum(_has_driver_timing(data) for _, data in _replay_packets(lines, strict=True))
                    if not updates:
                        raise RuntimeError('Formula 1 returned no driver timing.')
                elif not any(len(line) > 12 and line[2] == ':' and line[5] == ':' for line in lines):
                    raise RuntimeError('Formula 1 returned no stream records.')
                return lines
        except (requests.RequestException, UnicodeError, RuntimeError) as error:
            if attempt == 3:
                raise RuntimeError(f'Formula 1 could not download {topic} after four attempts.') from error
            time.sleep(.35 * 2 ** attempt)


def archive_stream_reader() -> Callable[[str, str], list[str] | None]:
    """Read replay streams from F1's archive, with the stored F1 TV sign-in when there is one."""
    session = archive_session()

    def read(path: str, topic: str) -> list[str] | None:
        return _archive_lines(session, path, topic)

    return read


def archive_sessions(year: int) -> list[dict[str, Any]]:
    """The season's sessions Formula 1 has published, from its archive index. PermissionError: it wants a sign-in."""
    response = archive_session().get(f'https://livetiming.formula1.com/static/{year}/Index.json', timeout=(8, 30))
    if response.status_code in (401, 403):
        raise PermissionError('Formula 1 asks for an F1 TV sign-in.')
    response.raise_for_status()
    index = json.loads(response.content.decode('utf-8-sig'))
    found = []
    for meeting in index.get('Meetings') or []:
        for item in meeting.get('Sessions') or []:
            path = item.get('Path')
            start = _utc_seconds(item.get('StartDate'))
            if path and start is not None and start <= time.time():
                found.append({'path': '/static/' + path, 'year': year, 'event': meeting.get('Name'), 'session': item.get('Name'),
                              'date': str(item.get('StartDate') or '')[:10], 'archive': True})
    return found


class ReplayStore:
    """Replays kept on this PC. A session downloaded once plays again at once, without a sign-in or a connection."""
    KEEP = 30

    def __init__(self, folder: Path) -> None:
        self.folder = Path(folder)

    def _place(self, path: str) -> Path:
        name = ''.join(ch if ch.isalnum() or ch in '-_' else '_' for ch in path.removeprefix('/static/').strip('/'))
        return self.folder / name

    def sessions(self) -> list[dict[str, Any]]:
        found = []
        for file in self.folder.glob('*/session.json'):
            try:
                found.append({**json.loads(file.read_text(encoding='utf-8')), 'saved': True})
            except (OSError, ValueError):
                continue
        return found

    def reader(self) -> Callable[[str, str], list[str] | None]:
        import gzip

        def read(path: str, topic: str) -> list[str] | None:
            file = self._place(path) / f'{topic}.gz'
            if not file.exists():
                return None
            with gzip.open(file, 'rt', encoding='utf-8') as handle:
                return handle.read().splitlines()
        return read

    def save(self, session: dict[str, Any], streams: dict[str, list[str]]) -> None:
        """session.json is written last, so a save cut short is never offered."""
        import gzip
        import shutil
        place = self._place(session['path'])
        place.mkdir(parents=True, exist_ok=True)
        for topic, lines in streams.items():
            with gzip.open(place / f'{topic}.gz', 'wt', encoding='utf-8', compresslevel=1) as handle:
                handle.write('\n'.join(lines))
        (place / 'session.json').write_text(json.dumps({k: session[k] for k in ('path', 'year', 'event', 'session', 'date')}), encoding='utf-8')
        held = sorted(self.folder.glob('*/session.json'), key=lambda f: f.stat().st_mtime, reverse=True)
        for old in held[self.KEEP:]:
            shutil.rmtree(old.parent, ignore_errors=True)


class ReplayIndex:
    """Made once per replay, in the background: timing checkpoints through the session, so a jump restores the nearest one
    instead of playing everything again, and every lap's telemetry, so laps before a jump can still be compared."""
    EVERY = 180.0

    def __init__(self) -> None:
        self.offsets: list[float] = []
        self.marks: list[tuple[int, dict]] = []   # (first event not included, state)
        self.laps: dict[str, dict[int, dict]] = {}
        self.outline = None
        self.line_points: list = []
        self.sector_points: list[list] = [[], []]
        self.complete = False

    def before(self, offset: float) -> tuple[int, dict | None]:
        i = bisect.bisect_right(self.offsets, offset) - 1
        return self.marks[i] if i >= 0 else (0, None)

    def build(self, events, clock, stopped: Callable[[], bool]) -> None:
        state, due = LiveState(), self.EVERY
        for i, (offset, topic, data) in enumerate(events):
            if offset >= due:
                if stopped():
                    return
                self.marks.append((i, state.checkpoint()))
                self.offsets.append(events[i - 1][0] if i else 0.0)
                due = offset + self.EVERY
                time.sleep(.001)
            if not topic.endswith('.z'):
                state.apply(topic, data, clock(offset))
        info = copy.deepcopy(state.topics.get('SessionInfo') or {})
        # The circuit first (its outline, the timing line and the sector lines), then every lap cut against it.
        learn = LiveState()
        for i, (offset, topic, data) in enumerate(events):
            if i % 400 == 0:
                if stopped():
                    return
                time.sleep(.002)
                if learn.outline_loop and len(learn.line_points) >= 60 and all(len(p) >= 60 for p in learn.sector_points):
                    break
            if topic in ('Position.z', 'TimingData', 'CarData.z'):
                learn.apply(topic, data, clock(offset))
        whole = LiveState()
        whole.topics['SessionInfo'] = info
        whole.outline_loop = learn.outline_loop
        whole.line_points.extend(learn.line_points)
        for mine, theirs in zip(whole.sector_points, learn.sector_points):
            mine.extend(theirs)
        for i, (offset, topic, data) in enumerate(events):
            if i % 400 == 0:
                if stopped():
                    return
                time.sleep(.002)
            if topic in ('Position.z', 'TimingData', 'TimingAppData', 'CarData.z'):
                whole.apply(topic, data, clock(offset))
        whole._flush_laps(force=True)
        self.outline, self.line_points = whole.outline_loop, list(whole.line_points)
        self.sector_points = [list(p) for p in whole.sector_points]
        self.laps = {number: dict(laps) for number, laps in whole.laps.items()}
        self.complete = True


class ReplaySource(Source):
    """A finished session's archived streams, replayed through the same state at `speed` times real time."""
    kind = 'replay'
    TOPICS = {'session_info': 'SessionInfo', 'session_status': 'SessionStatus', 'driver_list': 'DriverList',
              'timing_data': 'TimingData', 'timing_app_data': 'TimingAppData', 'timing_stats': 'TimingStats',
              'track_status': 'TrackStatus', 'race_control_messages': 'RaceControlMessages', 'weather_data': 'WeatherData',
              'lap_count': 'LapCount', 'extrapolated_clock': 'ExtrapolatedClock', 'car_data': 'CarData.z', 'position': 'Position.z'}

    def __init__(self, state: LiveState, path: str, speed: float = 1.0, start: float = 0.0,
                 cache_dir: str | None = None, fetch: Callable | None = None, recording: Path | None = None,
                 hold: bool = False, cache: dict | None = None,
                 fallbacks=(), fill: Callable | None = None, keep: Callable | None = None) -> None:
        super().__init__(state)
        self.path, self.speed, self.start_at = path, max(.1, float(speed)), max(0.0, float(start))
        self.cache_dir, self.fetch, self.recording = cache_dir, fetch, recording
        self.base: float | None = None
        # hold: stay open (paused) at the end so the replay can still be sought; the service sets it, tests that call
        # run() directly do not. cache: the last loaded session's messages, kept by the service so playing it again is quick.
        self.hold, self.cache = hold, cache
        self.fallbacks = fallbacks
        # fill: where to look for a stream the first source lacks (F1's archive, when the cached copy is incomplete).
        # keep: called with the streams of a session downloaded in full, to save them on this PC.
        self.fill, self.keep = fill, keep
        self.replay_index: ReplayIndex | None = None
        self.adopted = False
        self.download_failed = False
        # Playback clock: feed position `anchor` at monotonic time `anchor_wall`, advancing at `speed` unless paused.
        # Seeks, speed changes and pause act on this running replay; nothing is reloaded.
        self.control = threading.Condition()
        self.paused, self.anchor, self.anchor_wall = False, self.start_at, time.monotonic()
        self.seek_to: float | None = self.start_at
        self.index, self.events = 0, []
        self.detail = {'path': path, 'speed': self.speed, 'position': self.start_at, 'duration': None, 'topics': [],
                       'paused': False, 'seeking': True, 'ended': False, 'jumps': 0}

    def _load(self, topics: tuple[str, ...] | None = None) -> list[tuple[float, str, Any]]:
        if self.recording:
            messages = []
            pending = collections.deque(maxlen=100)
            active = False
            for at, topic, data in recording_messages(self.recording):
                if topic == 'SessionInfo' and isinstance(data, dict) and data.get('Path'):
                    matches = self.path.removeprefix('/static/').strip('/') == data['Path'].strip('/')
                    if active and not matches:
                        break
                    if matches and not active:
                        messages.extend(item for item in pending if abs(at - item[0]) <= 1)
                    active = matches
                if active:
                    messages.append((at, topic, data))
                else:
                    pending.append((at, topic, data))
            if not active or not any(topic == 'TimingData' for _, topic, _ in messages):
                return []
            self.base = min(at for at, _, _ in messages)
            events = sorted(((at - self.base, topic, data) for at, topic, data in messages), key=lambda e: e[0])
            return self._prepare_events(events, list(dict.fromkeys(topic for _, topic, _ in events)))
        fetch = self.fetch or cached_stream_reader(self.cache_dir)
        events, found, streams = [], [], {}
        selected = topics or ('TimingData', 'LapCount', *(t for t in self.TOPICS.values() if t not in ('TimingData', 'LapCount')))
        def read(topic):
            """One stream as packets, or None. Timing must be there; anything else may be missing."""
            if self.stop_event.is_set():
                return None
            lines, failed = None, None
            for source in (fetch, self.fill):
                if source is None or lines:
                    continue
                try:
                    lines = source(self.path, topic)
                except (OSError, RuntimeError) as exc:
                    failed = failed or exc
            if not lines:
                if failed and topic == 'TimingData':
                    raise failed
                self.download_failed = self.download_failed or bool(failed)
                return None
            streams[topic] = lines
            return list(_replay_packets(lines, strict=topic == 'TimingData'))

        # Timing first, since nothing plays without it; then the rest side by side.
        self.detail['loading'] = {'done': 0, 'of': len(selected)}
        results = {}
        first = selected[0]
        results[first] = read(first)
        if self.stop_event.is_set() or (first == 'TimingData' and topics is None and not results[first]):
            return []
        self.detail['loading'] = {'done': 1, 'of': len(selected)}
        from concurrent.futures import ThreadPoolExecutor, as_completed
        with ThreadPoolExecutor(max_workers=5, thread_name_prefix='live-replay-load') as pool:
            waiting = {pool.submit(read, topic): topic for topic in selected[1:]}
            for future in as_completed(waiting):
                results[waiting[future]] = future.result()
                self.detail['loading'] = {'done': self.detail['loading']['done'] + 1, 'of': len(selected)}
        if self.stop_event.is_set():
            return []
        for topic in selected:
            if results.get(topic):
                found.append(topic)
                events.extend((offset, topic, data) for offset, data in results[topic])
        self.streams = streams
        events.sort(key=lambda e: e[0])
        self.base = self._utc_base(events)
        return self._prepare_events(events, found)

    def _prepare_events(self, events, found):
        self.detail['topics'] = found
        # When each lap began (LapCount's CurrentLap), so the page can jump straight to a lap.
        laps, seen = [], 0
        for offset, topic, data in events:
            if topic == 'LapCount' and isinstance(data, dict) and isinstance(data.get('CurrentLap'), int) and data['CurrentLap'] > seen:
                # Kept to the millisecond and rounded up, so seeking to a mark always includes the lap's first message.
                seen = data['CurrentLap']; laps.append([seen, math.ceil(offset * 1000) / 1000])
        self.detail['laps'] = laps
        self.detail['markers'] = _replay_markers(events)
        return events

    @staticmethod
    def _utc_base(events: list[tuple[float, str, Any]]) -> float | None:
        """UTC of the archive's zero offset, so replayed messages carry real times as live ones do: the median of
        (newest car-data UTC in a message - that message's offset) over a sample of car-data messages."""
        deltas = []
        car = [e for e in events if e[1] == 'CarData.z']
        for offset, _, payload in car[:: max(1, len(car) // 60)]:
            try:
                entries = decode_z(payload).get('Entries') or []
            except Exception:
                continue
            times = [t for t in (_utc_seconds(e.get('Utc')) for e in entries) if t]
            if times:
                deltas.append(max(times) - offset)
        deltas.sort()
        return deltas[len(deltas) // 2] if deltas else None

    def _clock(self, offset: float) -> float:
        """A message's time: real UTC when car data gives the archive's base, else the archive's own offset (a replay of
        the timing topics alone still needs one consistent clock to measure laps)."""
        return self.base + offset if self.base else offset

    def _now(self) -> float:
        """The playback position now (call with `control` held)."""
        if self.paused or self.seek_to is not None:
            return self.seek_to if self.seek_to is not None else self.anchor
        return self.anchor + (time.monotonic() - self.anchor_wall) * self.speed

    def command(self, position: float | None = None, speed: float | None = None, paused: bool | None = None) -> dict[str, Any]:
        """Seek, change speed or pause the running replay. The clock is re-anchored at the current position first, so a
        speed change or pause never jumps. Playing again from the end starts from the beginning."""
        with self.control:
            duration = self.detail.get('duration')
            now = self._now()
            if duration is not None:
                now = min(now, duration)
            if self.seek_to is None:
                self.anchor, self.anchor_wall = now, time.monotonic()
            if speed is not None:
                self.speed = max(.1, float(speed))
                self.detail['speed'] = self.speed
            if paused is not None:
                if not paused and self.detail.get('ended') and position is None:
                    position = 0.0
                self.paused = bool(paused)
                self.detail['paused'] = self.paused
            if position is not None:
                target = max(0.0, float(position))
                self.seek_to = min(target, duration) if duration is not None else target
                self.detail.update(position=self.seek_to, seeking=True, ended=False)
            self.control.notify_all()
        return self.describe()

    def describe(self) -> dict[str, Any]:
        with self.control:
            duration = self.detail.get('duration')
            position = self._now()
            if duration is not None:
                position = min(position, duration)
            self.detail['position'] = round(position, 2)
        return super().describe()

    def _loaded(self) -> list[tuple[float, str, Any]]:
        sources = ((self.fetch, self.recording), *self.fallbacks)
        error = 'The timing stream for this replay could not be loaded.'
        for fetch, recording in sources:
            if self.stop_event.is_set():
                return []
            self.fetch, self.recording = fetch, recording
            key = (self.path, str(recording or ''), fetch is None and self.cache_dir)
            self.streams = {}
            if self.cache is not None and self.cache.get('key') == key:
                self.base = self.cache['base']
                self.detail.update(topics=self.cache['topics'], laps=self.cache['laps'], markers=self.cache.get('markers', []))
                self.replay_index = self.cache.get('index')
                return self.cache['events']
            self.download_failed = False
            try:
                events = self._load()
            except (OSError, RuntimeError, sqlite3.Error) as exc:
                error = str(exc)
                continue
            laps = self.detail.get('laps') or []
            has_timing, covers_laps = _timing_coverage(events, laps)
            if not has_timing:
                continue
            if not recording and not covers_laps:
                error = 'The timing stream ends before the last available lap.'
                if not fetch or self.stop_event.is_set():
                    continue
                # An apparently successful archive download may still end early. Ask for timing
                # once more and reuse the streams that already covered the full race.
                try:
                    retry = [(offset, 'TimingData', data) for offset, data in
                             _replay_packets(fetch(self.path, 'TimingData') or (), strict=True)]
                except (OSError, RuntimeError) as exc:
                    error = str(exc)
                    continue
                events = sorted([row for row in events if row[1] != 'TimingData'] + retry, key=lambda row: row[0])
                if _timing_coverage(events, laps) != (True, True):
                    continue
            if self.keep and self.streams and not self.download_failed and not recording:
                threading.Thread(target=self.keep, args=(self.streams,), daemon=True, name='live-replay-save').start()
            self.streams = {}
            # A failed optional download or an ongoing/partial local recording must be read again next time.
            if self.cache is not None and not self.download_failed and not recording:
                self.cache.clear()
                self.cache.update(key=key, events=events, base=self.base, topics=self.detail.get('topics'), laps=laps, markers=self.detail.get('markers', []))
            return events
        if not self.stop_event.is_set():
            self.error = error
        return []

    JUMP, CAR_WINDOW = 120.0, 150.0   # seconds: a longer way forward is a jump; car data kept from before one

    def _start_index(self) -> None:
        """Checkpoints and laps for this session, made in the background unless the last play already did."""
        if not self.hold or self.replay_index:
            return
        index = self.replay_index = ReplayIndex()

        def build() -> None:
            try:
                index.build(self.events, self._clock, self.stop_event.is_set)
            except Exception:
                logger.exception('Could not index the replay')
            if index.complete and self.cache is not None and self.cache.get('events') is self.events:
                self.cache['index'] = index

        threading.Thread(target=build, daemon=True, name='live-replay-index-laps').start()

    def _rebuild(self, target: float) -> bool:
        """Bring the state to `target`: onward from where it is, or from the start after a reset when going back.
        Returns False when stopped or when another seek arrived (the caller then handles that one)."""
        events = self.events
        # Messages at the target itself are applied (a lap mark is the offset of that lap's first message), so a paused
        # seek shows the moment asked for. Going back, or far forward, starts from the nearest checkpoint: the timing from
        # there on, and only the last minutes of car data. Laps before that get their telemetry from the index.
        behind = bool(self.index and events[self.index - 1][0] > target)
        reached = events[self.index - 1][0] if self.index else 0.0
        if behind or target - reached > self.JUMP:
            end = bisect.bisect_right(self.offsets, target)
            start, saved = self.replay_index.before(target) if self.replay_index else (0, None)
            cars = bisect.bisect_left(self.offsets, target - self.CAR_WINDOW)
            if behind or start > self.index:
                self.state.restore(saved)
            else:
                start = self.index   # already past that checkpoint: carry on from here
            for i in range(min(start, cars), end):
                if i % 2000 == 0:
                    if self.stop_event.is_set():
                        return False
                    with self.control:
                        if self.seek_to != target:
                            # Another jump came in half-way: nothing here can be built on.
                            self.state.restore(None)
                            self.index = 0
                            return False
                offset, topic, data = events[i]
                if i >= (cars if topic.endswith('.z') else start):
                    self.state.apply(topic, data, self._clock(offset))
            self.index = end
            if self.replay_index and self.replay_index.complete:
                self.state.adopt(self.replay_index)
        while self.index < len(events) and events[self.index][0] <= target:
            if self.index % 2000 == 0:
                if self.stop_event.is_set():
                    return False
                with self.control:
                    if self.seek_to != target:
                        return False
            offset, topic, data = events[self.index]
            self.state.apply(topic, data, self._clock(offset))
            self.index += 1
        with self.control:
            if self.seek_to != target:
                return False
            self.seek_to = None
            self.anchor, self.anchor_wall = target, time.monotonic()
            self.detail.update(seeking=False, ended=False, jumps=self.detail['jumps'] + 1)
        return True

    def run(self) -> None:
        try:
            events = self._loaded()
        except Exception as exc:
            self.error = f'Replay unavailable: {exc}'
            return
        if not events or self.stop_event.is_set():
            self.detail['seeking'] = False
            return
        self.events = events
        self.offsets = [event[0] for event in events]
        self.detail.pop('loading', None)
        self._start_index()
        duration = events[-1][0]
        with self.control:
            self.detail['duration'] = duration
            if self.seek_to is not None:
                self.seek_to = min(self.seek_to, duration)
        while not self.stop_event.is_set():
            if not self.adopted and self.replay_index and self.replay_index.complete:
                self.state.adopt(self.replay_index)
                self.adopted = True
            with self.control:
                target = self.seek_to
            if target is not None:
                self._rebuild(target)
                continue
            with self.control:
                if self.index >= len(events):
                    if not self.detail['ended']:
                        self.anchor, self.paused = duration, True
                        self.detail.update(ended=True, paused=True)
                    if not self.hold:
                        return
                    self.control.wait(.5)
                    continue
                if self.paused:
                    self.control.wait(.5)
                    continue
                offset = events[self.index][0]
                ahead = offset - self._now()
                if ahead > 0:
                    self.control.wait(min(.5, ahead / self.speed))
                    continue
            topic, data = events[self.index][1], events[self.index][2]
            self.state.apply(topic, data, self._clock(offset))
            self.index += 1

    def stop(self) -> None:
        super().stop()
        with self.control:
            self.control.notify_all()


def _offset(stamp: Any) -> float:
    """Seconds from a stream timestamp ("HH:MM:SS.fff" or a timedelta)."""
    if hasattr(stamp, 'total_seconds'):
        return stamp.total_seconds()
    try:
        h, m, s = str(stamp).strip().split(':')
        return int(h) * 3600 + int(m) * 60 + float(s)
    except (TypeError, ValueError):
        return 0.0


# How long each kind of session keeps its feed open after its scheduled start (generous: delays and red flags).
SESSION_HOURS = {'Race': 3.0, 'Sprint': 1.5}
SESSION_LINGER = 3600.0     # a session can overrun, and its last laps are filled in from F1's archive afterwards
SESSION_LEAD_MINUTES = 10   # connect this long before the start, so the first laps are recorded too


class SessionWatch:
    """Records every session by itself, from ten minutes before its start, for as long as this service runs: opening Live
    late then finds every lap since the start. A replay someone is watching goes on; the session is recorded beside it.
    Without an F1 TV sign-in the timing is still recorded, and the car data from the moment of signing in.
    `schedule(year)` returns the site's calendar (server.event_calendar); `renew(auth)` may repeat a sign-in that is ending."""

    def __init__(self, manager: 'LiveManager', schedule: Callable[[int], list[dict]], clock: Callable[[], float] = time.time,
                 auth: Callable[[], dict] | None = None, renew: Callable[[dict], Any] | None = None) -> None:
        self.manager, self.schedule, self.clock = manager, schedule, clock
        self.auth, self.renew = auth or stored_token_status, renew
        self.enabled = os.environ.get('APEX_LIVE_AUTO', '1') != '0'
        self._calendar: dict[int, tuple[float, list[dict]]] = {}
        self.last: dict[str, Any] = {}
        self.until: float | None = None   # when the recording this started may be closed

    def sessions(self, now: float) -> list[dict]:
        """Every scheduled session from yesterday onwards: start and end as UTC seconds."""
        year = time.gmtime(now).tm_year
        found = []
        for y in (year, year + 1) if time.gmtime(now).tm_mon == 12 else (year,):
            fetched, events = self._calendar.get(y, (0.0, []))
            if now - fetched > 6 * 3600:
                try:
                    events = self.schedule(y) or []
                except Exception:
                    events = events or []
                self._calendar[y] = (now, events)
            for event in events:
                for name, stamp in (event.get('session_dates') or {}).items():
                    start = _utc_seconds(stamp)
                    if start is None or start < now - 86400:
                        continue
                    hours = SESSION_HOURS.get(name, 1.5)
                    found.append({'event': event.get('name'), 'session': name, 'start': start,
                                  'opens': start - SESSION_LEAD_MINUTES * 60, 'ends': start + hours * 3600})
        return sorted(found, key=lambda s: s['start'])

    def status(self) -> dict[str, Any]:
        now = self.clock()
        sessions = self.sessions(now)
        current = next((s for s in sessions if s['opens'] <= now <= s['ends']), None)
        upcoming = next((s for s in sessions if s['opens'] > now), None)
        auth = self.auth()
        expires = auth.get('expires_at')
        # A sign-in that will have run out before the next session cannot record it: say so while it can be renewed.
        lapses = bool(upcoming and isinstance(expires, (int, float)) and expires < upcoming['ends'])
        public = lambda s: s and {k: s[k] for k in ('event', 'session', 'start', 'ends')}
        return {'enabled': self.enabled, 'current': public(current), 'next': public(upcoming),
                'signed_in': bool(auth.get('available')), 'expires_before_next': lapses, **self.last}

    def tick(self) -> None:
        if self.renew:
            self.renew(self.auth())
        if not self.enabled:
            return
        now = self.clock()
        current = next((s for s in self.sessions(now) if s['opens'] <= now <= s['ends']), None)
        if current:
            self.until = current['ends'] + SESSION_LINGER
            if not self.manager.recording():
                self.manager.record()
                self.last = {'started': f"{current['event']} · {current['session']}", 'started_at': now}
        elif self.until and now > self.until:
            self.until = None
            self.manager.end_recording()

    def run_forever(self, interval: float = 60.0) -> None:
        while True:
            try:
                self.tick()
            except Exception:
                logger.exception('Automatic live recording check failed')
            time.sleep(interval)


class LiveManager:
    """One source at a time, and the shared state the API reads."""

    def __init__(self, recording_dir: Path, cache_dir: str | None = None) -> None:
        self.state = LiveState()
        self.source: Source | None = None
        # The live session being recorded while a replay is on screen: its connection and everything it has heard.
        self.beside: tuple[LiveSource, LiveState] | None = None
        self.recording_dir, self.cache_dir = recording_dir, cache_dir
        self.lock = threading.Lock()
        self.store = ReplayStore(recording_dir / 'replays')
        self.replay_cache: dict[str, Any] = {}   # the last replayed session's messages, so playing it again skips the load
        self.backfill_status: dict[str, Any] = {'running': False, 'laps': 0, 'error': None, 'finished_at': None, 'path': None}

    BACKFILL_TOPICS = ('DriverList', 'TimingData', 'TimingAppData', 'CarData.z', 'Position.z')

    def backfill(self, reader: Callable | None = None) -> dict[str, Any]:
        """Completed laps from before the live connection (or the whole session once it has ended): the session's
        archived streams run through a scratch state with the same lap engine, and laps the live state lacks are added.
        Runs in the background; `backfill_status` reports progress."""
        path = ((self.state.topics.get('SessionInfo') or {}).get('Path') or '').strip('/')
        if not path:
            raise ValueError('No session yet: connect to live timing first.')
        if self.backfill_status['running']:
            return dict(self.backfill_status)
        self.backfill_status = {'running': True, 'laps': 0, 'error': None, 'finished_at': None, 'path': path}
        state = self.state

        def run() -> None:
            try:
                scratch = LiveState()
                scratch.topics['SessionInfo'] = copy.deepcopy(state.topics.get('SessionInfo') or {})
                loader = ReplaySource(scratch, '/static/' + path + '/', fetch=reader or archive_stream_reader())
                events = loader._load(self.BACKFILL_TOPICS)
                if not events:
                    raise RuntimeError('Formula 1 has not published this session\'s data yet.')
                base = loader._utc_base(events)
                # First pass: geometry only (outline, timing line, sector boundaries); then a clean pass that cuts laps.
                for offset, topic, data in events:
                    if topic in ('Position.z', 'TimingData', 'CarData.z'):
                        scratch.apply(topic, data, base + offset if base else None)
                geometry = (scratch.outline_loop, list(scratch.line_points), [list(p) for p in scratch.sector_points])
                scratch = LiveState()
                # The session's details (its type decides the lap numbering) come from the live state.
                scratch.topics['SessionInfo'] = copy.deepcopy(state.topics.get('SessionInfo') or {})
                scratch.outline_loop = geometry[0]
                scratch.line_points.extend(geometry[1])
                for mine, learned in zip(scratch.sector_points, geometry[2]):
                    mine.extend(learned)
                for offset, topic, data in events:
                    scratch.apply(topic, data, base + offset if base else None)
                scratch._flush_laps(force=True)
                added = 0
                with state.lock:
                    for number, laps in scratch.laps.items():
                        for lap, record in laps.items():
                            existing = state.laps[number].get(lap)
                            if existing is None:
                                state.laps[number][lap] = record
                                added += 1
                                continue
                            if not existing.get('time') and record.get('time'):
                                existing.update(time=record['time'], seconds=record['seconds'], sectors=record.get('sectors'))
                            if not existing.get('d') and record.get('d'):
                                trace_keys = ('t', 'd', *TRACE_CHANNELS, 'distance', 'spatial')
                                existing.update({key: record[key] for key in trace_keys if key in record})
                    if state.outline_loop is None and scratch.outline_loop:
                        state.outline_loop = scratch.outline_loop
                    if len(state.line_points) < 5:
                        state.line_points.extend(scratch.line_points)
                    for mine, theirs in zip(state.sector_points, scratch.sector_points):
                        if len(mine) < 5:
                            mine.extend(theirs)
                    state.version += 1
                self.backfill_status['laps'] = added
            except Exception as exc:
                self.backfill_status['error'] = f'Could not load earlier laps: {exc}'
            finally:
                self.backfill_status.update(running=False, finished_at=time.time())

        threading.Thread(target=run, daemon=True, name='live-backfill').start()
        return dict(self.backfill_status)

    def refresh_live_auth(self) -> None:
        for source in (self.source, self.beside and self.beside[0]):
            if isinstance(source, LiveSource):
                source.auth_changed.set()

    def recording(self) -> bool:
        """Whether a live session is being recorded, on screen or beside a replay."""
        return any(isinstance(x, LiveSource) and x.is_alive() for x in (self.source, self.beside and self.beside[0]))

    def _connect(self, state: LiveState) -> 'LiveSource':
        source = LiveSource(state, self.recording_dir)
        source.start()
        threading.Thread(target=self._watch_missing_laps, args=(source,), daemon=True, name='live-backfill-watch').start()
        return source

    def start_live(self) -> dict[str, Any]:
        """Shows the live session. One already being recorded is shown as it is, with every lap so far."""
        with self.lock:
            if isinstance(self.source, LiveSource) and self.source.is_alive():
                return self.status()
            self._stop()
            if self.beside and self.beside[0].is_alive():
                (self.source, self.state), self.beside = self.beside, None
                return self.status()
            self.beside, self.state = None, LiveState()
            self.source = self._connect(self.state)
            return self.status()

    def record(self) -> None:
        """Records the session that is on; a replay being watched stays on screen."""
        with self.lock:
            if self.recording():
                return
            if self.source and self.source.is_alive():
                state = LiveState()
                self.beside = (self._connect(state), state)
                return
        self.start_live()

    def end_recording(self) -> None:
        with self.lock:
            if self.beside:
                self.beside[0].stop()
                self.beside = None
            elif isinstance(self.source, LiveSource):
                self._stop()

    def _set_aside(self) -> None:
        """Before a replay takes the screen: a live session goes on being recorded."""
        if isinstance(self.source, LiveSource) and self.source.is_alive():
            self.beside, self.source = (self.source, self.state), None
        else:
            self._stop()
        self.state = LiveState()

    def _watch_missing_laps(self, source: 'Source', every: float = 90.0) -> None:
        """While connected live: when laps are missing (completed before connecting, or during a gap), load them from
        F1's archive. F1 publishes a session's archive when it ends, so this keeps trying until it succeeds."""
        while not source.stop_event.wait(every):
            status = self.backfill_status
            path = ((source.state.topics.get('SessionInfo') or {}).get('Path') or '').strip('/')
            recent = status.get('finished_at') and time.time() - status['finished_at'] < every and status.get('path') == path and not status.get('error')
            if path and not status.get('running') and not recent and source is self.source and source.state.missing_laps():
                try:
                    self.backfill()
                except ValueError:
                    pass

    def start_replay(self, path: str, speed: float = 1.0, start: float = 0.0, archive: bool = False, recording: Path | None = None, fallbacks=(),
                     saved: bool = False, session: dict | None = None) -> dict[str, Any]:
        with self.lock:
            self._set_aside()
            fetch = self.store.reader() if saved else archive_stream_reader() if archive else None
            complete = session and all(session.get(k) for k in ('path', 'year', 'event', 'session', 'date'))
            self.source = ReplaySource(self.state, path, speed, start, self.cache_dir, fetch=fetch,
                                       recording=recording, hold=True, cache=self.replay_cache,
                                       fill=None if archive or saved or recording else archive_stream_reader(),
                                       keep=(lambda streams: self.store.save(session, streams)) if complete and not saved and not recording else None,
                                       fallbacks=tuple((archive_stream_reader() if remote else None, file) for remote, file in fallbacks))
            self.source.start()
            return self.status()

    def control_replay(self, position: float | None = None, speed: float | None = None, paused: bool | None = None) -> dict[str, Any]:
        """Seek, change speed or pause the replay that is playing, without reloading it."""
        with self.lock:
            if not isinstance(self.source, ReplaySource) or not self.source.is_alive():
                raise ValueError('No replay is playing.')
            self.source.command(position, speed, paused)
            return self.status()

    def stop(self) -> dict[str, Any]:
        with self.lock:
            self._stop()
            self.state.reset()
            return self.status()

    def _stop(self) -> None:
        if self.source:
            self.source.stop()
            self.source.join(timeout=3)
        self.source = None

    def status(self) -> dict[str, Any]:
        return {'source': self.source.describe() if self.source else None, 'auth': stored_token_status(),
                'backfill': dict(self.backfill_status),
                'version': self.state.version, 'messages': self.state.messages}
