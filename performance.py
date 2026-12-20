"""Request-scoped car comparisons. No persisted or cross-request data cache.

Keep measurements separate from interpretations: timing-line gaps are not
continuous traffic measurements, and observed corner speed is not downforce.
Strict adherence to observable physical telemetry and versioned FIA envelopes.
"""
from collections import Counter, defaultdict
from statistics import median
import math
import numpy as np

from fia_energy_params import get_fia_energy_envelope
from tyre_history import reconcile
from lap_rules import DRY_COMPOUNDS, TELEMETRY_CANDIDATE_RATIO, clean
from pace_models import tyre_curve, compound_age_basis, qualifying_conditions
from telemetry_sources import observed_brake, observed_throttle

TYRE_FUEL_GAIN_S_PER_LAP = 0.060  # Explicit approximation, not a measured fuel load.


def number(value):
    try:
        value = value.total_seconds() if hasattr(value, 'total_seconds') else float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def slope(points):
    if len(points) < 6 or max(x for x, _ in points) - min(x for x, _ in points) < 5:
        return None
    # Theil–Sen is resistant to individual slow laps. Limit pairs deterministically.
    return median((b[1]-a[1])/(b[0]-a[0]) for i, a in enumerate(points)
                  for b in points[i+1:] if b[0] != a[0])


def tyre_comparisons(teams, dry, gaps, year):
    """Within-pair contrasts. Never splice a changing field into a single slope."""
    lookup = {(r['driver'], r['lap']): r for r in dry}
    runs = []
    for name, team in teams.items():
        for s in team.get('tyre_age_stints', []):
            if not s.get('supported') or not s.get('stable_condition_screen'):
                continue
            rows = []
            for pt in s['points']:
                key = (s['driver'], pt['lap'])
                r = lookup.get(key)
                if r and r['age'] == pt['age'] and r['compound'] == s['compound']:
                    rows.append(dict(r, gap=gaps.get(key)))
            if len(rows) >= 6:
                runs.append((name, s, sorted(rows, key=lambda r: r['lap'])))

    # Within-driver changes remove base pace. Jointly fit current and previous
    # proximity using bounded, robust regression within this event only.
    changes = []
    for _, _, rows in runs:
        last = None
        speeds = [r['speed_st'] for r in rows if r.get('speed_st')]
        mid = median(speeds) if len(speeds) >= 6 else None
        limit = max(8, 4*median(abs(x-mid) for x in speeds)) if mid else None
        for r in rows:
            gap = r['gap']
            r['near'] = max(0, 1-gap/2) if gap is not None and gap >= 0 else None
            r['lag'] = last['near'] if last and last['lap']+1 == r['lap'] else None
            r['speed_flag'] = bool(year and year >= 2026 and mid and r.get('speed_st')
                                   and abs(r['speed_st']-mid) > limit)
            if last and None not in (r['near'], r['lag'], last['lag']):
                changes.append([r['near']-r['lag'], r['lag']-last['lag'], r['time']-last['time']])
            last = r
    cost = lag = None
    if len(changes) >= 30:
        x, z, y = np.array(changes).T
        X = np.column_stack((np.ones(len(y)), x, z))
        if sum(abs(x) >= .25) >= 15 and np.linalg.matrix_rank(X) == 3:
            w = np.ones(len(y))
            for _ in range(5):
                b = np.linalg.lstsq(X*w[:, None], y*w, rcond=None)[0]
                w = np.sqrt(.4 / np.maximum(.4, abs(y-X@b)))
            cost, lag = (float(v) for v in np.clip(b[1:], 0, 1))
    for _, _, rows in runs:
        for r in rows:
            r['net'] = r['time']-(cost or 0)*(r['near'] or 0)-(lag or 0)*(r['lag'] or 0)

    def slope(rows, field='net'):
        return tyre_age_slope([(r['age'], r[field]) for r in rows])

    for name, s, rows in runs:
        # Segments are already split at neutralisations. Use established
        # running for comparisons and retain early ages for warm-up evidence.
        a = {r['lap']: r for r in rows if r['age'] >= 4}
        peers, contrasts = {}, defaultdict(list)
        for other, t, rivals in runs:
            if other == name or t['compound'] != s['compound']:
                continue
            prior = [r for r in rivals if r['lap'] <= rows[-1]['lap'] and r['age'] >= 4]
            if len(prior) >= 7 and prior[-1]['lap'] >= rows[-1]['lap']-5:
                peers[t['driver']] = slope(prior, 'time')
            pairs = [(a[b['lap']], b) for b in rivals if b['lap'] in a and b['age'] >= 4
                     and abs(a[b['lap']]['age']-b['age']) <= 3
                     and a[b['lap']]['near'] is not None and b['near'] is not None]
            if len(pairs) < 6:
                continue
            def delta(sample, field='net'):
                return tyre_age_slope([(r['lap'], r[field]-b[field]) for r,b in sample]) if len(sample) >= 6 else None
            stable = [(r,b) for r,b in pairs if not r['speed_flag'] and not b['speed_flag']]
            clear = [(r,b) for r,b in pairs if min(r['gap'], b['gap']) > 2]
            diffs = [r['net']-b['net'] for r,b in pairs]
            contrasts[other].append(dict(rate=delta(pairs), raw=delta(pairs,'time'),
                stable=delta(stable), clear=delta(clear,'time'), initial=median(diffs[:3]),
                total=sum(diffs), retention=median(diffs[-3:])-median(diffs[:3]),
                count=len(pairs), span=pairs[-1][0]['lap']-pairs[0][0]['lap']))
        def aggregate(key):
            values = [[c[key] for c in group if c[key] is not None] for group in contrasts.values()]
            values = [median(v) for v in values if v]
            return median(values) if len(values) >= 2 else None

        late = slope(rows[-5:]) if len(rows) >= 10 else None
        early = slope(rows[:5]) if late is not None else None
        cliff = None
        if len(rows) >= 12:
            before = slope(rows[:-5])
            offset = median(r['net']-before*r['age'] for r in rows[:-5])
            if late-before >= .15 and all(r['net']-offset-before*r['age'] > .5 for r in rows[-3:]):
                cliff = rows[-5]['age']
        trained = list(a.values())
        raw = slope(trained, 'time') if len(trained) >= 7 else None
        forecast = None
        if raw is not None and len(peers) >= 3:
            trend = (raw+median(peers.values()))/2
            intercept = median(r['time']-trend*r['age'] for r in trained)
            forecast = [intercept+trend*(rows[-1]['age']+i) for i in (1,2,3)]
        s['comparison'] = dict(
            **{k: aggregate(k) for k in ('rate','raw','stable','clear','initial','total','retention','count','span')},
            rivals=len(contrasts), laps=len(rows), known=sum(r['near'] is not None for r in rows),
            traffic=cost, lag=lag, flagged=sum(r['speed_flag'] for r in rows),
            traps=sum(bool(r.get('speed_st')) for r in rows), forecast=forecast,
            warmup=slope([r for r in rows if r['age'] <= 5]), late=late,
            acceleration=late-early if late is not None else None, cliff=cliff,
            observed=slope(rows,'time'), start=median(r['time'] for r in rows[:3]))


def tyre_age_slope(points):
    """Robust within-stint seconds gained/lost per additional tyre-age lap."""
    if len(points) < 3 or max(x for x, _ in points)-min(x for x, _ in points) < 2:
        return None
    return float(median((b[1]-a[1])/(b[0]-a[0]) for i, a in enumerate(points)
                        for b in points[i+1:] if b[0] != a[0]))


def local_tyre_curve(rows, rate):
    """Within-run interpolation only. Fixed neighbour count adapts age span to data density."""
    if len(rows) < 10:
        return None
    x = np.array([r['age'] for r in rows], float)
    residual = np.array([r['time'] for r in rows])-rate*x
    curve = []
    for age in x:
        nearest = np.argsort(abs(x-age), kind='stable')[:5]
        curve.append({'age':float(age), 'time':float(rate*age+np.median(residual[nearest]))})
    lo, hi = len(x)//4, len(x)-1-len(x)//4
    trend = (curve[hi]['time']-curve[lo]['time'])/(x[hi]-x[lo])
    return {'curve':curve, 'net_s_per_lap':float(trend), 'age_span':[float(x[lo]),float(x[hi])],
            'neighbours':5}


def condition_screen(rows, year, event):
    # Lap numbers are approximate for lapped cars. A lone early switch is
    # evidence of uncertainty, not sufficient reason to discard the field.
    groups = defaultdict(list)
    for r in rows:
        if r.get('lap'):
            groups[int(r['lap'])].append(r)
    rain, mixed, isolated, interrupted, stops = set(), set(), set(), set(), set()
    for lap, group in groups.items():
        wet = {r['driver'] for r in group if r.get('compound') in WET_TYRES}
        if wet:
            (mixed if len(wet)>=max(2,math.ceil(.2*len(group))) else isolated).add(lap)
        if any(r.get('rain') is True for r in group):
            rain.add(lap)
        if any(r.get('neutralised') or r.get('red_flag') or any(c in str(r.get('track')) for c in '4567') for r in group):
            interrupted.add(lap)
        if sum(bool(r.get('pit')) for r in group)>=max(3,math.ceil(.25*len(group))):
            stops.add(lap)
    # F1 lap 23 incident video reports light rain despite zero rainfall samples.
    report = {23} if year==2025 and event=='Dutch Grand Prix' and 23 in groups else set()
    transitions = {n+1 for n in rain|mixed|interrupted|report if n+1 in groups}
    strict = rain|mixed|isolated|report|transitions|stops|interrupted
    return dict(rain=sorted(rain), wet_field=sorted(mixed), isolated_wet=sorted(isolated),
                reported_rain=sorted(report), neutralised=sorted(interrupted), pit_waves=sorted(stops),
                sensitivity_exclusions=sorted(strict))


def fit_tyre_stint(laps):
    """Fit one driver's uninterrupted green stint, retaining short-run diagnostics.

    Residuals are screened around the trend, rather than around a constant lap
    time, so genuine degradation is retained. Fuel is an explicit assumption;
    race-lap and tyre-age effects cannot be independently identified within a
    single stint. No physical wear or remaining tyre-life claim is made.
    """
    laps = sorted(laps, key=lambda r: r['lap'])
    if len(laps) < 3:
        return None
    # A tyre's age must advance with race laps, including excluded laps.
    if any(b['lap'] <= a['lap'] or abs((b['age']-a['age'])-(b['lap']-a['lap'])) > .1
           for a, b in zip(laps, laps[1:])):
        return None
    typical = float(median(r['time'] for r in laps))
    # Fit across every already-screened green lap. A constant-time percentage
    # cut would discard the end of a genuinely degrading run before its trend
    # is estimated. Only deviation from that trend is an outlier here.
    candidates = laps
    initial = tyre_age_slope([(r['age'], r['time']) for r in candidates])
    if initial is None:
        return None
    intercept = float(median(r['time']-initial*r['age'] for r in candidates))
    shape = tyre_curve(candidates)
    residuals = shape['residuals']
    residual_mid = float(median(residuals))
    mad = float(median(abs(r-residual_mid) for r in residuals))
    limit = min(typical*.02, max(.75, 4*1.4826*mad))
    used = [r for r, residual in zip(candidates, residuals)
            if abs(residual-residual_mid) <= limit]
    raw = tyre_age_slope([(r['age'], r['time']) for r in used])
    if raw is None:
        return None
    # Refit only if the screen removed laps; otherwise it is the same fit.
    shape = tyre_curve(used) if len(used) != len(candidates) else shape
    shape.pop('residuals',None)
    origin = used[0]['lap']
    corrected = [(r['age'], r['time']+TYRE_FUEL_GAIN_S_PER_LAP*(r['lap']-origin)) for r in used]
    adjusted = tyre_age_slope(corrected)
    fit_intercept = float(median(r['time']-raw*r['age'] for r in used))
    spread = float(median(abs(r['time']-fit_intercept-raw*r['age']) for r in used))
    ages = [r['age'] for r in used]
    mean_age = sum(ages) / len(ages)
    ssx = sum((a - mean_age) ** 2 for a in ages)
    if len(used) >= 4 and ssx > 0:
        res_used = [r['time'] - fit_intercept - raw * r['age'] for r in used]
        rms = math.sqrt(sum(rv * rv for rv in res_used) / max(1, len(used) - 2))
        slope_se = round(rms / math.sqrt(ssx), 5)
    else:
        slope_se = None
    high_variance = slope_se is not None and slope_se > 0.08
    early = late = None
    # Delete consecutive blocks, not independent laps: adjacent lap errors are
    # correlated. This is a sensitivity diagnostic, never a confidence interval.
    sensitivity = []
    if len(used) >= 12:
        block = max(2, math.ceil(len(used)/6))
        for start in range(0, len(used), block):
            retained = used[:start]+used[start+block:]
            rate = slope([(r['age'], r['time']) for r in retained])
            if rate is not None:
                sensitivity.append(rate)
    if len(used) >= 12:
        middle = len(used)//2
        early = slope(corrected[:middle])
        late = slope(corrected[middle:])
    return {
        'raw_slope': round(raw, 5), 'fuel_adjusted_slope': round(adjusted, 5),
        'nonlinear': shape, 'local_trend': local_tyre_curve(used, raw),
        'fuel_sensitivity': {'formula':'add assumed seconds per race lap to each observed tyre-age derivative',
                            'measured_fuel':False,'identification':'fuel burn and tyre age cannot be separated inside one stint'},
        'fuel_assumption_s_per_lap': TYRE_FUEL_GAIN_S_PER_LAP,
        'min_age': int(min(ages)), 'max_age': int(max(ages)),
        'samples': len(used), 'candidate_laps': len(laps),
        'outlier_laps': len(laps)-len(used),
        'outlier_threshold_s': round(limit, 3),
        'excluded_points': [{'lap': int(r['lap']), 'age': int(r['age']),
                             'time': round(r['time'], 3),
                             'reason': 'deviation-from-stint-trend',
                             'residual_s': round(residual-residual_mid, 3)}
                            for r, residual in zip(candidates, residuals)
                            if abs(residual-residual_mid) > limit],
        'residual_spread_s': round(spread, 3),
        'slope_se': slope_se,
        'high_variance': high_variance,
        'block_sensitivity_raw': [round(min(sensitivity), 5), round(max(sensitivity), 5)] if len(sensitivity) >= 4 else None,
        'block_sensitivity_fits': len(sensitivity),
        'supported': len(used) >= 6 and max(ages)-min(ages) >= 5 and not high_variance,
        'low_sample': len(used) < 8 or max(ages)-min(ages) < 7 or high_variance,
        'used_start': min(ages) > 3,
        'early_slope': round(early, 5) if early is not None else None,
        'late_slope': round(late, 5) if late is not None else None,
        'points': [{'lap': int(r['lap']), 'age': int(r['age']),
                    'time': round(r['time'], 3)} for r in used],
    }


