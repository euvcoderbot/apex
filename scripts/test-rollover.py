"""Check the reviewed schedule and a simulated post-race publication."""
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from season_rollover import calendar_for, publication_gaps


class Rollover(unittest.TestCase):
    def test_inventory(self):
        plan = json.loads((ROOT/'assets/data/preseason/2027.json').read_text(encoding='utf8'))
        self.assertEqual(len(plan['drivers']),22)
        self.assertEqual(len(plan['teams']),11)
        self.assertEqual(len({s['key'] for r in plan['rounds']+plan['testing'] for s in r['sessions']}),124)
        events = calendar_for(2027, lambda _: [])
        self.assertEqual([e['round'] for e in events], [*range(1,25),90])
        self.assertEqual(len(events[-1]['sessions']),4)
        self.assertTrue(events[-1]['testing'])
        self.assertEqual(events[0]['date'],'2027-03-14')
        self.assertEqual(events[21]['date'],'2027-11-20')
        self.assertEqual(calendar_for(2027,lambda _: [dict(name='Updated')])[0]['name'],'Updated')
        self.assertEqual(calendar_for(2026,lambda _: []),[])

    def test_health(self):
        now = datetime(2027,3,15,tzinfo=timezone.utc)
        race = dict(year=2027,session_name='Race',session_key=1,apex_event='Bahrain Grand Prix',date_end='2027-03-14T17:00:00Z')
        self.assertFalse(publication_gaps([race],now.replace(month=1),None))
        self.assertFalse(publication_gaps([{**race,'is_cancelled':True}],now,None))
        missing = publication_gaps([race],now,lambda _: {})[0]['missing']
        self.assertEqual(missing,['/api/session','/api/performance','/api/performance/pits','telemetry'])
        entries=['2027:Bahrain Grand Prix:Race:VER']
        for path, code in [('session','Race'),('performance','R'),('performance/pits','')]:
            entries.append('/api/'+path+'?year=2027&gp=Bahrain+Grand+Prix&session='+code)
        self.assertFalse(publication_gaps([race],now,lambda _:entries))

if __name__ == '__main__':
    unittest.main()
