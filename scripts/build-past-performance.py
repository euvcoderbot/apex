#!/usr/bin/env python3
"""Race pace, reliability, pit visits and corner speeds of past weekends the timing archive no longer gives, for the Cars pages.

The laps and telemetry are the public archive of TracingInsights (github.com/TracingInsights/<year>, Apache-2.0), which keeps F1's own feed
as FastF1 reads it. The calculations are the site's own (performance.py, car_physics.py), so a figure means what it means in any other round;
`--compare` prints how far they come from what is published for a round that has both.

Writes, for what is not published:
  assets/data/past-sessions/          a race's figures and pit visits; ships with the site, read where nothing is published (next/data.js)
  scripts/data/past-speeds.json.gz    corner and straight speeds, which build-cars-season.mjs puts into the season's file

Usage: python scripts/build-past-performance.py ARCHIVE --data DATA [--compare] "2018|Italian Grand Prix" ...
  ARCHIVE holds a clone a year; DATA is the folder with local-captures (its qualifying answer picks the laps).
"""
import argparse, gzip, hashlib, json, math, re, subprocess, sys
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlencode, parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import retirement_sources
from performance import analyze
from performance_tracks import speed_domain_only
from session_loader import _lap_samples

load = lambda p: json.loads(Path(p).read_text(encoding='utf8').replace('NaN', 'null'))
num = lambda v: None if v in (None, 'None', '') or isinstance(v, float) and not math.isfinite(v) else float(v)
packed = lambda p: json.loads(gzip.decompress(Path(p).read_bytes()))


def season(year):
    entry = load(ROOT / 'assets/data/season/index.json')['entries'][f'/api/season?year={year}']
    return packed(ROOT / 'assets/data/season' / (entry['file'] if isinstance(entry, dict) else entry))


