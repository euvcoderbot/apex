"""Local practice bypasses the unavailable archive without changing native maths."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi import HTTPException, Response
import local_api
import live_timing
import server
import pandas as pd


class ReplayCatalogueTests(unittest.TestCase):
    def test_folder_requires_a_cached_timing_stream(self):
        from requests import Request
        from requests_cache import CachedSession
        from requests_cache.models import CachedResponse

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            gp = '2026/2026-12-06_Abu_Dhabi_Grand_Prix/'
            qualifying = gp + '2026-12-05_Qualifying/'
            (root / qualifying).mkdir(parents=True)
            (root / (gp + '2026-12-06_Race/')).mkdir(parents=True)
            with CachedSession(str(root / 'fastf1_http_cache'), backend='sqlite') as session:
                url = 'https://livetiming.formula1.com/static/' + qualifying + 'TimingData.jsonStream'
                key = session.cache.create_key(Request('GET', url).prepare())
                session.cache.responses[key] = CachedResponse(url=url, status_code=200)
                session.cache.close()
            try:
                with patch.object(local_api, 'REPLAY_CACHE', root):
                    self.assertEqual([row['session'] for row in local_api.replay_sessions(0)], ['Qualifying'])
            finally:
                local_api.replay_sessions.cache_clear()

    def test_same_day_race_outranks_qualifying_when_it_has_a_source(self):
        qualifying = {'path': '/qualifying', 'date': '2026-12-06', 'session': 'Qualifying'}
        race = {'path': '/race', 'date': '2026-12-06', 'session': 'Race', 'archive': True}
        with patch.object(local_api, 'recorded_replays', return_value=[qualifying]), \
             patch.object(local_api, 'replay_sessions', return_value=[]), \
             patch.object(local_api, 'archive_replays', return_value=([race], 'ready')):
            rows, state = local_api.all_replays(True)
        self.assertEqual(state, 'ready')
        self.assertEqual([row['path'] for row in rows], ['/race', '/qualifying'])

    def test_duplicate_replay_keeps_fallbacks_in_priority_order(self):
        race = {'path': '/race', 'date': '2026-12-06', 'session': 'Race'}
        recording = Path('live-race.txt')
        with patch.object(local_api, 'recorded_replays', return_value=[{**race, 'recording': recording}]), \
             patch.object(local_api, 'replay_sessions', return_value=[race]), \
             patch.object(local_api, 'archive_replays', return_value=([{**race, 'archive': True}], 'ready')):
            rows, _ = local_api.all_replays(True)
        self.assertEqual(len(rows), 1)
        self.assertFalse(rows[0].get('archive', False))
        self.assertEqual(rows[0]['fallbacks'], ((True, None), (False, recording)))

    def test_archive_offers_every_season_and_survives_one_that_fails(self):
        import threading, time
        asked = []

        def index(year):
            asked.append(year)
            if year == 2021:
                raise RuntimeError('no answer')
            return [{'path': f'/{year}', 'year': year, 'date': f'{year}-03-01', 'session': 'Race', 'archive': True}]

        fresh = {'at': 0.0, 'sessions': [], 'state': 'idle'}
        with patch.object(local_api, '_ARCHIVE_INDEX', fresh), patch.object(local_api, '_ARCHIVE_PAST', {}), \
             patch.object(live_timing, 'archive_sessions', side_effect=index):
            self.assertEqual(local_api.archive_replays(True)[1], 'loading')
            for thread in threading.enumerate():
                if thread.name == 'live-replay-index':
                    thread.join(5)
            sessions, state = local_api.archive_replays(True)
        this_year = datetime.now(timezone.utc).year
        self.assertEqual(state, 'unavailable')   # one season is still missing, so it is asked for again
        self.assertEqual({s['year'] for s in sessions}, set(range(2018, this_year + 1)) - {2021})
        self.assertEqual(asked[0], this_year)

    def test_status_without_replays_skips_the_catalogue_scan(self):
        with patch.object(local_api, 'all_replays', side_effect=AssertionError('catalogue scanned')):
            status = local_api.live_status(replays=False)
        self.assertNotIn('replays', status)
        self.assertIn('source', status)


class LocalPracticeTests(unittest.TestCase):
    def setUp(self):
        self.identity = {'session_name': 'Practice 2', 'year': 2026, 'session_key': 11390,
                         'date_start': (datetime.now(timezone.utc)-timedelta(hours=2)).isoformat(),
                         'location': 'Austin', 'circuit_key': 9}
        self.drivers = [{'code': 'VER', 'laps': [{'lap': 2, 'time': 95.8}], 'lap_data_complete': True}]

    def test_practice_calls_shared_timing_parser_without_archive_or_export(self):
        with patch.object(server, 'openf1_session', return_value=self.identity), \
             patch.object(server, 'event_calendar', return_value=[{'name': 'United States Grand Prix', 'round': 18}]), \
             patch.object(server, 'fetch_openf1_session_drivers', return_value=self.drivers) as parse, \
             patch.object(server, 'get_tire_nominations', return_value=[]), \
             patch.object(server, 'session_data', side_effect=AssertionError('archive')):
            response = Response()
            data = local_api.session_data(response, 2026, 'United States Grand Prix', 18, 'FP2', False)
        self.assertEqual(data['session'], 'Practice 2')
        self.assertEqual(data['drivers'], self.drivers)
        self.assertEqual(data['openf1_session_key'], 11390)
        self.assertEqual(response.headers['cache-control'], 'max-age=120')
        self.assertEqual(parse.call_args.args[:3], (2026, 'United States Grand Prix', 'Practice 2'))

    def test_fresh_bypasses_summary_lru_and_partial_data_stays_flagged(self):
        def parsed(*args):
            return [{'code': 'VER', 'laps': [{'lap': 2}], 'lap_data_complete': False}]
        with patch.object(server, 'openf1_session', return_value=self.identity), \
             patch.object(server.fetch_openf1_session_drivers, '__wrapped__', parsed), \
             patch.object(server, 'get_tire_nominations', return_value=[]):
            data = local_api.practice_data(2026, 'United States Grand Prix', None, 'Practice 2', True)
        self.assertFalse(data['lap_data_complete'])

    def test_wrong_round_is_rejected_before_timing_is_loaded(self):
        with patch.object(server, 'openf1_session', return_value=self.identity), \
             patch.object(server, 'event_calendar', return_value=[{'name': 'Other Grand Prix', 'round': 18}]), \
             patch.object(server, 'fetch_openf1_session_drivers', side_effect=AssertionError('wrong event')):
            with self.assertRaises(HTTPException) as error:
                local_api.practice_data(2026, 'United States Grand Prix', 18, 'Practice 2')
        self.assertEqual(error.exception.status_code, 422)

    def test_future_and_cancelled_sessions_are_not_synthesized(self):
        for change in [{'is_cancelled': True}, {'date_start': (datetime.now(timezone.utc)+timedelta(days=1)).isoformat()}]:
            with patch.object(server, 'openf1_session', return_value={**self.identity, **change}):
                with self.assertRaises(HTTPException) as error:
                    local_api.practice_data(2026, 'United States Grand Prix', None, 'Practice 2')
                self.assertEqual(error.exception.status_code, 422)

    def test_empty_source_is_retryable_not_a_cached_success(self):
        with patch.object(server, 'openf1_session', return_value=self.identity), \
             patch.object(server, 'fetch_openf1_session_drivers', return_value=[]):
            with self.assertRaises(HTTPException) as error:
                local_api.practice_data(2026, 'United States Grand Prix', None, 'Practice 2')
        self.assertEqual(error.exception.status_code, 503)

    def test_nonpractice_and_historical_practice_keep_shared_routes(self):
        with patch.object(server, 'session_data', return_value={'shared': True}) as shared:
            for year, session in [(2026, 'Qualifying'), (2020, 'Practice 1')]:
                self.assertEqual(local_api.session_data(Response(), year, 'British Grand Prix', 10, session, False), {'shared': True})
            self.assertEqual(shared.call_count, 2)
        self.assertIs(local_api.app.routes[-1].app, server.app)


class LiveLapFallbackTests(unittest.TestCase):
    def setUp(self):
        self.state = live_timing.LiveState()
        self.state.topics.update(
            SessionInfo={'Meeting': {'Name': 'Las Vegas Grand Prix'}, 'StartDate': '2026-11-20', 'Name': 'Practice 3'},
            DriverList={'3': {'Tla': 'VER'}},
            TimingData={'Lines': {'3': {'BestLapTime': {'Value': '1:35.675'}}}},
        )
        self.state.laps['3'][11] = {'lap': 11, 'seconds': 97.893, 'time': '1:37.893', 'pit': False}

    def test_archive_finds_exact_official_lap_when_local_history_has_only_a_slower_one(self):
        rows = pd.DataFrame([
            {'LapNumber': 6, 'LapTime': pd.Timedelta(seconds=95.675), 'Deleted': True},
            {'LapNumber': 7, 'LapTime': pd.Timedelta(seconds=95.675), 'Deleted': False},
            {'LapNumber': 11, 'LapTime': pd.Timedelta(seconds=97.893), 'Deleted': False},
        ])
        data = SimpleNamespace(laps=SimpleNamespace(pick_drivers=lambda code: rows))
        samples = [{'Distance': i * 50, 'ElapsedSeconds': i, 'Speed': 250} for i in range(25)]
        with patch.object(local_api.LIVE, 'state', self.state), \
             patch.object(self.state, 'lap_trace', return_value={'lap': 11, 'time': '1:37.893'}), \
             patch.object(server, 'load_session', return_value=data), \
             patch.object(server, 'telemetry', return_value={'samples': samples, 'source': 'FastF1'}) as telemetry:
            result = local_api.live_lap('3', 'fastest')
        self.assertEqual((result['lap'], result['time'], result['source']), (7, '1:35.675', 'FastF1'))
        self.assertEqual(telemetry.call_args.kwargs['lap'], 7)

    def test_missing_official_archive_lap_stays_retryable(self):
        with patch.object(local_api.LIVE, 'state', self.state), \
             patch.object(server, 'load_session', side_effect=ValueError('Archive not ready')), \
             patch.object(server, 'telemetry', side_effect=AssertionError('Do not substitute a slower lap')):
            with self.assertRaisesRegex(HTTPException, 'Telemetry for this lap is not available yet') as error:
                local_api.live_lap('3', 'fastest')
        self.assertEqual(error.exception.status_code, 404)


if __name__ == '__main__':
    unittest.main()
