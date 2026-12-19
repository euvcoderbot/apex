"""Field-aligned qualifying measurements, computed only inside a request."""
from collections import defaultdict
import math
import numpy as np
from telemetry_sources import observed_brake, observed_throttle


def source_intervals(item):
    """Original resolution, even after an exact timing-line edge is inserted."""
    intervals = np.diff(item['a'][:, 1])
    samples = item.get('samples', ())
    if len(samples) == len(item['a']):
        brackets = np.array([float(s.get('SourceIntervalSeconds') or 0) for s in samples])
        intervals = np.maximum(intervals, np.maximum(brackets[:-1], brackets[1:]))
    for key in ('alignment_bad_intervals','frozen_bad_intervals'):
        if key in item:intervals=np.where(item[key],max(1.501,float(np.max(intervals))),intervals)
    return intervals


def prepare(samples, selection, require_gps=True):
    # Screening is local: remove isolated corrupt speed packets and retain
    # their clock/distance gap as unsupported, never manufacture a replacement.
    samples = [dict(r) for r in samples]
    bad = set()
    for i, r in enumerate(samples):
        v = r.get('Speed')
        if v is None or not math.isfinite(float(v)) or not 30 <= float(v) <= 420:
            bad.add(i)
        elif 0 < i < len(samples)-1:
            before, after = samples[i-1].get('Speed'), samples[i+1].get('Speed')
            if before is not None and after is not None and v > max(before, after)+15 and v-min(before, after)>25:
                bad.add(i)
    for i in bad:
        for j in (i-1, i+1):
            if 0 <= j < len(samples):
                samples[j]['SourceIntervalSeconds'] = max(1.501, samples[j].get('SourceIntervalSeconds') or 0)
    samples = [r for i,r in enumerate(samples) if i not in bad]
    # Pedals, each decoded on its own. A missing reading (the feed's 104) is never braking or full throttle: like a corrupt
    # speed packet it marks its stretch as an unsupported gap (source_intervals), so no measurement window crosses it, while
    # the rest of the lap still counts. The value carried in the array is the last real reading (the next one at the start),
    # only so the array stays numeric; nothing measures across it.
    pedal_gaps = 0
    for channel, decode in (('Throttle', lambda r: observed_throttle(r.get('Throttle'))),
                            ('Brake', lambda r: None if observed_brake(r.get('Brake'), r.get('Throttle')) is None
                             else float(observed_brake(r.get('Brake'), r.get('Throttle')) > 0))):
        values = [decode(r) for r in samples]
        known = [v for v in values if v is not None]
        last = known[0] if known else None
        for r, value in zip(samples, values):
            if value is None:
                r['_' + channel] = last
                r['SourceIntervalSeconds'] = max(1.501, r.get('SourceIntervalSeconds') or 0)
                pedal_gaps += 1
            else:
                r['_' + channel] = last = value
    a = np.array([[r.get('Distance'), r.get('ElapsedSeconds'), r.get('Speed'),
                   r['_Throttle'], r['_Brake'],
                   r.get('X'), r.get('Y'), float(r.get('DRS') or 0)] for r in samples], dtype=float)
    official = float(selection.get('time') or selection['end']-selection['start'])
    if len(a) < 100 or not np.isfinite(a[:, :5]).all():
        raise ValueError('Incomplete speed, throttle or time channels')
    if (np.any(np.diff(a[:, 0]) <= 0) or np.any(np.diff(a[:, 1]) <= 0)
            or np.min(a[:, 2]) < 30
            or np.max(a[:, 2]) > 420):
        raise ValueError('Gaps or invalid speed/distance in the qualifying lap')
    # A single uncorroborated peak is not a top-speed measurement. Do not
    # repair it by interpolation: try another real qualifying lap instead.
    for i in range(1, len(a)-1):
        v = a[i, 2]
        if (v-min(a[i-1, 2], a[i+1, 2]) > 25
                and v > max(a[i-1, 2], a[i+1, 2])+15):
            raise ValueError('Isolated native speed spike')
    if abs(a[-1, 1]-a[0, 1]-official) > 1.5:
        raise ValueError('Telemetry does not cover the official lap')
    gps = np.isfinite(a[:, 5:7]).all(axis=1)
    if require_gps and np.mean(gps) < .65:
        raise ValueError('Insufficient position coverage for shared track windows')
    return {'a': a, 'gps': gps, 'official': official, 'selection': selection, 'samples': samples,
            'removed_speed_samples': len(bad), 'missing_pedal_samples': pedal_gaps, 'local_gap_count': int(np.sum(np.diff(a[:,1])>1.5))}


def common_zone_scores(zone_times):
    """Observed mean gaps on one complete car-by-zone rectangle.

    Maximise supported observations, then cohort size. Never infer a missing
    crossing using another zone's car effect. Other observations stay evidence.
    """
    teams = sorted({t for times in zone_times.values() for t in times})
    best = None
    # Every optimal complete rectangle is an intersection of observed cohorts.
    # Enumerate those closures, not all 2**22 driver subsets.
    cohorts = set()
    for times in zone_times.values():
        observed = frozenset(times)
        cohorts |= {observed} | {c & observed for c in list(cohorts)}
    for cohort in sorted((tuple(sorted(c)) for c in cohorts if len(c) >= 3)):
        size = len(cohort)
        keys = [k for k, times in zone_times.items() if all(t in times for t in cohort)]
        if not keys:
            continue
        score = (size*len(keys), size, len(keys))
        if best is None or score > best[0]:
            best = (score, cohort, keys)
    if best is None:
        return {}, {}, []
    _, cohort, keys = best
    means = {t: float(np.mean([zone_times[k][t] for k in keys])) for t in cohort}
    baseline = min(means.values())
    return ({t: means[t]-baseline for t in cohort},
            {t: len(keys) for t in cohort}, keys)


def mapped_corner_zones(reference, grid, speed, corners):
    """Ordered circuit geometry, including flat-out bends; no throttle veto.

    Fixed local windows are approximate, not surveyed corner boundaries.
    Unmatched markers are disclosed rather than replaced with speed peaks.
    """
    a = reference['a'][reference['gps']]
    if len(a) < 30 or not corners:
        return [], []
    xy = np.column_stack([np.interp(grid, a[:, 0], a[:, j]) for j in (5, 6)])
    span = np.ptp(xy, axis=0)
    if np.min(span) <= 0:
        return [], []
    diagonal = float(np.linalg.norm(span))
    previous = -1
    markers, rejected = [], []
    def order(c):
        return (int(c.get('number', 0)), str(c.get('letter') or ''))
    for c in sorted(corners, key=order):
        label = str(c['number'])+str(c.get('letter') or '')
        if c.get('normalized'):
            target = np.min(xy, axis=0)+np.array([c['x'], c['y']])*span
        elif c.get('x') is not None and c.get('y') is not None:
            target = np.array([c['x'], c['y']])
        else:
            rejected.append(label); continue
        distances = np.linalg.norm(xy-target, axis=1)
        distances[:previous+1] = np.inf
        apex = int(np.argmin(distances))
        if distances[apex] > min(1000., diagonal*.045) or apex >= len(grid)-2:
            rejected.append(label); continue
        previous = apex
        markers.append((apex, label))
    zones = []
    for k, (apex, label) in enumerate(markers):
        left = (markers[k-1][0]+apex)//2 if k else 0
        right = (apex+markers[k+1][0])//2 if k+1 < len(markers) else len(grid)-1
        seed=float(grid[apex]);centre=seed;method='fixed-window-uncertain-fallback'
        def angle(distance):
            if distance-20<grid[0] or distance+20>grid[-1]:return None
            for d in (distance-20,distance,distance+20):
                j=int(np.searchsorted(a[:,0],d))
                if j<1 or j>=len(a) or a[j,0]-a[j-1,0]>80 or a[j,1]-a[j-1,1]>1:return None
            points=np.array([[np.interp(distance+offset,grid,xy[:,j]) for j in (0,1)] for offset in (-20,0,20)])
            u,v=np.diff(points,axis=0)
            return math.atan2(u[0]*v[1]-u[1]*v[0],float(u@v))
        search=np.arange(max(grid[left]+10,seed-125,20),min(grid[right]-10,seed+125,grid[-1]-20)+.1,5)
        def median_angle(d):
            values=[angle(d+o) for o in (-5,0,5)]
            return float(np.median(values)) if all(v is not None for v in values) else np.nan
        values=np.array([median_angle(d) for d in search])
        start_d,end_d=max(grid[left],seed-130),min(grid[right],seed+100)
        if np.isfinite(values).sum()>=5:
            peak=int(np.argmax(np.where(np.isfinite(values),np.abs(values)*(1-.15*np.abs(search-seed)/125),-np.inf)))
            if 0<peak<len(values)-1 and abs(values[peak])>=.03:
                lo=hi=peak;threshold=abs(values[peak])*.55;sign=np.sign(values[peak])
                while lo>0 and np.sign(values[lo-1])==sign and abs(values[lo-1])>=threshold:lo-=1
                while hi<len(values)-1 and np.sign(values[hi+1])==sign and abs(values[hi+1])>=threshold:hi+=1
                lobe=values[lo:hi+1]
                if len(lobe)>=3 and sum(abs(lobe))*5/40>=.08:
                    centre=float(np.average(search[lo:hi+1],weights=np.abs(lobe)))
                    def edge(direction):
                        last=centre;weak=0
                        for d in np.arange(centre+direction*5,centre+direction*505,direction*5):
                            if d<=grid[left]+10 or d>=grid[right]-10:break
                            value=angle(d)
                            if value is not None and np.sign(value)==sign and abs(value)>=max(.02,abs(values[peak])*.15):last=d;weak=0
                            else:
                                weak+=1
                                if weak>=3:break
                        return max(grid[left],min(grid[right],last+direction*20))
                    start_d,end_d=edge(-1),edge(1);method='adaptive-geometry-turning'
        start = max(left,int(np.searchsorted(grid,start_d)))
        end = min(right,int(np.searchsorted(grid,end_d)))
        apex=int(np.searchsorted(grid,centre))
        if end-start < 3:
            rejected.append(label); continue
        # Classify near the marker, not at a neighbouring hairpin.
        near = (grid >= grid[apex]-25) & (grid <= grid[apex]+25)
        v = float(np.interp(centre,grid,speed)) if method=='adaptive-geometry-turning' else float(np.min(speed[near]))
        zones.append({'start': start, 'end': end, 'apex': apex, 'corner': label,
                      'd_entry': min(75., grid[apex]-grid[start]),
                      'd_exit': min(75., grid[end]-grid[apex]),
                      'band': 'low' if v <= 120 else 'medium' if v <= 200 else 'high',
                      'classification_speed': v, 'classification_borderline':min(abs(v-120),abs(v-200))<=10,
                      'source': method})
    return zones, rejected


def acceleration_interval_supported(times, speeds, intervals):
    """Reject corrupt local packets without discarding the driver's other zones.

    3 g is a deliberately permissive propulsive bound, not an F1 benchmark.
    It catches short frozen shelves followed by impossible catch-up jumps.
    """
    dt = np.diff(times)
    dv = np.diff(speeds)
    return (len(dt)>0 and np.all(dt>0) and np.max(intervals)<=.6
            and np.all(dv>=-3) and np.all(dv/dt/3.6<=3*9.80665))


def connected_zone_scores(zone_times):
    """Separate car and physical-zone effects using overlapping observations.

    Missing one zone does not erase all other observations for that car. Only
    a connected comparison group can share a zero; isolated groups stay blank.
    Each observation is a representative duration for one car in one zone.
    """
    zones = {key: times for key, times in zone_times.items() if len(times) >= 3}
    remaining = set(t for times in zones.values() for t in times)
    components = []
    while remaining:
        component = {min(remaining)}
        while True:
            expanded = component | set(t for times in zones.values()
                                       if component.intersection(times) for t in times)
            if expanded == component:
                break
            component = expanded
        remaining -= component
        components.append(component)
    if not components:
        return {}, {}, []
    components.sort(key=lambda c: (-len(c), -sum(len(v) for v in zones.values()
                                               if c.intersection(v)), sorted(c)))
    cohort = components[0]
    keys = [key for key, times in zones.items() if cohort.intersection(times)]
    teams = sorted(cohort)
    observations = [(team, i, time) for i, key in enumerate(keys)
                    for team, time in zones[key].items() if team in cohort]
    matrix = np.array([[float(team == t) for t in teams]
                       + [float(zone == z) for z in range(1, len(keys))]
                       for team, zone, _ in observations])
    values = np.array([value for _, _, value in observations])
    weights = np.ones(len(values))
    for _ in range(10):
        root = np.sqrt(weights)
        beta = np.linalg.lstsq(matrix*root[:, None], values*root, rcond=None)[0]
        residual = values-matrix@beta
        scale = max(.005, 1.4826*float(np.median(np.abs(residual-np.median(residual)))))
        weights = np.minimum(1., 1.5*scale/np.maximum(np.abs(residual), 1e-9))
    base = min(beta[:len(teams)])
    return ({team: float(max(0., beta[i]-base)) for i, team in enumerate(teams)},
            {team: sum(team in zones[key] for key in keys) for team in teams}, keys)


