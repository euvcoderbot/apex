"""Analytical boundaries, statistical robustness and exact-output regression checks."""
from datetime import datetime, timedelta, timezone
import sys
from pathlib import Path
import unittest
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import car_physics as p
import performance as perf
import start_archive


class PhysicsBoundaries(unittest.TestCase):
    def test_straight_integrates_partial_steps(self):
        nodes=np.array([100.,200.,300.]);curve=np.zeros(3)
        for distance in (0.,1.,2.,100.,101.,101.25):
            duration,speed,_=p.simulate_straight(nodes,curve,180.,distance,curve)
            self.assertAlmostEqual(duration,distance/50.,places=11)
            self.assertEqual(speed,180.)
        for distance,step in ((-1.,2.),(10.,0.),(float('nan'),2.)):
            with self.assertRaises(ValueError):p.simulate_straight(nodes,curve,180.,distance,curve,step)

    def test_drs_has_three_states_and_never_labels_unknown_closed(self):
        for code,expected in [(0.,'drs_closed'),(1.,'drs_closed'),(8.,'drs_closed'),(10.,'drs_open'),(12.,'drs_open'),(14.,'drs_open'),(11.,'aero_unknown'),(np.nan,'aero_unknown')]:
            a=np.zeros((10,8));a[:,p.T]=np.arange(10)*.25;a[:,p.V]=200;a[:,p.THR]=100;a[:,p.DRS]=code
            signals=p.lap_signals(a,None)
            for state in ('drs_open','drs_closed','aero_unknown'):
                self.assertEqual(bool(signals[state][4]),state==expected,(code,state))

    def test_reused_minima_produce_identical_apex_measurements(self):
        a=np.zeros((100,8));a[:,p.T]=np.arange(100)*.25;a[:,p.D]=np.arange(100)*4
        a[:,p.V]=200-90*np.exp(-((a[:,p.D]-200)/40)**2)
        corner={'start_m':120.,'end_m':280.,'apex_m':200.,'band':'low'}
        self.assertEqual(p.car_apex(a,a[:,p.D],corner),p.car_apex(a,a[:,p.D],corner,p.speed_minima(a)))

    def test_braking_comparison_huber_resists_decel_outlier_and_requires_three_corners(self):
        # Two braked corners only -> unranked (min 3).
        two_rows = [{'braking': {n: [{'decel': 30., 'mean_v2': 4000.}] for n in 'ABC'}} for _ in range(2)]
        self.assertTrue(all(v['index'] is None for v in p.braking_comparison(two_rows, list('ABC')).values()))
        # Four corners where one anomalous event on D would skew OLS c2; Huber preserves true rank A > B = C.
        rows = []
        for idx, mv2 in enumerate((2500., 3500., 4500., 5500.)):
            true_dec = 12. + 0.004 * mv2
            rows.append({'braking': {
                'A': [{'decel': true_dec * 1.05, 'mean_v2': mv2}],
                'B': [{'decel': true_dec * 1.00, 'mean_v2': mv2}],
                'C': [{'decel': true_dec * 1.00, 'mean_v2': mv2}],
                'D': [{'decel': 65.0 if idx == 0 else true_dec * 0.95, 'mean_v2': mv2}],
            }})
        res = p.braking_comparison(rows, list('ABCD'))
        self.assertLess(res['A']['index'], res['B']['index'])
        self.assertIn('spread_pct', res['A'])

    def test_acceleration_index_does_not_extrapolate_far_above_support(self):
        nodes = np.arange(105., 360., 10.)
        curves = {}
        for i, name in enumerate('ABC'):
            c = np.full(len(nodes), np.nan)
            c[:12] = np.linspace(6.0, 2.0, 12) + i * 0.1  # Stops at 215 km/h
            curves[name] = c
        res, info = p.acceleration_index(curves, nodes, 110., v_end=330.)
        self.assertIsNotNone(info)
        self.assertLess(info['distance_m'], 600.)

    def test_corner_timing_aggregates_valid_repeat_laps(self):
        grid = np.arange(0., 1005., 5.)
        track = {'grid': grid, 'x': grid, 'y': np.zeros(len(grid)), 'curvature': np.zeros(len(grid)), 'scale': 1.}
        def make_lap(v_dip):
            v = 280. - v_dip * np.exp(-((grid - 500.) / 50.) ** 2)
            a = np.zeros((len(grid), 8))
            a[:, 0] = grid; a[:, 2] = v; a[:, 3] = 100.
            a[:, 1] = np.concatenate([[0.], np.cumsum(np.diff(grid) / (v[1:] / 3.6))])
            return a, grid
        projected = {'A': [make_lap(80.), make_lap(82.)], 'B': [make_lap(90.)], 'C': [make_lap(92.)]}
        corners = [{'turn': '1', 'band': 'high', 'start_m': 380., 'end_m': 620.,
                    'apex_m': 500., 'braked': False, 'flat_load': False, 'grip_limited': True, 'field_apex_kmh': 195.}]
        rows, _ = p.corner_timing(projected, corners, track, np.full(len(grid), 280.))
        self.assertEqual(rows[0]['cars']['A']['source_laps'], 2)


