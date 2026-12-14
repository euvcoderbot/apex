"""Build static testing calendars and day/driver packs from FastF1 testing sessions."""
import argparse
import gzip
import json
import sys
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
OUT = BASE / 'assets/data/testing'
# First local testing date per week. Barcelona 2022 was a private shakedown.
WEEKS = {2018: ['02-26', '03-06'], 2019: ['02-18', '02-26'],
         2020: ['02-19', '02-26'], 2021: ['03-12'], 2022: ['02-23', '03-10'],
         2023: ['02-23'], 2024: ['02-21'], 2025: ['02-26'], 2026: ['02-11', '02-18']}


def calendar():
    result = {}
    for year, weeks in WEEKS.items():
        result[year] = []
        for week, start in enumerate(weeks, 1):
            spain = year <= 2020 or (year == 2022 and week == 1)
            city = 'Barcelona' if spain else 'Sakhir'
            first = date.fromisoformat(f'{year}-{start}')
            dates = {f'Day {i+1}': str(first + timedelta(days=i)) for i in range(4 if year < 2020 else 3)}
            packs = {day: stamp for day, stamp in dates.items() if (OUT / f'{stamp}.json.gz').exists()}
            result[year].append(dict(round=89+week, name=f'Pre-season testing · {city} · Week {week}',
                country='Spain' if spain else 'Bahrain', location=city, date=list(dates.values())[-1],
                testing=True, sessions=list(dates), session_dates=dates, packs=packs))
    # A private window, not an additional FastF1 test number. Keep the two
    # Bahrain weeks' identifiers stable and offer no nonexistent timing feed.
    dates = {f'Day {i+1}': f'2026-01-{26+i}' for i in range(5)}
    result[2026].insert(0, dict(round=92, name='Private shakedown · Barcelona',
        country='Spain', location='Barcelona', date=dates['Day 5'], testing=True,
        private=True, sessions=list(dates), session_dates=dates, packs={}))
    return result


def write(name, data):
    raw = json.dumps(data, allow_nan=False, separators=(',', ':')).encode()
    path = OUT / (name + '.json.gz')
    tmp = path.with_suffix('.tmp')
    tmp.write_bytes(gzip.compress(raw, compresslevel=4, mtime=0))
    tmp.replace(path)


def correct_start(lap, start):
    # A pit exit can be attached to the wrong lap after a break in testing.
    # Only use the recorded crossing where both clocks agree to 1 ms.
    end = lap['lap_end_seconds']
    if lap['time'] and abs(end-start-lap['time']) <= .001:
        lap.update(lap_start_seconds=start, testing_start_source='LapStartDate')
        return start
    return lap['lap_start_seconds']


def build(year, week, day, event, stamp):
    import fastf1
    import server
    import numpy as np
    from telemetry_sources import interpolate_positions
    data = fastf1.get_testing_session(year, week, day, backend='fastf1')
    if str(data.date)[:10] != stamp:
        raise ValueError(f'Unexpected session date {data.date} for {stamp}')
    data.load()
    if data.laps.empty:
        raise ValueError('No timing data')
    label = f'Day {day}'
    with patch.object(server, 'load_fresh_session', return_value=data), \
         patch.object(server, 'get_fallback_circuit_corners', return_value=[]), \
         patch.object(server, 'get_tire_nominations', return_value=[]), \
         patch.object(server, 'openf1', return_value=[]):
        payload = server.session_data(server.Response(), year, event['name'], event['round'], label, True)
    payload.update(event=event['name'], session=label, source='FastF1', testing=True, traces={})
    for driver in payload['drivers']:
        number = str(driver['number'])
        car = data.car_data.get(number)
        if car is None or car.empty:
            continue
        car = car.sort_values('SessionTime')
        pos = data.pos_data.get(number)
        times = car.SessionTime.dt.total_seconds().to_numpy()
        xy = [(None, None)] * len(car)
        if pos is not None and not pos.empty:
            xy = interpolate_positions(times.tolist(), list(zip(pos.SessionTime.dt.total_seconds(), pos.X, pos.Y)))
        channels = car[['Speed','Throttle','Brake','RPM','nGear','DRS']].to_numpy(dtype=float)
        packs = {}
        for lap in driver['laps']:
            a, b = lap['lap_start_seconds'], lap['lap_end_seconds']
            if lap['out_lap'] and a is not None and b is not None and a >= b:
                original = data.laps.pick_drivers(number)
                original = original[original.LapNumber == lap['lap']]
                if len(original)==1:
                    a = correct_start(lap, original.iloc[0].LapStartTime.total_seconds())
            if a is None or b is None or b <= a:
                continue
            i, j = np.searchsorted(times, [a, b], side='left')
            if j-i < 3:
                continue
            rows = []
            for k in range(i,j):
                rows.append([round((times[k]-a)*1000), *[int(v) if np.isfinite(v) else None for v in channels[k]],
                             *[round(float(v), 2) if v is not None and np.isfinite(v) else None for v in xy[k][:2]]])
            packs[lap['lap']] = [round(data.t0_date.timestamp()*1000+a*1000),rows]
        if packs:
            name = f"{stamp}-{driver['code']}"
            write(name,packs)
            payload['traces'][driver['code']] = name
    if not payload['traces']:
        raise ValueError('Missing car channels')
    write(stamp,payload)
    print(stamp,len(payload['drivers']),len(payload['traces']),len(data.laps),flush=True)


def complete_geometry(inventory):
    # Circuit metadata only. Reproject these markers on each selected lap in
    # resolveCornerMarkers. Never transfer a reference lap distance or time.
    for weeks in inventory.values():
        for event in weeks:
            sessions = {stamp: json.loads(gzip.decompress((OUT / f'{stamp}.json.gz').read_bytes()))
                        for stamp in event['packs'].values()}
            for stamp, data in sessions.items():
                if data.get('corners') or not data.get('circuit_key'):
                    continue
                for source, other in sessions.items():
                    if other.get('circuit_key') != data['circuit_key'] or not other.get('corners'):
                        continue
                    data['corners'] = [dict(c, distance=None, fraction=None) for c in other['corners']]
                    data['circuit_rotation'] = other.get('circuit_rotation',0)
                    data['geometry_source_date'] = source
                    write(stamp,data)
                    break


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--years', nargs='*', type=int, default=[])
    parser.add_argument('--refresh', action='store_true')
    parser.add_argument('--dates', nargs='+', help='Only rebuild these ISO dates')
    parser.add_argument('--require-coverage', action='store_true',
                        help='Fail if any public FastF1 test day since Bahrain 2022 lacks a pack')
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    for year in args.years:
        for week, event in enumerate([e for e in calendar()[year] if not e.get('private')],1):
            for day, stamp in enumerate(event['session_dates'].values(),1):
                if args.dates and stamp not in args.dates:
                    continue
                if not args.refresh and (OUT / f'{stamp}.json.gz').exists():
                    continue
                try:
                    build(year,week,day,event,stamp)
                except Exception as exc:
                    print(stamp,repr(exc),flush=True)
    inventory = calendar()
    missing = [stamp for events in inventory.values() for event in events
               for day,stamp in event['session_dates'].items()
               if not event.get('private') and stamp >= '2022-03-10' and day not in event['packs']]
    if args.require_coverage and missing:
        sys.exit('Missing testing days: ' + ', '.join(missing))
    complete_geometry(inventory)
    (OUT/'index.json').write_text(json.dumps(inventory,indent=2)+'\n',encoding='utf8')