def timing_line_alignment(item, reference, grid):
    """Register integrated distance at the three official timing sectors.

    GPS establishes circuit correspondence, but its noisy local derivative
    must not redistribute elapsed time. Within a sector this uses one distance
    scale, not an arbitrary per-sample warp. It remains an estimated racing-line
    registration; official sector times do not identify every corner position.
    """
    anchors = []
    for value in (item, reference):
        sectors = value['selection'].get('sectors')
        if not sectors or len(sectors) != 3:
            return None
        sectors = np.asarray(sectors, dtype=float)
        if not np.isfinite(sectors).all() or np.min(sectors) <= 0:
            return None
        if abs(float(sectors.sum())-value['official']) > .03:
            return None
        a = value['a']
        time = (a[:, 1]-a[0, 1])*value['official']/(a[-1, 1]-a[0, 1])
        anchors.append(np.interp(np.r_[0., np.cumsum(sectors)[:2], value['official']], time, a[:, 0]))
    source, target = anchors
    target = target/reference['a'][-1, 0]*grid[-1]
    scales = np.diff(target)/np.diff(source)
    if not np.isfinite(scales).all() or np.min(scales) < .97 or np.max(scales) > 1.03:
        # Do not relax the sector tolerance to rescue a car. Test the independent
        # GPS registration and its local derivatives instead; if that fails the
        # spatial metrics remain unavailable, while native speed survives.
        return None
    return np.interp(item['a'][:, 0], source, target), float(np.max(np.abs(scales-1)))


def align(item, reference, grid):
    a, ref = item['a'], reference['a']
    rp = ref[reference['gps']]
    # Project each GPS sample onto nearby reference segments. The progress
    # bound prevents hairpins/crossovers snapping to another part of the lap.
    begin, vector = rp[:-1, 5:7], np.diff(rp[:, 5:7], axis=0)
    length2 = np.sum(vector*vector, axis=1)
    anchors, source = [], []
    for row in a[item['gps']]:
        fraction = row[0]/a[-1, 0]
        nearby = np.where(np.abs(rp[:-1, 0]/ref[-1, 0]-fraction) < .045)[0]
        if not len(nearby):
            continue
        v = vector[nearby]
        t = np.clip(np.sum((row[5:7]-begin[nearby])*v, axis=1)/np.maximum(length2[nearby], 1), 0, 1)
        delta = begin[nearby]+v*t[:, None]-row[5:7]
        best = int(np.argmin(np.sum(delta*delta, axis=1)))
        if np.linalg.norm(delta[best]) > 250:  # F1 coordinates are decimetres.
            continue
        i = nearby[best]
        position = rp[i, 0]+t[best]*(rp[i+1, 0]-rp[i, 0])
        if anchors and position <= anchors[-1]:
            continue
        source.append(row[0]); anchors.append(position)
    if len(anchors) < len(a)*.35 or anchors[0] > 100 or grid[-1]-anchors[-1] > 100:
        raise ValueError('Position alignment does not cover the complete lap')
    # Projection often clamps several GPS samples to the start/finish point.
    # Including those as interior knots creates a flat distance mapping and
    # therefore zero-duration grid cells, despite valid rising source times.
    interior = [(s, p) for s, p in zip(source, anchors)
                if a[0, 0] + 1e-6 < s < a[-1, 0] - 1e-6
                and 1e-6 < p < grid[-1] - 1e-6]
    aligned = np.interp(a[:, 0],
                        [a[0, 0], *(s for s, _ in interior), a[-1, 0]],
                        [0, *(p for _, p in interior), grid[-1]])
    timing = timing_line_alignment(item, reference, grid)
    method = 'gps-local-validated'
    registration_scale = None
    invalid_alignment=None
    if timing is not None:
        aligned, registration_scale = timing
        method = 'official-sector-distance-v1'
    else:
        # Whole-lap agreement can hide impossible local derivatives. Validate
        # 200 m intervals before allowing GPS-only timing attribution.
        probe = np.arange(0., grid[-1]-200., 50.)
        source_distance = np.interp(np.r_[probe, probe+200.], aligned, a[:, 0])
        n = len(probe)
        ratios = 200./(source_distance[n:]-source_distance[:n])
        bad=(ratios < .9) | (ratios > 1.1)
        if np.any(bad):
            invalid_alignment=np.zeros(len(a)-1,dtype=bool)
            for start in probe[bad]:invalid_alignment |= (aligned[:-1]<start+200)&(aligned[1:]>start)
            if np.mean(invalid_alignment)>.4:
                raise ValueError('GPS locally stretches over 40% of the lap; no trustworthy shared spatial frame')
            method='GPS-local-window-recovery-v2'
    if np.any(np.diff(aligned) <= 0):
        raise ValueError('GPS projection reverses progress along the lap')
    speed = np.interp(grid, aligned, a[:, 2])
    throttle = np.interp(grid, aligned, a[:, 3])
    # Discrete forward-fill / nearest step for DRS on grid (FastF1 discrete channel rule)
    drs_indices = np.clip(np.searchsorted(aligned, grid, side='right') - 1, 0, len(a) - 1)
    brake = a[drs_indices, 4] >= .5
    drs_grid = a[drs_indices, 7].astype(int)
    drs_active = np.isin(drs_grid, [10, 12, 14])
    drs_known = np.isin(drs_grid, [0,1,8,10,12,14])
    # The GPS mapping changes spatial coordinates. Integrating 1/speed over
    # the warped reference distance would omit ds_car/ds_reference and move
    # time between zones. Interpolate observed elapsed time instead.
    observed = np.interp(grid, aligned, a[:, 1])
    observed_dt = np.diff(observed)
    if np.any(observed_dt <= 0):
        raise ValueError('Elapsed-time alignment is not strictly increasing')
    timing_scale = item['official']/observed_dt.sum()
    # Validate speed against the car's original distance, not the warped
    # reference distance. Warping changes ds and can otherwise reject good GPS.
    speed_time = np.sum(np.diff(a[:, 0])*3.6*(1/a[:-1, 2]+1/a[1:, 2])/2)
    factor = item['official']/speed_time
    if not .92 < factor < 1.08 or not .97 < timing_scale < 1.03:
        raise ValueError('Speed integration disagrees with official lap time')
    return {**item, **({'alignment_bad_intervals':invalid_alignment} if invalid_alignment is not None else {}), 'speed': speed, 'throttle': throttle, 'brake': brake,
            'drs': drs_grid, 'drs_active': drs_active, 'drs_known':drs_known,
            'dt': observed_dt*timing_scale, 'scale': float(factor),
            'timing_scale': float(timing_scale), 'aligned': aligned,
            'alignment_method': method, 'registration_scale': registration_scale}


def frozen(item, field, allow_local=False):
    a, aligned = item['a'], item['aligned']
    start = 0
    bad=np.zeros(len(a)-1,dtype=bool)
    for end in range(1, len(a)+1):
        if end < len(a) and a[end, 2] == a[start, 2]:
            continue
        if end-start >= 5 and a[end-1, 1]-a[start, 1] >= 1.5:
            lo, hi = aligned[start], aligned[end-1]
            mask = (field['grid'] >= lo) & (field['grid'] <= hi)
            if mask.sum() > 3 and np.ptp(field['speed'][mask]) > 18:
                if np.mean(a[start:end, 4] >= .5) > .3:
                    if not allow_local:return True
                    bad[max(0,start-1):min(len(bad),end)]=True
                # Other cars may deploy differently in 2026. Require an
                # independent position-channel contradiction, not field speed
                # variation alone, before rejecting a constant-speed shelf.
                points = a[start:end][np.isfinite(a[start:end, 5:7]).all(axis=1)]
                gps_speeds = []
                for i in range(len(points)-1):
                    later = np.where(points[:, 1] >= points[i, 1]+.8)[0]
                    if len(later):
                        j = later[0]
                        gps_speeds.append(np.linalg.norm(points[j, 5:7]-points[i, 5:7])
                                          /10/(points[j, 1]-points[i, 1])*3.6)
                if len(gps_speeds) >= 3 and abs(float(np.median(gps_speeds))-a[start, 2]) > 25:
                    if not allow_local:return True
                    bad[max(0,start-1):min(len(bad),end)]=True
        start = end
    if allow_local and bad.any():
        item['frozen_bad_intervals']=bad
        return float(np.mean(bad))>.2
    return False


def straight_braking_windows(selected, reference, grid, zones):
    """Comparable heavy-braking windows, with a disclosed curved fallback.

    The position feed is smoothed before estimating heading. These are observed
    geometry windows, not steering-angle or brake-pressure measurements.
    """
    raw = reference['a'][reference['gps']]
    distance = reference['aligned'][reference['gps']]
    if len(raw) < 20 or np.any(np.diff(distance) <= 0):
        return {}
    x = np.interp(grid, distance, raw[:, 5])
    y = np.interp(grid, distance, raw[:, 6])
    kernel = np.ones(9) / 9
    x = np.convolve(np.pad(x, (4, 4), mode='edge'), kernel, mode='valid')
    y = np.convolve(np.pad(y, (4, 4), mode='edge'), kernel, mode='valid')
    # A pointwise second derivative amplifies the low-rate GPS staircase.
    # Estimate heading over a 40 m chord and compare it with the approach.
    step = float(grid[1] - grid[0])
    radius = max(2, int(20 / step))
    left = np.maximum(0, np.arange(len(grid)) - radius)
    right = np.minimum(len(grid)-1, np.arange(len(grid)) + radius)
    heading = np.unwrap(np.arctan2(y[right]-y[left], x[right]-x[left]))
    windows = {}
    for zone in zones:
        start, apex = zone['start'], zone['apex']
        if apex - start < 12:
            continue
        approach_start = max(0, start-int(80/step))
        approach_end = max(approach_start+1, start-int(25/step))
        approach_heading = float(np.median(heading[approach_start:approach_end]))
        change = np.abs(np.arctan2(np.sin(heading-approach_heading), np.cos(heading-approach_heading)))
        starts_straight = np.median(change[start:start+3]) < math.radians(10)
        turn_in = (next((i for i in range(start+1, apex-3)
                         if np.all(change[i:i+4] > math.radians(10))), apex-1)
                   if starts_straight else None)
        mode = 'straight' if starts_straight else 'mixed approach'
        releases = []
        for item in selected.values():
            active = np.flatnonzero(item['brake'][start:apex]) + start
            if len(active):
                releases.append(int(active[-1])+1)
        if turn_in is not None and len(releases) >= 3:
            turn_in = min(turn_in, int(np.median(releases)))
        if turn_in is None:
            # A curved braking approach still has comparable observed time.
            # End at the field's median brake release and identify it as mixed
            # grip, never as a pure straight-line/brake-hardware measurement.
            releases = []
            for item in selected.values():
                active = np.flatnonzero(item['brake'][start:apex]) + start
                if len(active):
                    releases.append(int(active[-1]) + 1)
            if len(releases) < 3:
                continue
            turn_in = min(apex - 1, int(np.median(releases)))
            if turn_in <= start + 8:
                continue
        onsets = {}
        for team, item in selected.items():
            brake = item['brake']
            onset = next((i for i in range(start, turn_in - 2)
                          if np.sum(brake[i:i+3]) >= 2), None)
            if onset is None or grid[turn_in] - grid[onset] < 45:
                continue
            if item['speed'][onset] - item['speed'][turn_in] < 25:
                continue
            onsets[team] = onset
        if len(onsets) < 3:
            continue
        common_start = min(onsets.values())
        if grid[turn_in] - grid[common_start] < 45:
            continue
        windows[zone['corner']] = (common_start, turn_in, onsets, mode)
    return windows


def observed_braking_zones(selected, grid):
    """Cluster nearby per-team brake onsets, independently of corner markers."""
    if not selected:
        return []
    field_speed = np.median([item['speed'] for item in selected.values()], axis=0)
    step = float(grid[1] - grid[0])
    onsets = []
    for team, item in selected.items():
        active = item['brake']
        rising = np.flatnonzero(active & ~np.r_[False, active[:-1]])
        for onset in rising:
            end = onset
            while end < len(active) and active[end]:
                end += 1
            if (end - onset) * step >= 15 and item['speed'][onset] - item['speed'][min(end, len(active)-1)] >= 20:
                onsets.append((int(onset), team))
    onsets.sort()
    zones = []
    last_end = -1
    index = 0
    while index < len(onsets):
        cluster = [onsets[index]]
        index += 1
        while index < len(onsets) and (onsets[index][0] - cluster[0][0]) * step <= 120:
            cluster.append(onsets[index])
            index += 1
        if len({team for _, team in cluster}) < 3:
            continue
        onset = int(np.median([i for i, _ in cluster]))
        if onset <= last_end or onset >= len(grid) - 20:
            continue
        horizon = min(len(grid) - 1, onset + int(300 / step))
        apex = onset + int(np.argmin(field_speed[onset:horizon + 1]))
        if (apex - onset) * step < 60 or field_speed[onset] - field_speed[apex] < 25:
            continue
        # One field-wide event per braking approach, including multi-pulse
        # brake traces; the zone label is not a circuit corner identifier.
        label = f'Brake zone {len(zones) + 1}'
        zones.append({'start': max(0, min(i for i, _ in cluster) - 2), 'apex': apex, 'corner': label})
        last_end = apex
    return zones


