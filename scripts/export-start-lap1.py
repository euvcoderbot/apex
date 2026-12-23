"""Fill gaps in the start figures from lap 1 telemetry packs.
Usage: python scripts/export-start-lap1.py PACKS [YEAR] [--check]
PACKS is a folder holding index.json and the packs it names (local-telemetry on the PC that prepared them).
The feed skips packets at some starts, which start-execution.json leaves out; here gaps up to 1.3 s are bridged.
A car already moving at the first sample has no launch to measure, and a speed that stays frozen on throttle ends the run.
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

MARKS, LONGEST_GAP, FROZEN = ('5', '10', '15', '20', '25', '50', '75', '100'), 1.3, 3


def launch(samples):
    """The stationary samples and the run after them, as standing_start reads them."""
    rows = [(s['ElapsedSeconds'], s['Speed'], bool(s.get('Brake'))) for s in samples if s['ElapsedSeconds'] <= 22]
    first = next((i for i, r in enumerate(rows) if r[1] > 0), None)
    if not first or rows[first][0] - rows[first - 1][0] > .6:
        return {}
    run, same = [], 0
    for i, row in enumerate(rows[first:]):
        same = same + 1 if run and row[1] == run[-1][1] else 0
        if same >= FROZEN:
            run = run[:-same + 1] if same > 1 else run
            break
        run.append(row)
    # standing_start asks for a second at rest. The pack begins as the lap does, so the rest before it is not in the file.
    parked = [(rows[first - 1][0] - 2 + k * .4, 0, False) for k in range(5)] + [(rows[first - 1][0], 0, False)]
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
    grids = {r['name']: {season['drivers'][x['driver']]['code']: x['grid'] for x in r.get('race') or []} for r in season['rounds']}
    found, errors = {}, {m: [] for m in MARKS}
    for key, name in json.loads((packs / 'index.json').read_text(encoding='utf-8'))['entries'].items():
        y, event, session, driver = key.split(':')
        path = packs / name
        if int(y) != year or session != 'Race' or not path.exists():
            continue
        event = names.get(event, event)
        lap = json.loads(gzip.decompress(path.read_bytes()))['laps'].get('1')
        marks = launch(lap['samples']) if lap else {}
        grid = grids.get(event, {}).get(driver)
        if not marks or not grid:
            continue
        own = native.get((event, 'Race'), {}).get(driver, {}).get('marks', {})
        for m in marks:
            if m in own:
                errors[m].append(marks[m]['seconds'] - own[m]['seconds'])
        found.setdefault(event, []).append(dict(driver=driver, grid=grid, marks=marks))
    print('Against the native records:', {m: f'{len(v)} cars, median {median(v):+.3f} s, largest {max(map(abs, v)):.3f} s' for m, v in errors.items() if v})
    for event, rows in sorted(found.items()):
        print(event, len(rows), {m: sum(m in r['marks'] for r in rows) for m in MARKS})
    if '--check' in sys.argv:
        return
    for event, rows in found.items():
        out['races'] = [r for r in out['races'] if (r['year'], r['event'], r['session']) != (year, event, 'Race')]
        out['races'].append(dict(year=year, event=event, session='Race', standing=sorted(rows, key=lambda r: r['grid'])))
    target.write_text(json.dumps(out, allow_nan=False, separators=(',', ':'), ensure_ascii=False) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