def tyre_condition_evidence(laps, field_rows):
    """Screen common track evolution without subtracting a rival tyre slope.

    This is an eligibility warning, not identification of physical tyre wear.
    Smooth drying can pass every ordinary residual/outlier test.
    """
    lo, hi = min(r['lap'] for r in laps), max(r['lap'] for r in laps)
    nearby = [r for r in field_rows if r.get('lap') is not None and lo-3 <= r['lap'] <= hi]
    flags = []
    if any(r.get('rain') is True or r.get('compound') in {'INTERMEDIATE', 'WET'} for r in nearby):
        flags.append('wet-or-transition-context')
    peers = defaultdict(list)
    for r in nearby:
        if lo <= r['lap'] <= hi and clean(r) and r.get('age') is not None:
            peers[(r['driver'], r.get('stint'))].append(r)
    rates = defaultdict(list)
    for (driver, _), run in peers.items():
        rate = tyre_age_slope([(r['lap'], r['time']) for r in run])
        if rate is not None and len(run) >= 4 and max(r['lap'] for r in run)-min(r['lap'] for r in run) >= 3:
            rates[driver].append(rate)
    common = float(median(median(v) for v in rates.values())) if len(rates) >= 3 else None
    if common is not None and common < -.15:
        flags.append('field-wide-rapid-improvement')
    if min(r['age'] for r in laps) <= 3:
        flags.append('warm-up-overlap')
    return {'condition_flags': flags, 'field_trend_s_per_lap': common,
            'field_trend_drivers': len(rates),
            'stable_condition_screen': not any(f != 'warm-up-overlap' for f in flags)}


def matched_tyre_trend(stint_rows, field_rows, team_name):
    """Relative tyre trend across overlapping same-compound race stints.

    Compare slopes on the same *race-lap interval*, with similar tyre age,
    against distinct rival teams. This avoids demanding simultaneous clean
    laps from several teams, which erased otherwise usable GP data. Common
    fuel burn and track evolution are largely differenced out; tyre allocation,
    traffic screens and driver management remain limitations.
    """
    if len(stint_rows) < 6:
        return None, len(stint_rows), 0
    compound = stint_rows[0]['compound']
    subject = [r for r in stint_rows if r.get('lap') is not None
               and r.get('age') is not None and r.get('time') is not None]
    peers = defaultdict(list)
    for row in field_rows:
        if (row.get('team') != team_name and row.get('compound') == compound
                and row.get('lap') is not None and row.get('age') is not None
                and row.get('time') is not None):
            peers[(row['team'], row['driver'], row['stint'])].append(row)
    estimates = {}
    for (team, _, _), rival in peers.items():
        lo = max(min(r['lap'] for r in subject), min(r['lap'] for r in rival))
        hi = min(max(r['lap'] for r in subject), max(r['lap'] for r in rival))
        if hi-lo < 5:
            continue
        mine = [r for r in subject if lo <= r['lap'] <= hi]
        theirs = [r for r in rival if lo <= r['lap'] <= hi]
        if len(mine) < 6 or len(theirs) < 6:
            continue
        if abs(median(r['age'] for r in mine)-median(r['age'] for r in theirs)) > 6:
            continue
        mine_slope = slope([(r['age'], r['time']) for r in mine])
        peer_slope = slope([(r['age'], r['time']) for r in theirs])
        if mine_slope is None or peer_slope is None:
            continue
        difference = mine_slope-peer_slope
        if abs(difference) > .5:
            continue
        candidate = (len(mine)+len(theirs), difference, {r['lap'] for r in mine})
        if team not in estimates or candidate[0] > estimates[team][0]:
            estimates[team] = candidate
    if len(estimates) < 2:
        return None, 0, len(estimates)
    matched_laps = set().union(*(candidate[2] for candidate in estimates.values()))
    if len(matched_laps) < 6:
        return None, len(matched_laps), len(estimates)
    return float(median(candidate[1] for candidate in estimates.values())), len(matched_laps), len(estimates)


def joint_tyre_slopes(stints):
    """Field-relative tyre-age slopes from one race, all cars fitted together.

    lap time = stint pace + race-lap effect + (driver x compound) * tyre age.
    The race-lap effect is shared by every car, so fuel burn and track
    evolution are estimated from the data instead of an assumed 0.060 s/lap.
    Identification comes from cars on different tyre ages on the same lap.
    Use clean-air laps only: in validation (10 races, 2026) traffic laps
    removed all car signal, while this model kept it (teammate r = +0.30).
    Returns {(driver, compound): seconds per lap of age minus that
    compound's field median}; positive means faster degradation.
    """
    rows = []
    for st in stints:
        points = st['points']
        if len(points) < 6 or max(p['age'] for p in points)-min(p['age'] for p in points) < 5:
            continue
        rows += [(st['driver'], st['stint'], st['compound'], p['lap'], p['age'], p['time']) for p in points]
    if len(rows) < 60:
        return {}
    stint_keys = sorted({(r[0], r[1]) for r in rows})
    lap_keys = sorted({r[3] for r in rows})[1:]
    slope_keys = sorted({(r[0], r[2]) for r in rows})
    si = {k: i for i, k in enumerate(stint_keys)}
    li = {k: len(stint_keys)+i for i, k in enumerate(lap_keys)}
    bi = {k: len(stint_keys)+len(lap_keys)+i for i, k in enumerate(slope_keys)}
    X = np.zeros((len(rows), len(stint_keys)+len(lap_keys)+len(slope_keys)))
    y = np.array([r[5] for r in rows], dtype=float)
    for k, r in enumerate(rows):
        X[k, si[(r[0], r[1])]] = 1
        if r[3] in li:
            X[k, li[r[3]]] = 1
        X[k, bi[(r[0], r[2])]] = r[4]
    keep = np.ones(len(rows), dtype=bool)
    for _ in range(3):
        if keep.sum() <= X.shape[1]:
            return {}
        beta = np.linalg.lstsq(X[keep], y[keep], rcond=None)[0]
        residual = y-X@beta
        centre = float(np.median(residual[keep]))
        mad = 1.4826*float(np.median(np.abs(residual[keep]-centre)))
        keep = np.abs(residual-centre) <= max(.3, 3*mad)
    Xk = X[keep]
    # Age = race lap + stint offset. Absolute slopes have a free common
    # shift. Only differences orthogonal to every null direction are valid.
    H = np.linalg.pinv(Xk, rcond=1e-10)
    null = np.eye(Xk.shape[1]) - H @ Xk
    dof = len(Xk) - Xk.shape[1] + round(np.trace(null))
    if dof < 10:
        return {}
    beta = H @ y[keep]
    sigma = np.linalg.norm(y[keep]-Xk @ beta) / math.sqrt(dof)
    out = {}
    for key, i in bi.items():
        peers = [j for (_, compound), j in bi.items()
                 if compound == key[1] and np.linalg.norm(null[i]-null[j]) < 1e-6]
        if len(peers) < 4:
            continue
        # Precision screen against the mean, robust centre for display.
        if sigma * np.linalg.norm(H[i]-H[peers].mean(axis=0)) <= .08:
            out[key] = float(beta[i]-np.median(beta[peers]))
    return out


def records(data):
    if hasattr(data, 'apex_recorded_rows'):
        return [dict(row) for row in data.apex_recorded_rows]
    import pandas as pd
    phases = {}
    if data.name in getattr(data, '_QUALI_LIKE_SESSIONS', ()):
        for index, laps in enumerate(data.laps.split_qualifying_sessions(), 1):
            if laps is not None:
                phases.update({i: f'Q{index}' for i in laps.index})
    weather = data.weather_data
    weather_times = weather['Time'].dt.total_seconds().to_numpy() if len(weather) else []
    rows = []
    for index, row in data.laps.iterrows():
        start, end = number(row.get('LapStartTime')), number(row.get('Time'))
        rain = None
        if len(weather_times) and start is not None:
            nearest = min(range(len(weather_times)), key=lambda i: abs(weather_times[i]-start))
            if abs(weather_times[nearest]-start) <= 120:
                val = weather.iloc[nearest].get('Rainfall')
                rain = bool(val) if pd.notna(val) else None
        rows.append({'driver': str(row.get('Driver')), 'number': str(row.get('DriverNumber')),
                     'team': str(row.get('Team')), 'lap': number(row.get('LapNumber')),
                     'time': number(row.get('LapTime')), 'start': start, 'end': end,
                     'compound': str(row.get('Compound')), 'age': number(row.get('TyreLife')),
                     'fresh': bool(row.get('FreshTyre')) if pd.notna(row.get('FreshTyre')) else None,
                     'stint': number(row.get('Stint')), 'phase': phases.get(index),
                     'pit': pd.notna(row.get('PitInTime')) or pd.notna(row.get('PitOutTime')),
                     'accurate': row.get('IsAccurate') is True or str(row.get('IsAccurate')) == 'True',
                     'deleted': str(row.get('Deleted')) == 'True', 'track': str(row.get('TrackStatus')),
                     'rain': rain,
                     'sectors': [number(row.get(f'Sector{i}Time')) for i in (1, 2, 3)],
                     'speed_st': number(row.get('SpeedST')),
                     'speed_fl': number(row.get('SpeedFL')),
                     'speed_i1': number(row.get('SpeedI1')),
                     'speed_i2': number(row.get('SpeedI2'))})
    return rows


def traffic_gaps(rows, leader_abbr=None):
    """Multi-checkpoint timing-line physical gap measurement comparing all on-track cars.

    Checks start line, sector 1, sector 2, and end line crossings across all on-track cars (both lead lap and lapped).
    Identifies the closest physical car ahead on track at each checkpoint. If ANY physical car is within
    < 2.0s ahead at ANY physical checkpoint, physical proximity vetoes clean air.
    """
    from bisect import bisect_left
    line_crossings = set()
    for r in rows:
        d = r.get('driver')
        if r.get('end') is not None:
            line_crossings.add((r['end'], d))
        if r.get('start') is not None:
            line_crossings.add((r['start'], d))
    crossings = sorted(line_crossings)
    times = [x[0] for x in crossings]

    # Sector checkpoints for physical proximity verification throughout the lap
    s1_crossings = []
    s2_crossings = []
    for r in rows:
        st = r.get('start')
        sec = r.get('sectors') or []
        if st is not None and len(sec) >= 3:
            if sec[0] is not None:
                s1_crossings.append((st + sec[0], r['driver']))
                if sec[1] is not None:
                    s2_crossings.append((st + sec[0] + sec[1], r['driver']))
    s1_crossings.sort()
    s2_crossings.sort()
    s1_times = [x[0] for x in s1_crossings]
    s2_times = [x[0] for x in s2_crossings]

    gaps = {}
    for row in rows:
        values = []
        is_leader = bool(leader_abbr and row.get('driver') == leader_abbr)

        # 1. Start and finish line crossings (compares against every physical car crossing the line)
        for stamp in (row.get('start'), row.get('end')):
            if stamp is None:
                break
            i = bisect_left(times, stamp) - 1
            while i >= 0 and crossings[i][1] == row['driver']:
                i -= 1
            if i < 0:
                if is_leader:
                    values.append(999.0)
                    continue
                break
            gap = stamp - times[i]
            # No nearby crossing can also mean missing timing, not clean air.
            if gap > max(60, (row.get('time') or 0) * 1.25):
                if is_leader:
                    values.append(999.0)
                    continue
                break
            values.append(gap)

        # 2. Sector 1 & 2 checkpoints for physical proximity veto across all on-track cars
        st = row.get('start')
        sec = row.get('sectors') or []
        if len(values) == 2 and st is not None and len(sec) >= 2:
            if sec[0] is not None and s1_times:
                s1_stamp = st + sec[0]
                i = bisect_left(s1_times, s1_stamp) - 1
                while i >= 0 and s1_crossings[i][1] == row['driver']:
                    i -= 1
                if i >= 0:
                    s1_gap = s1_stamp - s1_times[i]
                    if 0 < s1_gap < 60:
                        values.append(s1_gap)
                    elif is_leader and s1_gap >= 60:
                        values.append(999.0)
                elif is_leader:
                    values.append(999.0)
            if len(sec) >= 2 and sec[0] is not None and sec[1] is not None and s2_times:
                s2_stamp = st + sec[0] + sec[1]
                i = bisect_left(s2_times, s2_stamp) - 1
                while i >= 0 and s2_crossings[i][1] == row['driver']:
                    i -= 1
                if i >= 0:
                    s2_gap = s2_stamp - s2_times[i]
                    if 0 < s2_gap < 60:
                        values.append(s2_gap)
                    elif is_leader and s2_gap >= 60:
                        values.append(999.0)
                elif is_leader:
                    values.append(999.0)

        gaps[(row['driver'], row['lap'])] = min(values) if len(values) >= 2 else None
    return gaps