def braking_approach_measurements(selected, start, end, grid, boundary_matched=True):
    """Native corridor timing, with optional compatible-boundary screening.

    Native elapsed time is used, without official-lap rescaling. Registration
    identifies the shared corridor; public GPS cannot survey it precisely.
    """
    measured = {}
    for team, item in selected.items():
        a, d = item['a'], item['aligned']
        left, right = float(grid[start]), float(grid[end])
        if left < d[0] or right > d[-1]:
            continue
        lo = max(0, int(np.searchsorted(d, left))-1)
        hi = min(len(d)-1, int(np.searchsorted(d, right)))
        if hi-lo < 2 or np.max(source_intervals(item)[lo:hi]) > .6:
            continue
        times = np.interp([left, right], d, a[:, 1])
        speeds = np.interp([left, right], d, a[:, 2])
        brackets = [min(len(d)-1, max(1, int(np.searchsorted(d, point)))) for point in (left, right)]
        resolution = sum(float(source_intervals(item)[j-1]) for j in brackets)
        duration = float(times[1]-times[0])
        if duration <= 0 or speeds[0]-speeds[1] < 25:
            continue
        measured[team] = {'approach_time': duration, 'approach_entry_speed': float(speeds[0]),
                          'approach_exit_speed': float(speeds[1]),
                          'approach_resolution_s': resolution,
                          'approach_source_lap': item.get('selection', {}).get('lap')}
    if not measured:
        return {}
    entry = float(np.median([v['approach_entry_speed'] for v in measured.values()]))
    exit_speed = float(np.median([v['approach_exit_speed'] for v in measured.values()]))
    # Fixed-distance elapsed time is valid even when a car arrives or exits
    # faster. Preserve that delivered performance; only the explicitly strict
    # boundary-matched comparison should discard it. Neither isolates hardware.
    for value in measured.values():
        value['approach_timing_supported'] = True
        value['approach_boundary_compatible'] = bool(len(measured)>=3
            and abs(value['approach_entry_speed']-entry) <= max(5., entry*.02)
            and abs(value['approach_exit_speed']-exit_speed) <= max(5., exit_speed*.03))
        value['approach_boundary_reference'] = {'entry_kmh':entry,'exit_kmh':exit_speed}
    if not boundary_matched:
        return measured
    strict={team:value for team,value in measured.items() if value['approach_boundary_compatible']}
    return strict if len(strict)>=3 else {}


def fastest_qualifying_braking_items(selections, candidates):
    """Only the exact fastest requested qualifying lap; never a fallback."""
    fastest = {}
    for selection in selections:
        team = selection.get('team_name', selection['team'])
        if team not in fastest or selection['time'] < fastest[team]['time']:
            fastest[team] = selection
    result = {}
    for team, best in fastest.items():
        target = best.get('qualifying_best_time', best['time'])
        for item in candidates.get(team, []):
            source = item['selection']
            if (abs(source['time']-target) < .0005
                    and source.get('driver') == best.get('qualifying_best_driver', best.get('driver'))
                    and source.get('lap') == best.get('qualifying_best_lap', best.get('lap'))):
                result[team] = item
                break
    return result


def speed_crossing_bounds(t, v, target):
    """Assumed monotone <=7g envelope, or None if native brackets contradict it."""
    hits = np.flatnonzero(v <= target)
    if not len(hits):
        return None
    j = int(hits[0])
    if j == 0:
        return float(t[0]), float(t[0])
    amax = 7 * 9.80665 * 3.6
    lo = float(t[j-1] + max(0, v[j-1] - target - .5) / amax)
    hi = float(t[j] - max(0, target - v[j] - .5) / amax)
    return (lo, hi) if lo <= hi else None


def matched_braking_measurements(selected, windows, grid, candidates=None, fixed_ranges=None):
    """Time a shared speed drop in each straight braking approach.

    Use original timestamps and integrate the observed speed for distance;
    GPS is only used to identify the approach and its straight portion.
    Neither the GPS warp nor official-lap rescaling changes deceleration.
    """
    result = {team: [] for team in selected}
    for label, (start, end, onsets, mode) in windows.items():
        if mode != 'straight':
            continue
        approaches = braking_approach_measurements(selected, start, end, grid, boundary_matched=False)
        segments = {}
        for team, onset in onsets.items():
            if team not in selected:
                continue
            main = selected[team]
            driver = main.get('selection', {}).get('driver')
            main_selection = main.get('selection', {})
            # Both timings describe this one real fastest qualifying lap.
            # A missing crossing must never be rescued by another attempt.
            laps = [main]
            observed = []
            for item in laps[:3]:
                a, d = item['a'], item['aligned']
                ix = np.flatnonzero((d >= grid[onset] - 20) & (d <= grid[end]) & (a[:, 4] >= .5))
                # Keep the native right-hand interpolation bracket. Its packet
                # may lie beyond turn-in, but the measured crossing may not.
                if (len(ix) and ix[-1]+1 < len(a) and a[ix[-1]+1,4] >= .5
                        and a[ix[-1]+1,2] <= a[ix[-1],2]+2
                        and source_intervals(item)[ix[-1]] <= .6):
                    ix = np.r_[ix, ix[-1]+1]
                if len(ix) < 3:
                    continue
                # Do not bridge brake releases, missing samples or speed rebounds.
                runs = np.split(ix, np.flatnonzero(np.diff(ix) != 1) + 1)
                runs = [r for r in runs if len(r) >= 3]
                if not runs:
                    continue
                ix = max(runs, key=lambda r: a[r[0], 2] - a[r[-1], 2])
                t, v = a[ix, 1], a[ix, 2]
                if np.max(source_intervals(item)[ix[:-1]]) > .6 or np.any(np.diff(v) > 2) or v[0] - v[-1] < 50:
                    continue
                observed.append((t, v, item))
            if observed:
                segments[team] = observed
        if len(segments) < 3:
            continue
        # Widest supported cohort first, then the largest shared speed drop.
        # All cars in a zone use exactly the same endpoints.
        def crossing_times(t, v, high, low):
            indices = [int(np.flatnonzero(v <= speed)[0]) for speed in (high, low)]
            times = [float(t[j]) if j == 0 else float(t[j-1]+(v[j-1]-speed)/(v[j-1]-v[j])*(t[j]-t[j-1]))
                     for speed, j in zip((high, low), indices)]
            return indices, times
        def covers(t, v, item, high, low):
            if v[0] < high or v[-1] > low:
                return False
            _, times = crossing_times(t,v,high,low)
            positions = np.interp(times,item['a'][:,1],item['aligned'])
            return positions[0] >= grid[start]-1e-6 and positions[1] <= grid[end]+1e-6
        def crossing_support(t, v, item, high, low):
            indices, times = crossing_times(t,v,high,low)
            duration = times[1]-times[0]
            intervals = source_intervals(item)[np.searchsorted(item['a'][:,1],t[:-1])]
            resolution = sum(float(intervals[j-1]) if j else 0. for j in indices)
            interior = int(((t > times[0]) & (t < times[1])).sum())
            return (duration > 0 and interior >= 2 and resolution <= duration
                    and .5 <= (high-low)/3.6/duration/9.80665 <= 7)
        options = []
        # Every observed 10 km/h endpoint is eligible, not just the first/last
        # packet speeds. Packet phase must not decide which shared drops exist.
        endpoint_min = math.ceil(min(v[-1] for laps in segments.values() for _, v, _ in laps)/10)*10
        endpoint_max = math.floor(max(v[0] for laps in segments.values() for _, v, _ in laps)/10)*10
        endpoints = range(endpoint_min, endpoint_max+1, 10)
        for high in endpoints:
            for low in endpoints:
                if high-low < 50:
                    continue
                cohort = [team for team, laps in segments.items()
                          if any(covers(t,v,item,high,low) for t,v,item in laps)]
                if high - low >= 50 and len(cohort) >= 3:
                    repeat_count = sum(sum(covers(t,v,item,high,low) for t,v,item in segments[team])
                                       for team in cohort)
                    supported = [team for team in cohort if any(covers(t,v,item,high,low)
                        and crossing_support(t,v,item,high,low) for t,v,item in segments[team])]
                    paired = sum(team in approaches for team in supported)
                    # Choose endpoints using native timing support BEFORE
                    # optimising coverage. A wide field with a tiny speed drop
                    # can otherwise make every interval provisional, despite a
                    # broader supported drop on these same fastest laps.
                    newly_supported = sum(not any(z['quality']=='supported' for z in result[team])
                                          for team in supported)
                    # After establishing native support, cover entrants with
                    # no supported zone yet. Maximising rows alone repeatedly
                    # selects the same packet-rich drivers and can erase an
                    # otherwise valid driver's entire lap.
                    score = (len(supported)>=3, paired>=3, newly_supported,
                             len(supported), len(cohort), high-low, paired, repeat_count)
                    options.append((score, high, low, cohort))
        if not options:
            continue
        _, high, low, cohort = max(options, key=lambda o: (o[0],o[1],o[2]))
        if fixed_ranges is not None:
            if label not in fixed_ranges:
                continue
            high, low = fixed_ranges[label]
            cohort = [team for team, laps in segments.items()
                      if any(covers(t,v,item,high,low) for t,v,item in laps)]
            if len(cohort) < 3:
                continue
        for team in cohort:
            per_lap = []
            for t, v, item in segments[team]:
                if not covers(t,v,item,high,low):
                    continue
                def crossing(speed):
                    j = int(np.flatnonzero(v <= speed)[0])
                    if j == 0:
                        return float(t[0])
                    return float(t[j-1] + (v[j-1] - speed) / (v[j-1] - v[j]) * (t[j] - t[j-1]))
                t0, t1 = crossing(high), crossing(low)
                duration = t1 - t0
                inner = (t > t0) & (t < t1)
                ts = np.r_[t0, t[inner], t1]
                vs = np.r_[high, v[inner], low] / 3.6
                # Evidence/physics gates, not a duration floor that rejects
                # stronger braking. Interpolated endpoints are not raw samples.
                if duration <= 0 or len(ts) < 3 or not .5 <= (high-low)/3.6/duration/9.80665 <= 7:
                    continue
                js = [int(np.flatnonzero(v <= speed)[0]) for speed in (high, low)]
                original_intervals = source_intervals(item)[np.searchsorted(item['a'][:, 1], t[:-1])]
                bracket_sum = sum(float(original_intervals[j-1]) if j else 0. for j in js)
                per_lap.append((duration,
                    float(np.sum(np.diff(ts) * (vs[:-1] + vs[1:]) / 2)),
                    int(inner.sum()) + 2,
                    float(np.max(original_intervals)),
                    float(np.max(original_intervals*(v[:-1]+v[1:])/7.2)),
                    bracket_sum,
                    int(inner.sum()),
                    float(np.interp(t0, item['a'][:,1], item['aligned'])),
                    float(np.interp(t1, item['a'][:,1], item['aligned']))))
            if not per_lap:
                continue
            duration = float(np.median([x[0] for x in per_lap]))
            distance = float(np.median([x[1] for x in per_lap]))
            mean_g = (high - low) / 3.6 / duration / 9.80665
            if not .5 <= mean_g <= 7:
                continue
            repeat_spread = float(np.ptp([x[0] for x in per_lap])) if len(per_lap) > 1 else None
            resolution = float(max(x[5] for x in per_lap))
            supported = (min(x[6] for x in per_lap) >= 2 and resolution <= duration
                         and (repeat_spread is None or repeat_spread <= max(.05, duration*.1)))
            approach = approaches.get(team, {})
            main_selection = selected[team].get('selection', {})
            # A bounded monotone <=7g trajectory is an assumption envelope,
            # NOT a probabilistic interval or new high-frequency telemetry.
            t,v,observed_item=segments[team][0]
            hb=speed_crossing_bounds(t,v,high);lb=speed_crossing_bounds(t,v,low)
            duration_envelope=[max(0.,lb[0]-hb[1]),max(0.,lb[1]-hb[0])] if hb and lb else None
            endpoint_sensitivity=[]
            for dh,dl in ((-10,0),(10,0),(0,-10),(0,10)):
                h,l=high+dh,low+dl
                if h-l>=50 and covers(t,v,observed_item,h,l):
                    _,crossings=crossing_times(t,v,h,l);endpoint_sensitivity.append(crossings[1]-crossings[0])
            result[team].append({
                'corner': label, 'method': 'matched-speed-v1', 'mode': 'straight',
                'entry_speed': high, 'exit_speed': low, 'duration': duration,
                'distance': distance, 'mean_g': mean_g, 'early_g': None,
                'normalized_decel_g': ((high/3.6)**2 - (low/3.6)**2) / (2*9.80665*distance),
                'power_proxy_kw_per_tonne': .5*((high/3.6)**2 - (low/3.6)**2)/duration,
                'sampling_resolution_m': float(max(x[4] for x in per_lap)),
                'sample_count': sum(x[2] for x in per_lap), 'speed_drop': high-low,
                'source_laps': len(per_lap),
                'native_interior_samples': sum(x[6] for x in per_lap),
                'min_native_interior_samples': min(x[6] for x in per_lap),
                'timing_resolution_s': resolution,
                'duration_envelope_s':duration_envelope,
                'timing_envelope_assumptions':'monotone deceleration, <=7g, +/-0.5 km/h speed quantisation; not a confidence interval',
                'endpoint_sensitivity_s':[min(endpoint_sensitivity),max(endpoint_sensitivity)] if endpoint_sensitivity else None,
                'repeat_spread_s': repeat_spread,
                'sample_interval_s': float(max(x[3] for x in per_lap)),
                'approach_time': None,
                'approach_comparable': bool(approach.get('approach_boundary_compatible')),
                'approach_exclusion': None if approach else 'Native timing through the shared approach is incomplete, sparse or invalid.',
                **approach,
                'approach_distance': float(grid[end] - grid[start]),
                'zone_start_m': float(grid[start]), 'zone_end_m': float(grid[end]),
                'speed_high_m': per_lap[0][7], 'speed_low_m': per_lap[0][8],
                'source_selection': dict(main_selection),
                'selection_policy': 'fastest-qualifying-lap-only',
                'quality': 'supported' if supported else 'provisional',
                'endpoint_policy': 'fixed-field-support-first-shared-speed-drop; +/-10kmh sensitivity separate',
                'braking_version': 'qualifying-braking-v7-delivered-approach'
            })
    return result


