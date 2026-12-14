"""Calendar and post-publication checks for the Windows archive job."""
import json
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

TEST_DAYS = {f'Day {n}' for n in range(1, 5)}
ROOT = Path(__file__).resolve().parent


def calendar_for(year, provider):
    path = ROOT / f'assets/data/preseason/{year}.json'
    if not path.exists():
        return provider(year)
    data = json.loads(path.read_text(encoding='utf8'))
    if data['year'] != year:
        raise ValueError('Schedule year mismatch')
    def event(row, number):
        dates = {s['name']: s['start'] for s in row['sessions']}
        return dict(round=number, name=row['name'], location=row['locality'], country=row['country'],
                    date=row.get('date', row['sessions'][-1]['start'][:10]), sessions=list(dates), session_dates=dates)
    try:
        races = list(provider(year))
    except (ValueError, RuntimeError, OSError):
        races = []
    if not races:
        races = [event(row, row['round']) for row in data['rounds']]
    return [*races, *(dict(event(t, 90+i), testing=True,
                    testing_keys={s['name']: s['key'] for s in t['sessions'] if s.get('key')}) for i,t in enumerate(data['testing']) if not any(r['name']==t['name'] for r in races))]


def read_index(folder):
    url = f'https://f1apexdata.eufrandota14.chatgpt.site/apex/assets/data/{folder}/index.json'
    request = Request(url, headers={'User-Agent':'ApexArchive/1.0', 'Cache-Control':'no-cache'})
    with urlopen(request, timeout=30) as response:
        return json.load(response)['entries']


def publication_gaps(sessions, now, read=read_index):
    due = [s for s in sessions if s.get('year') == now.year and not s.get('is_cancelled')
           and s.get('date_end') and datetime.fromisoformat(s['date_end']) < now - timedelta(hours=6)]
    if not due:
        return []
    captures = read('local-captures')
    telemetry = {tuple(k.split(':')[:3]) for k in read('local-telemetry')}
    routes = set()
    for key in captures:
        url = urlsplit(key)
        q = parse_qs(url.query)
        if q.get('year') == [str(now.year)]:
            routes.add((url.path,q.get('gp',[''])[0],q.get('session',[''])[0]))
    issues = []
    for s in due:
        gp, name = s.get('apex_event'), s['session_name']
        if not gp:
            issues.append(dict(stage='identity',session_key=s['session_key'],error='Unmatched source session'))
            continue
        checks = [('/api/session',name)]
        if name in ('Qualifying','Race'):
            checks.append(('/api/performance','Q' if name=='Qualifying' else 'R'))
        if name == 'Qualifying':
            checks.extend([('/api/qualifying-corners',''),('/api/performance/trace-batch','')])
        if name == 'Race':
            checks.append(('/api/performance/pits',''))
        missing = [route for route,code in checks if (route,gp,code) not in routes]
        if (str(now.year),gp,name) not in telemetry:
            missing.append('telemetry')
        if missing:
            issues.append(dict(stage='coverage',session_key=s['session_key'],event=gp,session=name,missing=missing))
    return issues