def compute_lap_traffic(rows, intervals=None, leader_abbr=None):
    """Whole-lap time-weighted traffic evaluation with physical proximity veto & leader/null handling."""
    timing_gaps = traffic_gaps(rows, leader_abbr=leader_abbr)
    lap_traffic = {}
    for r in rows:
        key = (r.get('driver'), r.get('lap'))
        t_gap = timing_gaps.get(key)

        lap_intervals = intervals.get(key) if intervals else None
        if lap_intervals and len(lap_intervals) >= 2:
            weights = []
            obs_gaps = []
            for item in lap_intervals:
                gap_val = item.get('gap')
                dt = float(item.get('duration', 1.0))
                if gap_val is None:
                    if leader_abbr and r.get('driver') == leader_abbr:
                        # If leader is approaching a lapped car physically within < 2.0s at a checkpoint,
                        # do not treat the interval as infinite clean air
                        if t_gap is not None and t_gap < 2.0:
                            obs_gaps.append(t_gap)
                            weights.append(dt)
                        else:
                            obs_gaps.append(999.0)
                            weights.append(dt)
                    continue
                if isinstance(gap_val, str) and (gap_val.startswith('+') or 'LAP' in gap_val):
                    obs_gaps.append(0.5)
                    weights.append(dt)
                    continue
                try:
                    num_gap = float(gap_val)
                    obs_gaps.append(num_gap)
                    weights.append(dt)
                except (ValueError, TypeError):
                    continue

            total_duration = sum(weights)
            lap_time = r.get('time') or 90.0
            coverage = total_duration / max(1.0, lap_time)
            if coverage >= 0.80 and obs_gaps:
                sorted_pairs = sorted(zip(obs_gaps, weights), key=lambda x: x[0])
                p10_target = 0.10 * total_duration
                cum = 0.0
                p10_gap = sorted_pairs[0][0]
                for g, w in sorted_pairs:
                    cum += w
                    if cum >= p10_target:
                        p10_gap = g
                        break
                exposure_20 = sum(w for g, w in zip(obs_gaps, weights) if g < 2.0) / max(0.001, total_duration)

                # Physical proximity veto: if any physical car (lead lap or lapped) crossed within < 2.0s
                # at ANY physical checkpoint, clean air is vetoed
                effective_gap = min(p10_gap, t_gap) if t_gap is not None and t_gap < 2.0 else p10_gap

                lap_traffic[key] = {
                    'gap': effective_gap,
                    'traffic_exposure_20': exposure_20,
                    'traffic_coverage': coverage,
                    'p10_gap': p10_gap,
                    'quality': 'sufficient'
                }
                continue

        lap_traffic[key] = {
            'gap': t_gap,
            'traffic_exposure_20': 1.0 if (t_gap is not None and t_gap < 2.0) else 0.0,
            'traffic_coverage': 0.0,
            'p10_gap': t_gap,
            'quality': 'checkpoint_proxy' if t_gap is not None else 'insufficient'
        }
    return lap_traffic


def race_estimates(valid, diagnostics=True, model='nonlinear', minimum_laps=10, traffic_adjusted=False):
    """Robust driver effects with shared race-lap, compound and tyre-age terms.

    Exact age matching can disconnect the leaders from the midfield. Shared
    nuisance terms allow different pit strategies without equating raw lap
    times. Reject unidentified driver contrasts instead of picking a component.
    """
    import numpy as np
    from collections import Counter
    counts = Counter(r['driver'] for r in valid if r['age'] is not None)
    drivers = sorted(d for d, n in counts.items() if n >= minimum_laps)
    selected = [r for r in valid if r['driver'] in drivers and r['age'] is not None]
    if len(drivers) < 3:
        return {}, {}
    laps = sorted({r['lap'] for r in selected})
    compounds = sorted({r['compound'] for r in selected})
    age_basis, age_specs = compound_age_basis(selected, compounds) if model in ('nonlinear','ridge') else (
        [[r['age']/10 if r['compound']==c else 0 for c in compounds] for r in selected],[(c,None) for c in compounds])
    matrix = np.array([
        [float(r['driver'] == d) for d in drivers]
        + [float(r['lap'] == lap) for lap in laps[1:]]
        + [float(r['compound'] == c) for c in compounds[1:]]
        + age_basis[i]
        + ([max(0., 2.-r['traffic_gap'])] if traffic_adjusted else [])
        for i,r in enumerate(selected)])
    target = np.log([r['time'] for r in selected])*100
    # A common unidentifiable intercept is harmless; driver contrasts must be
    # identifiable. This also handles age == race lap on single-stint fixtures.
    _, singular, vt = np.linalg.svd(matrix, full_matrices=matrix.shape[0] < matrix.shape[1])
    rank = int(np.sum(singular > singular[0]*1e-10))
    null = vt[rank:]
    if len(null) and np.max(np.abs(null[:, :len(drivers)]-null[:, :1])) > 1e-6:
        # Null-space signatures identify which driver *contrasts* remain
        # estimable. A separate late/retired driver must not erase a connected
        # A/B/C comparison. Only one identifiable group receives a shared zero.
        groups = []
        for i, driver in enumerate(drivers):
            group = next((g for g in groups if np.max(np.abs(
                null[:, i]-null[:, drivers.index(g[0])])) <= 1e-6), None)
            if group is None:
                groups.append([driver])
            else:
                group.append(driver)
        groups.sort(key=lambda g: (-len(g), -sum(counts[d] for d in g), g))
        if len(groups[0]) < 3:
            return {}, {d: {'identifiable': False, 'samples': counts[d],
                           'reason': 'No identifiable comparison group of three drivers',
                           'comparison_groups': groups} for d in drivers}
        retained = set(groups[0])
        estimates, support = race_estimates([r for r in selected if r['driver'] in retained], diagnostics, model,
                                          minimum_laps, traffic_adjusted)
        for d in drivers:
            support.setdefault(d, {'identifiable': False, 'samples': counts[d],
                                   'reason': 'Disconnected race-pace comparison group'})
            support[d]['comparison_groups'] = groups
        return estimates, support
    weights = np.ones(len(selected))
    converged = False
    previous = None
    for iteration in range(200 if model=='ridge' else 60):
        root = np.sqrt(weights)
        design, response = matrix*root[:, None], target*root
        if model == 'ridge':
            # Light penalty on age columns only. Rank checks use unpenalized data.
            age_start = len(drivers) + len(laps) + len(compounds) - 2
            penalty = np.eye(matrix.shape[1])[age_start:age_start+len(age_specs)]
            design = np.vstack([design,penalty])
            response = np.r_[response,np.zeros(len(penalty))]
        solution = np.linalg.lstsq(design, response, rcond=None)[0]
        residual = target-matrix@solution
        scale = max(.05, 1.4826*float(np.median(np.abs(residual-np.median(residual)))))
        weights = np.minimum(1, 1.5*scale/np.maximum(np.abs(residual), 1e-9))
        # Give slow robust fits more iterations before rejecting an entire cohort.
        tolerance = 1e-6 if iteration >= 60 else 1e-7
        if previous is not None and np.max(np.abs(matrix@(solution-previous))) < tolerance:
            converged = True
            break
        previous = solution.copy()
    base = min(solution[:len(drivers)])
    estimates = {d: float(np.expm1((v-base)/100)*100)
                 for d, v in zip(drivers, solution)}
    # Practical contrast stability, beyond a binary matrix-rank test. This
    # noise-amplification diagnostic is not a statistical confidence interval.
    inverse = np.linalg.pinv(matrix*np.sqrt(weights)[:, None], rcond=1e-10)
    anchor = int(np.argmin(solution[:len(drivers)]))
    gains = {d: float(np.linalg.norm(inverse[i]-inverse[anchor])) for i, d in enumerate(drivers)}
    res_centre = float(np.median(residual))
    res_sigma = max(.03, 1.4826 * float(np.median(np.abs(residual - res_centre))))
    deletion = defaultdict(list)
    if diagnostics:
        runs = Counter((r['driver'], r.get('stint')) for r in selected)
        for run in runs:
            remaining = [r for r in selected if (r['driver'], r.get('stint')) != run]
            alternative, _ = race_estimates(remaining, diagnostics=False, model=model,
                                            minimum_laps=minimum_laps, traffic_adjusted=traffic_adjusted)
            anchor_driver = drivers[anchor]
            if anchor_driver not in alternative:
                continue
            for d in drivers:
                if d in alternative:
                    contrast = ((100+alternative[d])/(100+alternative[anchor_driver])-1)*100
                    deletion[d].append(contrast)
    support = {}
    for d in drivers:
        observed = [r for r in selected if r['driver'] == d]
        support[d] = {
            'identifiable': True, 'converged': converged, 'iterations': iteration+1,
            'comparison_group': drivers,
            'age_model': model, 'age_basis': age_specs,
            'traffic_adjusted': traffic_adjusted,
            'traffic_coefficient': float(solution[-1]) if traffic_adjusted else None,
            'traffic_gap_range': [min(r['traffic_gap'] for r in observed), max(r['traffic_gap'] for r in observed)] if traffic_adjusted else None,
            'supported_age_ranges': {c:[min(r['age'] for r in observed if r['compound']==c),max(r['age'] for r in observed if r['compound']==c)] for c in {r['compound'] for r in observed}},
            'samples': counts[d],
            'contrast_noise_gain': gains[d],
            'contrast_se': round(gains[d] * res_sigma, 4),
            'practical_stability': converged and gains[d] <= 10 and (gains[d] * res_sigma <= 1.5),
            'leave_stint_out_range': [min(deletion[d]), max(deletion[d])] if deletion[d] else None,
            'leave_stint_out_fits': len(deletion[d]),
            'residual_by_stint': {str(stint): float(np.median(np.abs(residual[
                [r['driver'] == d and r.get('stint') == stint for r in selected]])))
                for stint in {r.get('stint') for r in observed}},
            'residual_spread': float(np.median(np.abs(residual[[r['driver'] == d for r in selected]]))),
            'stints': len({r.get('stint') for r in observed}),
            'compounds': sorted({r['compound'] for r in observed}),
            'race_lap_range': [int(min(r['lap'] for r in observed)), int(max(r['lap'] for r in observed))],
        }
    return estimates, support