def race_input(folder, year, gp):
    """The race in the form performance.analyze reads: every lap, and the classification of the season's own file."""
    s = season(year); result = next(r for r in s['rounds'] if r['name'] == gp)['race']; people = s['drivers']
    listed = {d['driver']: d for d in load(folder / 'drivers.json')['drivers']}; weather = load(folder / 'weather.json'); rows, infos, visits = [], {}, []
    for x in result:
        code = people[x['driver']]['code']; file = folder / code / 'laptimes.json'; t = load(file) if file.exists() else {'lap': []}
        number = str(t['dNum'][0]) if t['lap'] else str(listed[code]['dn']); team = listed[code]['team']; own = []
        infos[code] = {'Abbreviation': code, 'DriverNumber': number, 'LastName': people[x['driver']].get('family_name', ''), 'TeamName': team, 'TeamColor': listed[code]['tc'],
                       'Position': x['position'], 'Status': x['status'], 'Points': x['points'], 'Laps': x.get('laps')}
        for i in range(len(t['lap'])):
            at = lambda k: num(t[k][i]); start = at('lST'); rain = None
            if start is not None and weather.get('wT'):
                near = min(range(len(weather['wT'])), key=lambda j: abs(weather['wT'][j] - start))
                if abs(weather['wT'][near] - start) <= 120: rain = weather['wR'][near] if isinstance(weather['wR'][near], bool) else None
            own.append({'driver': code, 'number': number, 'team': team, 'lap': at('lap'), 'time': at('time'), 'start': start, 'end': at('sesT'),
                        'compound': str(t['compound'][i]) if t['compound'][i] != 'None' else 'nan', 'age': at('life'), 'fresh': t['fresh'][i] if isinstance(t['fresh'][i], bool) else None, 'stint': at('stint'), 'phase': None,
                        'pit': at('pin') is not None or at('pout') is not None, 'accurate': t['iacc'][i] is True, 'deleted': t['del'][i] is True, 'track': str(t['status'][i]), 'rain': rain,
                        'sectors': [at('s1'), at('s2'), at('s3')], 'speed_st': at('vst'), 'speed_fl': at('vfl'), 'speed_i1': at('vi1'), 'speed_i2': at('vi2'), '_in': at('pin'), '_out': at('pout')})
        own.sort(key=lambda r: r['lap'])
        # Opening laps without their tyres ran on the first ones known, unless he stopped in between (as in build-past-sessions.mjs).
        first = next((i for i, r in enumerate(own) if r['compound'] != 'nan'), 0)
        if first and all(r['_in'] is None for r in own[:first]) and all(r['_out'] is None for r in own[1:first + 1]):
            for i, r in enumerate(own[:first]): age = own[first]['age']; r.update(compound=own[first]['compound'], stint=own[first]['stint'], fresh=own[first]['fresh'], age=age - first + i if age is not None and age > first - i else None)
        for a, b in zip(own, own[1:]):  # as fastf1_pit_visits in server.py
            lane = b['_out'] - a['_in'] if a['_in'] is not None and b['_out'] is not None else None
            if lane is None or not 5 <= lane <= 300 or b['lap'] - a['lap'] not in (1, 2): continue
            younger = b['age'] is not None and a['age'] is not None and b['age'] < a['age']; newer = younger and b['stint'] is not None and a['stint'] is not None and b['stint'] > a['stint']
            visits.append({'driver': code, 'driver_number': number, 'team': team, 'lap': int(a['lap']), 'lane_duration': round(lane, 3), 'stop_duration': None,
                           'visit_type': 'service' if newer else 'unknown', 'visit_evidence': 'tyre stint and age reset' if younger else 'no confirmed service evidence'})
        rows += [{k: v for k, v in r.items() if k[0] != '_'} for r in own]
    data = SimpleNamespace(name='Race', year=year, event={'EventName': gp}, _QUALI_LIKE_SESSIONS=('Qualifying',), drivers=list(infos), get_driver=infos.__getitem__, apex_recorded_rows=rows)
    timed = len(visits); pits = {'event': gp, 'year': year, 'source': 'TracingInsights', 'visits': sorted(visits, key=lambda v: (v['lap'], v['driver_number'])),
            'entrants': [{'driver': c, 'driver_number': i['DriverNumber'], 'team': i['TeamName']} for c, i in infos.items()],
            'timing_coverage': {'visits': timed, 'stationary_timed': 0, 'lane_timed': timed}, 'stationary_status': 'unavailable', 'stationary_supplement_status': None}
    return data, pits


def lap_rows(folder, code, lap):
    """A lap's own packets. The archive joins two streams on one clock and fills each at the other's times: a packet of the car has whole revs and km/h,
    one of the position whole coordinates. DRS is kept as shut or open (12 in the feed)."""
    file = folder / code / f'{lap}_tel.json'
    if not file.exists(): return None
    t = load(file)['tel']; whole = lambda v: num(v) is not None and abs(num(v) - round(num(v))) < 1e-6; car, place = [], []
    for i, at in enumerate(t['time']):
        if whole(t['speed'][i]) and whole(t['rpm'][i]):
            car.append({'date': float(at), 'Speed': round(t['speed'][i]), 'RPM': round(t['rpm'][i]), 'nGear': int(t['gear'][i]), 'Throttle': round(t['throttle'][i]), 'Brake': bool(t['brake'][i]), 'DRS': 12 if t['drs'][i] else 0})
        if whole(t['x'][i]) and whole(t['y'][i]): place.append((float(at), float(t['x'][i]), float(t['y'][i])))
    return car, place


