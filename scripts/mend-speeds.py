#!/usr/bin/env python3
"""Corner, straight and braking speeds of the Cars pages, made again from the published lap files without the speeds the car cannot have had (lib/bad-readings.mjs).

A round is taken only when the same sums with nothing left out come to exactly what is published: then the difference is the wrong readings and nothing else. Las Vegas 2026 was read again after its figures were made and is typically .01 s off: taken with --near.
Writes scripts/data/mended-speeds.json.gz, which build-cars-season.mjs uses in place of an answer while that is still the answer published. Nothing published changes.

Usage: python scripts/mend-speeds.py --data DATA [--data MORE] YEAR ["Grand Prix" ...]     DATA holds local-captures and local-telemetry
"""
import argparse, gzip, json, subprocess, sys
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from performance_tracks import speed_domain_only

packed = lambda p: json.loads(gzip.decompress(Path(p).read_bytes()))
CHECK = (('cornering', 'low', 'time_vs_median_s'), ('cornering', 'medium', 'time_vs_median_s'), ('cornering', 'high', 'time_vs_median_s'), ('braking', 'gap_pct'), ('straight_mid', 'gap_to_median_s'), ('straight_top', 'gap_to_median_s'))


def key_of(path):
    u = urlsplit(path); return u.path + '?' + urlencode(sorted((k, v[0]) for k, v in parse_qs(u.query).items()))


def node(code, value):
    return json.loads(subprocess.run(['node', '--input-type=module', '-e', "let t='';for await(const c of process.stdin)t+=c;const v=JSON.parse(t);" + code], input=json.dumps(value), capture_output=True, text=True, check=True, cwd=ROOT).stdout)


def without(samples, bad):
    """The lap with those readings gone and its distance counted again from the ones left. Its two edges, worked out at the line, stay."""
    bad = {i for i in bad if 0 < i < len(samples) - 1}; out, far, was = [], 0., None
    if not bad: return samples
    for i, p in enumerate(samples):
        if i in bad: continue
        if was: far += (was['Speed'] + p['Speed']) / 7.2 * max(0, p['ElapsedSeconds'] - was['ElapsedSeconds'])
        out.append({**p, 'Distance': far}); was = p
    return out


def figure(car, keys):
    for k in keys: car = car.get(k) if isinstance(car, dict) else None
    return car if isinstance(car, (int, float)) else None


def main():
    ask = argparse.ArgumentParser(); ask.add_argument('--data', type=Path, action='append', required=True); ask.add_argument('--near', action='store_true', help='take a round whose sums come within .15 s of what is published, for lap files that were read again since'); ask.add_argument('year', type=int); ask.add_argument('rounds', nargs='*'); a = ask.parse_args()
    captured = json.loads((a.data[0] / 'local-captures/index.json').read_text())['entries']; packs = json.loads((a.data[0] / 'local-telemetry/index.json').read_text())['entries']
    at = lambda folder, name: next((p for p in (d / folder / name for d in a.data) if p.exists()), None)
    answer = lambda path: (lambda e: packed(at('local-captures', e['file'])) if e and at('local-captures', e['file']) else None)(captured.get(key_of(path)))
    store = ROOT / 'scripts/data/mended-speeds.json.gz'; kept = packed(store)['entries'] if store.exists() else {}
    names = a.rounds or sorted({parse_qs(urlsplit(k).query)['gp'][0] for k in captured if k.startswith('/api/performance?') and f'year={a.year}' in k})
    sessions = {parse_qs(urlsplit(k).query)['gp'][0]: k for k in captured if k.startswith('/api/session?') and parse_qs(urlsplit(k).query).get('session') == ['Qualifying'] and f'year={a.year}' in k}
    for gp in names:
        q = answer('/api/performance?' + urlencode({'year': a.year, 'gp': gp, 'session': 'Q'})); session = answer(sessions[gp]) if gp in sessions else None
        if not q or not session: print(f'{gp}: left as it is, its qualifying is not in the folder'); continue
        paths = node("const {speedChoice}=await import('./lib/speed-choice.mjs');console.log(JSON.stringify(['team','driver'].flatMap(s=>{const c=speedChoice(v[0],v[1],v[2],s);return [c.repeat,c.single]}).filter(Boolean)))", [q['teams'], a.year, gp]); found, said = {}, None
        for path in paths:
            e = captured.get(key_of(path)); old = answer(path)
            if not old: continue
            windows = json.loads(parse_qs(urlsplit(path).query)['windows'][0]); laps = []
            for w in windows:
                name = packs.get(f"{a.year}:{gp}:Qualifying:{w['driver']}"); file = name and at('local-telemetry', name); lap = file and packed(file)['laps'].get(str(w['lap'])); laps.append(lap and lap['samples'])
            # A lap the site has no file of was left out of what is published too, or the sums will not come to the same.
            if sum(map(bool, laps)) < len(laps) * .8: said = 'laps missing from the folder'; break
            bad = node("const {badReadings}=await import('./lib/bad-readings.mjs');console.log(JSON.stringify(v.map(l=>[...badReadings(l).keys()])))", [[{k: p.get(k) for k in ('ElapsedSeconds', 'Speed', 'RPM', 'nGear', 'Throttle', 'Brake')} for p in l or []] for l in laps])
            made = lambda rows: speed_domain_only([(w.get('team', w['driver']), l, None if l else 'No telemetry for this lap') for w, l in zip(windows, rows)], windows, session.get('corners') or [], year=a.year, event=gp)['speed_domain']
            same, was = made(laps).get('cars') or {}, old['speed_domain'].get('cars') or {}
            if any((x := figure(was[c], k)) != (y := figure(same.get(c, {}), k)) and not (a.near and x is None) and (x is None or y is None or abs(x - y) > ((5 if 'gap_pct' in k else .15) if a.near else 1e-6)) for c in was for k in CHECK): worst = sorted(((abs(x - y) if x is not None and y is not None else 99), c, '.'.join(k), x, y) for c in was for k in CHECK for x, y in [(figure(was[c], k), figure(same.get(c, {}), k))] if x != y)[-3:]; said = f'the same sums do not come to what is published: {worst}'; break
            found[key_of(path)] = {'file': e['file'], 'speed_domain': made([l and without(l, b) for l, b in zip(laps, bad)])}
        if said or not found: print(f'{gp}: left as it is, {said or "nothing published"}'); continue
        kept.update(found); print(f'{gp}: made again', flush=True)
    keep = lambda c: {k: c[k] for k in ('field_lap_time_s', 'braking', 'cornering', 'energy', 'straight_mid', 'straight_top', 'track_straights', 'lap_evidence') if k in c}
    for v in kept.values(): v['speed_domain'] = {'cars': {n: keep(c) for n, c in (v['speed_domain'].get('cars') or {}).items()}}
    store.write_bytes(gzip.compress(json.dumps({'entries': kept}, allow_nan=False).encode(), 9, mtime=0)); print(f'{store.name}: {store.stat().st_size / 1024:.0f} KB')


main()