def recover_race_estimates(candidates, gaps, standard, standard_support):
    """Recover sparse drivers against the unchanged well-sampled reference.

    Five to nine clear-air laps can support a provisional contrast. If no such
    contrast exists, fit the known-traffic laps with one shared linear proximity
    term below two seconds. Its zero is a modelled clear-air counterfactual,
    not a measured fuel/traffic correction. Never substitute unknown gaps or
    bridge unidentifiable driver groups. Established estimates stay unchanged.
    """
    estimates, support = dict(standard), dict(standard_support)
    basis = {d: 'clear-air' for d in standard}
    known = [{**r, 'traffic_gap': gaps[(r['driver'], r['lap'])]} for r in candidates
             if gaps.get((r['driver'], r['lap'])) is not None]
    for kind, rows, adjusted in (
        ('sparse-clear-air', [r for r in known if r['traffic_gap'] > 2.], False),
        ('traffic-adjusted', known, True),
    ):
        counts = Counter(r['driver'] for r in rows if r['age'] is not None)
        if not any(n >= 5 and d not in estimates for d, n in counts.items()):
            continue
        fitted, detail = race_estimates(rows, diagnostics=False, minimum_laps=5, traffic_adjusted=adjusted)
        common = sorted(set(fitted) & set(standard))
        if len(common) < 3:
            continue
        offsets = [math.log1p(standard[d]/100.) - math.log1p(fitted[d]/100.) for d in common]
        cohort_shift = float(median(offsets))
        anchor = min(common, key=lambda d: standard[d])
        for driver, value in fitted.items():
            info = detail.get(driver, {})
            # Large or negative/unstable traffic effects are not a defensible recovery.
            tc = info.get('traffic_coefficient')
            if driver in estimates or not info.get('practical_stability'):
                continue
            if adjusted and (tc is None or tc < -0.05 or tc > 2.):
                continue
            estimates[driver] = math.expm1(math.log1p(value/100.) + cohort_shift)*100.
            support[driver] = {**info, 'provisional': True, 'estimate_basis': kind,
                               'reference_driver': f'{len(common)}-driver median ({anchor} best)',
                               'reference_cohort_size': len(common),
                               'clear_air_extrapolation': adjusted and info['traffic_gap_range'][1] < 2.}
            basis[driver] = kind
    return estimates, support, basis


VERIFIED_RETIREMENT_REASONS = {
    # Round 1: Australia
    ("Australian Grand Prix", "PIA"): ("Accident / collision", "Pre-grid reconnaissance lap crash"),
    ("Australian Grand Prix", "HUL"): ("Mechanical", "Electrical cut-off / technical failure (DNS)"),
    ("Australian Grand Prix", "ALO"): ("Mechanical", "Brake-by-wire failure"),
    ("Australian Grand Prix", "BOT"): ("Mechanical", "Brake disc overheating & failure"),
    ("Australian Grand Prix", "HAD"): ("Mechanical", "Power unit turbo / MGU-K failure"),

    # Round 2: China
    ("Chinese Grand Prix", "VER"): ("Mechanical", "Power unit failure / sudden loss of drive"),
    ("Chinese Grand Prix", "ALO"): ("Mechanical", "Extreme floor vibrations / cockpit fatigue"),
    ("Chinese Grand Prix", "STR"): ("Mechanical", "Hydraulic pressure loss (lap 10)"),
    ("Chinese Grand Prix", "PIA"): ("Mechanical", "Technical failure on grid (DNS)"),
    ("Chinese Grand Prix", "NOR"): ("Mechanical", "Fuel system leak on grid (DNS)"),
    ("Chinese Grand Prix", "BOR"): ("Mechanical", "Gearbox issue on formation lap (DNS)"),
    ("Chinese Grand Prix", "ALB"): ("Mechanical", "Power unit sensor fault (DNS)"),

    # Round 3: Japan
    ("Japanese Grand Prix", "STR"): ("Mechanical", "Suspension damage"),
    ("Japanese Grand Prix", "BEA"): ("Accident / collision", "Degner barrier contact / spin"),
    ("Japanese Grand Prix", "ALB"): ("Accident / collision", "Turn 1 barrier contact"),
    ("Japanese Grand Prix", "SAR"): ("Mechanical", "Suspension failure"),

    # Round 4: Miami
    ("Miami Grand Prix", "HUL"): ("Mechanical", "Transmission / gearbox failure"),
    ("Miami Grand Prix", "LAW"): ("Mechanical", "Power unit oil leak"),
    ("Miami Grand Prix", "GAS"): ("Mechanical", "Battery / ERS thermal warning"),
    ("Miami Grand Prix", "HAD"): ("Mechanical", "Power unit failure"),
    ("Miami Grand Prix", "NOR"): ("Accident / collision", "Turn 17 barrier contact"),
    ("Miami Grand Prix", "BOT"): ("Mechanical", "Transmission / gearbox failure"),

    # Round 5: Canada
    ("Canadian Grand Prix", "PER"): ("Mechanical", "Front-right suspension failure"),
    ("Canadian Grand Prix", "NOR"): ("Accident / collision", "Wall contact damage"),
    ("Canadian Grand Prix", "RUS"): ("Mechanical", "Battery / High-voltage ERS failure"),
    ("Canadian Grand Prix", "ALO"): ("Mechanical", "Exhaust crack / turbo overheating"),
    ("Canadian Grand Prix", "ALB"): ("Accident / collision", "Wall of Champions collision"),
    ("Canadian Grand Prix", "LIN"): ("Mechanical", "Gearbox selector failure (DNS)"),

    # Round 6: Monaco
    ("Monaco Grand Prix", "SAI"): ("Accident / collision", "Portier barrier collision"),
    ("Monaco Grand Prix", "LEC"): ("Accident / collision", "Swimming pool chicane barrier contact"),
    ("Monaco Grand Prix", "STR"): ("Accident / collision", "Sainte Devote collision"),
    ("Monaco Grand Prix", "NOR"): ("Accident / collision", "Front wing & suspension damage from contact"),
    ("Monaco Grand Prix", "BEA"): ("Accident / collision", "Mirabeau barrier collision"),
    ("Monaco Grand Prix", "BOT"): ("Mechanical", "Brake pressure loss"),
    ("Monaco Grand Prix", "VER"): ("Mechanical", "Power unit shutdown lap 1"),
    ("Monaco Grand Prix", "OCO"): ("Accident / collision", "Portier barrier collision"),
    ("Monaco Grand Prix", "TSU"): ("Accident / collision", "Nouvelle chicane barrier contact"),

    # Round 7: Barcelona
    ("Barcelona Grand Prix", "LEC"): ("Mechanical", "Power unit turbo failure"),
    ("Barcelona Grand Prix", "ANT"): ("Mechanical", "Gearbox hydraulic pressure loss"),
    ("Barcelona Grand Prix", "BEA"): ("Accident / collision", "Turn 4 gravel trap spin / collision damage"),
    ("Barcelona Grand Prix", "ALO"): ("Mechanical", "Floor / aero damage from kerb strike"),
    ("Barcelona Grand Prix", "HUL"): ("Mechanical", "Electrical / halo emergency cut-off"),
    ("Barcelona Grand Prix", "BOT"): ("Mechanical", "Cooling radiator puncture"),
    ("Barcelona Grand Prix", "STR"): ("Mechanical", "Front suspension failure"),
    ("Barcelona Grand Prix", "HAM"): ("Mechanical", "Brake system failure / loss of pedal pressure"),
    ("Barcelona Grand Prix", "PER"): ("Mechanical", "Cooling / radiator puncture"),

    # Round 8: Austria
    ("Austrian Grand Prix", "STR"): ("Mechanical", "Power unit oil pressure drop"),
    ("Austrian Grand Prix", "SAI"): ("Mechanical", "Brakes overheating / pedal travel"),
    ("Austrian Grand Prix", "PER"): ("Mechanical", "Hydraulics failure"),
    ("Austrian Grand Prix", "BOT"): ("Mechanical", "Suspension failure"),
    ("Austrian Grand Prix", "NOR"): ("Accident / collision", "Turn 3 collision with VER"),
    ("Austrian Grand Prix", "VER"): ("Accident / collision", "Turn 3 collision damage / puncture"),
    ("Austrian Grand Prix", "GAS"): ("Mechanical", "Power unit oil pressure drop"),

    # Round 9: Great Britain
    ("British Grand Prix", "VER"): ("Mechanical", "Power unit loss of drive / electrical"),
    ("British Grand Prix", "ALB"): ("Mechanical", "Water system leak / engine overheating"),
    ("British Grand Prix", "HUL"): ("Mechanical", "Gearbox failure"),
    ("British Grand Prix", "RUS"): ("Mechanical", "Water system leak"),
    ("British Grand Prix", "LEC"): ("Strategy / Damage", "Intermediates gamble / floor damage"),

    # Round 10: Belgium
    ("Belgian Grand Prix", "STR"): ("Mechanical", "Suspension damage"),
    ("Belgian Grand Prix", "PER"): ("Mechanical", "Power unit MGU-K failure"),
    ("Belgian Grand Prix", "RUS"): ("Mechanical", "Water system leak / coolant loss"),
    ("Belgian Grand Prix", "ZHO"): ("Mechanical", "Hydraulics failure"),
    ("Belgian Grand Prix", "RIC"): ("Accident / collision", "Raidillon curb spin damage"),

    # Round 11: Hungary
    ("Hungarian Grand Prix", "PIA"): ("Mechanical", "Power unit overheat & electrical shutdown"),
    ("Hungarian Grand Prix", "PER"): ("Mechanical", "Gearbox failure"),
    ("Hungarian Grand Prix", "BOT"): ("Mechanical", "Brake disc failure"),
    ("Hungarian Grand Prix", "ALB"): ("Mechanical", "Power unit overheat"),

    # Round 12: Netherlands
    ("Dutch Grand Prix", "ALB"): ("Accident / collision", "Turn 3 banking barrier contact"),
    ("Dutch Grand Prix", "BOT"): ("Mechanical", "Front-left suspension failure"),
    ("Dutch Grand Prix", "OCO"): ("Accident / collision", "Turn 1 collision damage"),
    ("Dutch Grand Prix", "STR"): ("Mechanical", "Power unit sensor fault / sudden loss of drive"),
    ("Dutch Grand Prix", "BEA"): ("Accident / collision", "Gravel trap excursion / floor damage"),
    ("Dutch Grand Prix", "VER"): ("Accident / collision", "Barrier impact / collision damage"),
    ("Dutch Grand Prix", "SAR"): ("Accident / collision", "Turn 3 banking barrier contact"),
    ("Dutch Grand Prix", "MAG"): ("Mechanical", "Gearbox failure"),

    # Round 13: Italy
    ("Italian Grand Prix", "STR"): ("Mechanical", "Brake disc overheating & failure"),
    ("Italian Grand Prix", "ALO"): ("Mechanical", "Suspension failure from kerb strike"),
    ("Italian Grand Prix", "LEC"): ("Accident / collision", "Turn 1 first-lap collision damage"),
    ("Italian Grand Prix", "HUL"): ("Accident / collision", "Turn 1 first-lap collision damage"),
    ("Italian Grand Prix", "TSU"): ("Accident / collision", "Sidepod damage from contact"),

    # Round 14: Spain (Madrid)
    ("Spanish Grand Prix", "SAI"): ("Mechanical", "Power unit oil pressure loss"),
    ("Spanish Grand Prix", "PER"): ("Mechanical", "Cooling radiator leak"),
    ("Spanish Grand Prix", "STR"): ("Mechanical", "Suspension failure"),
    ("Spanish Grand Prix", "HAM"): ("Mechanical", "Brake system failure / loss of pedal pressure"),
    ("Spanish Grand Prix", "BOT"): ("Mechanical", "Suspension failure"),
}


WET_TYRES = {'INTERMEDIATE', 'WET', 'INTER', 'FULL WET'}


def pace_samples(rows, conditions):
    # All views require a valid individual green lap. Mask overlapping race
    # control periods field-wide as clocks can differ for lapped cars.
    interrupted = set(conditions['neutralised'])
    wet = set(conditions['wet_field'])
    green = [r for r in rows if r.get('lap') and r['lap'] > 2 and r['lap'] not in interrupted
             and r['track']=='1' and not r['pit'] and not r['deleted'] and r['accurate']
             and r.get('time') and r['time']>0 and r['compound'] in DRY_COMPOUNDS | WET_TYRES]
    # Follow same-driver changes on unchanged tyres. A field-wide move of
    # 1% per lap after disruption suggests the track has not settled yet.
    exclude = set(conditions['sensitivity_exclusions'])
    waves = set(conditions['pit_waves'])
    resets = interrupted | wet | set(conditions['rain']) | set(conditions['reported_rain']) | set(conditions['isolated_wet'])
    times = defaultdict(dict)
    for r in green:
        times[int(r['lap'])][r['driver'],r['compound'],r.get('stint')] = r['time']
    settling = set()
    for lap in sorted(times):
        if lap in resets:
            continue
        if lap-1 in resets:
            settling.add(lap)
        elif lap-1 in settling:
            last = times[lap-1]
            changes = [t/last[key]-1 for key,t in times[lap].items() if key in last]
            if len(changes)>=4 and abs(median(changes))>.01:
                settling.add(lap)
    exclude.update(settling)
    conditions.update(settling=sorted(settling),sensitivity_exclusions=sorted(exclude))
    restart = {lap+1 for lap in interrupted}
    # Require established wet running, avoiding crossover laps in either direction.
    return {'dry':[r for r in green if clean(r) and r['lap'] not in exclude],
            'wet':[r for r in green if r['compound'] in WET_TYRES and r['lap'] in wet
                   and r['lap']-1 in wet and r['lap'] not in waves|restart],
            'all':green}