def lap_samples(folder, w):
    """One lap with the packets either side of its two timing lines, taken from the laps before and after."""
    code, lap, span = w['driver'], int(w['lap']), w['end'] - w['start']; own = lap_rows(folder, code, lap)
    if not own: return w['team'], None, 'No telemetry for this lap'
    laps = load(folder / code / 'laptimes.json'); ends = {int(l): num(e) for l, e in zip(laps['lap'], laps['sesT'])}; car, place = own
    for other, shift in ((lap - 1, None), (lap + 1, span)):
        more = lap_rows(folder, code, other)
        if not more: continue
        if shift is None: before = ends.get(other - 1); shift = -(ends[other] - before) if before is not None and ends.get(other) is not None else None
        if shift is None: continue
        near = lambda at: -3 < at < 0 or span < at < span + 3
        car = car + [{**r, 'date': r['date'] + shift} for r in more[0] if near(r['date'] + shift)]; place = place + [(a + shift, x, y) for a, x, y in more[1] if near(a + shift)]
    # Without them the archive's own reading at the line stands for the edge.
    ends_at = load(folder / code / f'{lap}_tel.json')['tel']
    for i, at in ((0, 0.), (-1, span)):
        if not any(r['date'] <= 0 if i == 0 else r['date'] >= span for r in car) and abs(float(ends_at['time'][i]) - at) < .3:
            car.append({'date': at, 'Speed': float(ends_at['speed'][i]), 'RPM': float(ends_at['rpm'][i]), 'nGear': int(ends_at['gear'][i]), 'Throttle': float(ends_at['throttle'][i]), 'Brake': bool(ends_at['brake'][i]), 'DRS': 12 if ends_at['drs'][i] else 0})
    keep = {round(r['date'], 3): r for r in sorted(car, key=lambda r: r['date'])}; spots = {round(p[0], 3): p for p in sorted(place)}
    try: return w['team'], _lap_samples([keep[k] for k in sorted(keep)], [spots[k] for k in sorted(spots)], 0., span, 0.), None
    except Exception as error: return w['team'], None, str(error)


def speed_paths(q, year, gp):
    """The laps the pages ask for, by the pages' own rule (lib/speed-choice.mjs)."""
    code = "import {speedChoice} from './lib/speed-choice.mjs';let t='';for await (const c of process.stdin)t+=c;const [teams,year,gp]=JSON.parse(t);console.log(JSON.stringify(['team','driver'].flatMap(s=>{const c=speedChoice(teams,year,gp,s);return [[s,'repeat',c.repeat],[s,'single',c.single]]}).filter(x=>x[2])))"
    return json.loads(subprocess.run(['node', '--input-type=module', '-e', code], input=json.dumps([q['teams'], year, gp]), capture_output=True, text=True, check=True, cwd=ROOT).stdout)


def key_of(path):
    u = urlsplit(path); return u.path + '?' + urlencode(sorted((k, v[0]) for k, v in parse_qs(u.query).items()))


def compare(name, made, kept):
    """The largest and the typical difference over the numbers both have."""
    gaps = [abs(made[k] - kept[k]) for k in made if k in kept and made[k] is not None and kept[k] is not None]; lost = sorted(str(k) for k in kept if kept[k] is not None and made.get(k) is None)
    print(f'    {name}: {len(gaps)} compared, typical {sorted(gaps)[len(gaps)//2]:.4f}, largest {max(gaps):.4f}' + (f', not made: {", ".join(lost[:6])}' if lost else '') if gaps else f'    {name}: nothing to compare')


