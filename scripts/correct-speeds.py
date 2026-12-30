#!/usr/bin/env python3
"""What the wrong speed readings (lib/bad-readings.mjs) did to the corner, straight and braking speeds of the Cars pages, for rounds whose own lap files are not published.

The public archive (TracingInsights) has the same feed joined another way, so its figures sit a little off the published ones: about .004 s in 2025, .03 s in 2026. Worked out twice from it,
with and without the wrong readings, that offset falls away and the difference is what they did. It is added to the published figure (build-cars-season.mjs). Against the nine rounds of 2026
made again exactly (mend-speeds.py) the published figures were off by .051 s in slow corners, .047 in medium ones and .040 on the straights; corrected, .028, .027 and .022. Fast corners and
the 160 to 250 km/h straights came out no better and are left alone, as is any difference under .01 s or .25%.

Usage: python scripts/correct-speeds.py ARCHIVE --data DATA YEAR [YEAR ...]     only DATA/local-captures/index.json is read; the laps are named in its addresses
"""
import argparse, gzip, hashlib, importlib.util, json, sys
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location('past', ROOT / 'scripts/build-past-performance.py'); past = importlib.util.module_from_spec(spec); spec.loader.exec_module(past)
KEEP = [f'cornering.{b}.{x}' for b in ('low', 'medium') for x in ('time_vs_median_s', 'phases_s.exit')] + ['track_straights.time_vs_median_s', 'straight_top.gap_to_median_s', 'energy.fade_kmh', 'braking.gap_pct', 'braking.distance_vs_median_pct']
LEAST = lambda name: .01 if name.endswith('_s') or name.endswith('.exit') else .25


def figure(car, name):
    for k in name.split('.'): car = car.get(k) if isinstance(car, dict) else None
    return car if isinstance(car, (int, float)) else None


class Check:
    """lib/bad-readings.mjs, asked over a pipe."""
    def __init__(self):
        import subprocess
        self.node = subprocess.Popen(['node', '--input-type=module', '-e', "import {badReadings} from './lib/bad-readings.mjs';import {createInterface} from 'node:readline';for await(const l of createInterface({input:process.stdin}))console.log(JSON.stringify([...badReadings(JSON.parse(l)).keys()]))"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=ROOT)
    def __call__(self, rows):
        self.node.stdin.write(json.dumps([{'ElapsedSeconds': r['date'], 'Speed': r['Speed'], 'RPM': r['RPM'], 'nGear': r['nGear'], 'Throttle': r['Throttle'], 'Brake': 100 if r['Brake'] else 0} for r in rows]) + '\n'); self.node.stdin.flush(); return set(json.loads(self.node.stdout.readline()))


def main():
    ask = argparse.ArgumentParser(); ask.add_argument('archive', type=Path); ask.add_argument('--data', type=Path, required=True); ask.add_argument('--out', type=Path, default=ROOT / 'scripts/data/speed-corrections.json.gz'); ask.add_argument('years', nargs='+'); a = ask.parse_args()
    entries = json.loads((a.data / 'local-captures/index.json').read_text())['entries']; exact = past.packed(ROOT / 'scripts/data/mended-speeds.json.gz')['entries']; made = past.packed(ROOT / 'scripts/data/past-speeds.json.gz')['entries']
    todo = {k: entries[k]['file'] if k in entries else None for k in [*[k for k in entries if 'trace-batch' in k], *made]}; found = past.packed(a.out)['entries'] if a.out.exists() else {}; check, real, state = Check(), past._lap_samples, {'on': False, 'any': 0}
    def laps(car, spots, *rest):
        bad = check(car) if state['on'] else set(); state['any'] += len(bad); return real([r for i, r in enumerate(car) if i not in bad], spots, *rest)
    past._lap_samples = laps
    for key, file in todo.items():
        q = parse_qs(urlsplit(key).query); year, gp = q['year'][0], q['gp'][0]; base = a.archive / year / gp / 'Qualifying'
        if year not in a.years or key in exact or q.get('measures') != ['speed']: continue
        if not (base / 'corners.json').exists(): print(f'{year} {gp}: not in the archive'); continue
        windows = json.loads(q['windows'][0]); c = past.load(base / 'corners.json'); marks = [{'number': str(n), 'letter': '', 'x': x, 'y': y} for n, x, y in zip(c['CornerNumber'], c['X'], c['Y'])]; got = {}; state['any'] = 0
        for on in (False, True):
            state['on'] = on; got[on] = past.speed_domain_only([past.lap_samples(base, w) for w in windows], windows, marks, year=int(year), event=gp)['speed_domain'].get('cars') or {}
        add = {}
        for car, was in got[False].items():
            for name in KEEP:
                x, y = figure(was, name), figure(got[True].get(car, {}), name)
                if x is None: continue
                # Without the wrong readings nothing is left to measure a corner by: blank. Straights and braking keep what is published.
                if y is None:
                    if name.startswith('cornering.'): add.setdefault(car, {})[name] = None
                elif abs(y - x) >= LEAST(name): add.setdefault(car, {})[name] = round(y - x, 5)
        name = hashlib.sha256(key.encode()).hexdigest()[:24]; found.pop(name, None)
        if add: found[name] = {'file': file, 'year': int(year), 'gp': gp, 'add': add}
        print(f"{year} {gp}: {len(windows)} laps, {state['any']} readings left out, {sum(len(v) for v in add.values())} figures corrected", flush=True)
    a.out.write_bytes(gzip.compress(json.dumps({'entries': dict(sorted(found.items()))}, allow_nan=False).encode(), 9, mtime=0)); print(f'{a.out.name}: {a.out.stat().st_size / 1024:.0f} KB')


main()
