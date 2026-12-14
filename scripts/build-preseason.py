"""Refresh schedule-only data. Never synthesise classifications or telemetry."""
import argparse
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def build(year, meetings, sessions, grid):
    rounds, tests = [], []
    for meeting in sorted(meetings, key=lambda m: m['date_start']):
        if meeting['year'] != year or meeting.get('is_cancelled'):
            continue
        rows = sorted((x for x in sessions if x['meeting_key'] == meeting['meeting_key']
                       and x['year'] == year and not x.get('is_cancelled')), key=lambda s: s['date_start'])
        if not rows:
            continue
        times = [{'name': x['session_name'], 'start': x['date_start'], 'end': x['date_end'],
                  'key': x['session_key']} for x in rows]
        for item in times:
            if not item['end'] or datetime.fromisoformat(item['start']) >= datetime.fromisoformat(item['end']):
                item['end'] = None  # Mexico FP2 has a start but no reliable end yet.
        race = next((s for s in times if s['name'] == 'Race'), None)
        info = dict(name=meeting['meeting_name'], locality=meeting['location'], country=meeting['country_name'],
                    circuit=meeting['circuit_short_name'], sessions=times,
                    circuit_id=grid.get('circuits', {}).get(str(meeting['circuit_key']), 'openf1-'+str(meeting['circuit_key'])))
        if not race:
            if 'testing' in info['name'].lower():
                tests.append(info)
            continue
        sign = -1 if meeting['gmt_offset'].startswith('-') else 1
        hh, mm, _ = map(int, meeting['gmt_offset'].lstrip('+-').split(':'))
        local = datetime.fromisoformat(race['start']).astimezone(timezone(sign*timedelta(hours=hh, minutes=mm)))
        rounds.append(dict(info, round=len(rounds)+1, start=race['start'], date=local.date().isoformat(),
                           sprint_weekend=any(t['name']=='Sprint' for t in times), race=[], qualifying=[], sprint=[]))
    if not rounds or len({r['name'] for r in rounds}) != len(rounds):
        raise ValueError('No unique championship schedule')
    return dict(year=year, rounds=rounds, testing=tests, drivers=grid.get('drivers', {}), teams=grid.get('teams', {}),
                roster_source=grid.get('source'), source='OpenF1', preseason=True, completed=0, total_rounds=len(rounds),
                standings={'drivers':[], 'teams':[]}, winners={}, cards=[], driver_stats={}, teammates=[], pit_stops=[])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('year', type=int)
    parser.add_argument('--input', type=Path)
    args = parser.parse_args()
    def get(kind):
        if args.input:
            return json.loads((args.input / f'{kind}{args.year%100}.json').read_text())
        with urlopen(f'https://api.openf1.org/v1/{kind}?year={args.year}', timeout=30) as response:
            return json.load(response)
    grid = ROOT / f'data/grid-{args.year}.json'
    data = build(args.year, get('meetings'), get('sessions'), json.loads(grid.read_text(encoding='utf8')) if grid.exists() else {})
    target = ROOT / f'assets/data/preseason/{args.year}.json'
    target.parent.mkdir(exist_ok=True)
    temp = target.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'))+'\n', encoding='utf8')
    temp.replace(target)
    print(len(data['rounds']), 'rounds', len(data['testing']), 'tests')
