"""Fill gaps in the start figures from the opening laps' telemetry packs.
Usage: python scripts/export-start-lap1.py PACKS [YEAR] [--check]
PACKS is a folder holding index.json and the packs it names (local-telemetry on the PC that prepared them).
The feed skips packets at some starts, which start-execution.json leaves out; here gaps up to 1.3 s are bridged.
The start is the moment the field leaves together. When cars drive off one by one on lap 1, behind a safety car, it is looked for at the end
of laps 1 and 2, and such a race's figures here stand alone ("whole"). A car that leaves more than 3 s after the field, from the pit lane or
after a stall, is listed under "late" and has no figures. A car already moving at the first sample has no launch to measure, and a
speed that stays frozen on throttle ends the run.
Where the packs have no launch, scripts/data/start-packets-YEAR.json has the timing feed's own packets, and names the cars in the pit lane ("pit").
--check prints the difference from start-execution.json for cars in both, and writes nothing.
"""
import gzip
import json
import sys
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import start_execution

MARKS, LONGEST_GAP, FROZEN, OPENING, LATE, TOO_QUICK = ('5', '10', '15', '20', '25', '50', '75', '100'), 1.3, 3, 3, 3, 1.1


def opening(laps):
    """The opening laps on one clock, as (seconds, km/h, brake, lap), up to the first lap that is missing."""
    rows, clock = [], 0
    for lap in range(1, OPENING + 1):
        samples = (laps.get(str(lap)) or {}).get('samples')
        if not samples:
            break
        rows += [(clock + s['ElapsedSeconds'], s['Speed'], bool(s.get('Brake')), lap) for s in samples if not rows or clock + s['ElapsedSeconds'] > rows[-1][0]]
        clock += samples[-1]['ElapsedSeconds']
    return rows


def departures(rows):
    """Where a car leaves a standstill: at the head of lap 1, or after 4 s at rest."""
    found, since = [], None
    for i, (t, speed, *_) in enumerate(rows):
        if speed == 0:
            since = i if since is None else since
        elif since is not None:
            if since == 0 or t - rows[since][0] > 4:
                found.append(i)
            since = None
    return found


def together(cars):
    """The moment most of the field leaves at once: None when it never does."""
    times = sorted(rows[i][0] for rows in cars.values() for i in departures(rows))
    best = max(times, key=lambda t: sum(t <= x <= t + 1.5 for x in times), default=None)
    if best is None:
        return None
    near = [x for x in times if best <= x <= best + 1.5]
    return median(near) if len(near) * 2 > len(cars) or len(cars) < 5 and near[0] < 2 else None


def launch(rows, first):
    """The run after a standstill, as standing_start reads it."""
    last, moved = rows[first - 1][0], rows[first][0]
    if moved - last > LONGEST_GAP:
        return {}
    run, same = [], 0
    for row in rows[first:]:
        same = same + 1 if run and row[1] == run[-1][1] else 0
        if same >= FROZEN:
            run = run[:-same + 1] if same > 1 else run
            break
        # Held on the brake until the lights: the first moving packet can still carry it.
        run.append((row[0], row[1], bool(run) and row[2]))
    marks = measure(run, last) if moved - last <= .6 else {}
    quick = lambda m: not m or m.get('10', {}).get('seconds', 9) < TOO_QUICK
    # The feed repeats a reading when it has no new one. A reading that only repeats the last says nothing, so it goes when the figures do not hold up.
    fresh = [r for i, r in enumerate(rows[first:first + 40]) if i == 0 or r[1] != rows[first + i - 1][1]]
    if quick(marks) and len(fresh) > 1 and fresh[1][1] > fresh[0][1]:
        # Too long a silence to take its middle, or one that gives an impossible launch: run the first speeds back to zero, not before the last
        # reading at rest, or the one before it when that last one can only be a repeat and the speeds point there.
        back = moved - fresh[0][1] * (fresh[1][0] - moved) / (fresh[1][1] - fresh[0][1])
        for floor in (last, rows[max(0, first - 2)][0]):
            if floor < last and back < floor - .15:
                break
            rest = max(floor, back)
            marks = measure([(rest + .002, .01, False), *[(r[0], r[1], bool(i) and r[2]) for i, r in enumerate(fresh)]], rest)
            if not quick(marks):
                return marks
        return {}
    return marks


def measure(run, rest):
    # standing_start asks for a second at rest; the rest before a lap 1 launch is not in the pack.
    parked = [(rest - 2 + k * .4, 0, False) for k in range(5)] + [(rest, 0, False)]
    start_execution.MAX_GAP = LONGEST_GAP
    marks = start_execution.standing_start(parked + run)
    return {str(k): dict(seconds=v['seconds'], kmh=v['kmh']) for k, v in marks.items() if str(k) in MARKS}