def supported_pace(rows, diagnostics=False, model='ridge'):
    """Require repeated cross-team comparisons before fitting a ranked pace.

    Count distinct race laps, not the number of cars in a train. Recheck
    after exclusions so a disconnected or unsupported driver cannot be the
    sole support for another. Retain unmatched laps of supported drivers for
    the shared robust fit, including information on longer stints.
    """
    known = [r for r in rows if r.get('age') is not None]
    counts = Counter(r['driver'] for r in known)
    cohort = {d for d,n in counts.items() if n >= 10}
    matched = {}
    while len(cohort) >= 3:
        selected = [r for r in known if r['driver'] in cohort]
        cells = defaultdict(list)
        for r in selected:
            cells[r['lap'], r['compound']].append(r)
        overlap = defaultdict(set)
        for cell in cells.values():
            for r in cell:
                if any(q['team'] != r['team'] and abs(q['age']-r['age']) <= 3 for q in cell):
                    overlap[r['driver']].add(r['lap'])
        matched.update({d: len(overlap[d]) for d in cohort})
        keep = {d for d in cohort if matched[d] >= 3}
        if keep != cohort:
            cohort = keep
            continue
        estimates, info = race_estimates(selected, diagnostics=diagnostics, model=model)
        keep = {d for d in estimates if info[d]['practical_stability']}
        if keep != cohort:
            cohort = keep
            continue
        for d in estimates:
            info[d]['matched_age_laps'] = matched[d]
        return estimates, info, matched
    return {}, {}, matched


def fit_race_view(candidates, gaps, conditions, names, traffic):
    teams = {name:{} for name in names}
    valid = [r for r in candidates if gaps.get((r['driver'],r['lap'])) is not None
             and gaps[r['driver'],r['lap']] > traffic]
    support = {}

    # Multi-threshold traffic sensitivity (Loose 1.5s, Standard 2.0s, Strict 2.5s)
    traffic_sensitivities = {}
    matched = {}
    for t_thresh in (1.5, 2.0, 2.5):
        t_valid = [r for r in candidates if gaps.get((r['driver'], r['lap'])) is not None
                   and gaps[(r['driver'], r['lap'])] > t_thresh]
        t_est, t_support, matches = supported_pace(t_valid, diagnostics=t_thresh == 2.0)
        if t_thresh == 2.0:
            support, matched = t_support, matches
        traffic_sensitivities[t_thresh] = t_est

    # Rebase each sensitivity threshold so the fastest driver is 0.00%
    for th, t_est in traffic_sensitivities.items():
        if t_est:
            min_v = min(t_est.values())
            traffic_sensitivities[th] = {
                d: round(max(0.0, ((100 + v) / (100 + min_v) - 1) * 100), 4)
                for d, v in t_est.items()
            }

    driver_team = {r['driver']: r['team'] for r in candidates if r.get('driver') and r.get('team')}

    # Headline race pace uses one 2.0s model and one shared baseline.
    # The 1.5s and 2.5s models are diagnostics only.
    std_estimates = traffic_sensitivities.get(2.0, {})
    recovered_estimates, recovered_support, estimate_basis = recover_race_estimates(candidates, gaps, std_estimates, support)
    ranked = [r for r in valid if r['driver'] in std_estimates]
    linear_estimates,linear_support = race_estimates(ranked,diagnostics=False,model='linear')
    unpenalized = race_estimates(ranked, diagnostics=False)[0]
    strict = [r for r in valid if r['lap'] not in conditions['sensitivity_exclusions']]
    stable = supported_pace(strict)[0] if len(strict)!=len(valid) else std_estimates
    variants = {'linear':linear_estimates,'regularized':std_estimates,'unpenalized':unpenalized,'undisrupted':stable}
    def winner(values):
        return driver_team.get(min(values,key=values.get)) if values else None
    leaders = {key:winner(v) for key,v in dict(variants, headline=std_estimates).items()}
    leaders.update({str(key):winner(v) for key,v in traffic_sensitivities.items()})
    changed = len(set(leaders.values())-{None})>1
    anchor = min(std_estimates,key=std_estimates.get) if std_estimates else None
    fragile = bool(anchor and support.get(anchor,{}).get('stints',0)<2)
    # Reference vs itself always has zero contrast. Use its runner-up to
    # detect instability across independently refitted models instead.
    runner = next((d for d in sorted(std_estimates,key=std_estimates.get) if driver_team.get(d)!=driver_team.get(anchor)),None)
    margins = [100*((100+v[runner])/(100+v[anchor])-1)
               for v in [*variants.values(),*traffic_sensitivities.values()]
               if runner and runner in v and anchor in v]
    conditions['reference_margin_pp'] = [min(margins),max(margins)] if len(margins)>1 else None
    common_drivers = set.intersection(*(set(traffic_sensitivities.get(th, {})) for th in (1.5, 2.0, 2.5)))
    common_anchor = min(common_drivers, key=lambda d: std_estimates[d]) if len(common_drivers) >= 3 else None

    # A common event weight preserves like-for-like comparisons across teams.
    # Saturate at 20 clear laps per car for ten cars. Penalise fragile anchors.
    depth = sum(min(n,20) for d,n in Counter(r['driver'] for r in valid
                if r.get('age') is not None).items() if d in std_estimates)
    weight = min(1.,depth/200) * (.6 if fragile else 1.) * (.75 if changed else 1.)
    conditions.update(weight=round(weight,4), clear_laps=len(valid),
                      included_laps=sorted({int(r['lap']) for r in candidates}))
    for name, team in teams.items():
        team_candidates = [r for r in candidates if r.get('team') == name]
        clean_20 = [r for r in candidates if r.get('team') == name and gaps.get((r['driver'], r['lap'])) is not None and gaps[(r['driver'], r['lap'])] > 2.0]

        # Select the fastest eligible teammate within the common model.
        team_drivers = sorted({r['driver'] for r in team_candidates if r.get('driver')})
        fastest_driver = None
        if team_drivers:
            drivers_with_20 = [(d, std_estimates[d]) for d in team_drivers if d in std_estimates]
            if drivers_with_20:
                fastest_driver = min(drivers_with_20, key=lambda x: x[1])[0]

        # Determine sample counts for headline driver
        basis = estimate_basis.get(fastest_driver, 'unavailable')
        model_laps = team_candidates if basis == 'traffic-adjusted' else clean_20
        d_laps_20 = [r for r in model_laps if r['driver'] == fastest_driver and r['age'] is not None
                     and gaps.get((r['driver'], r['lap'])) is not None] if fastest_driver else []
        n_20 = len(d_laps_20)
        headline_pace = recovered_estimates.get(fastest_driver)
        sample_tier = 'normal' if basis == 'clear-air' else 'insufficient' if basis == 'unavailable' else basis
        provisional = basis != 'clear-air'
        fallback_used = basis in ('sparse-clear-air', 'traffic-adjusted')
        model_threshold = 2.0

        # Non-monotonic traffic sensitivity bracket [min, max]
        valid_th_paces = [
            traffic_sensitivities[th][fastest_driver]
            for th in (1.5, 2.0, 2.5)
            if th in traffic_sensitivities and fastest_driver in traffic_sensitivities[th]
            and traffic_sensitivities[th][fastest_driver] is not None
        ] if fastest_driver else []

        bracket = [round(min(valid_th_paces), 4), round(max(valid_th_paces), 4)] if valid_th_paces else None

        details = recovered_support.get(fastest_driver,{})
        comparisons = {key:values.get(fastest_driver) for key,values in variants.items()}
        paired = [((100+v[fastest_driver])/(100+v[anchor])-1)*100
                  for v in [*variants.values(),*traffic_sensitivities.values()]
                  if fastest_driver in v and anchor in v]
        paired.extend(details.get('leave_stint_out_range') or [])
        flags = []
        if not fastest_driver and team_drivers:
            flags.append('insufficient comparable laps')
        if details.get('stints') == 1: flags.append('single stint')
        if changed: flags.append('leader changes')
        if fragile: flags.append('single-stint reference')
        if fallback_used: flags.append(basis)
        if details.get('practical_stability') is False: flags.append('unstable contrast')
        if headline_pace is not None and fastest_driver not in stable: flags.append('limited stable laps')
        if paired and max(paired)-min(paired) >= .5:
            flags.append('sensitive contrast')
        team['pace_checks'] = dict(**comparisons, matched_age_laps={d:matched.get(d) for d in team_drivers}, leaders=leaders, flags=flags, anchor=anchor,
            stint_range=details.get('leave_stint_out_range'),
            contrast_range=[min(paired),max(paired)] if len(paired)>=2 and fastest_driver!=anchor else None)
        provisional = provisional or bool(flags)
        team['pace_weight'] = conditions['weight']
        team['pace'] = headline_pace
        team['race_pace_basis'] = basis
        legacy_drivers=[d for d in team_drivers if d in linear_estimates]
        team['race_linear_diagnostic'] = {'pace':min((linear_estimates[d] for d in legacy_drivers),default=None),
            'drivers':[{ 'driver':d,'pace':linear_estimates[d], 'diagnostics':linear_support.get(d,{})} for d in legacy_drivers]}
        team['fastest_race_driver'] = fastest_driver
        team['sample_tier'] = sample_tier
        team['provisional'] = provisional
        team['fallback_used'] = fallback_used
        team['model_threshold'] = model_threshold
        team['traffic_sensitivity_bracket'] = bracket
        team['samples'] = n_20
        team['race_residual_spread'] = recovered_support.get(fastest_driver, {}).get('residual_spread') if fastest_driver else None
        team['race_model_diagnostics'] = recovered_support.get(fastest_driver, {})
        if fastest_driver and not recovered_support.get(fastest_driver, {}).get('practical_stability', True):
            team['provisional'] = True
        # Keep conditional fits inspectable without feeding GP or season rankings.
        team['pace_diagnostics'] = [
            dict(driver=d, pace=recovered_estimates[d], samples=recovered_support[d]['samples'],
                 matched_age_laps=matched.get(d), estimate_basis=estimate_basis[d],
                 reason='limited tyre overlap' if matched.get(d, 3)<3 else 'provisional fit')
            for d in team_drivers if d in recovered_estimates and d not in std_estimates
            and not recovered_support[d].get('clear_air_extrapolation')]
        eligible_drivers = [(d, std_estimates[d]) for d in team_drivers if d in std_estimates]
        team['race_drivers'] = [
            {
                'driver': d,
                'pace': pace,
                'samples': recovered_support.get(d, {}).get('samples', 0),
                'estimate_basis': estimate_basis[d],
                'residual_spread': recovered_support.get(d, {}).get('residual_spread'),
                'stints': recovered_support.get(d, {}).get('stints'),
                'compounds': recovered_support.get(d, {}).get('compounds'),
                'race_lap_range': recovered_support.get(d, {}).get('race_lap_range'),
                'model_diagnostics': recovered_support.get(d, {}),
            }
            for d, pace in sorted(eligible_drivers, key=lambda item: item[1])
        ]
        team['teammate_spread'] = (max(p for _, p in eligible_drivers) - min(p for _, p in eligible_drivers)) if len(eligible_drivers) >= 2 else None

        team['traffic_sensitivity'] = {
            'loose_15': traffic_sensitivities.get(1.5, {}).get(fastest_driver),
            'standard_20': traffic_sensitivities.get(2.0, {}).get(fastest_driver),
            'strict_25': traffic_sensitivities.get(2.5, {}).get(fastest_driver),
            '1.5s': traffic_sensitivities.get(1.5, {}).get(fastest_driver),
            '2.0s': traffic_sensitivities.get(2.0, {}).get(fastest_driver),
            '2.5s': traffic_sensitivities.get(2.5, {}).get(fastest_driver)
        }
        team['traffic_common_cohort'] = {
            'drivers': sorted(common_drivers), 'reference_driver': common_anchor,
            'values': {str(th): ((100+traffic_sensitivities[th][fastest_driver]) /
                       (100+traffic_sensitivities[th][common_anchor])-1)*100
                       for th in (1.5, 2.0, 2.5)}
            if common_anchor and fastest_driver in common_drivers else {},
            'interpretation': 'fixed-driver contrasts; threshold models still refit independently',
        }


    return teams


def get_verified_retirement(event_name, abbr, year=None):
    # These notes were assembled for 2026 only. Without a linked primary
    # document they are context, not verified evidence of a failure cause.
    # No note currently has an independently linked primary source. Do not
    # let these historical notes replace an actual classification status.
    return None