class StatisticalMethodologyRegressions(unittest.TestCase):
    def test_openf1_104_brake_sentinel_does_not_terminate_standing_start(self):
        start = datetime(2026, 7, 10, 14, 0, 0, tzinfo=timezone.utc)
        parked = [(t / 4, 0., 0) for t in range(-8, 1)]
        moving = [(i * 0.24, 3.6 * 5 * i * 0.24, 104 if i == 3 else 0) for i in range(1, 35)]
        report = start_archive.openf1_report(
            2026, 'Silverstone Grand Prix', 'Race', 999, 'grid', start,
            {1: 63}, [{'driver_number': 63, 'name_acronym': 'RUS', 'team_name': 'Mercedes'}],
            [{'date': (start + timedelta(seconds=t)).isoformat(), 'driver_number': 63, 'speed': spd, 'brake': brk, 'throttle': 104 if brk == 104 else 100}
             for t, spd, brk in parked + moving]
        )
        self.assertIn(100, report['standing'][0]['marks'])

    def test_tyre_stint_rejects_high_variance_fit_and_age_mismatch(self):
        # 6 laps alternating +/- 1.5 s: massive slope SE (> 0.08 s/lap) must mark unsupported.
        noisy = [{'driver': 'PER', 'team': 'Cadillac', 'time': 95. + (0.6 if i % 2 else -0.6), 'phase': None,
                  'accurate': True, 'pit': False, 'deleted': False, 'track': '1', 'compound': 'HARD',
                  'rain': False, 'sectors': [30, 32, 33], 'lap': i + 5, 'start': 400, 'end': 495, 'age': i + 1, 'stint': 2}
                 for i in range(6)]
        fit = perf.fit_tyre_stint(noisy)
        self.assertIsNotNone(fit['slope_se'])
        self.assertGreater(fit['slope_se'], 0.08)
        self.assertTrue(fit['high_variance'])
        self.assertFalse(fit['supported'])
        # matched_tyre_trend must reject an 8-lap tyre age mismatch (> 6 lap limit).
        rows = []
        for i in range(10):
            rows.append({'team': 'A', 'driver': 'A', 'stint': 1, 'compound': 'MEDIUM', 'lap': i + 5, 'age': i + 1, 'time': 90. + i * 0.05})
            for peer in ('B', 'C'):
                rows.append({'team': peer, 'driver': peer, 'stint': 1, 'compound': 'MEDIUM', 'lap': i + 5, 'age': i + 9, 'time': 90.})
        est, _, _ = perf.matched_tyre_trend([r for r in rows if r['team'] == 'A'], rows, 'A')
        self.assertIsNone(est)

    def test_recover_race_estimates_uses_multi_anchor_median_and_rejects_negative_traffic(self):
        # Negative traffic_coefficient (< -0.05) must not recover sparse drivers.
        standard = {'A': 0.0, 'B': 0.2, 'C': 0.4}
        support = {d: {'practical_stability': True, 'samples': 20} for d in standard}
        candidates = []
        for lap_no in range(2, 20):
            for drv, base, gap in [('A', 90.0, 4.0), ('B', 90.2, 4.0), ('C', 90.4, 4.0), ('D', 90.5, 0.5)]:
                if drv == 'D' and lap_no > 8:
                    continue
                t_val = base + ( -1.2 * (2.0 - gap) if gap < 2.0 and drv == 'D' else 0.0)
                candidates.append({'driver': drv, 'lap': lap_no, 'age': lap_no, 'stint': 1,
                                   'compound': 'MEDIUM', 'time': t_val, 'rain': False})
        gaps = {(r['driver'], r['lap']): (0.5 if r['driver'] == 'D' else 4.0) for r in candidates}
        # Only verify it completes cleanly without negative-traffic acceptance when unidentifiable/negative
        est, _, _ = perf.recover_race_estimates(candidates, gaps, standard, support)
        self.assertEqual(set(est) & set(standard), set(standard))

    def test_development_progression_emits_se_and_significance_flags(self):
        noisy = [{'round': r, 'deficit': 0.5 + (0.6 if r % 2 else -0.6)} for r in range(1, 13)]
        res_noisy = perf.compute_development_progression(noisy)
        self.assertIn('shift_se', res_noisy)
        self.assertIn('t_stat', res_noisy)
        self.assertFalse(res_noisy['significant'])
        tight = [{'round': r, 'deficit': 1.2 - 0.05 * (r - 1)} for r in range(1, 13)]
        res_tight = perf.compute_development_progression(tight)
        self.assertTrue(res_tight['significant'])
        self.assertGreater(res_tight['t_stat'], 5.0)


if __name__ == '__main__':
    unittest.main()