def straight_speed_cells(item, grid):
    """Equal-distance time estimate from speed, not GPS-warped elapsed time.

    This deliberately is NOT a measured timing-line traversal or lap-time
    attribution. Native speed is interpolated onto the shared spatial frame;
    integrating reciprocal speed avoids mistaking local GPS compression for
    superior straight-line speed. No official-lap normalization is applied.
    """
    speed = np.asarray(item['speed'], dtype=float)
    if len(speed) != len(grid) or np.any(~np.isfinite(speed)) or np.any(speed <= 0):
        raise ValueError('Straight speed estimate requires positive native speed')
    return np.diff(grid)*3.6*(1/speed[:-1]+1/speed[1:])/2


def straight_core_measurements(selected, blocks, grid, ref, fixed_windows=None, _cohort=False):
    """Shared settled, near-full-throttle, low-curvature qualifying windows.

    This is an observed straight-section comparison, not isolated drag/power.
    Boundary buffers and geometry thresholds are disclosed screening rules.
    """
    empty = {team: {'straight_core_time': None, 'straight_core_delta': None,
                    'straight_core_gap_s': None,
                    'straight_core_distance_m': 0., 'straight_core_windows': [],
                    'straight_core_method': 'shared-straight-speed-v5-equal-distance-estimate',
                    'straight_core_exclusion': 'No cohort of at least three cars shares 200 m of supported settled straight windows.'} for team in selected}
    if len(selected) < 3 or len(grid) < 3 or ref.get('gps') is None:
        return empty
    raw = ref['a'][ref['gps']]
    distance = ref['aligned'][ref['gps']]
    if len(raw) < 20 or np.any(np.diff(distance) <= 0):
        return empty
    x = np.interp(grid, distance, raw[:, 5])
    y = np.interp(grid, distance, raw[:, 6])
    kernel = np.ones(9)/9
    x = np.convolve(np.pad(x, (4, 4), mode='edge'), kernel, mode='valid')
    y = np.convolve(np.pad(y, (4, 4), mode='edge'), kernel, mode='valid')
    step = float(grid[1]-grid[0])
    radius = max(1, int(25/step))
    indices = np.arange(len(grid))
    left, right = np.maximum(0, indices-radius), np.minimum(len(grid)-1, indices+radius)
    heading = np.unwrap(np.arctan2(y[right]-y[left], x[right]-x[left]))
    turn = np.abs(heading[right]-heading[left])
    field_speed = np.median([item['speed'] for item in selected.values()], axis=0)/3.6
    curvature = turn/np.maximum(step, grid[right]-grid[left])
    lateral_proxy = field_speed**2*curvature/9.80665
    geometric = ((turn[:-1] < math.radians(5)) & (turn[1:] < math.radians(5))
                 & (lateral_proxy[:-1] <= .5) & (lateral_proxy[1:] <= .5))
    eligible = geometric.copy()
    aero_states = []
    supported_cells = {}
    for team, item in selected.items():
        native_ok = ((item['throttle'][:-1] >= 98) & (item['throttle'][1:] >= 98)
                     & ~item['brake'][:-1] & ~item['brake'][1:])
        # Large source gaps must not become hundreds of interpolated grid cells.
        source_ix = np.clip(np.searchsorted(item['aligned'], grid[:-1], side='right')-1,
                            0, len(item['a'])-2)
        native_ok &= source_intervals(item)[source_ix] <= .6
        if 'drs_known' in item:native_ok &= item['drs_known'][:-1]&item['drs_known'][1:]
        supported_cells[team] = native_ok
        eligible &= native_ok
        if 'drs_active' in item:
            aero_states.append(item['drs_active'])
    if len(aero_states) == len(selected):
        states = np.stack(aero_states)
        common = np.all(states == states[0], axis=0)
        eligible &= common[:-1] & common[1:]
    if not _cohort and fixed_windows is None:
        # Supported complete cohorts, never a different car set per cell.
        # A single missing channel must not erase good evidence for everyone.
        cohorts = {frozenset(selected)}
        for i in np.flatnonzero(geometric):
            for state in (False, True):
                cohort = frozenset(t for t, ok in supported_cells.items() if ok[i]
                    and ('drs_active' not in selected[t] or
                         bool(selected[t]['drs_active'][i]) == state == bool(selected[t]['drs_active'][i+1])))
                if len(cohort) >= 3:
                    cohorts.add(cohort)
        best, best_score = None, (-1, -1, -1)
        for cohort in sorted(cohorts, key=lambda c: tuple(sorted(c))):
            result = straight_core_measurements({t: selected[t] for t in cohort}, blocks, grid, ref, _cohort=True)
            distance = max((r.get('straight_core_distance_m', 0) for r in result.values()), default=0)
            if distance < 200:
                continue
            # Do not silently discard eligible cars just to measure a longer
            # stretch. First retain the widest complete supported field.
            score = (len(cohort), distance, distance*len(cohort))
            if score > best_score:
                best, best_score = result, score
        if best is None:
            return empty
        names = sorted(best)
        for row in best.values():
            row['straight_core_method'] = 'supported-straight-speed-v5-equal-distance-estimate'
            row['straight_core_cohort'] = names
            row['straight_core_requested'] = len(selected)
        return {**empty, **best}
    mids = (grid[:-1]+grid[1:])/2
    mask = np.zeros(len(grid)-1, dtype=bool)
    windows = []
    for start, end in blocks:
        # Separate settled straight performance from exit traction and braking.
        # These blocks are already outside named corner envelopes. Another
        # fixed 300 m erased Singapore's 150–340 m links entirely. Retain the
        # old buffers on long straights, proportionate buffers on shorter ones;
        # native full throttle, no braking and low curvature still apply.
        length = float(grid[end]-grid[start])
        entry_buffer, exit_buffer = min(200., length*.2), min(100., length*.1)
        bounded = eligible & (mids >= grid[start]+entry_buffer) & (mids < grid[end]-exit_buffer)
        active = np.flatnonzero(bounded)
        runs = np.split(active, np.flatnonzero(np.diff(active) != 1)+1)
        for run in runs:
            if not len(run) or grid[run[-1]+1]-grid[run[0]] < 100:
                continue
            mask[run] = True
            windows.append({'start_m': float(grid[run[0]]), 'end_m': float(grid[run[-1]+1])})
    if fixed_windows is not None:
        mask[:] = False
        windows = [dict(w) for w in fixed_windows]
        for w in windows:
            mask |= (mids >= w['start_m']) & (mids < w['end_m'])
        if np.any(mask & ~eligible):
            return empty
    measured_distance = float(np.diff(grid)[mask].sum())
    if measured_distance < 200:
        return empty
    times = {team: float(straight_speed_cells(item, grid)[mask].sum()) for team, item in selected.items()}
    best = min(times.values())
    return {team: {'straight_core_time': value,
                   'straight_core_gap_s': float(value-best),
                   'straight_core_delta': float((value-best)/ref['official']*100),
                   'straight_core_distance_m': measured_distance,
                   'straight_core_windows': windows,
                   'straight_core_method': 'shared-straight-speed-v5-equal-distance-estimate',
                   'straight_core_time_basis': 'estimated-equal-distance-from-native-speed',
                   'straight_core_observed_time': float(selected[team]['dt'][mask].sum()),
                   'straight_core_gps_timing_difference_s': float(selected[team]['dt'][mask].sum()-value),
                   'straight_core_exclusion': None} for team, value in times.items()}