def classify_retirement(status, event_name, abbr, session_year=None, reported=None):
    """Audited year-aware reliability taxonomy.

    Categories:
    - PU-related (ICE, turbo, MGU-K, energy store, control electronics; strictly NO MGU-H in 2026+)
    - Chassis / team-related (suspension, steering, brakes, gearbox, hydraulics, cooling plumbing, wheels)
    - Incident / collision (crashes, spins, contact damage)
    - Other confirmed (medical, DSQ, technical withdrawal)
    - Unknown / unverified (unconfirmed/generic retirements)
    """
    v_ret = get_verified_retirement(event_name, abbr, session_year)
    source_url = None
    if reported:
        # Reported reason from the race's Wikipedia classification (retirement_sources.py), already matched to this car's
        # number, surname and laps. Context with a traceable revision, not a verified failure analysis.
        raw_cat = None
        cause = str(reported['reason'])
        source = 'Wikipedia race classification'
        source_url = reported.get('url')
        verified = False
    elif v_ret:
        raw_cat, cause = v_ret
        source = 'Unlinked 2026 event note'
        verified = False
    else:
        raw_cat = None
        cause = str(status)
        source = 'Official Timing'
        verified = False

    # Check 2026+ regulatory compliance: strictly exclude MGU-H
    if session_year and session_year >= 2026:
        if 'mgu-h' in str(cause).lower():
            return {
                'category': 'Unknown / unverified',
                'cause': f'{cause} (invalid MGU-H reference under 2026+ regulations)',
                'source': source,
                'verified': False,
                'is_mechanical': False,
                'year_compliant': False
            }

    cause_lower = str(cause).lower()
    cat_lower = str(raw_cat or '').lower()

    pu_keywords = ['power unit', 'engine', 'turbo', 'oil pressure', 'water leak', 'coolant',
                   'cooling', 'radiator', 'oil leak', 'fuel leak', 'fuel system',
                   'fuel pressure', 'battery', 'ers', 'mgu-k',
                   'exhaust', 'electrical cut-off', 'electrical / halo',
                   # Reasons as Wikipedia's classifications word them.
                   'water pressure', 'overheating', 'electrical', 'electronics', 'energy store']
    if not (session_year and session_year >= 2026):
        pu_keywords.append('mgu-h')

    chassis_keywords = ['gearbox', 'transmission', 'hydraulics', 'hydraulic',
                        'brakes', 'brake', 'suspension', 'steering', 'driveshaft',
                        'differential', 'clutch',
                        'wheel attachment', 'wheel bearing']

    incident_keywords = ['accident', 'collision', 'contact', 'barrier', 'crash',
                         'spun off', 'spin', 'damage from contact', 'wall']

    other_keywords = ['medical', 'illness', 'disqualified', 'dsq', 'withdrew', 'withdrawn', 'covid', 'unwell', 'fatigue']

    if any(k in cause_lower for k in incident_keywords) or 'accident' in cat_lower or 'collision' in cat_lower:
        category = 'Incident / collision'
        is_mechanical = False
    elif any(k in cause_lower for k in pu_keywords) or 'power unit' in cat_lower:
        category = 'PU-related'
        is_mechanical = True
    elif any(k in cause_lower for k in chassis_keywords) or 'mechanical' in cat_lower:
        category = 'Chassis / team-related'
        is_mechanical = True
    elif any(k in cause_lower for k in other_keywords):
        category = 'Other confirmed'
        is_mechanical = False
    else:
        category = 'Unknown / unverified'
        is_mechanical = False

    return {
        'category': category,
        'cause': str(cause),
        'source': source,
        'source_url': source_url,
        'verified': verified,
        'is_mechanical': is_mechanical,
        'year_compliant': True
    }


