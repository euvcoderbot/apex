"""Reproduce the leave-one-round-out 2026 speed loss benchmark from local captures."""
import gzip
import json
from pathlib import Path
from statistics import median
import sys
from urllib.parse import parse_qs, urlsplit

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from fia_energy_params import LIMITS_2026


def observations(directory):
    entries = json.loads((directory / 'index.json').read_bytes())['entries']
    rows = {}
    for key, entry in entries.items():
        if not key.startswith('/api/performance/trace-batch?'):
            continue
        q = parse_qs(urlsplit(key).query)
        if q.get('year') != ['2026'] or q.get('measures') != ['speed']:
            continue
        windows = json.loads(q['windows'][0])
        if len(windows) != 11 or any(w['team'].startswith('repeat:') for w in windows):
            continue
        if any(w['team'] != w.get('team_name') for w in windows):
            continue
        payload = json.loads(gzip.decompress((directory / entry['file']).read_bytes()))
        gp = payload['event']
        limits = LIMITS_2026[gp]
        cars = payload['speed_domain']['cars']
        losses = [c['energy']['fade_kmh'] for c in cars.values() if c['energy']['fade_kmh'] is not None]
        if len(losses) >= 5:
            assert gp not in rows, f'Ambiguous qualifying batch for {gp}'
            rows[gp] = [1, limits[3], limits[6]/1000, limits[7]/100, median(losses)]
    assert rows.keys() == LIMITS_2026.keys(), set(LIMITS_2026)-rows.keys()
    return rows


def benchmark(rows):
    values = np.array(list(rows.values()))
    x, y = values[:, :-1], values[:, -1]
    result = {}
    for i, event in enumerate(rows):
        train = np.arange(len(y)) != i
        fit = np.linalg.lstsq(x[train], y[train], rcond=None)[0]
        result[event] = round(max(0., float(x[i] @ fit)), 1)
    return result


if __name__ == '__main__':
    rows = observations(ROOT/'assets/data/local-captures')
    estimates = benchmark(rows)
    print(json.dumps(estimates, indent=2, ensure_ascii=False))
    source = (ROOT/'car-performance.js').read_text(encoding='utf8')
    expected = json.loads(source.split('const circuitLoss2026 = ', 1)[1].split(';', 1)[0])
    assert estimates == expected, 'Review and refresh circuitLoss2026 after changing the qualifying sample'