def analyze_straights_speed_domain(selected, straight_blocks, grid, ref, corner_mask, candidates=None, measurement_frame=None):
    """Speed-domain straight-line performance analysis.

    1. Evaluates supported 50 km/h speed bands from 50–100 through 350–400
       from raw sample timestamps; low-speed bands also include short exits.
    2. Screens traffic against selected qualifying laps throughout the interval;
       this is not proof of clean air against every on-track car.
    3. Requires constant discrete DRS state (drs in {10, 12, 14}) throughout the band.
    4. Calculates within-zone relative deltas: delta_t = t - median(t_field).
    5. Compares one complete observed team/zone cohort, rebased to 0.000s.
    6. Constructs a shared-coordinate terminal speed corridor on long straights (>=400m).
    7. Computes straight traversal delta for lap time attribution.
    """
    teams = list(selected.keys())
    # Use the same validated real lap as top speed and straight traversal.
    # Mixing teammates/phases in a band median is a different measurement.
    candidates = {team: [selected[team]] for team in teams}
    session_times = {}
    for team, item in selected.items():
        t_start = float(item['selection'].get('start') or 0.0)
        session_times[team] = {
            't_start': t_start,
            'aligned': item['aligned'],
            'time': item['a'][:, 1]
        }

    def check_clean_air(team, d_start, d_end, lap):
        """Verify that no other car was within 0 < gap <= 3.0s ahead anywhere across [d_start, d_end]."""
        this_start_t = float(lap['selection'].get('start') or 0.0)
        if this_start_t <= 0.0:
            return True
        eval_d = np.linspace(d_start, d_end, 7)
        this_aligned = lap['aligned']
        this_time = lap['a'][:, 1]
        T_this = this_start_t + np.interp(eval_d, this_aligned, this_time)

        for other_team, other_data in session_times.items():
            if other_team == team:
                continue
            if other_data['t_start'] <= 0.0:
                continue
            if abs(this_start_t - other_data['t_start']) > 180.0:
                continue
            T_other = other_data['t_start'] + np.interp(eval_d, other_data['aligned'], other_data['time'])
            gap = T_this - T_other
            if np.any((gap > 0.0) & (gap <= 3.0)):
                return False
        return True

    def interp_raw(raw_t, raw_v, target_v):
        idx = np.where(raw_v >= target_v)[0][0]
        if idx == 0:
            return float(raw_t[0])
        v0, v1 = float(raw_v[idx-1]), float(raw_v[idx])
        t0, t1 = float(raw_t[idx-1]), float(raw_t[idx])
        if abs(v1 - v0) < 1e-4:
            return float(t0)
        return float(t0 + (target_v - v0) / (v1 - v0) * (t1 - t0))

    bands = [(float(lo), float(lo + 50), f'{lo}_{lo + 50}')
             for lo in range(50, 400, 50)]
    # Keep the prior diagnostic available to existing consumers.
    bands.append((300.0, 320.0, '300_320'))

    straight_band_times = {b[2]: defaultdict(dict) for b in bands}
    band_evidence = defaultdict(list)
    for s_idx, (s_start, s_end) in enumerate(straight_blocks):
        d_start = float(grid[s_start])
        d_end = float(grid[min(s_end, len(grid)-1)])
        s_len = d_end - d_start
        if s_len < 65.0:
            continue

        for team in teams:
          band_observations = defaultdict(list)
          for item in (candidates or {}).get(team, [selected[team]]):
            aligned = item['aligned']
            a = item['a']
            # Do not include the next corner's braking in the acceleration
            # search: its low speed used to become the global minimum and
            # incorrectly erase the whole straight.
            # The low-speed crossing is commonly inside the corner-exit
            # window, before the straight mask begins. Do not require a 250 m
            # straight to observe a 50 km/h acceleration interval.
            mask = (aligned >= max(0.0, d_start - 150.0)) & (aligned <= d_end)
            raw_indices = np.where(mask)[0]
            if len(raw_indices) < 2:
                continue
            raw_t = a[raw_indices, 1]
            raw_v = a[raw_indices, 2]
            raw_th = a[raw_indices, 3]
            raw_br = a[raw_indices, 4] >= 0.5
            raw_drs = a[raw_indices, 7].astype(int)
            raw_drs_active = np.isin(raw_drs, [10, 12, 14])

            # Find the exit-to-peak acceleration phase, not a later speed dip.
            first_brake = np.flatnonzero(raw_br & (aligned[raw_indices] >= d_start + 30.0))
            stop = int(first_brake[0]) if len(first_brake) else len(raw_v)
            if stop < 3:
                continue
            raw_t, raw_v = raw_t[:stop], raw_v[:stop]
            raw_th, raw_br = raw_th[:stop], raw_br[:stop]
            raw_drs_active = raw_drs_active[:stop]
            aligned_segment = aligned[raw_indices[:stop]]
            early = max(2, int(len(raw_v) * .35))
            i_min = int(np.argmin(raw_v[:early]))
            i_max = i_min + int(np.argmax(raw_v[i_min:]))
            if i_max <= i_min:
                continue
            t_accel = raw_t[i_min:i_max+1]
            v_accel = raw_v[i_min:i_max+1]
            th_accel = raw_th[i_min:i_max+1]
            br_accel = raw_br[i_min:i_max+1]
            drs_accel = raw_drs_active[i_min:i_max+1]
            drs_known_accel = np.isin(raw_drs[:stop][i_min:i_max+1],[0,1,8,10,12,14])
            aligned_accel = aligned_segment[i_min:i_max+1]

            for v_lo, v_hi, b_name in bands:
                if v_accel[0] <= v_lo and v_accel[-1] >= v_hi:
                    idx_lo_candidates = np.where(v_accel >= v_lo)[0]
                    idx_hi_candidates = np.where(v_accel >= v_hi)[0]
                    if not len(idx_lo_candidates) or not len(idx_hi_candidates):
                        continue
                    i_lo = idx_lo_candidates[0]
                    i_hi = idx_hi_candidates[0]
                    if i_hi <= i_lo:
                        continue
                    begin = max(0, i_lo-1)
                    native_interval = source_intervals(item)[raw_indices[i_min+begin:i_min+i_hi]]
                    if not acceleration_interval_supported(t_accel[begin:i_hi+1],
                                                           v_accel[begin:i_hi+1],native_interval):
                        continue
                    # Below 150 km/h this includes traction-limited corner
                    # exits; above 150 require a near-flat throttle trace.
                    # Low bands measure delivered corner-exit acceleration,
                    # including the throttle ramp/traction. A throttle floor
                    # censors precisely those real exits. High bands remain
                    # near-full-throttle comparisons, not mixed together.
                    min_throttle = 0 if v_hi <= 150 else 98
                    if np.all(th_accel[begin:i_hi+1] >= min_throttle) and not np.any(br_accel[begin:i_hi+1]):
                        drs_slice = drs_accel[begin:i_hi+1]
                        is_drs = bool(np.all(drs_slice))
                        is_no_drs = bool(not np.any(drs_slice))
                        if (is_drs or is_no_drs) and np.all(drs_known_accel[begin:i_hi+1]):
                            # A DRS/straight-mode state is compared only to
                            # the same state, not to the field's majority.
                            state = 'open' if is_drs else 'closed'
                            t_lo = interp_raw(t_accel, v_accel, v_lo)
                            t_hi = interp_raw(t_accel, v_accel, v_hi)
                            dt_band = t_hi - t_lo
                            if 0.1 < dt_band < 25.0:
                                d_lo = float(aligned_accel[i_lo])
                                d_hi = float(aligned_accel[i_hi])
                                if check_clean_air(team, d_lo, d_hi, item):
                                    band_observations[(b_name, state)].append(dt_band)
                                    band_evidence[team].append({'band': b_name, 'zone': s_idx, 'state': state,
                                        'duration_s': float(dt_band),
                                        'start_m': float(np.interp(t_lo, a[:, 1], aligned)),
                                        'end_m': float(np.interp(t_hi, a[:, 1], aligned)),
                                        'sample_interval_s': float(np.max(native_interval)),
                                        'lap': item['selection'].get('lap')})
          for (b_name, state), observations in band_observations.items():
              straight_band_times[b_name][(s_idx, state)][team] = float(np.median(observations))

    # Below 150 km/h the complete crossing often happens before the corner
    # window ends. Anchor those measurements on field-wide rising-speed
    # crossings, independent of the approximate corner/straight partition.
    field_speed = np.median([item['speed'] for item in selected.values()], axis=0)
    for v_lo, v_hi, b_name in bands:
        # Supplement rather than replace geometry candidates: a flat-out bend
        # must not split an otherwise valid native speed crossing.
        anchors = []
        for i in range(1, len(grid) - 1):
            if not field_speed[i-1] < v_lo <= field_speed[i]:
                continue
            limit = min(len(grid), i + int(450 / (grid[1] - grid[0])))
            high = next((j for j in range(i+1, limit)
                         if field_speed[j] >= v_hi), None)
            if high is None or np.min(field_speed[i:high+1]) < v_lo - 8:
                continue
            if anchors and grid[i] - anchors[-1][0] < 120:
                continue
            anchors.append((float(grid[i]), float(grid[high])))
        if measurement_frame is not None:
            if b_name in measurement_frame.get('accel_anchors', {}):
                anchors = measurement_frame['accel_anchors'][b_name]
            else:
                measurement_frame.setdefault('accel_anchors', {})[b_name] = anchors
        for zone, (anchor_lo, anchor_hi) in enumerate(anchors):
            existing = [r for rows in band_evidence.values() for r in rows
                        if r['band'] == b_name and abs(r['start_m']-anchor_lo) <= 90]
            zone_key = min(existing, key=lambda r: abs(r['start_m']-anchor_lo))['zone'] if existing else len(straight_blocks)+zone
            for team in teams:
                observed = defaultdict(list)
                for item in (candidates or {}).get(team, [selected[team]]):
                    a, aligned = item['a'], item['aligned']
                    near = np.flatnonzero((aligned >= anchor_lo - 90)
                                           & (aligned <= anchor_hi + 110))
                    if len(near) < 2:
                        continue
                    for pos in near[1:]:
                        prev = pos - 1
                        if prev not in near or not a[prev, 2] < v_lo <= a[pos, 2]:
                            continue
                        if abs(aligned[pos] - anchor_lo) > 90:
                            continue
                        stop = next((j for j in near if j > pos and a[j, 2] >= v_hi), None)
                        if stop is None or abs(aligned[stop] - anchor_hi) > 110:
                            continue
                        if np.min(a[pos:stop+1, 2]) < v_lo - 8:
                            continue
                        if not acceleration_interval_supported(a[prev:stop+1,1],a[prev:stop+1,2],
                                                               source_intervals(item)[prev:stop]):
                            continue
                        low_time = interp_raw(a[prev:stop+1, 1], a[prev:stop+1, 2], v_lo)
                        high_time = interp_raw(a[prev:stop+1, 1], a[prev:stop+1, 2], v_hi)
                        interior = (a[:, 1] > low_time) & (a[:, 1] < high_time)
                        throttle = np.r_[np.interp([low_time, high_time], a[:, 1], a[:, 3]), a[interior, 3]]
                        # Brake is discrete: use its preceding sample at each
                        # boundary, not a linearly invented fractional brake.
                        boundary_ix = np.clip(np.searchsorted(a[:, 1], [low_time, high_time], side='right')-1, 0, len(a)-1)
                        if np.any(a[interior, 4] >= .5) or np.any(a[boundary_ix, 4] >= .5) or np.min(throttle) < (0 if v_hi <= 150 else 98):
                            continue
                        raw_drs = a[prev:stop+1, 7].astype(int)
                        if not np.isin(raw_drs,[0,1,8,10,12,14]).all():
                            continue
                        drs = np.isin(raw_drs, [10, 12, 14])
                        if not (np.all(drs) or not np.any(drs)):
                            continue
                        dt_band = interp_raw(a[prev:stop+1, 1], a[prev:stop+1, 2], v_hi) - \
                                  interp_raw(a[prev:stop+1, 1], a[prev:stop+1, 2], v_lo)
                        if not .1 < dt_band < 25:
                            continue
                        state = 'open' if np.all(drs) else 'closed'
                        if team in straight_band_times[b_name].get((zone_key, state), {}):
                            break
                        if check_clean_air(team, float(aligned[pos]), float(aligned[stop]), item):
                            observed['open' if np.all(drs) else 'closed'].append(dt_band)
                            low_time = interp_raw(a[prev:stop+1, 1], a[prev:stop+1, 2], v_lo)
                            high_time = interp_raw(a[prev:stop+1, 1], a[prev:stop+1, 2], v_hi)
                            band_evidence[team].append({'band': b_name, 'zone': zone_key,
                                'state': 'open' if np.all(drs) else 'closed', 'duration_s': float(dt_band),
                                'start_m': float(np.interp(low_time, a[:, 1], aligned)),
                                'end_m': float(np.interp(high_time, a[:, 1], aligned)),
                            'sample_interval_s': float(np.max(source_intervals(item)[prev:stop])),
                                'lap': item['selection'].get('lap')})
                        break
                for state, durations in observed.items():
                    straight_band_times[b_name][(zone_key, state)].setdefault(team, float(np.median(durations)))

    team_straight_deltas = {b[2]: defaultdict(list) for b in bands}
    shared_band_keys = {}
    band_scores = {}
    band_counts = {}
    common_bands = {}
    for _, _, b_name in bands:
        strict_scores, strict_counts, strict_keys = common_zone_scores(straight_band_times[b_name])
        common_bands[b_name] = (strict_scores, strict_counts, strict_keys)
        # A complete rectangle is an optional strict comparison, not a reason
        # to erase valid overlapping fastest-lap crossings from the default fit.
        scores, counts, keys = connected_zone_scores(straight_band_times[b_name])
        cohort = set(scores)
        band_scores[b_name], band_counts[b_name] = scores, counts
        shared_band_keys[b_name] = keys
        for key in keys:
            team_times = straight_band_times[b_name][key]
            if len(team_times) >= 3:
                s_med = float(np.median(list(team_times.values())))
                for t in cohort.intersection(team_times):
                    tm = team_times[t]
                    team_straight_deltas[b_name][t].append(tm - s_med)

    # Long-straight shared terminal speed corridor (straights >= 400m)
    terminal_windows = {}

    for s_idx, (s_start, s_end) in enumerate(straight_blocks):
        d_start = float(grid[s_start])
        d_end = float(grid[min(s_end, len(grid)-1)])
        s_len = d_end - d_start
        if s_len < 400.0:
            continue

        brakes = []
        for team in teams:
            d = selected[team]
            mask = (d['aligned'] >= d_start + 200.0) & (d['aligned'] <= d_end + 50.0)
            idx = np.where(mask)[0]
            if not len(idx):
                brakes.append(d_end)
                continue
            br_idx = np.where((d['a'][idx, 4] >= 0.5) | (d['a'][idx, 3] < 90))[0]
            if len(br_idx):
                brakes.append(float(d['aligned'][idx[br_idx[0]]]))
            else:
                brakes.append(d_end)

        if brakes:
            med_b = float(np.median(brakes))
            rep_b = [x for x in brakes if x >= med_b - 120.0]
            if not rep_b:
                rep_b = brakes
            end_corridor = min(rep_b) - 10.0
            corridor_len = 80.0
            start_corridor = end_corridor - corridor_len
            if measurement_frame is not None and 'terminal_windows' in measurement_frame:
                if s_idx not in measurement_frame['terminal_windows']:
                    continue
                start_corridor, end_corridor = measurement_frame['terminal_windows'][s_idx]

            i1 = int(np.searchsorted(grid, start_corridor))
            i2 = int(np.searchsorted(grid, end_corridor))
            i1 = max(0, min(len(grid) - 1, i1))
            i2 = max(0, min(len(grid) - 1, i2))
            if i2 > i1:
                L_corridor = float(grid[i2] - grid[i1])
                states=defaultdict(dict)
                for team in teams:
                    item = selected[team]
                    source_ix=np.clip(np.searchsorted(item['aligned'],grid[i1:i2],side='right')-1,0,len(item['a'])-2)
                    native_indices=np.clip(np.searchsorted(item['aligned'],grid,side='right')-1,0,len(item['a'])-1)
                    raw_state=item['a'][native_indices,7].astype(int)
                    state=item.get('drs_active',np.isin(raw_state,[10,12,14]))[i1:i2+1]
                    state_known=item.get('drs_known',np.isin(raw_state,[0,1,8,10,12,14]))[i1:i2+1]
                    th=item.get('throttle',np.interp(grid,item['aligned'],item['a'][:,3]))
                    if (not np.any(item['brake'][i1:i2+1]) and np.min(th[i1:i2+1])>=98
                            and np.max(source_intervals(item)[source_ix])<=.6 and state_known.all()
                            and (state.all() or not state.any())):
                        if check_clean_air(team, start_corridor, end_corridor, item):
                            # Harmonic distance-weighted speed from the actual
                            # channel, never reference distance / warped time.
                            reciprocal = (1/item['speed'][i1:i2]+1/item['speed'][i1+1:i2+1])/2
                            states[bool(state.all())][team] = float(L_corridor/np.sum(np.diff(grid)[i1:i2]*reciprocal))
                observed=max(states.values(),key=len,default={})
                if len(observed) >= 3:
                    terminal_windows[s_idx] = {'length': L_corridor, 'speeds': observed,
                                               'start_m': start_corridor, 'end_m': end_corridor}
    if measurement_frame is not None and 'terminal_windows' not in measurement_frame:
        measurement_frame['terminal_windows'] = {key: (w['start_m'], w['end_m']) for key, w in terminal_windows.items()}
    total_corridor_len = sum(w['length'] for w in terminal_windows.values())
    team_terminal_speeds = {team: [w['speeds'][team] for w in terminal_windows.values() if team in w['speeds']] for team in teams}
    terminal_scores, terminal_counts, terminal_keys = connected_zone_scores({k:{t:-v for t,v in w['speeds'].items()} for k,w in terminal_windows.items()})

    straight_results = {}
    tot_accel_straights = max(1, len(shared_band_keys['250_300']))

    # Representative 250->300 benchmark time across straights for percentage deficit normalization
    med_straight_times = [float(np.median(list(straight_band_times['250_300'][key].values())))
                          for key in shared_band_keys['250_300']]
    ref_250_time = float(np.median(med_straight_times)) if med_straight_times else 2.0

    raw_bands = {name: {t: band_scores[name].get(t) for t in teams}
                 for _, _, name in bands}
    best_bands = {name: min((v for v in values.values() if v is not None), default=0.0)
                  for name, values in raw_bands.items()}

    avg_term_speeds = {t: float(np.mean(team_terminal_speeds[t])) if team_terminal_speeds[t] else None for t in teams}
    max_term_speed = max([v for v in avg_term_speeds.values() if v is not None], default=None)

    ref_straight_time = float(ref['dt'][~corner_mask].sum())
    core = straight_core_measurements(selected, straight_blocks, grid, ref,
             measurement_frame.get('core_windows') if measurement_frame is not None else None)
    # Boundary choices are not measurement error. Re-evaluate identical cars
    # with tighter windows and expose the resulting gap range separately.
    core_names=next((r.get('straight_core_cohort') for r in core.values() if r.get('straight_core_cohort')),list(selected))
    core_selected={t:selected[t] for t in core_names if t in selected}
    windows=next((r['straight_core_windows'] for r in core.values() if r.get('straight_core_windows')),[])
    variations={}
    for trim in (25.,50.):
        trimmed=[{'start_m':w['start_m']+trim,'end_m':w['end_m']-trim} for w in windows if w['end_m']-w['start_m']>=100+2*trim]
        if sum(w['end_m']-w['start_m'] for w in trimmed)>=200:
            variations[trim]=straight_core_measurements(core_selected,straight_blocks,grid,ref,trimmed,_cohort=True)
    for team,row in core.items():
        row['straight_core_trim_sensitivity_s']={str(int(trim)):result.get(team,{}).get('straight_core_gap_s') for trim,result in variations.items()}
        row['straight_core_window_evidence']=[]
        if team not in core_selected:continue
        for w in windows:
            start,end=w['start_m'],w['end_m'];item=selected[team]
            entry=float(np.interp(start,grid,item['speed']));entry_field=[float(np.interp(start,grid,other['speed'])) for other in core_selected.values()]
            middle=float(np.median(entry_field));same_entry=abs(entry-middle)<=max(5.,middle*.02)
            elapsed=np.r_[0,np.cumsum(straight_speed_cells(item,grid))]
            observed=np.r_[0,np.cumsum(item['dt'])]
            row['straight_core_window_evidence'].append({**w,'duration_s':float(np.interp(end,grid,elapsed)-np.interp(start,grid,elapsed)),
                'time_basis':'estimated-equal-distance-from-native-speed',
                'observed_duration_s':float(np.interp(end,grid,observed)-np.interp(start,grid,observed)),
                'entry_kmh':entry,'exit_kmh':float(np.interp(end,grid,item['speed'])),'entry_field_median_kmh':middle,
                'compatible_entry_speed':same_entry,'entry_speed_limit_kmh':max(5.,middle*.02)})
    # Optional stricter comparison: same settled windows AND narrowly matched
    # entry speeds. No mathematical subtraction of corner-exit speed is made.
    entry_zones={}
    for i,w in enumerate(windows):
        entrants={t:row['straight_core_window_evidence'][i] for t,row in core.items() if len(row.get('straight_core_window_evidence',[]))==len(windows)}
        tolerance=max(3.,float(np.median([e['entry_kmh'] for e in entrants.values()]))*.01) if entrants else 3.
        groups=[{t:e for t,e in entrants.items() if pivot['entry_kmh']<=e['entry_kmh']<=pivot['entry_kmh']+tolerance} for pivot in entrants.values()]
        cohort=max(groups,key=lambda g:(len(g),tuple(sorted(g))),default={})
        if len(cohort)>=3:entry_zones[i]={t:e['duration_s'] for t,e in cohort.items()}
    matched_scores,matched_counts,matched_keys=common_zone_scores(entry_zones)
    matched_distance=sum(windows[i]['end_m']-windows[i]['start_m'] for i in matched_keys)
    for team,row in core.items():
        supported=team in matched_scores and matched_distance>=200
        row['straight_core_entry_matched']={
            'straight_core_time':sum(entry_zones[i][team] for i in matched_keys) if supported else None,
            'straight_core_gap_s':matched_scores[team]*len(matched_keys) if supported else None,
            'straight_core_delta':matched_scores[team]*len(matched_keys)/ref['official']*100 if supported else None,
            'straight_core_distance_m':matched_distance if supported else 0,
            'straight_core_windows':[windows[i] for i in matched_keys] if supported else [],
            'straight_core_cohort':sorted(matched_scores) if supported else [],
            'straight_core_method':'entry-matched-observed-settled-windows-v1',
            'straight_core_trim_sensitivity_s':{},
            'straight_core_exclusion':None if supported else 'No complete cohort of three shares at least 200m with entry speeds within 3km/h or 1%.',
            'straight_core_window_evidence':[{**row['straight_core_window_evidence'][i],
                'entry_field_median_kmh':float(np.median([core[t]['straight_core_window_evidence'][i]['entry_kmh'] for t in matched_scores])),
                'entry_speed_limit_kmh':max(3.,row['straight_core_window_evidence'][i]['entry_kmh']*.01),
                'compatible_entry_speed':True} for i in matched_keys] if supported else []}
    if measurement_frame is not None and 'core_windows' not in measurement_frame:
        measurement_frame['core_windows'] = next(iter(core.values()))['straight_core_windows']

    for team in teams:
        item = selected[team]
        straight_time = float(item['dt'][~corner_mask].sum())
        traversal_delta = float((straight_time - ref_straight_time) / ref['official'] * 100)

        deltas_250 = team_straight_deltas['250_300'][team]
        cov_count = len(deltas_250)
        cov_str = f"{cov_count}/{tot_accel_straights}"
        is_provisional = bool(cov_count < 2 or cov_count < tot_accel_straights * 0.5)

        accel_250 = (raw_bands['250_300'][team] - best_bands['250_300']) if raw_bands['250_300'][team] is not None else None
        accel_250_pct = float(accel_250 / max(0.1, ref_250_time) * 100) if accel_250 is not None else None
        accel_200 = (raw_bands['200_250'][team] - best_bands['200_250']) if raw_bands['200_250'][team] is not None else None
        accel_320 = (raw_bands['300_320'][team] - best_bands['300_320']) if raw_bands['300_320'][team] is not None else None
        phase_bands = {name: {'gap_s': float(raw_bands[name][team] - best_bands[name]),
                              'straights': band_counts[name].get(team, 0),
                              'zones': band_counts[name].get(team, 0),
                              'comparison': 'connected-native-zones-v3',
                              'cohort': len(band_scores[name])}
                       for _, _, name in bands if raw_bands[name][team] is not None}

        all_team_sums = [sum(team_straight_deltas['250_300'][t]) for t in teams if team_straight_deltas['250_300'][t]]
        min_cumul = min(all_team_sums) if all_team_sums else 0.0
        cumul_loss = float(sum(deltas_250) - min_cumul) if deltas_250 else 0.0

        term_speed = avg_term_speeds[team]
        term_deficit = terminal_scores.get(team)

        straight_results[team] = {
            'telemetry_methodology': 'coverage-v3-connected-native-crossings',
            'accel_band_coverage': {name: {
                'accepted_crossings': sum(r['band'] == name for r in band_evidence[team]),
                'ranked_zones': band_counts[name].get(team, 0),
                'cohort': sorted(band_scores[name]),
                'common_ranked_zones': common_bands[name][1].get(team, 0),
                'common_cohort': sorted(common_bands[name][0]),
                'upper_speed_reached': bool(np.max(selected[team]['a'][:, 2]) >= hi),
                'status': 'ranked' if team in band_scores[name] else
                    'evidence-only' if any(r['band'] == name for r in band_evidence[team]) else
                    'upper-endpoint-not-reached' if np.max(selected[team]['a'][:, 2]) < hi else
                    'no-eligible-complete-crossing',
            } for _, hi, name in bands},
            'accel_observations': [{**r,
                'in_common_ranking': team in common_bands[r['band']][0]
                    and (r['zone'],r['state']) in common_bands[r['band']][2],
                'in_connected_ranking': team in band_scores[r['band']]
                    and (r['zone'],r['state']) in shared_band_keys[r['band']]}
                for r in band_evidence[team]],
            'accel_common_bands': {name: {'gap_s': common_bands[name][0][team],
                'straights': common_bands[name][1][team], 'zones': common_bands[name][1][team],
                'comparison': 'common-observed-zones-v2', 'cohort': len(common_bands[name][0])}
                for _,_,name in bands if team in common_bands[name][0]},
            **core[team],
            'straight_time': straight_time,
            'straight_traversal_delta': traversal_delta,
            'straight_contribution': traversal_delta,
            'straight_deficit': traversal_delta,
            'accel_250_300': float(accel_250) if accel_250 is not None else None,
            'accel_250_300_pct': float(accel_250_pct) if accel_250_pct is not None else None,
            'accel_200_250': float(accel_200) if accel_200 is not None else None,
            'accel_300_320': float(accel_320) if accel_320 is not None else None,
            'accel_bands': phase_bands,
            'accel_cumul_loss_250_300': None,  # unequal zone coverage cannot support a cumulative loss
            'straight_coverage': cov_str,
            'straight_provisional': is_provisional,
            'terminal_zone_mean_speed': term_speed,
            'terminal_speed_deficit': term_deficit,
            'terminal_zone_length_m': float(sum(w['length'] for w in terminal_windows.values() if team in w['speeds'])) if term_speed is not None else None,
            'terminal_zone_count': terminal_counts.get(team,0),
            'terminal_comparison': 'connected-shared-terminal-windows-v2',
            'terminal_observations': [{**w,'speeds':w['speeds'],'zone':k} for k,w in terminal_windows.items() if team in w['speeds']],
            'top_speed': float(max(item['a'][:, 2])),
            'speed_st': float(item['selection'].get('speed_st')) if item['selection'].get('speed_st') is not None else None,
            'speed_fl': float(item['selection'].get('speed_fl')) if item['selection'].get('speed_fl') is not None else None
        }

    return straight_results


