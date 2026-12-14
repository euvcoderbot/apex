import importlib.util
import io
import json
import subprocess
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from unittest.mock import MagicMock
from contextlib import redirect_stdout, redirect_stderr

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('scheduler', ROOT / 'scripts' / 'session-archive-scheduler.py')
scheduler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scheduler)
NOW = datetime(2026, 10, 30, 12, tzinfo=timezone.utc)


def session(key, end, name='Practice 1', cancelled=False):
    return {'session_key': key, 'date_end': end.isoformat(), 'session_name': name, 'year': 2026, 'is_cancelled': cancelled}


class SchedulerTests(unittest.TestCase):
    def test_start_retry_checks_previously_archived_races_independently(self):
        old = session(1,NOW-timedelta(days=7),'Race')
        practice = session(2,NOW-timedelta(hours=2),'Practice 1')
        upcoming = session(3,NOW+timedelta(hours=1),'Sprint')
        event = {'name':'Test GP','round':1}
        with patch.object(scheduler,'event_for_session',return_value=(event,'Race')), \
             patch.object(scheduler,'capture_start',side_effect=[ValueError('missing packets'),True]) as capture:
            self.assertEqual(len(scheduler.capture_due_starts([old,practice,upcoming],NOW,{2026:[event]})),1)
            self.assertEqual(scheduler.capture_due_starts([old,practice,upcoming],NOW,{2026:[event]}),[])
        self.assertEqual([call.args[0] for call in capture.call_args_list],[old,old])

    def test_old_sessions_without_a_capture_are_caught_up_a_few_per_run(self):
        old=[session(k,NOW-timedelta(days=30+k),'Practice 2') for k in range(1,6)]
        captured={('2026','Old GP 1','Practice 2')}
        events={k:({'name':f'Old GP {k}'},'Practice 2') for k in range(1,6)}
        with TemporaryDirectory() as directory, patch.object(scheduler.server,'RAW_ROOT',Path(directory)), \
             patch.object(scheduler.mirror,'acquire_watch_lock',return_value=None), \
             patch.object(scheduler,'captured_sessions',return_value=captured), \
             patch.object(scheduler.server,'event_calendar',return_value=[]), \
             patch.object(scheduler,'event_for_session',side_effect=lambda item,calendar: events[item['session_key']]), \
             patch.object(scheduler,'finished',return_value=True), \
             patch.object(scheduler.mirror,'run_once'), \
             patch.object(scheduler,'prepare_session',return_value=False) as prepare, redirect_stdout(io.StringIO()):
            scheduler.mirror.save_state({'sessions':{str(k):{} for k in range(1,6)},'provisional_sessions':{}})
            scheduler.run_due(old,NOW)
        prepared=[call.args[0]['session_key'] for call in prepare.call_args_list]
        self.assertEqual(len(prepared),scheduler.CATCH_UP_PER_RUN)   # a few per run
        self.assertNotIn(1,prepared)                                 # already captured
        self.assertEqual(prepared,[5,4,3])                           # oldest first

    def test_recent_sessions_are_not_limited_by_catch_up(self):
        recent=[session(k,NOW-timedelta(hours=2+k),'Practice 1') for k in range(1,5)]
        with TemporaryDirectory() as directory, patch.object(scheduler.server,'RAW_ROOT',Path(directory)), \
             patch.object(scheduler.mirror,'acquire_watch_lock',return_value=None), \
             patch.object(scheduler,'finished',return_value=True), \
             patch.object(scheduler.mirror,'run_once'), \
             patch.object(scheduler,'prepare_session',return_value=False) as prepare, redirect_stdout(io.StringIO()):
            scheduler.mirror.save_state({'sessions':{str(k):{} for k in range(1,5)},'provisional_sessions':{}})
            scheduler.run_due(recent,NOW)
        self.assertEqual(prepare.call_count,4)

    def test_captured_sessions_reads_both_indexes(self):
        with TemporaryDirectory() as directory:
            for folder,key in (('local-captures','/api/session?gp=A+GP&round=1&session=Practice+1&year=2026'),('prerendered','/api/session?gp=B+GP&round=2&session=Race&year=2026')):
                (Path(directory)/'assets'/'data'/folder).mkdir(parents=True)
                (Path(directory)/'assets'/'data'/folder/'index.json').write_text(json.dumps({'entries':{key:{}}}),encoding='utf-8')
            self.assertEqual(scheduler.captured_sessions(directory),{('2026','A GP','Practice 1'),('2026','B GP','Race')})

    def test_busy_job_is_not_reported_as_a_healthy_check(self):
        with patch.object(scheduler.mirror,'acquire_watch_lock',return_value='busy'):
            self.assertIsNone(scheduler.run_due([],NOW))

    def test_schedule_diagnostics_do_not_pollute_json_stdout(self):
        def source(*args, **kwargs):
            print('OpenF1 unavailable; using saved sessions')
            return [session(1,NOW)]
        out,err=io.StringIO(),io.StringIO()
        with TemporaryDirectory() as directory, patch.object(scheduler.server,'RAW_ROOT',Path(directory)), \
             patch.object(scheduler.server,'openf1',side_effect=source), redirect_stdout(out), redirect_stderr(err):
            scheduler.schedule(2026)
        self.assertEqual(out.getvalue(),'')
        self.assertIn('OpenF1 unavailable',err.getvalue())

    def test_partial_export_is_recorded_but_remains_retryable(self):
        item=session(1,NOW-timedelta(hours=7))
        with TemporaryDirectory() as directory, patch.object(scheduler.server,'RAW_ROOT',Path(directory)), \
             patch.object(scheduler.mirror,'acquire_watch_lock',return_value=None), \
             patch.object(scheduler,'finished',return_value=True), \
             patch.object(scheduler,'prepare_session',return_value=True) as prepare:
            scheduler.mirror.save_state({'sessions':{'1':{}},'provisional_sessions':{}})
            self.assertEqual(len(scheduler.run_due([item],NOW)),1)
            self.assertEqual(len(scheduler.run_due([item],NOW)),1)
            self.assertEqual(prepare.call_count,2)
            self.assertTrue(scheduler.load_compute_state()['sessions']['1']['incomplete'])

    def test_sync_uses_same_project_site_checkout_and_apply(self):
        with TemporaryDirectory() as directory:
            root=Path(directory)/'local'; target=Path(directory)/'site'
            for folder in (root,target):
                (folder/'.openai').mkdir(parents=True)
                (folder/'.openai'/'hosting.json').write_text(json.dumps({'project_id':'test-site'}))
            (target/'scripts').mkdir()
            (target/'scripts'/'sync-prepared-sessions.mjs').write_text('// test')
            with patch.object(scheduler,'ROOT',root), patch.dict('os.environ',{'APEX_SITE_CHECKOUT':str(target)}), \
                 patch.object(scheduler.shutil,'which',return_value='node'), patch.object(scheduler.subprocess,'run') as run:
                scheduler.sync_prepared()
                args=run.call_args.args[0]
                self.assertEqual(args[-5::2],['--from','--to','--apply'])
                self.assertEqual((Path(args[-4]),Path(args[-2])),(root,target))
                (target/'.openai'/'hosting.json').write_text(json.dumps({'project_id':'different'}))
                with self.assertRaises(RuntimeError): scheduler.sync_prepared()
                self.assertEqual(run.call_count,1)

    def test_partial_calculation_still_stages_export_but_failure_propagates(self):
        item={'year':2026,'session_name':'Qualifying'}
        event={'name':'Test GP','round':1}
        response=MagicMock()
        response.__enter__.return_value=response
        with patch.object(scheduler.server,'event_calendar',return_value=[event]), \
             patch.object(scheduler,'event_for_session',return_value=(event,'Qualifying')), \
             patch.object(scheduler.shutil,'which',return_value='node'), \
             patch.object(scheduler,'urlopen',return_value=response), \
             patch.object(scheduler.json,'load',return_value={'mode':'local'}), \
             patch.object(scheduler,'revisions',return_value={}), \
             patch.object(scheduler.subprocess,'run',side_effect=[None,None,None,subprocess.CalledProcessError(2,'precompute'),None]) as run, \
             patch.object(scheduler,'sync_prepared') as sync, \
             patch.object(scheduler,'publish_prepared') as publish:
            with self.assertRaises(subprocess.CalledProcessError): scheduler.prepare_session(item,False)
            sync.assert_called_once()
            # Validated captures are published to the live Site even when derived results are partial.
            publish.assert_called_once()
            self.assertEqual(run.call_args_list[2].args[0][-3:], ['2026', '--gp', 'Test GP'])
            self.assertTrue(str(run.call_args_list[2].args[0][1]).endswith('build-track-profiles.mjs'))
            # The Season hub snapshot is refreshed even when derived results are partial.
            snapshot=run.call_args_list[-1]
            self.assertTrue(str(snapshot.args[0][1]).endswith('snapshot-season.mjs'))
            self.assertEqual(snapshot.kwargs['env']['APEX_LOCAL_API_PORT'],'8000')

    def test_plan_waits_40_minutes_and_ignores_cancelled_and_far_events(self):
        sessions = [session(1, NOW + timedelta(hours=2)), session(2, NOW + timedelta(days=9)),
                    session(3, NOW + timedelta(hours=1), cancelled=True)]
        self.assertEqual(scheduler.planned_starts(sessions, NOW), [NOW + timedelta(hours=2, minutes=40)])

    def test_finish_requires_race_control_or_results(self):
        with patch.object(scheduler.server, 'openf1', return_value=[]):
            self.assertFalse(scheduler.finished(session(1, NOW)))
        with patch.object(scheduler.server, 'openf1', side_effect=lambda endpoint, **kw: [{'flag': 'CHEQUERED'}] if endpoint == 'race_control' else []):
            self.assertTrue(scheduler.finished(session(1, NOW)))

    def test_plan_keeps_a_check_that_fell_due_recently_but_not_an_old_one(self):
        items = [session(1, NOW - timedelta(hours=1)), session(2, NOW - timedelta(hours=11))]
        self.assertEqual(scheduler.planned_starts(items, NOW), [NOW - timedelta(minutes=20)])

    def test_each_session_gets_exactly_one_trigger_and_the_installer_does_not_repeat_it(self):
        items = [session(n, NOW + timedelta(hours=n)) for n in range(1, 5)]
        starts = scheduler.planned_starts(items, NOW)
        self.assertEqual(len(starts), 4)
        self.assertEqual(len(set(starts)), 4)
        installer = (Path(scheduler.__file__).parent / 'install-session-archive-task.ps1').read_text(encoding='utf-8')
        self.assertNotIn('RepetitionInterval', installer)
        self.assertNotIn('RepetitionDuration', installer)

    def test_a_session_is_not_checked_before_the_delay_has_passed(self):
        items = [session(1, NOW - timedelta(minutes=39)), session(2, NOW - timedelta(minutes=41))]
        with patch.object(scheduler.mirror, 'acquire_watch_lock', return_value=False), \
             patch.object(scheduler, 'finished', return_value=False) as finished, \
             patch.object(scheduler.mirror, 'load_state', return_value={'sessions': {}}):
            scheduler.run_due(items, NOW)
        self.assertEqual([call.args[0]['session_key'] for call in finished.call_args_list], [2])

    def test_a_live_session_401_falls_back_to_the_saved_schedule(self):
        import urllib.error
        live = urllib.error.HTTPError('x', 401, 'Unauthorized', {}, None)
        with TemporaryDirectory() as directory, patch.object(scheduler.server, 'RAW_ROOT', Path(directory)):
            sessions = [session(1, NOW)]
            with patch.object(scheduler.server, 'openf1', return_value=sessions):
                self.assertEqual(scheduler.schedule(2026), sessions)
            with patch.object(scheduler.server, 'openf1', side_effect=live):
                self.assertEqual(scheduler.schedule(2026), sessions, 'the saved list is used while OpenF1 refuses')
                with self.assertRaises(urllib.error.HTTPError):
                    scheduler.schedule(2027)  # nothing saved for this year: the error is real

    def test_testing_time_adjustments_require_matching_day_and_key(self):
        item = dict(session_key=50, session_name='Day 1', date_start='2027-02-24T08:00:00Z')
        event = dict(name='Pre-Season Testing', round=90, testing=True, testing_keys={'Day 1':50},
                     session_dates={'Day 1':'2027-02-24T07:00:00Z'})
        self.assertEqual(scheduler.event_for_session(item,[event]),(event,'Day 1'))
        for other in [dict(item, session_key=51),dict(item,date_start='2027-03-03T08:00:00Z')]:
            with self.assertRaises(ValueError):
                scheduler.event_for_session(other,[event])

    def test_event_match_uses_exact_session_time(self):
        item = {**session(1, NOW), 'date_start': (NOW - timedelta(hours=1)).isoformat()}
        event = {'name': 'Test GP', 'round': 2, 'session_dates': {'Practice 1': item['date_start']}}
        self.assertEqual(scheduler.event_for_session(item, [event]), (event, 'Practice 1'))
        with self.assertRaises(ValueError):
            scheduler.event_for_session(item, [event, event])

    def test_no_download_before_finish_or_when_provisional_ready(self):
        items = [session(1, NOW - timedelta(hours=1))]
        with TemporaryDirectory() as directory, patch.object(scheduler.server, 'RAW_ROOT', Path(directory)), \
             patch.object(scheduler.mirror, 'acquire_watch_lock', return_value=None), \
             patch.object(scheduler.mirror, 'run_once') as run, patch.object(scheduler, 'finished', return_value=False):
            scheduler.run_due(items, NOW)
            run.assert_not_called()
            scheduler.mirror.save_state({'sessions': {}, 'provisional_sessions': {'1': {'ready': True}}})
            scheduler.run_due(items, NOW)
            run.assert_not_called()

    def test_failed_provisional_capture_retries_and_final_refresh_is_due(self):
        items = [session(1, NOW - timedelta(hours=1)), session(2, NOW - timedelta(hours=7))]
        with TemporaryDirectory() as directory, patch.object(scheduler.server, 'RAW_ROOT', Path(directory)), \
             patch.object(scheduler.mirror, 'acquire_watch_lock', return_value=None), \
             patch.object(scheduler.mirror, 'run_once') as run, patch.object(scheduler, 'prepare_session'), \
             patch.object(scheduler, 'finished', return_value=True):
            scheduler.mirror.save_state({'sessions': {}, 'provisional_sessions': {'1': {'ready': False}, '2': {'ready': True}}})
            scheduler.run_due(items, NOW)
            self.assertEqual(run.call_count, 2)

    def test_settled_archive_prepares_once_and_records_completion(self):
        item = session(1, NOW - timedelta(hours=7))
        with TemporaryDirectory() as directory, patch.object(scheduler.server, 'RAW_ROOT', Path(directory)), \
             patch.object(scheduler.mirror, 'acquire_watch_lock', return_value=None), \
             patch.object(scheduler, 'prepare_session') as prepare, patch.object(scheduler, 'finished', return_value=True):
            scheduler.mirror.save_state({'sessions': {'1': {}}, 'provisional_sessions': {}})
            scheduler.run_due([item], NOW)
            scheduler.run_due([item], NOW)
            prepare.assert_called_once_with(item, True)
            self.assertEqual(scheduler.load_compute_state()['sessions']['1']['phase'], 'final')

    def test_failed_preparation_is_not_recorded_and_is_retried(self):
        item = session(1, NOW - timedelta(hours=7))
        with TemporaryDirectory() as directory, patch.object(scheduler.server, 'RAW_ROOT', Path(directory)), \
             patch.object(scheduler.mirror, 'acquire_watch_lock', return_value=None), \
             patch.object(scheduler, 'prepare_session', side_effect=RuntimeError('not ready')) as prepare, \
             patch.object(scheduler, 'finished', return_value=True):
            scheduler.mirror.save_state({'sessions': {'1': {}}, 'provisional_sessions': {}})
            self.assertEqual(len(scheduler.run_due([item], NOW)),1)
            self.assertEqual(len(scheduler.run_due([item], NOW)),1)
            self.assertEqual(prepare.call_count, 2)
            self.assertNotIn('1', scheduler.load_compute_state()['sessions'])


if __name__ == '__main__':
    unittest.main()
