"""Verify testing identities and every published pack without network access."""
from pathlib import Path
from collections import Counter
import gzip
import json

ROOT = Path(__file__).resolve().parents[1] / 'assets/data/testing'


def read(stem):
    with gzip.open(ROOT / (stem+'.json.gz')) as f:
        return json.load(f)


def check():
    calendar = json.loads((ROOT/'index.json').read_text(encoding='utf8'))
    assert set(calendar) == set(map(str,range(2018,2027)))
    dates = set()
    for year, weeks in calendar.items():
        totals = Counter()
        for index, event in enumerate(weeks):
            assert event['round'] == (92 if event.get('private') else index+90-int(year=='2026')) and event['testing']
            assert list(event['session_dates']) == event['sessions']
            for day, stamp in event['session_dates'].items():
                assert stamp.startswith(year+'-') and stamp not in dates
                dates.add(stamp)
                totals['days'] += 1
                if day not in event['packs']:
                    assert event.get('private') or stamp < '2022-03-10', stamp
                    continue
                assert stamp == event['packs'][day]
                data = read(stamp)
                assert data['date'].startswith(stamp) and data['event']==event['name'] and data['session']==day
                assert data['drivers'] and data['traces'] and data['circuit_key']==63, stamp
                totals['recorded'] += 1
                for driver in data['drivers']:
                    code = driver['code']
                    laps = {str(l['lap']):l for l in driver['laps']}
                    assert len(laps)==len(driver['laps']), (stamp,code)
                    totals['laps'] += len(laps)
                    totals['weather'] += sum(bool(l.get('conditions')) for l in laps.values())
                    if code not in data['traces']:
                        assert not any(l['time'] for l in laps.values()), (stamp,code)
                        continue
                    assert data['traces'][code]==stamp+'-'+code
                    pack = read(data['traces'][code])
                    assert pack.keys() <= laps.keys()
                    totals['traces'] += len(pack)
                    for lap, (start, rows) in pack.items():
                        assert start>0 and len(rows)>=3
                        assert all(len(row)==9 for row in rows)
                        assert all(a[0]<=b[0] for a,b in zip(rows,rows[1:]))
                        totals['with_xy'] += int(any(row[7] is not None and row[8] is not None for row in rows))
                    totals['timed_without_trace'] += sum(bool(l['time']) and k not in pack for k,l in laps.items())
        print(year,dict(totals),flush=True)


if __name__ == '__main__':
    check()