def _speed_domain_inputs(prepared):
    """Keep authoritative lap timing alongside, not inside, native channels."""
    cars={};timing={}
    for team,values in prepared.items():
        cars[team]=[]
        for v in values:
            a = v['a']
            packets = v.get('samples', [])
            if len(packets) == len(a) and len(a):
                # Preserve packet quality at the boundary between estimators.
                gaps = source_intervals(v)
                a = np.column_stack((a, [r.get('RPM') or 0 for r in packets], np.r_[0., gaps]))
            cars[team].append(a)
        timing[team]=[{'official_time_s':v['official'],
                       'completed_at_s':v['selection'].get('end'),
                       'driver':v['selection'].get('driver'),
                       'lap':v['selection'].get('lap')} for v in values]
    return cars,timing


def speed_domain_only(extracted, selections, corners=(), *, year=None, event=None):
    """Speed-domain metrics alone, without the window-timing alignment work.

    The page reads only `speed_domain` from a batch; aligning every lap to a
    shared distance grid for the retired window-timing views cost ~2-3 s per
    batch. Laps still pass the same prepare() validation.
    """
    from car_physics import speed_domain_metrics
    lookup = {s['team']: s for s in selections}
    laps, errors = defaultdict(list), {}
    for key, samples, error in extracted:
        selection = lookup[key]
        team = selection.get('team_name', key)
        try:
            if error:
                raise ValueError(error)
            laps[team].append(prepare(samples, selection, require_gps=False))
        except (ValueError, TypeError) as exc:
            errors[team] = str(exc)
    cars,timing = _speed_domain_inputs({team:sorted(values,key=lambda r:r['official'])[:2] for team,values in laps.items()})
    try:
        speed_domain = speed_domain_metrics(cars, corners, lap_info=timing, year=year, event=event)
    except Exception as exc:
        speed_domain = {'method': 'speed-domain-v2', 'cars': {}, 'error': str(exc)[:200]}
    speed_domain.setdefault('excluded', {})
    excluded = {team: error for team, error in errors.items() if team not in speed_domain.get('cars', {})}
    speed_domain['excluded'].update(excluded)
    return {'teams': {}, 'excluded': excluded, 'speed_domain': speed_domain, 'measures': 'speed',
            'methodology_version': 'car-measurements-v18-trace-integral'}


