"""A season that has not begun, as it will look after its first rounds: results and laps of an earlier season under the new season's calendar.

Usage: python scripts/rehearse-season.py COPY --data DATA --rounds N [--friday] [--year 2027] [--like 2026]
COPY is a throwaway copy of this checkout, never the checkout itself: its assets/data gets the made-up season. DATA is the shared data folder.
--friday adds the sprint qualifying and sprint of the round after, before its race. Then, in COPY: node scripts/after-race.mjs YEAR, npm run sync:apex.
Every round takes an earlier one of its own kind (sprint weekend or not), the race of the same name where there is one. Nothing here is a forecast.
"""
import argparse
import copy
import gzip
import hashlib
import json
from pathlib import Path
import sys
from urllib.parse import parse_qsl, urlencode

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import season_data  # noqa: E402


def donors(new, old):
    """{round of the new season: round of the old one}, each used once."""
    free, given = {r['round']: r for r in old}, {}
    kind = lambda r: any(s['name'] == 'Sprint' for s in r['sessions'])  # noqa: E731
    for same in (True, False):
        for r in new:
            if r['round'] in given:
                continue
            own = next((o for o in free.values() if kind(o) == kind(r) and (not same or o['name'] == r['name'])), None)
            if own:
                given[r['round']] = free.pop(own['round'])
    return given


def rename(key, year, old, new):
    """A published request of the old round as the new round asks for it, or None."""
    if '?' not in key:
        season, gp, rest = (key.split(':', 2) + ['', ''])[:3]
        return f"{year}:{new['name']}:{rest}" if gp == old['name'] else None
    path, query = key.split('?', 1)
    q = dict(parse_qsl(query, keep_blank_values=True))
    if q.get('gp') != old['name']:
        return None
    q.update(gp=new['name'], year=str(year))
    if 'round' in q:
        q['round'] = str(new['round'])
    if path.endswith('/pits') and q.get('source') == 'dhl-fallback-v2' and year >= 2027:
        q['source'] = 'openf1'
    return path + '?' + urlencode(sorted(q.items()))


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument('copy', type=Path)
    ask.add_argument('--data', type=Path, required=True)
    ask.add_argument('--rounds', type=int, required=True)
    ask.add_argument('--friday', action='store_true')
    ask.add_argument('--year', type=int, default=2027)
    ask.add_argument('--like', type=int, default=2026)
    a = ask.parse_args()
    out = a.copy.resolve() / 'assets/data'
    if a.copy.resolve() == ROOT:
        sys.exit('Give a copy of this checkout, not the checkout itself.')
    read = lambda f: json.loads(gzip.decompress(f.read_bytes()) if f.suffix == '.gz' else f.read_text(encoding='utf8'))  # noqa: E731
    seasons = read(a.data / 'season/index.json')
    like = read(a.data / 'season' / seasons['entries'][f'/api/season?year={a.like}']['file'])
    plan = read(ROOT / 'assets/data/preseason' / f'{a.year}.json')
    given = donors(plan['rounds'], like['rounds'])
    ran = {n: given[n] for n in range(1, a.rounds + 1)}
    begun = a.rounds + 1 if a.friday else None
    team = {k: d['team'] for k, d in plan['drivers'].items()}
    drivers, teams, rounds = {}, dict(like['teams']), []
    for r in plan['rounds']:
        n, own = r['round'], copy.deepcopy(given.get(r['round']))
        row = {'sprint_weekend': any(s['name'] == 'Sprint' for s in r['sessions']), **r, 'race': [], 'sprint': [], 'qualifying': []}
        if own and (n in ran or n == begun):
            row['sprint'] = own['sprint']
            if n in ran:
                row['race'], row['qualifying'] = own['race'], own['qualifying']
        for x in [*row['race'], *row['sprint'], *row['qualifying']]:
            if x.get('team'):
                drivers[x['driver']] = {**like['drivers'][x['driver']], 'team': x['team']}
        row['status'] = 'done' if n in ran else 'next' if n == a.rounds + 1 else 'upcoming'
        rounds.append(row)
    for k, d in plan['drivers'].items():
        if drivers and k not in drivers:
            drivers[k] = {**d, 'team': team[k]}
    links = 0
    for folder in ('season', 'local-captures', 'prerendered', 'telemetry', 'local-telemetry'):
        source, target = a.data / folder, out / folder
        if not (source / 'index.json').exists():
            continue
        target.mkdir(parents=True, exist_ok=True)
        for f in source.iterdir():
            if f.name != 'index.json' and f.exists() and not (target / f.name).exists():
                (target / f.name).symlink_to(f.resolve())
                links += 1
        index = read(source / 'index.json')
        more = {}
        for n, old in [*ran.items(), *([(begun, given[begun])] if begun else [])]:
            for key, value in index['entries'].items():
                if f'{a.like}' not in key or (n == begun and 'Sprint' not in key and 'session=S&' not in key):
                    continue
                new = rename(key, a.year, old, rounds[n - 1])
                if new:
                    more[new] = value
        if folder == 'season' and (ran or begun):
            def put(key, value):
                body = gzip.compress(json.dumps(value).encode(), 9, mtime=0)
                name = hashlib.sha256(body).hexdigest()[:24] + '.json.gz'
                (target / name).write_bytes(body)
                more[key] = {'file': name, 'saved_at': rounds[max(0, a.rounds - 1)]['date'] + 'T20:00:00Z', 'settled': False}
            put(f'/api/season?year={a.year}', season_data.season_summary({'year': a.year, 'rounds': rounds, 'drivers': drivers, 'teams': teams}))
            back = {old['round']: n for n, old in ran.items()}
            had = read(source / index['entries'][f'/api/season/upgrades?year={a.like}']['file'])
            put(f'/api/season/upgrades?year={a.year}', {**had, 'year': a.year, 'items': [{**x, 'round': back[x['round']]} for x in had['items'] if x.get('round') in back]})
        index['entries'].update(more)
        (target / 'index.json').write_text(json.dumps(index), encoding='utf8')
        print(folder, len(more), 'requests')
    names = {n: o['name'] for n, o in [*ran.items(), *([(begun, given[begun])] if begun else [])]}
    print(f'{a.year} after {a.rounds} races, {links} files linked:', {rounds[n - 1]['name']: o for n, o in names.items()})


if __name__ == '__main__':
    main()