def main():
    packs, year = Path(sys.argv[1]), next((int(a) for a in sys.argv[2:] if a.isdigit()), 2026)
    data = ROOT / 'assets/data'
    entry = json.loads((data / 'season/index.json').read_text())['entries'][f'/api/season?year={year}']
    season = json.loads(gzip.decompress((data / 'season' / (entry if isinstance(entry, str) else entry['file'])).read_bytes()))
    native = {(r['event'], r.get('session') or 'Race'): {s['driver']: s for s in r['standing']} for r in json.loads((data / 'start-execution.json').read_text())['races'] if r['year'] == year}
    target = data / 'start-lap1.json'
    out = json.loads(target.read_text())
    names = {'São Paulo Grand Prix': 'Brazilian Grand Prix'}
    # Grids come from the season; a round it does not have yet keeps the ones on file here.
    filed = {(r['event'], x['driver']): x['grid'] for r in out['races'] if r['year'] == year for x in r['standing'] + r.get('late', []) if x.get('grid')}
    grids = {r['name']: {season['drivers'][x['driver']]['code']: x['grid'] for x in r.get('race') or []} for r in season['rounds']}
    grids.update({name.split(' in ')[0]: grid for name, grid in list(grids.items()) if ' in ' in name})
    found, errors, fields = {}, {m: [] for m in MARKS}, {}
    for key, name in json.loads((packs / 'index.json').read_text(encoding='utf-8'))['entries'].items():
        y, event, session, driver = key.split(':')
        if int(y) == year and session == 'Race' and (packs / name).exists():
            fields.setdefault(names.get(event, event), {})[driver] = opening(json.loads(gzip.decompress((packs / name).read_bytes()))['laps'])
    extra = ROOT / f'scripts/data/start-packets-{year}.json'
    packets = json.loads(extra.read_text(encoding='utf-8'))['races'] if extra.exists() else {}
    for event, more in packets.items():
        for driver, speeds in more.get('cars', {}).items():
            fields.setdefault(event, {})[driver] = [(t / 1000, speed, False, 1) for t, speed in zip(more['t'], speeds)]
    for event, cars in sorted(fields.items()):
        green = together(cars)
        if green is None:
            print(event, 'no common launch in', len(cars), 'cars')
            continue
        whole, rows, late, laps = green > 5, [], [], []
        for driver, samples in cars.items():
            left = departures(samples)
            first = next((i for i in left if abs(samples[i][0] - green) <= LATE), None)
            if first is None:
                after = next((samples[i][0] - green for i in left if samples[i][0] > green), None)
                if after:
                    late.append(dict(driver=driver, seconds=round(after, 1)))
                continue
            laps.append(samples[first][3])
            marks, own = launch(samples, first), native.get((event, 'Race'), {}).get(driver, {})
            grid = grids.get(event, {}).get(driver) or own.get('grid') or filed.get((event, driver))
            if not marks or not grid:
                continue
            for m in marks:
                if m in own.get('marks', {}) and not whole and own['marks'].get('10', {}).get('seconds', 9) >= TOO_QUICK:
                    errors[m].append(marks[m]['seconds'] - own['marks'][m]['seconds'])
            rows.append(dict(driver=driver, grid=grid, marks=marks))
        pit = packets.get(event, {}).get('pit')
        found[event] = dict(standing=sorted(rows, key=lambda r: r['grid']), **(dict(late=late) if late else {}), **(dict(pit=pit) if pit else {}), **(dict(whole=True, lap=round(median(laps))) if whole else {}))
    print('Against the native records:', {m: f'{len(v)} cars, median {median(v):+.3f} s, largest {max(map(abs, v)):.3f} s' for m, v in errors.items() if v})
    for event, made in sorted(found.items()):
        print(event, len(made['standing']), 'of', len(fields[event]), {m: sum(m in r['marks'] for r in made['standing']) for m in MARKS}, {k: v for k, v in made.items() if k != 'standing'})
    if '--check' in sys.argv:
        return
    for event, made in found.items():
        # A car on file whose pack is not in this folder keeps its figures, so a run over a few packs never empties a race.
        before = next((r for r in out['races'] if (r['year'], r['event'], r['session']) == (year, event, 'Race')), None)
        if before:
            made['standing'] = sorted(made['standing'] + [x for x in before['standing'] if x['driver'] not in fields[event]], key=lambda r: r['grid'])
            made['late'] = made.get('late', []) + [x for x in before.get('late', []) if x['driver'] not in fields[event]]
            made = {**{k: before[k] for k in ('pit', 'whole', 'lap') if k in before}, **{k: v for k, v in made.items() if v}}
        out['races'] = [r for r in out['races'] if (r['year'], r['event'], r['session']) != (year, event, 'Race')]
        out['races'].append(dict(year=year, event=event, session='Race', **made))
    target.write_text(json.dumps(out, allow_nan=False, separators=(',', ':'), ensure_ascii=False) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
