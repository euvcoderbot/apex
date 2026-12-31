"""Live timing engine (live_timing.py): feed decoding, merging, the timing snapshot, completed laps and replay. No network."""
from pathlib import Path
import base64
import json
import time
import math
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import live_timing as lt
from f1tv_login import SavedLogin

T0 = 1_780_000_000.0   # an arbitrary UTC second


def z(payload):
    raw = zlib.compressobj(9, zlib.DEFLATED, -zlib.MAX_WBITS)
    return base64.b64encode(raw.compress(json.dumps(payload).encode()) + raw.flush()).decode()


def iso(seconds):
    from datetime import datetime, timezone
    return datetime.fromtimestamp(seconds, timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f') + '0Z'   # F1 sends 7 digits


def speed_at(t, period=60.0):
    """A repeating 'lap': slow corner at the start of each period, fast straight halfway."""
    return 150 + 150 * math.sin(math.pi * ((t % period) / period))


class ReplayCatalogueTiming(unittest.TestCase):
    def test_sparse_sector_packets_keep_their_index_and_best_available_time(self):
        state = lt.LiveState()
        state.apply('TimingData', {'Lines': {'1': {'Sectors': {'2': {'PreviousValue': '31.200'}}}}})
        self.assertEqual([row['previous_time'] for row in state.snapshot()['drivers'][0]['sectors']],
                         [None, None, '31.200'])
        state.apply('TimingData', {'Lines': {'1': {'Sectors': {'0': {'Value': '30.200'}, '2': {'Value': '32.000'}}}}})
        state.apply('TimingStats', {'Lines': {'1': {'BestSectors': {'1': {'Value': '35.100'}}}}})
        self.assertEqual(state.snapshot()['drivers'][0]['best_sectors'], ['30.200', '35.100', '31.200'])

    def test_saved_recording_replays_timing_at_original_intervals(self):
        path = '2026/event/session/'
        with tempfile.TemporaryDirectory() as folder:
            record = Path(folder) / 'live-test.txt'
            messages = [
                ('DriverList', {'1': {'Tla': 'NOR'}}, iso(T0)),
                ('SessionInfo', {'Path': path}, iso(T0)),
                ('TimingData', {'Lines': {'1': {'Position': '1'}}}, iso(T0 + 3)),
                ('TimingData', {'Lines': {'1': {'Position': '2'}}}, iso(T0 + 5)),
                ('SessionInfo', {'Path': 'another/session/'}, iso(T0 + 8)),
                ('TimingData', {'Lines': {'1': {'Position': '4'}}}, iso(T0 + 10)),
            ]
            record.write_text(''.join(repr(row) + '\n' for row in messages), encoding='utf-8')
            state = lt.LiveState()
            replay = lt.ReplaySource(state, '/static/' + path, speed=1000, recording=record)
            replay.run()
            self.assertEqual(replay.detail['duration'], 5)
            self.assertEqual(state.snapshot()['drivers'][0]['position'], 2)

    def test_recordings_written_in_the_windows_encoding_keep_accented_names(self):
        # FastF1 writes recordings in the system encoding: cp1252 on Windows, where "São Paulo" is not valid UTF-8.
        path = '2026/2026-11-08_São_Paulo_Grand_Prix/2026-11-07_Qualifying/'
        with tempfile.TemporaryDirectory() as folder:
            record = Path(folder) / 'live-test.txt'
            rows = [('SessionInfo', {'Path': path, 'Name': 'Qualifying', 'Meeting': {'Name': 'São Paulo Grand Prix'}}, iso(T0)),
                    ('TimingData', {'Lines': {'1': {'Position': '1'}}}, iso(T0 + 1))]
            record.write_bytes(''.join(repr(row) + '\n' for row in rows).encode('cp1252'))
            messages = list(lt.recording_messages(record))
            self.assertEqual(messages[0][2]['Meeting']['Name'], 'São Paulo Grand Prix')
            self.assertEqual(messages[0][2]['Path'], path)
            state = lt.LiveState()
            lt.ReplaySource(state, '/static/' + path, speed=1000, recording=record).run()
            self.assertEqual(state.snapshot()['session']['meeting'], 'São Paulo Grand Prix')


class Decoding(unittest.TestCase):
    def test_compressed_payload_round_trips(self):
        self.assertEqual(lt.decode_z(z({'a': [1, 2]})), {'a': [1, 2]})

    def test_merge_updates_nested_dicts_and_indexed_lists(self):
        target = {'Lines': {'1': {'Sectors': [{'Value': '30.1'}, {'Value': ''}], 'Position': '2'}}}
        lt.merge(target, {'Lines': {'1': {'Sectors': {'1': {'Value': '31.2'}}, 'Position': '1'}}})
        self.assertEqual(target['Lines']['1']['Sectors'][1]['Value'], '31.2')
        self.assertEqual(target['Lines']['1']['Position'], '1')

    def test_lap_times_parse(self):
        self.assertEqual(lt.lap_seconds('1:25.418'), 85.418)
        self.assertEqual(lt.lap_seconds('58.301'), 58.301)
        self.assertIsNone(lt.lap_seconds(''))
        self.assertIsNone(lt.lap_seconds(None))

    def test_seven_digit_utc_and_numbers(self):
        self.assertAlmostEqual(lt._utc_seconds(iso(T0 + .25)), T0 + .25, places=3)
        self.assertEqual(lt._utc_seconds(12.5), 12.5)


class Snapshot(unittest.TestCase):
    def test_timing_tower_from_driver_list_timing_and_stints(self):
        state = lt.LiveState()
        state.apply('DriverList', {'1': {'Tla': 'NOR', 'TeamName': 'McLaren', 'TeamColour': 'F47600', 'Line': 1},
                                   '81': {'Tla': 'PIA', 'TeamName': 'McLaren', 'TeamColour': 'F47600', 'Line': 2}})
        state.apply('TimingData', {'Lines': {'1': {'Position': '1', 'NumberOfLaps': 3, 'LastLapTime': {'Value': '1:20.000', 'OverallFastest': True}},
                                             '81': {'Position': '2', 'GapToLeader': '+1.2', 'IntervalToPositionAhead': {'Value': '+1.2'}}}})
        state.apply('TimingAppData', {'Lines': {'1': {'Stints': [{'Compound': 'SOFT', 'New': 'true', 'TotalLaps': 3}]}}})
        state.apply('TrackStatus', {'Status': '4', 'Message': 'SCDeployed'})
        snap = state.snapshot()
        self.assertEqual([d['code'] for d in snap['drivers']], ['NOR', 'PIA'])
        self.assertTrue(snap['drivers'][0]['last']['overall'])
        self.assertEqual(snap['drivers'][0]['stint'], {'compound': 'SOFT', 'new': True, 'laps': 3})
        self.assertEqual(snap['drivers'][1]['interval'], '+1.2')
        self.assertEqual(snap['track_status']['label'], 'Safety car')
        self.assertEqual(snap['drivers'][0]['color'], '#F47600')

    def test_recent_places_go_out_with_their_own_times(self):
        state = lt.LiveState()
        state.apply('Position', {'Position': [{'Timestamp': iso(T0 + i * .25), 'Entries': {'1': {'Status': 'OnTrack', 'X': 100 + i * 10, 'Y': 5}}} for i in range(40)]})
        snap = state.snapshot()
        place = snap['positions']['1']
        self.assertEqual(place['x'], 490)
        self.assertEqual(place['trail'][-1], [0.0, 490.0, 5.0])
        self.assertEqual([f[1] for f in place['trail']], sorted(f[1] for f in place['trail']))
        self.assertLessEqual(place['trail'][0][0], lt.TRAIL_SECONDS + .01)
        self.assertGreater(len(place['trail']), 14)

    def test_pedal_values_read_as_fastf1_does(self):
        state = lt.LiveState()
        state.apply('CarData.z', z({'Entries': [{'Utc': iso(T0), 'Cars': {'1': {'Channels': {'0': 9000, '2': 120, '3': 3, '4': 104, '5': 104}}}},
                                                {'Utc': iso(T0 + .3), 'Cars': {'1': {'Channels': {'0': 9000, '2': 130, '3': 3, '4': 40, '5': 1}}}}]}))
        samples = state.telemetry_for(['1'], 300)['1']
        self.assertIsNone(samples[0]['throttle']); self.assertIsNone(samples[0]['brake'])
        self.assertEqual((samples[1]['throttle'], samples[1]['brake']), (40, 100))

    def test_samples_take_the_message_clock(self):
        state = lt.LiveState()
        late = T0 + 7   # the cars' own clock is 7 s behind the message
        state.apply('CarData.z', z({'Entries': [{'Utc': iso(T0), 'Cars': {'1': {'Channels': {'2': 100}}}},
                                                {'Utc': iso(T0 + .5), 'Cars': {'1': {'Channels': {'2': 101}}}}]}), late + .5)
        times = [s['t'] for s in state.telemetry['1']]
        self.assertAlmostEqual(times[-1], late + .5, places=3)
        self.assertAlmostEqual(times[-1] - times[0], .5, places=3)


def drive(state, laps=4, period=60.0, lap_times=True):
    """One car lapping every `period` seconds: car data each second (four samples), lap count at each line crossing."""
    state.apply('DriverList', {'1': {'Tla': 'NOR', 'TeamColour': 'F47600'}})
    for second in range(int(period * laps) + 3):
        t = T0 + second
        entries = [{'Utc': iso(t + k * .25), 'Cars': {'1': {'Channels': {'2': round(speed_at(second + k * .25, period)), '3': 5, '4': 80, '5': 0}}}} for k in range(4)]
        state.apply('CarData.z', z({'Entries': entries}), t + .75)
        if second and second % int(period) == 0:
            change = {'NumberOfLaps': second // int(period)}
            if lap_times:
                change['LastLapTime'] = {'Value': f'{int(period) // 60}:{period % 60:06.3f}'}
            state.apply('TimingData', {'Lines': {'1': change}}, t)


class LiveAuthentication(unittest.TestCase):
    def test_signing_in_reconnects_without_discarding_received_laps(self):
        import tempfile
        from unittest.mock import patch

        auth = {'available': False}
        attempts = []

        class Client:
            def __init__(self, filename, timeout, no_auth):
                self.no_auth = no_auth
                self._connection = None

            def _run(self):
                attempts.append(self.no_auth)
                if len(attempts) == 1:
                    manager.state.laps['1'][2] = {'lap': 2, 'seconds': 90.0}
                    auth['available'] = True
                    manager.refresh_live_auth()
                else:
                    manager.source.stop()

        # CI installs FastF1 without its optional live-timing dependencies (signalrcore, websockets: see pyproject.toml),
        # so FastF1's live client cannot be imported there. Stand in for the two modules LiveSource.run imports.
        import types
        client = types.ModuleType('fastf1.livetiming.client'); client.SignalRClient = Client
        completion = types.ModuleType('signalrcore.messages.completion_message')
        completion.CompletionMessage = type('CompletionMessage', (), {})
        stubs = {'fastf1.livetiming.client': client, 'signalrcore': types.ModuleType('signalrcore'),
                 'signalrcore.messages': types.ModuleType('signalrcore.messages'),
                 'signalrcore.messages.completion_message': completion}
        import fastf1.livetiming as livetiming
        with tempfile.TemporaryDirectory() as folder:
            manager = lt.LiveManager(Path(folder))
            with patch.object(lt, 'stored_token_status', side_effect=lambda: dict(auth)), \
                 patch.dict(sys.modules, stubs), patch.object(livetiming, 'client', client, create=True):
                manager.source = lt.LiveSource(manager.state, Path(folder))
                manager.source.run()

        self.assertEqual(attempts, [True, False])
        self.assertTrue(manager.source.detail['authenticated'])
        self.assertEqual(manager.state.laps['1'][2]['seconds'], 90.0)


    def test_connecting_without_a_sign_in_leaves_out_the_empty_token_factory(self):
        """FastF1 3.9.2 passes access_token_factory=None when not signed in; signalrcore then refuses to connect."""
        import types
        from unittest.mock import patch

        class HubConnectionBuilder:   # signalrcore's check, as it raises
            def with_url(self, hub_url, options=None):
                if options and 'access_token_factory' in options and not callable(options['access_token_factory']):
                    raise TypeError('access_token_factory is not function')
                self.options = options
                return self

        client = types.ModuleType('fastf1.livetiming.client')
        client.HubConnectionBuilder = HubConnectionBuilder
        livetiming = types.ModuleType('fastf1.livetiming'); livetiming.client = client
        fastf1 = types.ModuleType('fastf1'); fastf1.livetiming = livetiming
        with patch.dict(sys.modules, {'fastf1': fastf1, 'fastf1.livetiming': livetiming, 'fastf1.livetiming.client': client}):
            with self.assertRaisesRegex(TypeError, 'not function'):
                client.HubConnectionBuilder().with_url('u', options={'access_token_factory': None})
            lt.allow_unauthenticated_connection()
            lt.allow_unauthenticated_connection()   # once only: no wrapper around the wrapper
            self.assertIs(client.HubConnectionBuilder.__mro__[1], HubConnectionBuilder)
            built = client.HubConnectionBuilder().with_url('u', options={'verify_ssl': True, 'access_token_factory': None})
            self.assertEqual(built.options, {'verify_ssl': True})
            token = lambda: 'abc'
            built = client.HubConnectionBuilder().with_url('u', options={'access_token_factory': token})
            self.assertIs(built.options['access_token_factory'], token)


class CompletedLaps(unittest.TestCase):
    def test_timed_lap_is_available_while_telemetry_is_missing(self):
        state = lt.LiveState()
        state.apply('TimingData', {'Lines': {'1': {'NumberOfLaps': 1}}}, T0)
        state.telemetry['1'].append({'t': T0 + 20, 'speed': 100})
        state.apply('TimingData', {'Lines': {'1': {'NumberOfLaps': 2, 'LastLapTime': {'Value': '1:00.000'}}}}, T0 + 60)

        self.assertEqual(state.lap_list()['1'][0]['time'], '1:00.000')
        self.assertIsNone(state.lap_trace('1', 2))
        state.telemetry['1'].append({'t': T0 + 62, 'speed': 100})
        state._flush_laps()
        self.assertEqual(state.lap_list()['1'][0]['time'], '1:00.000')
        self.assertIsNone(state.lap_trace('1', 2))

    def test_laps_are_cut_between_lap_count_changes(self):
        state = lt.LiveState()
        drive(state)
        laps = state.lap_list()['1']
        self.assertEqual([l['lap'] for l in laps], [2, 3, 4])   # lap 1 has no start mark before it
        lap = state.lap_trace('1', 3)
        self.assertAlmostEqual(lap['t'][-1], 60, delta=1.0)
        expected = sum(speed_at(s / 10) for s in range(600)) / 10 / 3.6   # metres in one period
        self.assertAlmostEqual(lap['distance'], expected, delta=expected * .03)
        self.assertEqual(lap['time'], '1:00.000')

    def test_each_lap_keeps_the_gap_and_place_f1_showed_when_it_completed(self):
        state = lt.LiveState()
        state.apply('TimingData', {'Lines': {'1': {'Position': '3', 'GapToLeader': '+4.210'}}}, T0)
        drive(state)
        lap = state.lap_list()['1'][0]
        self.assertEqual((lap['gap'], lap['position']), ('+4.210', 3))

    def test_fastest_and_last(self):
        state = lt.LiveState()
        drive(state)
        state.laps['1'][3]['seconds'] = 59.0
        self.assertEqual(state.lap_trace('1', 'fastest')['lap'], 3)
        self.assertEqual(state.lap_trace('1', 'last')['lap'], 4)
        self.assertTrue(next(l for l in state.lap_list()['1'] if l['lap'] == 3)['fastest'])
        self.assertIsNone(state.lap_trace('1', 99))
        self.assertIsNone(state.lap_trace('44', 'fastest'))

    def test_practice_laps_use_fastf1_numbers_and_keep_sectors(self):
        race, practice = lt.LiveState(), lt.LiveState()
        practice.apply('SessionInfo', {'Type': 'Practice', 'Path': '2026/x/p/'})
        race.apply('SessionInfo', {'Type': 'Race', 'Path': '2026/x/r/'})
        for state in (race, practice):
            state.apply('TimingData', {'Lines': {'1': {'Sectors': [{'Value': '18.315', 'OverallFastest': True}, {'Value': '36.460'}, {'Value': '15.988'}]}}})
            drive(state, laps=3)
        self.assertEqual(sorted(race.laps['1']), [1, 2, 3])   # a race's first lap has no time, but a place, a gap and a tyre
        self.assertIsNone(race.laps['1'][1]['seconds'])
        self.assertFalse(race.missing_laps())
        self.assertEqual(sorted(practice.laps['1']), [1, 2])   # F1's counter also counts the first pit exit outside races
        sectors = practice.lap_trace('1', 2)['sectors']
        self.assertEqual([s['time'] for s in sectors], ['18.315', '36.460', '15.988'])
        self.assertTrue(sectors[0]['overall'])
        self.assertFalse(practice.missing_laps())

    def test_the_trap_speed_comes_from_the_timing_when_there_are_no_statistics(self):
        state = lt.LiveState()
        for speed in ('301', '318', '', '296'):
            state.apply('TimingData', {'Lines': {'1': {'Position': '1', 'Speeds': {'ST': {'Value': speed}}}}}, T0)
        self.assertEqual(state.snapshot()['drivers'][0]['top_speed'], 318)
        state.apply('TimingStats', {'Lines': {'1': {'BestSpeeds': {'ST': {'Value': '320'}}}}}, T0)
        self.assertEqual(state.snapshot()['drivers'][0]['top_speed'], '320')

    def test_latest_push_lap_skips_cool_down_and_pit_laps(self):
        state = lt.LiveState()
        drive(state, laps=5)
        for lap, seconds, pit in ((2, 60.0, False), (3, 75.0, False), (4, 61.0, False), (5, 59.0, True)):
            state.laps['1'][lap].update(seconds=seconds, pit=pit)
        self.assertEqual(state.lap_trace('1', 'latest')['lap'], 4)          # 3 is a cool-down lap, 5 a pit lap
        self.assertEqual([l['push'] for l in state.lap_list()['1']], [True, False, True, False])

    def test_recordings_restore_captured_laps(self):
        import tempfile
        recorded = lt.LiveState()
        lines = []
        original = recorded.apply

        def record(topic, data, stamp=None):
            lines.append(repr([topic, data, iso(stamp) if isinstance(stamp, float) else (stamp or '')]))
            original(topic, data, stamp)
        recorded.apply = record
        drive(recorded, laps=3)
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / 'live-20261106-120000.txt').write_text('\n'.join(lines), encoding='utf-8')
            restored = lt.LiveState()
            self.assertEqual(lt.restore_recordings(restored, Path(folder)), len(lines))
        self.assertEqual(sorted(restored.laps['1']), sorted(recorded.laps['1']))

    def test_lap_time_arriving_after_the_lap_count(self):
        state = lt.LiveState()
        drive(state, laps=3, lap_times=False)
        state.apply('TimingData', {'Lines': {'1': {'LastLapTime': {'Value': '1:00.250'}}}}, T0 + 181)
        self.assertEqual(state.laps['1'][3]['time'], '1:00.250')

    def test_pit_laps_are_not_fastest(self):
        state = lt.LiveState()
        drive(state)
        for lap in state.laps['1'].values():
            lap['seconds'] = 70.0
        state.laps['1'][2].update({'seconds': 50.0, 'pit': True})
        self.assertEqual(state.lap_trace('1', 'fastest')['lap'] if state.lap_trace('1', 'fastest') else None, 3)

    def test_alignment_recovers_a_rotated_lap(self):
        points = 400
        reference = {'d': [i * 10.0 for i in range(points)], 'speed': [round(speed_at(i * .15)) for i in range(points)],
                     't': [i * .15 for i in range(points)], 'throttle': [0] * points, 'brake': [0] * points, 'gear': [5] * points}
        reference['distance'] = reference['d'][-1]
        rotated = dict(reference, speed=reference['speed'][40:] + reference['speed'][:40])   # starts 10% further round
        aligned = lt.align_lap(rotated, reference)
        self.assertAlmostEqual(abs(aligned['shift']), .1, delta=.01)
        self.assertEqual(aligned['speed'][:5], reference['speed'][:5])
        self.assertEqual(lt.align_lap(reference, reference)['shift'], 0)


class AnchorToTiming(unittest.TestCase):
    """Live laps are pinned to their official sector times, so a gap between two drivers reads as on the timing screens."""

    @staticmethod
    def _recorded(code, lap):
        import gzip, json
        data = json.load(gzip.open(Path(__file__).resolve().parent.parent / 'e2e' / 'fixtures' / 'qualifying-comparison.json.gz'))
        samples = data['telemetry'][code][lap]['samples']
        t0 = samples[0]['ElapsedSeconds']
        return [p['Distance'] for p in samples], [p['ElapsedSeconds'] - t0 for p in samples], [p['Speed'] for p in samples]

    def _as_live(self, code, lap, drift, warp, phase):
        """A real lap as the live feed delivers it: about 3.7 samples a second from a drifting clock, positions off by up to
        about 11 m along the track."""
        import math
        x, t, v = self._recorded(code, lap)
        length, total = x[-1], t[-1]
        marks = [length * .31, length * .67]
        at = [lt._interp(x, t, m) for m in marks]
        sectors = [at[0], at[1] - at[0], total - at[1]]
        trace = {'x': [], 't': [], 'speed': [], 'seconds': round(total, 3), 'sectors': [{'seconds': round(s, 3)} for s in sectors]}
        moment = phase
        while moment < total:
            distance = lt._interp(t, x, moment)
            trace['t'].append(moment * (1 + drift))
            trace['x'].append(distance + warp * math.sin(2 * math.pi * distance / length) * length / 100)
            trace['speed'].append(lt._interp(t, v, moment))
            moment += .27
        trace['t'].append(total * (1 + drift)); trace['x'].append(length); trace['speed'].append(v[-1])
        return trace, marks, (x, t)

    @staticmethod
    def _gap_errors(a, b, truth_a, truth_b, length):
        errors = sorted(abs((lt._interp(a['x'], a['t'], f) - lt._interp(b['x'], b['t'], f)) -
                            (lt._interp(truth_a[0], truth_a[1], f) - lt._interp(truth_b[0], truth_b[1], f)))
                        for f in (i / 100 * length for i in range(2, 98)))
        return errors[len(errors) // 2]

    def test_sector_times_pin_a_drifting_lap_and_the_gap_between_drivers(self):
        a, marks_a, truth_a = self._as_live('VER', '8', .004, .2, .05)
        b, marks_b, truth_b = self._as_live('ANT', '14', -.003, -.2, .17)
        length = min(a['x'][-1], b['x'][-1])
        raw = self._gap_errors(a, b, truth_a, truth_b, length)
        pinned_a, pinned_b = lt.anchor_to_timing(a, marks_a), lt.anchor_to_timing(b, marks_b)
        self.assertEqual((pinned_a['anchored'], pinned_b['anchored']), ('sectors', 'sectors'))
        # Each sector ends exactly on its official time, so the lap does too.
        for lap, marks in ((pinned_a, marks_a), (pinned_b, marks_b)):
            ends = [lt._interp(lap['x'], lap['t'], m) for m in marks]
            official = [lap['sectors'][0]['seconds'], lap['sectors'][0]['seconds'] + lap['sectors'][1]['seconds']]
            for got, want in zip(ends, official):
                self.assertAlmostEqual(got, want, delta=.01)
            self.assertAlmostEqual(lap['t'][-1], lap['seconds'], delta=.002)
        pinned = self._gap_errors(pinned_a, pinned_b, truth_a, truth_b, length)
        self.assertLess(pinned, .08)
        self.assertLess(pinned, raw / 4)

    def test_without_every_sector_time_the_lap_is_scaled_to_its_lap_time(self):
        a, marks, _ = self._as_live('VER', '8', .004, .2, .05)
        a['sectors'][2] = {'seconds': None}
        pinned = lt.anchor_to_timing(a, marks)
        self.assertEqual(pinned['anchored'], 'lap')
        self.assertAlmostEqual(pinned['t'][-1], a['seconds'], delta=.002)
        self.assertEqual(pinned['x'], a['x'])


class AutomaticRecording(unittest.TestCase):
    """The PC service connects by itself while a session is on, so a late visitor still finds every lap."""

    class Manager:
        def __init__(self):
            self.on, self.started, self.ended = False, 0, 0

        def recording(self):
            return self.on

        def record(self):
            self.on, self.started = True, self.started + 1

        def end_recording(self):
            self.on, self.ended = False, self.ended + 1

    calendar = [{'name': 'Qatar Grand Prix', 'session_dates': {'Qualifying': '2026-11-28T18:00:00+00:00', 'Race': '2026-11-29T16:00:00+00:00'}}]

    def watch(self, now, signed_in=True, expires=None):
        manager = self.Manager()
        auth = {'available': signed_in, **({'expires_at': expires} if expires else {})}
        return manager, lt.SessionWatch(manager, lambda year: self.calendar, clock=lambda: now, auth=lambda: auth)

    def test_connects_from_ten_minutes_before_a_session_until_it_ends(self):
        start = lt._utc_seconds('2026-11-28T18:00:00+00:00')
        for offset, expected in ((-11 * 60, 0), (-9 * 60, 1), (80 * 60, 1), (100 * 60, 0)):
            manager, watch = self.watch(start + offset)
            watch.tick()
            self.assertEqual(manager.started, expected, offset)

    def test_records_once_and_closes_the_recording_after_the_session(self):
        start = lt._utc_seconds('2026-11-28T18:00:00+00:00')
        manager, watch = self.watch(start + 60)
        watch.tick(); watch.tick()
        self.assertEqual(manager.started, 1)
        for after, ended in ((95 * 60, 0), (2.6 * 3600, 1), (3 * 3600, 1)):
            watch.clock = lambda now=start + after: now
            watch.tick()
            self.assertEqual(manager.ended, ended, after)

    def test_records_without_a_sign_in_and_warns_before_the_next_session(self):
        start = lt._utc_seconds('2026-11-28T18:00:00+00:00')
        manager, watch = self.watch(start + 60, signed_in=False)
        watch.tick()
        self.assertEqual(manager.started, 1)
        self.assertFalse(watch.status()['signed_in'])
        _, watch = self.watch(start - 86400, expires=start + 3600)
        status = watch.status()
        self.assertEqual(status['next']['session'], 'Qualifying')
        self.assertTrue(status['expires_before_next'])


class Beside(unittest.TestCase):
    """Watching a replay never costs the live session a lap."""

    def test_a_replay_leaves_the_live_recording_running_and_live_comes_back_whole(self):
        class Quiet(lt.LiveSource):
            def run(self):
                self.stop_event.wait(10)

        real, lt.LiveSource = lt.LiveSource, Quiet
        folder = tempfile.TemporaryDirectory()
        try:
            manager = lt.LiveManager(Path(folder.name))
            manager.record()
            live, state = manager.source, manager.state
            state.apply('DriverList', {'1': {'Tla': 'NOR'}})
            file = Path(folder.name) / 'none.txt'
            file.write_text('')
            manager.start_replay('/static/x/', recording=file)
            self.assertIsNot(manager.state, state)
            self.assertTrue(live.is_alive() and manager.recording())
            state.apply('DriverList', {'81': {'Tla': 'PIA'}})
            manager.start_live()
            self.assertIs(manager.source, live)
            self.assertIs(manager.state, state)
            self.assertIn('81', manager.state.topics['DriverList'])
            manager.start_live()
            self.assertIs(manager.source, live)
            manager.end_recording()
            self.assertFalse(manager.recording())
        finally:
            lt.LiveSource = real
            folder.cleanup()


class KeptLogin(unittest.TestCase):
    def kept(self, now, **more):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        flip = lambda data: bytes(b ^ 90 for b in data)
        return SavedLogin(Path(folder.name) / 'login.bin', clock=lambda: now[0], seal=flip, unseal=flip, **{'supported': True, **more})

    def test_renews_near_the_end_only_and_never_repeats_a_refused_sign_in(self):
        now, calls = [1e9], []
        login = self.kept(now)
        self.assertFalse(login.renew({'available': False}, lambda *a: calls.append(a)))
        login.save('a@b.c', 'secret')
        self.assertNotIn(b'secret', login.file.read_bytes())
        self.assertFalse(login.renew({'available': True, 'expires_at': 1e9 + 86400}, lambda *a: calls.append(a)))
        self.assertTrue(login.renew({'available': True, 'expires_at': 1e9 + 3600}, lambda *a: calls.append(a)))
        self.assertEqual(calls, [('a@b.c', 'secret')])
        F1AuthError = type('F1AuthError', (Exception,), {})

        def fail(message):
            def sign_in(*_):
                calls.append(message)
                raise F1AuthError(message)
            return sign_in
        now[0] += 3600
        login.renew({'available': False}, fail('Sign-in failed: no network'))
        self.assertIsNone(login.error)
        login.renew({'available': False}, fail('too soon'))
        self.assertNotIn('too soon', calls)
        now[0] += 3600
        login.renew({'available': False}, fail('Wrong password'))
        self.assertIn('Sign in again', login.error)
        now[0] += 86400
        login.renew({'available': False}, fail('again'))
        self.assertNotIn('again', calls)
        login.forget()
        self.assertFalse(login.describe()['on'])

    def test_nothing_is_kept_where_it_cannot_be_encrypted(self):
        login = self.kept([0], supported=False)
        self.assertFalse(login.save('a', 'b'))
        self.assertFalse(login.file.exists())


class Replay(unittest.TestCase):
    def test_replay_feeds_the_same_state_from_archived_lines(self):
        car = z({'Entries': [{'Utc': iso(T0 + 1), 'Cars': {'1': {'Channels': {'2': 200}}}}]})
        streams = {
            'DriverList': ['00:00:00.000{"1": {"Tla": "NOR"}}'],
            'TimingData': ['00:00:01.600{"Lines": {"1": {"Position": "1"}}}'],
            'LapCount': ['00:00:01.500{"CurrentLap": 1, "TotalLaps": 50}'],
            'CarData.z': [f'00:00:01.200"{car}"'],
        }
        state = lt.LiveState()
        source = lt.ReplaySource(state, '/static/x/', speed=100, fetch=lambda path, topic: streams.get(topic))
        source.run()
        self.assertIsNone(source.error)
        snap = state.snapshot()
        self.assertEqual(snap['drivers'][0]['code'], 'NOR')
        self.assertEqual(snap['lap'], {'current': 1, 'total': 50})
        self.assertAlmostEqual(source.base, T0 + 1 - 1.2, places=3)
        self.assertEqual(len(state.telemetry['1']), 1)

    def test_sector_three_previous_value_survives_the_lap_reset(self):
        state = lt.LiveState()
        state.apply('TimingData', {'Lines': {'81': {'Sectors': [
            {'Value': '31.139'}, {'Value': '42.343'}, {'Value': '23.956'}
        ]}}})
        state.apply('TimingData', {'Lines': {'81': {'Sectors': {'2': {
            'Value': '', 'PreviousValue': '23.956', 'Segments': {'0': {'Status': 2049}}
        }}}}})
        sectors = state.snapshot()['drivers'][0]['sectors']
        self.assertEqual([s['time'] for s in sectors], ['31.139', '42.343', None])
        self.assertEqual(sectors[2]['previous_time'], '23.956')
        self.assertEqual(sectors[2]['segments'], [2049])

    @staticmethod
    def _laps_stream(count=40):
        """A session of `count` one-minute laps for one car: lap-count and lap-time lines once a minute."""
        def stamp(seconds):
            return f'{int(seconds // 3600):02d}:{int(seconds % 3600 // 60):02d}:{seconds % 60:06.3f}'
        timing = ['00:00:00.500{"Lines": {"1": {"Position": "1"}}}'] + [
            stamp(lap * 60) + json.dumps({'Lines': {'1': {'NumberOfLaps': lap, 'LastLapTime': {'Value': '1:00.000'}}}})
            for lap in range(1, count + 1)]
        laps = [stamp(lap * 60) + json.dumps({'CurrentLap': lap + 1, 'TotalLaps': count}) for lap in range(count)]
        return {'DriverList': ['00:00:00.000{"1": {"Tla": "NOR"}}'], 'TimingData': timing, 'LapCount': laps}

    def _wait(self, source, test, seconds=5):
        deadline = time.time() + seconds
        while time.time() < deadline:
            if test(source.describe()):
                return source.describe()
            time.sleep(.01)
        self.fail(f'replay never reached the expected state: {source.describe()}')

    def test_seeking_a_playing_replay_moves_it_without_reloading_and_back_rebuilds_exactly(self):
        streams, loads = self._laps_stream(), []
        def fetch(path, topic):
            loads.append(topic); return streams.get(topic)
        state = lt.LiveState()
        source = lt.ReplaySource(state, '/static/x/', speed=1, start=630, fetch=fetch, hold=True)
        source.start()
        try:
            self._wait(source, lambda d: not d['seeking'] and d['duration'])
            self.assertEqual(state.snapshot()['lap']['current'], 11)
            loaded = len(loads)
            source.command(position=1830)                    # forward: continues from where it is
            self._wait(source, lambda d: not d['seeking'] and d['position'] >= 1830)
            self.assertEqual(state.snapshot()['lap']['current'], 31)
            source.command(position=330)                     # back: rebuilt from the start, nothing from later kept
            self._wait(source, lambda d: not d['seeking'] and d['position'] < 400)
            self.assertEqual(state.snapshot()['lap']['current'], 6)
            self.assertEqual(sorted(state.lap_counts.values()), [5])
            self.assertTrue(source.is_alive(), 'seeking must not end playback')
            self.assertEqual(len(loads), loaded, 'a seek must not reload the session')
        finally:
            source.stop(); source.join(2)

    def test_a_paused_jump_to_a_lap_mark_shows_that_lap_forward_and_back(self):
        streams = self._laps_stream()
        # A lap starting at an offset with milliseconds (the mark must not round below it), and a second message at the
        # very same moment (both are part of the moment jumped to).
        streams['LapCount'].append('00:41:00.073{"CurrentLap": 42, "TotalLaps": 40}')
        streams['TimingData'].append('00:41:00.073' + json.dumps({'Lines': {'1': {'NumberOfLaps': 41}}}))
        state = lt.LiveState()
        source = lt.ReplaySource(state, '/static/x/', speed=1, start=0, fetch=lambda p, t: streams.get(t), hold=True)
        source.start()
        try:
            ready = self._wait(source, lambda d: not d['seeking'] and d['duration'])
            marks = dict(ready['laps'])
            self.assertEqual(marks[42], 2460.073)
            source.command(paused=True)
            for lap in (42, 30, 40, 5, 42):                 # forward, back, forward, back, forward: each lands on its lap
                source.command(position=marks[lap])
                self._wait(source, lambda d, at=marks[lap]: not d['seeking'] and abs(d['position'] - at) < .01)
                self.assertEqual(state.snapshot()['lap']['current'], lap, f'jump to lap {lap}')
                self.assertTrue(source.describe()['paused'])
            self.assertEqual(state.lap_counts.get('1'), 41, 'the message at the same moment is applied too')
        finally:
            source.stop(); source.join(2)

    def test_pause_holds_the_position_and_speed_changes_do_not_jump(self):
        state = lt.LiveState()
        source = lt.ReplaySource(state, '/static/x/', speed=1, start=100, fetch=lambda p, t: self._laps_stream().get(t), hold=True)
        source.start()
        try:
            self._wait(source, lambda d: not d['seeking'] and d['duration'])
            paused = source.command(paused=True)['position']
            time.sleep(.3)
            self.assertAlmostEqual(source.describe()['position'], paused, places=1)
            self.assertTrue(source.describe()['paused'])
            source.command(paused=False, speed=50)
            time.sleep(.2)
            moved = source.describe()['position'] - paused
            self.assertTrue(5 < moved < 20, f'50x for 0.2 s moves about 10 s, not {moved}')
        finally:
            source.stop(); source.join(2)

    def test_a_finished_replay_stays_open_at_the_end_and_play_starts_it_again(self):
        state = lt.LiveState()
        source = lt.ReplaySource(state, '/static/x/', speed=1, start=99999, fetch=lambda p, t: self._laps_stream(3).get(t), hold=True)
        source.start()
        try:
            end = self._wait(source, lambda d: d['ended'])
            self.assertTrue(end['running'] and end['paused'])
            self.assertEqual(end['position'], end['duration'])
            source.command(paused=False)
            self._wait(source, lambda d: not d['ended'] and d['position'] < 5)
        finally:
            source.stop(); source.join(2)

    def test_playing_the_same_session_again_reuses_the_loaded_messages(self):
        streams, loads, cache = self._laps_stream(), [], {}
        def fetch(path, topic):
            loads.append(topic); return streams.get(topic)
        for _ in range(2):
            source = lt.ReplaySource(lt.LiveState(), '/static/x/', speed=1000, fetch=fetch, cache=cache)
            source.run()
            self.assertEqual(source.detail['laps'][0], [1, 0.0])
        self.assertEqual(len(loads), len(lt.ReplaySource.TOPICS))

    def test_archive_retries_interrupted_and_malformed_timing_downloads(self):
        import requests

        def response(body):
            reply = requests.Response()
            reply.status_code = 200
            reply._content = body
            reply._content_consumed = True
            return reply

        timing = b'00:00:01.000{"Lines":{"1":{"Position":"1"}}}'
        session = Mock()
        session.get.side_effect = [
            requests.exceptions.ChunkedEncodingError(), response(timing + b'\n00:00:02.000{"Lines":'),
            response(timing),
        ]
        with patch.object(lt.time, 'sleep') as wait:
            self.assertEqual(lt._archive_lines(session, '/static/race/', 'TimingData'), [timing.decode()])
        self.assertEqual(session.get.call_count, 3)
        self.assertEqual(wait.call_count, 2)
        self.assertEqual(session.get.call_args.kwargs['headers'], {'Accept-Encoding': 'identity'})

    def test_incomplete_timing_is_not_cached_and_retry_loads_full_stream(self):
        streams, cache = self._laps_stream(6), {}
        timing = streams['TimingData']
        for invalid in (None, timing[:2]):
            streams['TimingData'] = invalid
            source = lt.ReplaySource(lt.LiveState(), '/static/race/', fetch=lambda p, t: streams.get(t), cache=cache)
            source.run()
            self.assertTrue(source.error)
            self.assertFalse(source.detail['seeking'])
            self.assertEqual(cache, {})
        streams['TimingData'] = timing
        source = lt.ReplaySource(lt.LiveState(), '/static/race/', speed=1000, fetch=lambda p, t: streams.get(t), cache=cache)
        source.run()
        self.assertFalse(source.error)
        self.assertEqual(len(cache['laps']), 6)

    def test_short_archive_timing_is_retried_without_loading_the_other_topics_again(self):
        streams, cache, requested = self._laps_stream(6), {}, []

        def fetch(path, topic):
            requested.append(topic)
            if topic == 'TimingData' and requested.count(topic) == 1:
                return streams[topic][:2]
            return streams.get(topic)

        source = lt.ReplaySource(lt.LiveState(), '/static/race/', speed=1000, fetch=fetch, cache=cache)
        source.run()
        self.assertFalse(source.error)
        self.assertEqual(len(cache['laps']), 6)
        self.assertEqual(requested.count('TimingData'), 2)
        self.assertEqual(requested.count('LapCount'), 1)

    def test_invalid_primary_timing_can_use_a_complete_fallback(self):
        streams, cache = self._laps_stream(6), {}
        archive = lambda path, topic: streams.get(topic)
        source = lt.ReplaySource(lt.LiveState(), '/static/race/', speed=1000,
                                 fetch=lambda p, t: streams.get(t) if t != 'TimingData' else ['bad record'],
                                 cache=cache, fallbacks=((archive, None),))
        source.run()
        self.assertFalse(source.error)
        self.assertEqual(len(cache['laps']), 6)

    def test_failed_optional_download_does_not_pin_missing_telemetry_in_memory(self):
        streams, cache = self._laps_stream(4), {}

        def fetch(path, topic):
            if topic == 'Position.z':
                raise RuntimeError('temporary archive failure')
            return streams.get(topic)

        source = lt.ReplaySource(lt.LiveState(), '/static/race/', speed=1000, fetch=fetch, cache=cache)
        source.run()
        self.assertFalse(source.error)
        self.assertEqual(cache, {})

    def test_replay_without_cached_data_explains_itself(self):
        source = lt.ReplaySource(lt.LiveState(), '/static/x/', fetch=lambda path, topic: None)
        source.run()
        self.assertIn('timing stream for this replay could not be loaded', source.error)

    def test_backfill_adds_laps_from_before_the_connection(self):
        def stamp(seconds):
            return f'{int(seconds // 3600):02d}:{int(seconds % 3600 // 60):02d}:{seconds % 60:06.3f}'
        car, timing = [], []
        for second in range(0, 185):
            entries = [{'Utc': iso(T0 + second + k * .25), 'Cars': {'1': {'Channels': {'2': round(speed_at(second + k * .25))}}}} for k in range(4)]
            car.append(f'{stamp(second + .75)}"{z({"Entries": entries})}"')
            if second and second % 60 == 0:
                timing.append(stamp(second) + json.dumps({'Lines': {'1': {'NumberOfLaps': second // 60, 'LastLapTime': {'Value': '1:00.000'}}}}))
        streams = {'TimingData': timing, 'CarData.z': car, 'DriverList': ['00:00:00.000{"1": {"Tla": "NOR"}}']}
        manager = lt.LiveManager(Path('.'), None)
        manager.state.apply('SessionInfo', {'Path': '2026/x/y/'})
        manager.state.laps['1'][3] = {'lap': 3, 'live': True}   # a lap already cut live is kept
        manager.backfill(reader=lambda path, topic: streams.get(topic) if path == '/static/2026/x/y/' else None)
        for _ in range(100):
            if not manager.backfill_status['running']:
                break
            import time; time.sleep(.05)
        self.assertIsNone(manager.backfill_status['error'])
        self.assertEqual(sorted(manager.state.laps['1']), [2, 3])
        self.assertTrue(manager.state.laps['1'][3].get('live'))
        self.assertEqual(manager.backfill_status['laps'], 1)

    def test_backfill_needs_a_session(self):
        with self.assertRaises(ValueError):
            lt.LiveManager(Path('.'), None).backfill(reader=lambda *a: None)

    def test_token_status_never_signs_in(self):
        status = lt.stored_token_status()
        self.assertIn('available', status)



class LiveProjection(unittest.TestCase):
    """Positions are interpolated only between packets at most 0.6 s apart, never held outside the observed interval."""
    def state(self, stamps):
        state = lt.LiveState()
        state.outline_loop = [(0, 0), (10000, 0), (10000, 10000), (0, 10000)]   # decimetres: a 4 km square
        state.line_points = [(0, 0)] * 5
        state.positions['1'] = [(T0 + t, 1 + 1000 * t, 0) for t in stamps]   # 100 m/s along the first side
        return state

    def test_bracketed_samples_follow_the_car_and_long_gaps_use_speed(self):
        stamps = [k * .27 for k in range(12)] + [5 + k * .27 for k in range(12)]   # a 2 s hole after 2.97 s
        state = self.state(stamps)
        times = [T0 + k * .1 for k in range(80)]
        out = state._track_distances('1', times, [360] * len(times))
        self.assertIsNotNone(out)
        distances, _ = out
        for k, d in enumerate(distances):
            self.assertAlmostEqual(d, 100 * k * .1, delta=.5, msg=f'sample {k}')

    def test_samples_after_the_last_packet_are_not_held_at_its_position(self):
        state = self.state([k * .27 for k in range(20)])          # observed to 5.13 s
        times = [T0 + k * .1 for k in range(60)]                  # asks to 5.9 s
        distances, _ = state._track_distances('1', times, [360] * 60)
        self.assertGreater(distances[-1], distances[51] + 70)     # carried on by speed, not frozen at the last packet

    def test_a_lap_after_a_gap_in_the_feed_starts_on_the_line(self):
        state = lt.LiveState()
        # 180 km/h is 50 m/s: seen three minutes before, then from 40 m past the line.
        history = [{'t': T0 - 180, 'speed': 60}] + [{'t': T0 + .8 + k * .25, 'speed': 180, 'throttle': 100, 'brake': 0, 'gear': 6, 'rpm': 11000, 'drs': 0} for k in range(100)]
        place = {h['t']: x for h, x in zip(history, [-9000.0] + [40 + k * 12.5 for k in range(100)])}
        state._track_distances = lambda number, times, speeds: ([place[t] for t in times], 1200.0)
        lap = state._cut_on_track('1', history, T0, T0 + 25)
        self.assertAlmostEqual(lap['t'][0], .8, places=3)
        self.assertAlmostEqual(lap['t'][-1], 24.0, places=2)
        self.assertLess(max(b - a for a, b in zip(lap['t'], lap['t'][1:])), .3)

    def test_a_lap_with_its_first_metres_missing_is_not_pulled_back_to_the_line(self):
        t = [1 + k * .25 for k in range(237)]   # 50 m/s, first seen 50 m past the line
        lap = {'x': [50 * v for v in t], 't': t, 'speed': [180.0] * len(t), 'seconds': 60.0, 'sectors': [{'seconds': 20.0}] * 3}
        out = lt.anchor_to_timing(lap, [1000.0, 2000.0])
        self.assertEqual(out['anchored'], 'sectors')
        self.assertEqual(len(out['x']), len(t))
        self.assertAlmostEqual(out['x'][0], 50.0, delta=.2)
        self.assertAlmostEqual(out['t'][0], 1.0, places=2)

    def test_a_rough_position_fix_does_not_leave_the_lap_untimed(self):
        t = [k * .25 for k in range(241)]
        x = [50 * v for v in t]
        x[60] = x[59] - 8
        out = lt.anchor_to_timing({'x': x, 't': t, 'speed': [180.0] * len(t), 'seconds': 61.0, 'sectors': [{'seconds': 20.5}, {'seconds': 20.5}, {'seconds': 20.0}]}, [1000.0, 2000.0])
        self.assertEqual(out['anchored'], 'sectors')
        self.assertEqual(out['t'][-1], 61.0)
        self.assertEqual(out['x'], sorted(out['x']))

    def test_a_sector_time_after_the_lap_count_belongs_to_the_lap_just_completed(self):
        state = lt.LiveState()
        send = lambda at, **line: state.apply('TimingData', {'Lines': {'1': line}}, T0 + at)
        send(0, NumberOfLaps=1, Sectors=[{'Value': '30.000'}, {'Value': '30.000'}, {'Value': '30.000'}])
        send(20, Sectors={'0': {'Value': '20.000'}}); send(40, Sectors={'1': {'Value': '20.000'}})
        send(60, NumberOfLaps=2, LastLapTime={'Value': '1:00.000'})
        send(60.1, Sectors={'2': {'Value': '20.000'}})
        self.assertEqual([x['seconds'] for x in state.laps['1'][2]['sectors']], [20.0, 20.0, 20.0])
        send(80, Sectors={'0': {'Value': '21.000'}})
        self.assertEqual(state.laps['1'][2]['sectors'][0]['seconds'], 20.0)

    def test_a_jump_replaces_a_lap_cut_from_its_second_half(self):
        state, index = lt.LiveState(), lt.ReplayIndex()
        state.laps['1'] = {2: {'lap': 2, 't': [0, 1], 'd': [2000, 2100], 'speed': [1, 2]}}
        index.laps = {'1': {2: {'lap': 2, 't': [0, 1, 2], 'd': [0, 50, 100], 'speed': [3, 4, 5]}}}
        state.adopt(index)
        self.assertEqual(state.laps['1'][2]['d'], [0, 50, 100])

    def test_mostly_unbracketed_lap_falls_back_to_integration(self):
        state = self.state([k * 1.0 for k in range(12)])          # 1 Hz positions: nothing is bracketed within 0.6 s
        self.assertIsNone(state._track_distances('1', [T0 + k * .25 + .1 for k in range(40)], [360] * 40))

class ReplayEventTest(unittest.TestCase):
    def test_only_recorded_transitions(self):
        events = [(t, 'TimingData', {'Lines': {'1': {'InPit': value}}})
                  for t, value in enumerate([True, False, True, True])]
        events.extend([(5, 'TrackStatus', {'Status': '4'}), (6, 'TrackStatus', {'Status': '4'}),
                       (9, 'TrackStatus', {'Status': '1'})])
        self.assertEqual(lt._replay_markers(events),
                         [[2, 'Pit entry', '1'], [5, 'Safety car', None], [9, 'Green track', None]])


if __name__ == '__main__':
    unittest.main()