def measure_field(extracted, selections, corners=(), measurement_frame=None, *, year=None, event=None):
    """One best validated lap per team; common geometry and complete partitions.

    candidates are attempted in lap-time order, all within 1% of team best.
    No interpolated repair is used to rescue a frozen telemetry lap.
    """
    choices, errors = defaultdict(list), {}
    native = {}
    def finish(result):
        result['native_speed_observations'] = native
        result['braking_selection_policy'] = 'fastest-qualifying-lap-only'
        # Native peak is independent of the spatial model. Do not hide it from
        # the main top-speed comparison because another channel failed.
        for team, observation in native.items():
            if team not in result['teams']:
                result['teams'][team] = {**observation, 'corners': [], 'braking': [], 'categories': {},
                    'quality': {'native_only': True, 'spatial_exclusion': errors.get(team)},
                    'measurement_status': 'native-speed-only'}
        result['methodology_version'] = 'car-measurements-v18-trace-integral'
        result['source_complete'] = all(not error and samples and len(samples)>=100 for _,samples,error in extracted)
        result['source_coverage'] = {'requested':len(selections),'received':sum(bool(samples) and not error for _,samples,error in extracted),
            'native_speed':len(native),'spatially_measured':sum(not r.get('quality',{}).get('native_only') for r in result['teams'].values())}
        return result
    lookup = {s['team']: s for s in selections}
    expected = {s.get('team_name', s['team']) for s in selections}
    for key, samples, error in extracted:
        s = lookup[key]; team = s.get('team_name', key)
        try:
            if error:
                raise ValueError(error)
            candidate = prepare(samples, s, require_gps=False)
            if team not in native or candidate['official'] < native[team]['selection']['time']:
                native[team] = {'selection': s, 'top_speed': float(max(candidate['a'][:, 2])),
                                'samples': len(candidate['a']), 'comparison': 'native-only-not-GPS-attributed',
                                'speed_source': 'native', 'removed_speed_samples': candidate['removed_speed_samples'],
                                'full_throttle_p95': float(np.percentile(candidate['a'][candidate['a'][:,3]>=98,2],95)) if np.any(candidate['a'][:,3]>=98) else None}
            choices[team].append(prepare(samples, s))
        except (ValueError, TypeError) as exc:
            errors[team] = str(exc)
    valid_choices = {team: values for team, values in choices.items() if values}
    for values in valid_choices.values():
        values.sort(key=lambda r: r['official'])
    # Retain independently validated laps even when other teams have missing
    # GPS. The response reports coverage; season ranking sets its own support.
    minimum = 2
    if len(valid_choices) < minimum:
        return finish({'teams': {}, 'error': 'Too few teams have complete qualifying telemetry', 'excluded': errors})
    reference_options = sorted((item for values in valid_choices.values() for item in values),
                               key=lambda r: r['official'])
    fixed = bool(measurement_frame)
    reference = measurement_frame['reference'] if fixed else reference_options[0]
    attempted_references = set()
    failed_references = set()
    best_registration = None
    for _ in range(len(reference_options) + len(valid_choices) + 1):
        attempted_references.add(id(reference['selection']))
        grid = np.linspace(0, reference['a'][-1, 0], int(reference['a'][-1, 0]/5)+1)
        aligned = defaultdict(list)
        for team, values in valid_choices.items():
            for item in values:
                try:
                    aligned[team].append(align(item, reference, grid))
                except ValueError as exc:
                    errors[team] = str(exc)
        selected = {team: values[0] for team, values in aligned.items() if values}
        if len(selected) < minimum:
            if fixed:
                return finish({'teams': {}, 'error': 'Too few alternate laps align to the fixed event frame', 'excluded': errors})
            failed_references.add(id(reference['selection']))
            alternative = next((r for r in reference_options
                                if id(r['selection']) not in attempted_references), None)
            if alternative is not None:
                reference = alternative
                continue
            return finish({'teams': {}, 'error': 'Too few teams pass complete-lap GPS alignment', 'excluded': errors})
        field_speed = np.median([v['speed'] for v in selected.values()], axis=0)
        scales = [v['scale'] for v in selected.values()]
        scale_mid = float(np.median(scales))
        scale_limit = max(.012, 4*float(np.median(np.abs(np.array(scales)-scale_mid))))
        for team in list(selected):
            good = [v for v in aligned[team] if abs(v['scale']-scale_mid) <= scale_limit
                    and not frozen(v, {'grid': grid, 'speed': field_speed},allow_local=True)]
            if good:
                selected[team] = good[0]
            else:
                del selected[team]
                errors[team] = 'Frozen speed or abnormal speed-to-lap-time agreement'
        if len(selected) < minimum:
            if fixed:
                return finish({'teams': {}, 'error': 'Too few alternate laps pass fixed-frame quality checks', 'excluded': errors})
            failed_references.add(id(reference['selection']))
            alternative = next((r for r in reference_options
                                if id(r['selection']) not in attempted_references), None)
            if alternative is not None:
                reference = alternative
                continue
            return finish({'teams': {}, 'error': 'Too few teams pass full-lap telemetry quality checks', 'excluded': errors})
        if not fixed:
            reference_owner = next((t for t, item in selected.items()
                                    if item['selection'] is reference['selection']), None)
            if reference_owner and (best_registration is None or len(selected) > best_registration[0]):
                best_registration = (len(selected), reference, reference_owner, grid, aligned, selected.copy(), errors.copy())
            # Passing two cars is not enough reason to stop searching when the
            # reference rejects most of an otherwise valid field. Bound the
            # search and prefer another constructor before another same-car lap.
            if len(selected) < math.ceil(.8*len(valid_choices)) and len(attempted_references) < 6:
                tried_teams = {r['selection'].get('team_name', r['selection']['team'])
                               for r in reference_options if id(r['selection']) in attempted_references}
                alternative = next((r for r in reference_options if id(r['selection']) not in attempted_references
                                    and r['selection'].get('team_name', r['selection']['team']) not in tried_teams), None)
                if alternative is None:
                    alternative = next((r for r in reference_options if id(r['selection']) not in attempted_references), None)
                if alternative is not None:
                    reference = alternative
                    continue
            if best_registration and best_registration[0] > len(selected):
                _, reference, reference_team, grid, aligned, selected, errors = best_registration
                break
        eligible_references = [team for team in selected
                               if id(selected[team]['selection']) not in failed_references]
        if not eligible_references:
            return finish({'teams': {}, 'error': 'No independently supported reference lap', 'excluded': errors})
        reference_team = min(eligible_references, key=lambda team: selected[team]['official'])
        chosen = selected[reference_team]
        if fixed:
            reference_team = measurement_frame['reference_team']
            break
        if chosen['selection'] is reference['selection']:
            break
        reference = chosen
    else:
        return finish({'teams': {}, 'error': 'No stable reference lap passed telemetry checks', 'excluded': errors})
    speed = np.median([v['speed'] for v in selected.values()], axis=0)
    throttle = np.median([v['throttle'] for v in selected.values()], axis=0)
    brake = np.mean([v['brake'] for v in selected.values()], axis=0) >= .35
    # Speed-only fallback cannot identify every flat-out bend. Prefer verified
    # ordered circuit markers whenever circuit geometry is available.
    smooth = np.convolve(np.pad(speed, (2, 2), mode='edge'), np.ones(5)/5, mode='valid')
    candidates = [i for i in range(5, len(grid)-5)
                  if smooth[i] <= min(smooth[i-4:i]) and smooth[i] < min(smooth[i+1:i+5])]
    apexes = []
    radius = max(1, int(200/(grid[1]-grid[0])))
    for i in sorted(candidates, key=lambda i: smooth[i]):
        left, right = max(0, i-radius), min(len(grid), i+radius)
        prominence = min(max(smooth[left:i+1]), max(smooth[i:right]))-smooth[i]
        if prominence < 12 or min(throttle[left:right]) > 97:
            continue
        if all(abs(grid[i]-grid[j]) >= 100 for j in apexes):
            apexes.append(i)
    apexes.sort()
    zones = []
    for k, apex in enumerate(apexes):
        left = (apexes[k-1]+apex)//2 if k else 0
        right = (apex+apexes[k+1])//2 if k+1 < len(apexes) else len(grid)-1
        start = apex
        while start > left and (speed[start] < speed[apex]+60 or throttle[start] < 98 or brake[start]):
            start -= 1
        # Include the beginning of braking, even when it precedes the speed dip.
        while start > left and brake[start-1]:
            start -= 1
        end = apex
        while end < right and (throttle[end] < 98 or speed[end] < speed[apex]+30):
            end += 1
        if grid[end]-grid[start] < 40:
            continue
        label = f'Zone {len(zones)+1}'
        valid_ref = reference['a'][reference['gps']]
        xy = [np.interp(grid[apex], valid_ref[:, 0], valid_ref[:, j]) for j in (5, 6)]
        mapped = [c for c in corners if c.get('x') is not None and c.get('y') is not None]
        if mapped:
            marker = min(mapped, key=lambda c: (c['x']-xy[0])**2+(c['y']-xy[1])**2)
            if math.hypot(marker['x']-xy[0], marker['y']-xy[1]) < 1000:
                label = str(marker['number'])+str(marker.get('letter') or '')
        if any(z['corner'] == label for z in zones):
            label = f'{label} · zone {len(zones)+1}'
        d_prev = float(grid[apex] - grid[apexes[k-1]]) if k else 150.0
        d_next = float(grid[apexes[k+1]] - grid[apex]) if k+1 < len(apexes) else 150.0
        d_entry = min(75.0, d_prev / 2.0)
        d_exit = min(75.0, d_next / 2.0)
        zones.append({'start': start, 'end': end, 'apex': apex, 'corner': label,
                      'd_entry': d_entry, 'd_exit': d_exit,
                      'band': 'low' if speed[apex] <= 120 else 'medium' if speed[apex] <= 200 else 'high'})
    mapped_zones, rejected_markers = mapped_corner_zones(reference, grid, speed, corners)
    if mapped_zones:
        zones = mapped_zones
    if fixed:
        zones = [dict(z) for z in measurement_frame['zones']]
    if len(zones) < 3:
        return finish({'teams': {}, 'error': 'Too few reliable braking/corner zones', 'excluded': errors})
    corner_mask = np.zeros(len(grid)-1, dtype=bool)
    for zone in zones:
        corner_mask[zone['start']:zone['end']] = True
    # Calculate circuit-relative speed terciles across all apexes
    apex_speeds = [float(speed[z['apex']]) for z in zones]
    tercile_33 = float(np.percentile(apex_speeds, 33.3))
    tercile_66 = float(np.percentile(apex_speeds, 66.7))
    for z in zones:
        if fixed:
            continue
        v = float(speed[z['apex']])
        z['tercile'] = 'slow' if v <= tercile_33 else 'mid' if v <= tercile_66 else 'fast'
        z['tercile_label'] = 'Slowest third' if v <= tercile_33 else 'Middle third' if v <= tercile_66 else 'Fastest third'

    ref = measurement_frame['aligned_reference'] if fixed else selected[reference_team]
    braking_zones = observed_braking_zones(selected, grid)
    brake_windows = straight_braking_windows(selected, ref, grid, braking_zones)
    if fixed:
        brake_windows = measurement_frame['brake_windows']
    elif measurement_frame is not None:
        measurement_frame.update(reference=reference, aligned_reference=ref,
                                 reference_team=reference_team, zones=[dict(z) for z in zones],
                                 brake_windows=brake_windows)
    scale_mid = float(np.median([item['scale'] for item in selected.values()]))
    scale_limit = max(.012, 4*float(np.median(np.abs(
        np.array([item['scale'] for item in selected.values()])-scale_mid))))
    qualifying_candidates = {
        team: [item for item in values
               if abs(item['scale']-scale_mid) <= scale_limit
               and not frozen(item, {'grid': grid, 'speed': speed},allow_local=True)][:6]
        for team, values in aligned.items() if team in selected
    }
    # Other telemetry may use a validated fallback. Braking never does: locate
    # the official fastest requested lap and require that exact lap to pass.
    brake_selected = fastest_qualifying_braking_items(selections, qualifying_candidates)
    # Redetect the shared braking geometry using only those fastest laps.
    brake_windows = (measurement_frame['brake_windows'] if fixed else
                    straight_braking_windows(brake_selected, ref, grid,
                           observed_braking_zones(brake_selected, grid)) if len(brake_selected)>=3 else {})
    if measurement_frame is not None and not fixed:
        measurement_frame['brake_windows'] = brake_windows
    matched_brakes = matched_braking_measurements(brake_selected, brake_windows, grid, None,
                        measurement_frame.get('braking_ranges') if fixed else None)
    for team in selected:
        matched_brakes.setdefault(team, [])
    if measurement_frame is not None and not fixed:
        measurement_frame['braking_ranges'] = {z['corner']: (z['entry_speed'], z['exit_speed'])
                    for measurements in matched_brakes.values() for z in measurements}

    # Partition straight sections (non-overlapping adaptive split)
    straight_blocks = []
    in_straight = False
    s_start = 0
    for idx in range(len(corner_mask)):
        if not corner_mask[idx] and not in_straight:
            in_straight = True
            s_start = idx
        elif corner_mask[idx] and in_straight:
            in_straight = False
            if grid[idx] - grid[s_start] >= 80:
                straight_blocks.append((s_start, idx))
    if in_straight and grid[-1] - grid[s_start] >= 80:
        straight_blocks.append((s_start, len(corner_mask)))

    # Compute speed-domain straight-line performance across the field
    straight_perf = analyze_straights_speed_domain(
        selected, straight_blocks, grid, ref, corner_mask, {team: [item] for team, item in selected.items()}, measurement_frame)

    results = {}
    grid_spacing = float(grid[1] - grid[0])
    for team, item in selected.items():
        measurements = []
        for z in zones:
            a, b, apex = z['start'], z['end'], z['apex']
            native_lo=max(0,int(np.searchsorted(item['aligned'],grid[a],side='right'))-1)
            native_hi=min(len(item['a'])-1,int(np.searchsorted(item['aligned'],grid[b])))
            if native_hi<=native_lo or np.max(source_intervals(item)[native_lo:native_hi])>1.5:
                continue
            dt = float(item['dt'][a:b].sum())
            ref_dt = float(ref['dt'][a:b].sum())
            length = float(grid[b] - grid[a])
            time_lost = dt - ref_dt

            # Geometry-aware entry/exit boundaries (no artificial 40m floor)
            d_en = z.get('d_entry', 50.0)
            d_ex = z.get('d_exit', 50.0)
            step_15 = max(1, int(15.0 / grid_spacing))  # 15m local median window
            en_idx = max(a, apex - max(1, int(d_en / grid_spacing)))
            ex_idx = min(b, apex + max(1, int(d_ex / grid_spacing)))

            en_lo, en_hi = max(a, en_idx - step_15), min(b, en_idx + step_15 + 1)
            ex_lo, ex_hi = max(a, ex_idx - step_15), min(b, ex_idx + step_15 + 1)
            ap_lo, ap_hi = max(a, apex - step_15), min(b, apex + step_15 + 1)

            entry_speed = float(np.median(item['speed'][en_lo:en_hi]))
            apex_min_speed = float(np.min(item['speed'][ap_lo:ap_hi]))
            exit_speed = float(np.median(item['speed'][ex_lo:ex_hi]))

            ref_entry = float(np.median(ref['speed'][en_lo:en_hi]))
            ref_apex = float(np.min(ref['speed'][ap_lo:ap_hi]))
            ref_exit = float(np.median(ref['speed'][ex_lo:ex_hi]))

            loss_density = float((time_lost / max(1.0, length)) * 100 * 1000)  # ms per 100m

            measurements.append({
                'corner': z['corner'], 'band': z['band'], 'tercile': z['tercile'], 'tercile_label': z['tercile_label'],
                'time': dt, 'ref_time': ref_dt, 'time_lost': time_lost, 'loss_density': loss_density,
                'length': length, 'minimum': apex_min_speed, 'mean_speed': float(length / max(0.001, dt) * 3.6),
                'entry_speed': entry_speed, 'exit_speed': exit_speed,
                'delta_entry': entry_speed - ref_entry, 'delta_apex': apex_min_speed - ref_apex, 'delta_exit': exit_speed - ref_exit,
                'apex_distance': float(grid[apex])
            })

        categories = {}
        for band in ('low', 'medium', 'high'):
            measured_band = [m for m in measurements if m['band']==band]
            expected_band = [z for z in zones if z['band']==band]
            if not expected_band or len(measured_band)!=len(expected_band):
                categories[band] = None; continue
            band_time = sum(m['time'] for m in measured_band)
            reference_time = sum(m['ref_time'] for m in measured_band)
            lost = band_time - reference_time
            categories[band] = {
                'time': band_time, 'time_lost': lost,
                'deficit': lost / ref['official'] * 100, 'corners': len(measured_band),
                'speed': float(sum(m['length'] for m in measured_band)/band_time*3.6),
                'mean_loss_density': float(np.mean([m['loss_density'] for m in measured_band]))
            }

        # Tercile summary categories
        tercile_categories = {}
        for tercile in ('slow', 'mid', 'fast'):
            measured_band = [m for m in measurements if m['tercile']==tercile]
            expected_band = [z for z in zones if z['tercile']==tercile]
            if not expected_band or len(measured_band)!=len(expected_band):
                tercile_categories[tercile] = None; continue
            terc_time = sum(m['time'] for m in measured_band)
            ref_terc_time = sum(m['ref_time'] for m in measured_band)
            lost = terc_time - ref_terc_time
            tercile_categories[tercile] = {
                'time': terc_time, 'time_lost': lost,
                'deficit': lost / ref['official'] * 100, 'corners': len(measured_band),
                'speed': float(sum(m['length'] for m in measured_band)/terc_time*3.6)
            }

        straight_info = straight_perf.get(team, {})
        straight_time = straight_info.get('straight_time', float(item['dt'][~corner_mask].sum()))
        corner_time = float(item['dt'][corner_mask].sum())
        attribution_complete=len(measurements)==len(zones) and float(np.max(source_intervals(item)))<=1.5

        braking = matched_brakes.get(team, [])
        brake_coverage = []
        for label, (start, end, onsets, mode) in brake_windows.items():
            measured = next((z for z in braking if z['corner'] == label), None)
            if measured:
                status = 'accepted-' + measured['quality']
            elif mode != 'straight':
                status = 'curved-approach-not-isolated-straight-braking'
            elif team not in onsets:
                status = 'no-supported-onset-in-shared-straight-window'
            else:
                status = 'shared-speed-endpoints-or-native-timing-not-supported'
                native_item = brake_selected.get(team)
                if native_item:
                    a, d = native_item['a'], native_item['aligned']
                    ix = np.flatnonzero((d >= grid[onsets[team]]-20) & (d <= grid[end]) & (a[:,4] >= .5))
                    shared = next((z for rows in matched_brakes.values() for z in rows if z['corner'] == label), None)
                    if len(ix) < 3:
                        status = 'too-few-native-braking-packets'
                    elif np.max(source_intervals(native_item)[ix[:-1]]) > .6:
                        status = 'native-gap-over-0.6-seconds'
                    elif np.any(np.diff(ix) != 1):
                        status = 'brake-release-splits-native-interval'
                    elif np.any(np.diff(a[ix,2]) > 2):
                        status = 'speed-rebound-in-native-interval'
                    elif shared and (a[ix[0],2] < shared['entry_speed'] or
                                     a[min(ix[-1]+1,len(a)-1),2] > shared['exit_speed']):
                        status = 'does-not-cover-selected-shared-speed-drop'
            brake_coverage.append({'zone': label, 'status': status,
                                   'start_m': float(grid[start]), 'end_m': float(grid[end])})

        results[team] = {
            'braking_coverage': brake_coverage,
            'braking_selection_policy': 'fastest-qualifying-lap-only',
            'braking_selection': dict(brake_selected[team]['selection']) if team in brake_selected else None,
            'braking_exclusion': ('Fastest qualifying lap failed telemetry/alignment quality checks; no slower replacement.'
                                  if team not in brake_selected else
                                  'No supported paired straight-braking crossing on the fastest lap.' if not braking else None),
            'corners': measurements, 'categories': categories, 'tercile_categories': tercile_categories,
            'straight_time': straight_time if attribution_complete else None, 'corner_time': corner_time if attribution_complete else None,
            'attribution_complete':attribution_complete,
            **{key: value for key, value in straight_info.items() if key.startswith('straight_core_')},
            'straight_traversal_delta': straight_info.get('straight_traversal_delta') if attribution_complete else None,
            'straight_contribution': straight_info.get('straight_contribution') if attribution_complete else None,
            'straight_deficit': straight_info.get('straight_deficit') if attribution_complete else None,
            'accel_250_300': straight_info.get('accel_250_300'),
            'accel_250_300_pct': straight_info.get('accel_250_300_pct'),
            'accel_200_250': straight_info.get('accel_200_250'),
            'accel_300_320': straight_info.get('accel_300_320'),
            'accel_bands': straight_info.get('accel_bands', {}),
            'accel_common_bands': straight_info.get('accel_common_bands', {}),
            'telemetry_methodology': straight_info.get('telemetry_methodology'),
            'accel_band_coverage': straight_info.get('accel_band_coverage', {}),
            'accel_observations': straight_info.get('accel_observations', []),
            'accel_cumul_loss_250_300': straight_info.get('accel_cumul_loss_250_300', 0.0),
            'straight_coverage': straight_info.get('straight_coverage', '0/0'),
            'straight_provisional': straight_info.get('straight_provisional', False),
            'corner_contribution': float((corner_time - ref['dt'][corner_mask].sum()) / ref['official'] * 100) if attribution_complete else None,
            'terminal_zone_mean_speed': straight_info.get('terminal_zone_mean_speed'),
            'terminal_speed_mean': straight_info.get('terminal_zone_mean_speed'),
            'terminal_speed_deficit': straight_info.get('terminal_speed_deficit'),
            'terminal_zone_length_m': straight_info.get('terminal_zone_length_m', 80.0),
            'terminal_zone_count': straight_info.get('terminal_zone_count', 0),
            'terminal_comparison': straight_info.get('terminal_comparison'),
            'terminal_observations': straight_info.get('terminal_observations',[]),
            'speed_st': straight_info.get('speed_st'),
            'speed_fl': straight_info.get('speed_fl'),
            'lap_gap': (item['official'] / ref['official'] - 1) * 100,
            'reference_lap_time': ref['official'],
            'top_speed': float(max(item['a'][:, 2])),
            'full_throttle_p95': float(np.percentile(item['speed'][item['throttle'] >= 98], 95)) if np.sum(item['throttle'] >= 98) >= 10 else None,
            'lap_distance': float(grid[-1]), 'braking': braking, 'selection': item['selection'],
            'quality': {'integration_scale': item['scale'], 'full_lap': attribution_complete,'full_lap_clock':True,
                        'removed_speed_samples':item.get('removed_speed_samples',0),
                        'local_gaps_over_1_5_s':item.get('local_gap_count',0),
                        'frozen_excluded_intervals':int(np.sum(item.get('frozen_bad_intervals',[]))),
                        'alignment_excluded_intervals':int(np.sum(item.get('alignment_bad_intervals',[]))),
                        'native_interval_median_s':float(np.median(np.diff(item['a'][:,1]))),
                        'native_interval_p95_s':float(np.percentile(np.diff(item['a'][:,1]),95)),
                        'alignment_method': item.get('alignment_method'),
                        'max_sector_distance_scale_change': item.get('registration_scale'),
                        'max_lap_boundary_interval_s': max((s.get('SourceIntervalSeconds') or 0 for s in item.get('samples', ()) if s.get('IsInterpolatedBoundary')), default=0),
                        'lap_boundary_provisional': any((s.get('SourceIntervalSeconds') or 0) > .6 for s in item.get('samples', ()) if s.get('IsInterpolatedBoundary'))}
        }

    # Speed-domain metrics compare cars at equal speed rather than inside
    # shared distance windows, so entry speed and registration errors do not
    # move performance between categories. Up to two validated laps per car.
    try:
        from car_physics import speed_domain_metrics
        # Every validated lap, not only those the window-timing alignment
        # kept: speed-domain registration is independent and reports its own
        # exclusions (a locally stretched GPS frame must not hide a car here).
        prepared_by_team = {team:(qualifying_candidates.get(team) or [item])[:2] for team,item in selected.items()}
        for team, values in choices.items():
            if team not in prepared_by_team and values:
                prepared_by_team[team] = sorted(values,key=lambda r:r['official'])[:2]
        laps_by_team,timing = _speed_domain_inputs(prepared_by_team)
        speed_domain = speed_domain_metrics(laps_by_team, corners, lap_info=timing, year=year, event=event)
    except Exception as exc:  # never lose the established measurements
        speed_domain = {'method': 'speed-domain-v2', 'cars': {}, 'error': str(exc)[:200]}

    # Cross-circuit continuous features for development trend regression
    circuit_features = {
        'median_apex_speed': float(np.median(apex_speeds)),
        'high_speed_share': float(np.mean([s > 200.0 for s in apex_speeds])),
        'straight_distance_share': float(np.sum(~corner_mask) / max(1, len(corner_mask))),
        'corner_count': len(zones)
    }

    return finish({'teams': results, 'reference_team': reference_team, 'excluded': {t: e for t, e in errors.items() if t not in results},
            'method': 'timing-sector-grid-v14-local-quality-geometry', 'corner_count': len(zones),
            'corner_method': 'adaptive-geometry-turning' if mapped_zones else 'speed-dip-fallback-incomplete',
            'unmapped_corners': rejected_markers,
            'speed_domain': speed_domain,
            'circuit_features': circuit_features})