def analyze(data, traffic=2):
    rows = records(data)
    qualifying = data.name in getattr(data, '_QUALI_LIKE_SESSIONS', ())
    event_name = str(getattr(getattr(data, 'event', {}), 'get', lambda k, d='': getattr(data, 'event', {}).get(k, d))('EventName') or getattr(data, 'name', ''))

    session_year = getattr(data, 'year', None)
    if not session_year and hasattr(data, 'event') and isinstance(data.event, dict):
        session_year = data.event.get('Year')
    if not session_year and hasattr(data, 'date') and hasattr(data.date, 'year'):
        session_year = data.date.year
    try:
        session_year = int(session_year) if session_year else None
    except (TypeError, ValueError):
        session_year = None

    regulatory_energy_envelope = get_fia_energy_envelope(session_year, event_name, data.name)

    teams = defaultdict(lambda: {'drivers': [], 'points': 0, 'points_known': True,
                                  'starts': 0, 'finishes': 0, 'mechanical': 0,
                                  'pu_retirements': 0, 'chassis_retirements': 0,
                                  'incidents': 0, 'incident_retirements': 0,
                                  'other_retirements': 0, 'unknown_retirements': 0,
                                  'completed_laps':0, 'lap_exposure_entries':0,
                                  'positions': [], 'retirements': []})

    history = {}
    if data.name == 'Race':
        finishers = set()
        for code in data.drivers:
            info = data.get_driver(code)
            status = str(info.get('Status'))
            if status in ('Finished', 'Lapped') or status.startswith('+'):
                finishers.add(str(info.get('Abbreviation')))
        history = reconcile(rows, session_year, event_name, finishers)

    leader_abbr = None
    race_report = None  # Wikipedia's race classification, fetched once and only if someone retired.
    for code in data.drivers:
        info = data.get_driver(code)
        abbr = str(info.get('Abbreviation'))
        team = teams[str(info.get('TeamName'))]
        team['drivers'].append(abbr)
        team['color'] = '#' + str(info.get('TeamColor') or '888888').lstrip('#')
        status = str(info.get('Status'))
        points = number(info.get('Points'))
        team['points_known'] &= points is not None
        team['points'] += points or 0
        pos = number(info.get('Position'))
        if pos and (status in ('Finished', 'Lapped') or status.startswith('+')):
            team['positions'].append(pos)
            if pos == 1 and leader_abbr is None:
                leader_abbr = abbr

        if status not in ('Did not start', 'Withdrew', 'Did not qualify'):
            team['starts'] += 1
            completed=number(info.get('Laps')) if not qualifying else None
            if completed is not None and completed>=0:
                team['completed_laps']+=int(completed)
                team['lap_exposure_entries']+=1
        if status in ('Finished', 'Lapped') or status.startswith('+'):
            team['finishes'] += 1
        elif status not in ('Did not start', 'Withdrew', 'Did not qualify'):
            reported = None
            if not qualifying:
                if race_report is None:
                    from retirement_sources import reported_retirements
                    race_report = reported_retirements(session_year, event_name) or {}
                from retirement_sources import match
                reported = match(race_report, info.get('DriverNumber'), str(info.get('LastName') or ''), info.get('Laps'))
                if reported: reported = {**reported, 'url': race_report.get('url')}
            ret_info = classify_retirement(status, event_name, abbr, session_year, reported)
            cat = ret_info['category']
            if cat == 'PU-related':
                team['pu_retirements'] += 1
                team['mechanical'] += 1
            elif cat == 'Chassis / team-related':
                team['chassis_retirements'] += 1
                team['mechanical'] += 1
            elif cat == 'Incident / collision':
                team['incident_retirements'] += 1
                team['incidents'] += 1
            elif cat == 'Other confirmed':
                team['other_retirements'] += 1
            else:
                team['unknown_retirements'] += 1
            team['retirements'].append({
                'driver': abbr,
                'category': cat,
                'cause': ret_info['cause'],
                'source': ret_info['source'],
                'source_url': ret_info.get('source_url'),
                'verified': ret_info['verified'],
                'year_compliant': ret_info['year_compliant']
            })

    if qualifying:
        # An official flying lap remains a qualifying result even if one of the
        # three sector feeds is missing. Sector-derived diagnostics can be null.
        valid = [r for r in rows if r['time'] and not r['pit'] and not r['deleted']]
        selected = defaultdict(list)


        for phase in ('Q1', 'Q2', 'Q3'):
            official = {}
            for code in data.drivers:
                info = data.get_driver(code)
                official[str(info.get('Abbreviation'))] = number(info.get(phase))
            phase_laps = [r for r in valid if r['phase'] == phase
                          and official.get(r['driver']) is not None
                          and abs(r['time']-official[r['driver']]) < .005]
            if not phase_laps:
                phase_laps = [r for r in valid if r['phase'] == phase]
            best = min((r['time'] for r in phase_laps), default=None)
            sector_best = [min((r['sectors'][i] for r in phase_laps if r['sectors'][i]), default=None)
                           for i in range(3)]

            for name in teams:
                laps = [r for r in phase_laps if r['team'] == name]
                lap = min(laps, key=lambda r: r['time'], default=None)
                if lap and best:
                    selected[name].append({
                        'phase': phase, 'lap': lap,
                        'pace': (lap['time']/best-1)*100,
                        'sectors': [(lap['sectors'][i]/sector_best[i]-1)*100
                                    if lap['sectors'][i] and sector_best[i] else None for i in range(3)]
                    })

        for name, team in teams.items():
            phases = selected[name]
            laps = [entry['lap'] for entry in phases]
            team_best_lap = min(laps, key=lambda r: r['time'], default=None)
            if not team_best_lap:
                team_valid = [r for r in valid if r['team'] == name]
                team_best_lap = min(team_valid, key=lambda r: r['time'], default=None)
                if team_best_lap:
                    laps = [team_best_lap]

            # Keep official phase selection intact. The sector envelope needs
            # independent push laps, including those slower than the phase best.
            matched_ideal = None
            if team_best_lap and team_best_lap.get('phase') in ('Q1', 'Q2', 'Q3'):
                ref = team_best_lap
                pool = {}
                for row in valid:
                    if any(row[k] != ref[k] for k in ('driver', 'phase', 'compound')):
                        continue
                    if row.get('lap') is None or not clean(row) or row.get('red_flag') or row.get('neutralised'):
                        continue
                    if not ref['time'] <= row['time'] <= 1.02 * ref['time']:
                        continue
                    sectors = row['sectors']
                    if not all(x and x > 0 for x in sectors) or abs(sum(sectors)-row['time']) > .005:
                        continue
                    pool[row['lap']] = row
                if len(pool) >= 2 and pool.get(ref.get('lap')) is ref:
                    sources = [min(pool.values(), key=lambda r: (r['sectors'][i], r['lap'])) for i in range(3)]
                    sectors = [r['sectors'][i] for i, r in enumerate(sources)]
                    matched_ideal = dict(ideal_sum=sum(sectors), gap=max(0., ref['time']-sum(sectors)),
                                         sectors=sectors, compound=ref['compound'],
                                         source_laps=[r['lap'] for r in sources], samples=len(pool))

            ideal_lap_time = matched_ideal['ideal_sum'] if matched_ideal else None
            ideal_gap = matched_ideal['gap'] if matched_ideal else None
            ideal_sectors = matched_ideal['sectors'] if matched_ideal else None
            ideal_compound = matched_ideal['compound'] if matched_ideal else (team_best_lap['compound'] if team_best_lap else None)

            team_phase_details = []
            seen_phases_drivers = set()
            for entry in phases:
                seen_phases_drivers.add((entry['phase'], entry['lap']['driver']))
                team_phase_details.append({
                    'phase': entry['phase'],
                    'driver': entry['lap']['driver'],
                    'time': entry['lap']['time'],
                    'deficit': entry['pace'],
                    'compound': entry['lap'].get('compound'),
                    'rain': entry['lap'].get('rain'),
                    'end': entry['lap'].get('end'), 'age': entry['lap'].get('age'),
                    'fresh': entry['lap'].get('fresh'),
                    # Enough to request this lap's telemetry without loading
                    # the whole qualifying session again.
                    'lap': entry['lap'].get('lap'), 'number': entry['lap'].get('number'),
                    'start': entry['lap'].get('start'), 'sectors': entry['lap'].get('sectors')
                })
            for phase in ('Q1', 'Q2', 'Q3'):
                other_laps = [r for r in valid if r.get('phase') == phase and r.get('team') == name
                              and (phase, r.get('driver')) not in seen_phases_drivers]
                other_by_drv = {}
                for r in other_laps:
                    drv = r.get('driver')
                    if drv and (drv not in other_by_drv or r['time'] < other_by_drv[drv]['time']):
                        other_by_drv[drv] = r
                for drv, r in other_by_drv.items():
                    seen_phases_drivers.add((phase, drv))
                    phase_best_time = min((x['time'] for x in valid if x.get('phase') == phase), default=None)
                    team_phase_details.append({
                        'phase': phase,
                        'driver': drv,
                        'time': r['time'],
                        'deficit': ((r['time'] / phase_best_time - 1) * 100) if phase_best_time else 0.0,
                        'compound': r.get('compound'),
                        'rain': r.get('rain'), 'end':r.get('end'), 'age':r.get('age'), 'fresh':r.get('fresh'),
                        'lap': r.get('lap'), 'number': r.get('number'), 'start': r.get('start'), 'sectors': r.get('sectors')
                    })

            team.update({
                'pace': sum(entry['pace'] for entry in phases)/len(phases) if phases else None,
                'lap': team_best_lap,
                'laps': laps,
                'ideal_lap_time': ideal_lap_time,
                'ideal_vs_complete_gap': float(ideal_gap) if ideal_gap is not None else None,
                'ideal_vs_complete_gap_s': round(float(ideal_gap), 3) if ideal_gap is not None else None,
                'ideal_sectors': ideal_sectors,
                'ideal_sector_laps': matched_ideal['source_laps'] if matched_ideal else None,
                'ideal_samples': matched_ideal['samples'] if matched_ideal else None,
                'completed_sectors': team_best_lap['sectors'] if team_best_lap else None,
                'ideal_compound': ideal_compound,
                'telemetry_candidates': sorted(
                    [r for r in valid if r['team'] == name and r['compound'] in DRY_COMPOUNDS
                     and r['rain'] is False and laps
                     and r['time'] <= min(x['time'] for x in laps)*TELEMETRY_CANDIDATE_RATIO],
                    key=lambda r: r['time'])[:6],
                'phase_count': len(phases),
                'phase_details': team_phase_details,
                'samples': len(phases),
                'sector_deficits': [
                    (sum(values)/len(values) if values else None)
                    for values in ([entry['sectors'][i] for entry in phases
                                    if entry['sectors'][i] is not None] for i in range(3))
                ],
            })

        # Headline Qualifying Deficit across complete qualifying session
        representatives = [team['lap'] for team in teams.values() if team['lap']]
        fastest_time = min((lap['time'] for lap in representatives), default=None)
        fastest_sectors = [min((lap['sectors'][i] for lap in representatives
                                if lap['sectors'][i]), default=None) for i in range(3)]
        fastest_ideal_time = min((team['ideal_lap_time'] for team in teams.values() if team.get('ideal_lap_time')), default=fastest_time)
        fastest_ideal_sectors = [min((team['ideal_sectors'][i] for team in teams.values() if team.get('ideal_sectors')), default=None) for i in range(3)]

        for team in teams.values():
            lap = team['lap']
            pace_pct = (lap['time']/fastest_time-1)*100 if lap and fastest_time else None
            pace_sec = (lap['time']-fastest_time) if lap and fastest_time else None
            ideal_pct = (team['ideal_lap_time']/fastest_ideal_time-1)*100 if team.get('ideal_lap_time') and fastest_ideal_time else None
            ideal_sec = (team['ideal_lap_time']-fastest_ideal_time) if team.get('ideal_lap_time') and fastest_ideal_time else None

            team['pace'] = pace_pct
            team['pace_delta_s'] = round(pace_sec, 3) if pace_sec is not None else None
            team['ideal_pace'] = ideal_pct
            team['ideal_pace_delta_s'] = round(ideal_sec, 3) if ideal_sec is not None else None
            team['samples'] = 1 if lap else 0
            team['sector_deficits'] = [
                (lap['sectors'][i]/fastest_sectors[i]-1)*100
                if lap and lap['sectors'][i] and fastest_sectors[i] else None
                for i in range(3)]
            team['ideal_sector_deficits'] = [
                (team['ideal_sectors'][i]/fastest_ideal_sectors[i]-1)*100
                if team.get('ideal_sectors') and team['ideal_sectors'][i] and fastest_ideal_sectors[i] else None
                for i in range(3)]
            team['speed_trap'] = lap.get('speed_st') if lap else None
            team['speed_fl'] = lap.get('speed_fl') if lap else None

        conditions=qualifying_conditions(valid,{name:team.get('lap') for name,team in teams.items()})
        for name,team in teams.items():
            team['pace_condition_adjusted']=conditions['estimates'].get(name)
            team['qualifying_condition_diagnostic']=conditions
    else:
        conditions = condition_screen(rows, session_year, event_name)
        disrupted = set(conditions['wet_field'] + conditions['reported_rain'] + conditions['rain'])
        valid_all = [r for r in rows if clean(r) and r['lap'] not in disrupted]
        traffic_info = compute_lap_traffic(rows, leader_abbr=leader_abbr)
        gaps = {k: v['gap'] for k, v in traffic_info.items()}
        candidates = [r for r in valid_all if r['lap'] and r['lap'] > 2]
        valid = [r for r in candidates if gaps.get((r['driver'], r['lap'])) is not None
                 and gaps[(r['driver'], r['lap'])] > traffic]
        # A tyre slope can tolerate a wider clean-air screen than the headline
        # race-pace estimate. Keep it separate so short soft stints are not
        # erased merely by a 1.5–2.0 s checkpoint gap.
        tyre_valid = [r for r in candidates if gaps.get((r['driver'], r['lap'])) is not None
                      and gaps[(r['driver'], r['lap'])] > 1.5]
        lap_st_times = defaultdict(lambda: defaultdict(list))
        lap_fl_times = defaultdict(lambda: defaultdict(list))
        stint_physical_min_age = {}
        for r in rows:
            key = (r.get('driver'), r.get('stint'))
            if r.get('age') is not None:
                stint_physical_min_age[key] = min(stint_physical_min_age.get(key, 999), r['age'])
        for r in valid:
            if r.get('lap') is None or not r.get('team'):
                continue
            if r.get('speed_st') is not None:
                lap_st_times[r['lap']][r['team']].append(r['speed_st'])
            if r.get('speed_fl') is not None:
                lap_fl_times[r['lap']][r['team']].append(r['speed_fl'])

        lap_st_benchmark = {lap: float(median([median(v) for v in teams_at_lap.values()]))
                            for lap, teams_at_lap in lap_st_times.items() if len(teams_at_lap) >= 3}
        lap_fl_benchmark = {lap: float(median([median(v) for v in teams_at_lap.values()]))
                            for lap, teams_at_lap in lap_fl_times.items() if len(teams_at_lap) >= 3}
        field_avg_st = sum(lap_st_benchmark.values()) / len(lap_st_benchmark) if lap_st_benchmark else None
        field_avg_fl = sum(lap_fl_benchmark.values()) / len(lap_fl_benchmark) if lap_fl_benchmark else None
        samples = pace_samples(rows, conditions)
        dry = fit_race_view(samples['dry'], gaps, conditions, teams, traffic)
        alternatives = {}
        for mode in ('wet','all'):
            info = {'sensitivity_exclusions':conditions['sensitivity_exclusions']}
            if mode == 'wet':
                info['sensitivity_exclusions'] = conditions['pit_waves']
            if samples[mode] == samples['dry']:
                alternatives[mode] = dry
                info = conditions
            else:
                alternatives[mode] = fit_race_view(samples[mode], gaps, info, teams, traffic)
            conditions[mode] = {key:info[key] for key in ('weight','clear_laps','included_laps','reference_margin_pp')}
        for name, team in teams.items():
            team.update(dry[name])
            team['pace_views'] = {mode:view[name] for mode,view in alternatives.items()}
            clean_laps = [r for r in valid if r['team']==name]
            team_drivers = sorted({r['driver'] for r in candidates if r.get('team')==name})
            team['traffic_coverage'] = 0.0  # No continuous interval data is supplied.
            team['traffic_quality'] = 'checkpoint_proxy'

            # Race speed trap statistics across clean laps
            team_st = [r['speed_st'] for r in clean_laps if r.get('speed_st') is not None]
            team_fl = [r['speed_fl'] for r in clean_laps if r.get('speed_fl') is not None]
            team['race_speed_trap_max'] = max(team_st) if team_st else None
            team['race_speed_trap_median'] = float(median(team_st)) if team_st else None
            team['race_speed_fl_max'] = max(team_fl) if team_fl else None
            team['race_speed_fl_median'] = float(median(team_fl)) if team_fl else None

            st_deltas = [r['speed_st'] - lap_st_benchmark[r['lap']]
                         for r in clean_laps if r.get('lap') in lap_st_benchmark and r.get('speed_st')]
            fl_deltas = [r['speed_fl'] - lap_fl_benchmark[r['lap']]
                         for r in clean_laps if r.get('lap') in lap_fl_benchmark and r.get('speed_fl')]
            team['race_speed_trap_matched'] = round(field_avg_st + sum(st_deltas)/len(st_deltas), 1) if (st_deltas and field_avg_st is not None) else None
            team['race_speed_fl_matched'] = round(field_avg_fl + sum(fl_deltas)/len(fl_deltas), 1) if (fl_deltas and field_avg_fl is not None) else None
            team['race_speed_trap_matched_laps'] = len(st_deltas)
            team['race_speed_drivers'] = []
            for d in team_drivers:
                own = [r for r in clean_laps if r['driver'] == d]
                st = [r['speed_st'] for r in own if r.get('speed_st') is not None]
                fl = [r['speed_fl'] for r in own if r.get('speed_fl') is not None]
                deltas = [r['speed_st']-lap_st_benchmark[r['lap']] for r in own
                          if r.get('lap') in lap_st_benchmark and r.get('speed_st')]
                team['race_speed_drivers'].append({'driver': d,
                    'race_speed_trap_max': max(st) if st else None,
                    'race_speed_trap_median': float(median(st)) if st else None,
                    'race_speed_fl_max': max(fl) if fl else None,
                    'race_speed_trap_matched': field_avg_st+sum(deltas)/len(deltas) if deltas and field_avg_st is not None else None,
                    'race_speed_trap_matched_laps': len(deltas)})
            team['speed_trap'] = team['race_speed_trap_matched']
            team['speed_fl'] = team['race_speed_fl_matched']

            # Stint tyre degradation: measure slope of lap time vs tyre age across clean stint laps
            stint_laps_map = defaultdict(list)
            for r in tyre_valid:
                if r['team'] != name:
                    continue
                if r.get('age') is not None and r.get('time') is not None and r.get('compound'):
                    stint_laps_map[(r['driver'], r['stint'], r['compound'])].append(r)

            total_race_laps = max((r['lap'] for r in rows if r.get('lap')), default=0)
            degradation_list = []
            for key, laps in stint_laps_map.items():
                s_times = [r['time'] for r in laps]
                s_med = float(median(s_times)) if s_times else 0.0
                filtered = [r for r in laps if r['time'] - s_med <= 1.8 and not (r.get('lap') and r['lap'] >= total_race_laps - 1 and r['time'] - s_med > 0.8)]
                points = [(r['age'], r['time']) for r in filtered]
                s_val = slope(points)
                if s_val is None:
                    continue
                ages = [p[0] for p in points]
                min_age = int(min(ages))
                max_age = int(max(ages))
                age_span = max_age - min_age
                is_low_sample = len(points) < 8 or age_span < 6
                phys_min = stint_physical_min_age.get((key[0], key[1]), min_age)
                is_used_start = phys_min > 3 or min_age > 6

                cliff_detected = False
                cliff_age = None
                if len(points) >= 8:
                    mid = len(points) // 2
                    s1 = slope(points[:mid])
                    s2 = slope(points[mid:])
                    if s1 is not None and s2 is not None and (s2 - s1) >= 0.15:
                        cliff_detected = True
                        cliff_age = points[mid][0]

                degradation_list.append({
                    'team': name,
                    'driver': key[0], 'stint': key[1], 'compound': key[2],
                    'slope': s_val,
                    'relative_slope': None,
                    'field_normalized_slope': None,
                    'min_age': min_age, 'max_age': max_age, 'age_span': age_span,
                    'samples': len(points),
                    'field_support': 1,
                    'low_sample': is_low_sample,
                    'used_start': is_used_start,
                    'cliff_detected': cliff_detected,
                    'cliff_age': cliff_age
                })
            team['degradation'] = degradation_list

        # Compare each clean stint lap against other teams on the same race lap,
        # compound and a similar tyre age. Stint-to-stint slopes from different
        # race phases confound fuel burn and track evolution with tyre wear.
        all_event_stints = [s for team in teams.values() for s in team.get('degradation', [])]
        field_stint_rows = [r for r in tyre_valid if r.get('age') is not None
                            and r.get('time') is not None and r.get('compound') in DRY_COMPOUNDS]
        for s in all_event_stints:
            stint_rows = [r for r in field_stint_rows
                          if r['driver'] == s['driver'] and r['stint'] == s['stint']
                          and r['compound'] == s['compound']]
            estimate, matched_laps, peers = matched_tyre_trend(
                stint_rows, field_stint_rows, s['team'])
            s['relative_slope'] = estimate
            s['field_normalized_slope'] = s['relative_slope']
            s['matched_laps'] = matched_laps
            s['field_support'] = peers
            s['benchmark'] = 'overlapping-race-laps-same-compound-similar-tyre-age'
        for s in all_event_stints:
            s.pop('team', None)

        # Separate within-driver tyre-age trend. Unlike the rival-matched
        # diagnostic above, this uses every usable dry, green, non-pit lap;
        # it never requires another team to run the same compound or stint.
        individual_rows = [r for r in valid_all if r.get('lap') and r['lap'] > 1
                           and r.get('age') is not None and r.get('stint') is not None]
        segments = {}
        by_driver = defaultdict(list)
        for r in rows:
            if r.get('lap') is not None:
                by_driver[r['driver']].append(r)
        for driver, driver_rows in by_driver.items():
            segment = 0
            interrupted = False
            for r in sorted(driver_rows, key=lambda r: r['lap']):
                neutralised = any(code in str(r.get('track', '')) for code in '4567')
                if neutralised or r.get('neutralised') or r.get('red_flag') or r['lap'] in disrupted:
                    interrupted = True
                elif interrupted:
                    segment += 1
                    interrupted = False
                segments[(driver, r['lap'])] = segment
        for name, team in teams.items():
            by_stint = defaultdict(list)
            for r in individual_rows:
                if r['team'] == name:
                    by_stint[(r['driver'], r['stint'], r['compound'],
                              segments.get((r['driver'], r['lap']), 0))].append(r)
            observed = []
            for (driver, stint, compound, segment), laps in by_stint.items():
                fit = fit_tyre_stint(laps)
                if fit is None:
                    continue
                fit.update(tyre_condition_evidence(laps, rows))
                clear_laps = [r for r in laps if gaps.get((driver, r['lap'])) is not None
                              and gaps[(driver, r['lap'])] > 2.0]
                clear_fit = fit_tyre_stint(clear_laps)
                if clear_fit is not None:
                    clear_fit.update(tyre_condition_evidence(clear_laps, rows))
                tyre_rows = [r for r in rows if r['driver'] == driver and r.get('stint') == stint]
                fresh_values = [r['fresh'] for r in tyre_rows if r.get('fresh') is not None]
                used_start = (not all(fresh_values)) if fresh_values else stint_physical_min_age.get((driver, stint), 1) > 1
                fit['used_start'] = used_start
                if clear_fit is not None:
                    clear_fit['used_start'] = used_start
                observed.append({
                    'driver': driver, 'stint': stint, 'compound': compound,
                    'segment': segment, **fit, 'clean_air': clear_fit,
                    'traffic_laps': len(laps)-len(clear_laps),
                    'fit_method': 'robust-piecewise-residual-screen-v5-full-age-span',
                })
            team['tyre_age_stints'] = observed

        tyre_comparisons(teams, samples['dry'], gaps, session_year)

        # Field-relative tyre trend from all cars' clean-air laps together.
        clear_stints = [{'driver': s['driver'], 'stint': s['stint'], 'compound': s['compound'],
                         'points': (s.get('clean_air') or {}).get('points') or []}
                        for team in teams.values() for s in team.get('tyre_age_stints', [])
                        if (s.get('clean_air') or {}).get('supported') and s.get('stable_condition_screen') is not False]
        joint = joint_tyre_slopes(clear_stints)
        for team in teams.values():
            for s in team.get('tyre_age_stints', []):
                s['joint_relative_slope'] = joint.get((s['driver'], s['compound']))
                s['joint_method'] = 'relative-identifiable-v2'

    return {'event': str(getattr(getattr(data, 'event', {}), 'get', lambda k, d='': getattr(data, 'event', {}).get(k, d))('EventName') or getattr(data, 'name', '')),
            'session': data.name,
            'year': session_year,
            'regulatory_energy_envelope': regulatory_energy_envelope,
            'teams': [{'team': name, **team} for name, team in teams.items()],
            'method': 'car-performance-v13-supported-recovery' if qualifying else 'car-performance-v14-matched-pace', 'analysis_revision': 15 if qualifying else 19, **({'tyre_history': history} if not qualifying else {}), 'race_conditions': None if qualifying else conditions,
            'traffic_threshold': traffic,
            'total_laps': len(rows),
            'eligible_laps': len(valid) if qualifying else conditions['clear_laps']}