def main():
    ask = argparse.ArgumentParser(); ask.add_argument('archive', type=Path); ask.add_argument('--data', type=Path, required=True); ask.add_argument('--compare', action='store_true'); ask.add_argument('weekends', nargs='+'); a = ask.parse_args()
    retirement_sources.reported_retirements = lambda *_: {}  # the season's file has the same reasons
    index = load(a.data / 'local-captures/index.json'); published = lambda path: (lambda e: packed(a.data / 'local-captures' / e['file']) if e else None)(index['entries'].get(key_of(path)))
    out = ROOT / 'assets/data/past-sessions'; ships = load(out / 'index.json'); store = ROOT / 'scripts/data/past-speeds.json.gz'; speeds = {'backendRevision': re.search(r'BACKEND_REVISION = "(\w+)"', (ROOT / 'lib/cache-revision.mjs').read_text()).group(1), 'entries': packed(store)['entries'] if store.exists() else {}}
    for one in a.weekends:
        year, gp = one.split('|'); year = int(year); base = a.archive / str(year) / gp; print(one)
        q = published('/api/performance?' + urlencode({'year': year, 'gp': gp, 'session': 'Q'})); data, pits = race_input(base / 'Race', year, gp)
        race = analyze(data, 2); race['source'] = 'TracingInsights'; corners = load(base / 'Qualifying/corners.json'); marks = [{'number': str(n), 'letter': '', 'x': x, 'y': y} for n, x, y in zip(corners['CornerNumber'], corners['X'], corners['Y'])]
        r_path, p_path = '/api/performance?' + urlencode({'year': year, 'gp': gp, 'session': 'R'}), '/api/performance/pits?' + urlencode({'year': year, 'gp': gp, 'source': 'dhl-fallback-v2'}) + '&schema=3'
        if a.compare:
            for name, field in (('race pace, %', 'pace'), ('speed trap, km/h', 'race_speed_trap_median'), ('mechanical DNFs', 'mechanical'), ('laps', 'completed_laps')):
                old = published(r_path); compare(name, {t['team']: t.get(field) for t in race['teams']}, {t['team']: t.get(field) for t in old['teams']})
            compare('race pace of drivers, %', *({d['driver']: d['pace'] for t in v['teams'] for d in t.get('race_drivers') or []} for v in (race, old)))
            compare('pit lane, s', *({(v['driver'], v['lap']): v['lane_duration'] for v in p['visits']} for p in (pits, published(p_path))))
        else:
            for path, value in ((r_path, race), (p_path, pits)):
                body = gzip.compress(json.dumps(value, allow_nan=False).encode(), 9, mtime=0); name = hashlib.sha256(body).hexdigest()[:24] + '.json.gz'; (out / name).write_bytes(body); old = ships.get(key_of(path)); ships[key_of(path)] = name
                if old and old != name: (out / old).unlink(missing_ok=True)
                print(f'  {key_of(path)[:60]}: {len(body) / 1024:.0f} KB')
        for subject, kind, path in speed_paths(q, year, gp):
            windows = json.loads(parse_qs(urlsplit(path).query)['windows'][0]); answer = speed_domain_only([lap_samples(base / 'Qualifying', w) for w in windows], windows, marks, year=year, event=gp); cars = answer['speed_domain']['cars']
            print(f'  {subject} {kind}: {len(windows)} laps, {len(cars)} with speeds; left out: {answer["speed_domain"].get("excluded") or answer["speed_domain"].get("error") or "none"}')
            if a.compare:
                old = published(path)
                if not old: print('    not published'); continue
                pick = lambda c, *keys: (lambda v: v if isinstance(v, (int, float)) else None)(__import__('functools').reduce(lambda v, k: v.get(k) if isinstance(v, dict) else None, keys, c))
                for name, keys in (('slow corners, s', ('cornering', 'low', 'time_vs_median_s')), ('medium corners, s', ('cornering', 'medium', 'time_vs_median_s')), ('fast corners, s', ('cornering', 'high', 'time_vs_median_s')), ('braking, %', ('braking', 'gap_pct')), ('straights, middle, s', ('straight_mid', 'gap_to_median_s')), ('straights, top, s', ('straight_top', 'gap_to_median_s')), ('lap time, s', ('field_lap_time_s',))):
                    compare(name, {k: pick(c, *keys) for k, c in cars.items()}, {k: pick(c, *keys) for k, c in old['speed_domain']['cars'].items()})
            else: speeds['entries'][key_of(path)] = answer
    if not a.compare:
        (out / 'index.json').write_text(json.dumps(ships, indent=0, ensure_ascii=False) + '\n', encoding='utf8'); store.parent.mkdir(exist_ok=True); store.write_bytes(gzip.compress(json.dumps(speeds, allow_nan=False).encode(), 9, mtime=0)); print(f'{store.name}: {store.stat().st_size / 1024:.0f} KB')


if __name__ == '__main__': main()
