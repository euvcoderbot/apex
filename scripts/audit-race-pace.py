"""Validate dry pace from one or more JSON arrays of screened lap records.

Each input is a race. Supply laps from pace_samples(...)['dry'] with the
minimum checkpoint gap in seconds under 'gap'. Run with OPENBLAS_NUM_THREADS=1.
"""
import json
import math
from collections import defaultdict
from itertools import combinations
from pathlib import Path
from statistics import mean, median
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from performance import race_estimates, supported_pace


def validate(rows):
    """Rotate contiguous five-lap blocks and compare same-lap log-time gaps."""
    clear = [r for r in rows if r.get('age') is not None and (r.get('gap') or 0) > 2]
    for fold in range(3):
        train, test = [], defaultdict(list)
        for r in clear:
            if int(r['lap']//5) % 3 == fold:
                test[r['lap'], r['compound']].append(r)
            else:
                train.append(r)
        pairs = defaultdict(list)
        for cell in test.values():
            for a, b in combinations(sorted(cell, key=lambda x:x['driver']), 2):
                if a['team'] != b['team'] and abs(a['age']-b['age']) <= 3:
                    pairs[a['driver'], b['driver']].append(100*math.log(a['time']/b['time']))
        old = race_estimates(train, diagnostics=False)[0]
        new = supported_pace(train)[0]
        for (a,b), obs in pairs.items():
            if len(obs) < 3:
                continue
            def error(fit):
                if a in fit and b in fit:
                    return abs(median(obs)-100*math.log((100+fit[a])/(100+fit[b])))
            yield error(old), error(new)


if __name__ == '__main__':
    paths = [Path(f) for f in sys.argv[1:]]
    files = [f for p in paths for f in (sorted(p.glob('*.json')) if p.is_dir() else [p])]
    errors = [pair for f in files for pair in validate(json.loads(f.read_bytes()))]
    common = [(a,b) for a,b in errors if a is not None and b is not None]
    print(json.dumps(dict(races=len(files), paired=len(common),
                          original=sum(a is not None for a,b in errors),
                          revised=sum(b is not None for a,b in errors),
                          mean_absolute_error_pp=[mean(x) for x in zip(*common)])))