def huber_fit(X, y, delta=1.345, max_iter=50):
    """Iteratively reweighted least squares (IRLS) with Huber loss."""
    import numpy as np
    N, P = X.shape
    if N <= P:
        sol = np.linalg.lstsq(X, y, rcond=None)[0]
        return sol, np.ones(N)
    beta = np.linalg.lstsq(X, y, rcond=None)[0]
    weights = np.ones(N)
    for _ in range(max_iter):
        residuals = y - X @ beta
        med_res = float(np.median(residuals))
        mad = float(np.median(np.abs(residuals - med_res)))
        scale = max(1e-4, 1.4826 * mad)
        r_std = residuals / scale
        abs_r = np.abs(r_std)
        weights = np.where(abs_r <= delta, 1.0, delta / np.maximum(abs_r, 1e-9))
        W = np.sqrt(weights)
        beta_next = np.linalg.lstsq(X * W[:, None], y * W, rcond=None)[0]
        if np.max(np.abs(beta_next - beta)) < 1e-5:
            break
        beta = beta_next
    return beta, weights


def compute_development_progression(rounds_data):
    """
    Multivariate robust Huber development progression model:
    PaceDeficit = beta_0 + beta_1 * Round + beta_apex * MedianApex + beta_straight * StraightShare + epsilon
    """
    import numpy as np
    valid = sorted([r for r in rounds_data if r.get('deficit') is not None
                    and math.isfinite(r['deficit']) and number(r.get('round')) is not None],
                   key=lambda r: r['round'])
    n = len(valid)
    if n < 2:
        return {
            'progression_rate': None,
            'modelled_shift': None,
            'opening_median': round(valid[0]['deficit'], 3) if n == 1 else None,
            'closing_median': round(valid[0]['deficit'], 3) if n == 1 else None,
            'observed_shift': None,
            'sample_tier': 'insufficient',
            'sample_tier_label': 'Insufficient (<2 events)',
            'count': n
        }

    rounds = np.array([float(r['round']) for r in valid], dtype=float)
    deficits = np.array([float(r['deficit']) for r in valid], dtype=float)

    cols = [np.ones(n), rounds - np.mean(rounds)]

    apex_vals = [r.get('median_apex') for r in valid]
    has_apex = all(v is not None and math.isfinite(v) for v in apex_vals) and (len(apex_vals) >= 8 and float(np.std(apex_vals)) > 1.0)
    if has_apex:
        apex_arr = np.array(apex_vals, dtype=float)
        cols.append((apex_arr - np.mean(apex_arr)) / max(1.0, float(np.std(apex_arr))))

    straight_vals = [r.get('straight_share') for r in valid]
    has_straight = all(v is not None and math.isfinite(v) for v in straight_vals) and (len(straight_vals) >= 8 and float(np.std(straight_vals)) > 0.02)
    if has_straight:
        straight_arr = np.array(straight_vals, dtype=float)
        cols.append((straight_arr - np.mean(straight_arr)) / max(0.01, float(np.std(straight_arr))))

    X = np.column_stack(cols)
    # Circuit covariates must not absorb chronological progress when they
    # are effectively the same variable as round.
    standardized = X.copy()
    for i in range(1, X.shape[1]):
        standardized[:, i] /= max(float(np.std(X[:, i])), 1e-9)
    circuit_adjustment = X.shape[1] > 2
    if np.linalg.matrix_rank(standardized) < X.shape[1] or np.linalg.cond(standardized) > 100:
        X = X[:, :2]
        circuit_adjustment = False
    y = deficits

    beta, weights = huber_fit(X, y)
    b_round = float(beta[1])
    round_span = float(rounds[-1] - rounds[0])
    modelled_shift = b_round * round_span
    slope_se = shift_se = t_stat = None
    significant = False
    dof = n - X.shape[1]
    if dof >= 1:
        resid_h = y - X @ beta
        sigma2 = float(np.sum(weights * resid_h * resid_h)) / dof
        try:
            cov = np.linalg.pinv(X.T @ (X * weights[:, None])) * sigma2
            if cov[1, 1] >= 0:
                slope_se = math.sqrt(float(cov[1, 1]))
                shift_se = slope_se * round_span
                if slope_se > 1e-9:
                    t_stat = abs(b_round) / slope_se
                    significant = n >= 6 and t_stat >= 1.96
                elif abs(b_round) > 1e-6:
                    t_stat = 999.0
                    significant = n >= 6
        except np.linalg.LinAlgError:
            pass
    leave_event_rates = []
    if n >= 5:
        for omitted in range(n):
            retained = np.arange(n) != omitted
            reduced = X[retained]
            if np.linalg.matrix_rank(reduced) == reduced.shape[1]:
                alternate, _ = huber_fit(reduced, y[retained])
                leave_event_rates.append(float(alternate[1]))

    # Descriptive opening and closing medians
    k = max(2, min(6, n // 4)) if n >= 8 else (2 if n >= 4 else 1)
    opening_med = float(np.median(deficits[:k]))
    closing_med = float(np.median(deficits[-k:]))
    observed_shift = closing_med - opening_med

    sample_tier = 'robust' if n >= 15 else ('provisional' if n >= 10 else 'raw')
    sample_tier_label = 'Robust (≥15 events)' if n >= 15 else ('Provisional (10–14 events)' if n >= 10 else 'Raw (<10 events)')

    return {
        'progression_rate': round(b_round, 4),
        'modelled_shift': round(modelled_shift, 3),
        'slope_se': round(slope_se, 4) if slope_se is not None else None,
        'shift_se': round(shift_se, 3) if shift_se is not None else None,
        't_stat': round(t_stat, 2) if t_stat is not None else None,
        'significant': significant,
        'opening_median': round(opening_med, 3),
        'closing_median': round(closing_med, 3),
        'observed_shift': round(observed_shift, 3),
        'sample_tier': sample_tier,
        'sample_tier_label': sample_tier_label,
        'opening_count': k,
        'closing_count': k,
        'count': n,
        'circuit_adjustment_supported': circuit_adjustment,
        'leave_event_out_rate_range': [min(leave_event_rates), max(leave_event_rates)] if leave_event_rates else None,
        'weights': [round(float(w), 3) for w in weights]
    }


def telemetry_metrics(samples, corners):
    """Observed corner windows and brake zones; no invented aero coefficients."""
    import numpy as np
    rows = [r for r in samples if all(number(r.get(k)) is not None for k in ('Distance', 'Speed', 'ElapsedSeconds'))]
    if len(rows) < 40:
        raise ValueError('Too few telemetry samples for a reliable comparison')
    distance = np.array([r['Distance'] for r in rows], dtype=float)
    times = np.array([r['ElapsedSeconds'] for r in rows], dtype=float)
    speed = np.array([r['Speed'] for r in rows], dtype=float)
    if np.any(np.diff(distance) <= 0) or np.any(np.diff(times) <= 0) or max(np.diff(times)) > 3:
        raise ValueError('Telemetry has gaps or invalid distance/time samples')
    length = float(distance[-1])
    positions = [(i, r) for i, r in enumerate(rows) if number(r.get('X')) is not None and number(r.get('Y')) is not None]
    located = []
    for c in corners:
        if not positions or number(c.get('x')) is None or number(c.get('y')) is None:
            continue
        index, point = min(positions, key=lambda p: (p[1]['X']-c['x'])**2+(p[1]['Y']-c['y'])**2)
        if (point['X']-c['x'])**2+(point['Y']-c['y'])**2 > 1500**2:
            continue
        located.append((float(distance[index]), str(c['number'])+str(c.get('letter') or '')))
    located.sort()
    output = []
    for i, (center, label) in enumerate(located):
        start = max(0, center-100, (located[i-1][0]+center)/2 if i else 0)
        end = min(length, center+100, (located[i+1][0]+center)/2 if i+1 < len(located) else length)
        mask = (distance >= start) & (distance <= end)
        if mask.sum() < 4 or end-start < 25 or max(np.diff(times[mask]), default=0) > 1.5:
            continue
        duration = float(np.interp(end, distance, times)-np.interp(start, distance, times))
        output.append({'corner': label, 'time': duration, 'length': end-start,
                       'minimum': float(speed[mask].min()), 'mean_speed': (end-start)/duration*3.6})
    zones, active = [], None
    for i, row in enumerate(rows):
        if i and times[i]-times[i-1] > 1.5:
            active = None
            continue
        # A missing pedal reading (the feed's 104) ends the zone without counting: braking inside it is not known.
        braking = observed_brake(row.get('Brake'), row.get('Throttle'))
        if braking is None:
            active = None
            continue
        braking = braking > 0
        if braking and active is None:
            active = i
        if active is not None and (not braking or i == len(rows)-1):
            a, b = active, i
            duration = float(times[b]-times[a])
            drop = float(speed[a]-speed[b])
            if duration >= .4 and drop >= 35:
                v_start = float(speed[a])
                v_end = float(speed[b])
                v_mid = (v_start + v_end) / 2.0
                mid_idx = a
                for s_i in range(a, b):
                    if speed[s_i] <= v_mid:
                        mid_idx = s_i
                        break
                mid_idx = max(a + 1, min(b, mid_idx))
                early_dt = float(times[mid_idx] - times[a])
                early_drop = float(v_start - speed[mid_idx])
                early_g = (early_drop / 3.6 / early_dt / 9.80665) if early_dt > 0.04 and early_drop > 0 else (drop / 3.6 / duration / 9.80665)
                zones.append({'start': float(distance[a]), 'distance': float(distance[b]-distance[a]),
                              'entry': v_start, 'exit': v_end,
                              'duration': duration, 'mean_g': drop/3.6/duration/9.80665,
                              'early_g': float(early_g)})
            active = None
    full = [float(r['Speed']) for r in rows if (observed_throttle(r.get('Throttle')) or 0) >= 98 and observed_brake(r.get('Brake'), r.get('Throttle')) == 0]
    return {'corners': output, 'braking': zones, 'top_speed': float(speed.max()),
            'full_throttle_p95': float(np.percentile(full, 95)) if len(full) >= 10 else None,
            'samples': len(rows), 'median_sample_interval': float(np.median(np.diff(times))),
            'lap_distance': length}
