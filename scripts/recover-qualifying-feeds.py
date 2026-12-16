"""Recover qualifying inputs only when OpenF1 explicitly reports no pit rows."""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server
from openf1_performance import adapt_performance


def prepare(year, gp):
    session = server.openf1_session(year, gp, 'Q')
    if not session or session.get('session_name') != 'Qualifying' or session.get('year') != year:
        raise ValueError('Missing exact qualifying identity')
    key = session['session_key']
    feeds = {}
    for endpoint in ('drivers', 'laps', 'stints', 'session_result', 'weather', 'race_control', 'pit'):
        try:
            feeds[endpoint] = server.openf1_performance_feed(endpoint, key)
        except HTTPError as error:
            if endpoint != 'pit' or error.code != 404 or json.loads(error.read()).get('detail') != 'No results found.':
                raise
            if not any(row.get('is_pit_out_lap') for row in feeds['laps']):
                raise ValueError('No pit exit evidence')
            # pit_entry_laps derives in-laps from the following pit exit.
            # Leave missing pit visits absent, and never use this for races.
            feeds['pit'] = []
            print(f'{gp} qualifying: no pit feed, using recorded lap exits only.')
    # OpenF1 can put retirement status in the numeric ranking field.
    # Retain that status separately so session_payload can sort the field.
    for row in feeds['session_result']:
        position = row.get('position')
        if isinstance(position, str):
            if position.isdecimal():
                row['position'] = int(position)
            elif position in {'RT', 'DNF', 'DNS', 'DSQ', 'NC'}:
                row['position_status'] = position
                row['position'] = None
            else:
                raise ValueError(f'Unknown position {position!r}')
    bundle = dict(session=session, feeds=feeds, captured_at=datetime.now(timezone.utc).isoformat())
    from openf1_performance import session_payload
    adapt_performance(year, gp, 'Q', bundle)
    session_payload(year, gp, 'Q', bundle)
    server.write_prepared_cache('openf1-performance-v1', year, bundle, gp, 'Q')


if __name__ == '__main__':
    prepare(int(sys.argv[1]), sys.argv[2])
