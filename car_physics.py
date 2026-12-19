"""Speed-domain car metrics: compare cars at equal speed, not inside fixed windows.

The window-timing metrics in performance_tracks.py time each car between shared
distance (or speed) endpoints on one lap. That is sensitive to three things that
are not car performance:

* entry speed: a car that exits the previous corner faster is quicker through
  every later window, so straights and corners absorb each other's gains;
* registration: a few metres of GPS/distance misalignment moves tens of
  milliseconds between neighbouring windows, comparable to real car gaps;
* sampling: one ~4 Hz lap gives only a handful of packets per braking zone.

This module instead estimates each car's capability *as a function of speed*
from every eligible packet on its supplied laps, and only then compares cars
over the same speed range:

* straight line: full-throttle acceleration a(v) per aero (DRS) state, then
  the time each car's curve needs over the same simulated straight (same
  entry speed, same length). Split at 250 km/h because 2026 power units are
  energy-limited (deployment taper / clipping) at the top end;
* traction: exit acceleration a(v) at any throttle once the car has gained
  30 km/h over its own apex, simulated the same way;
* braking: mean deceleration over the straight-line phase of each brake
  application, fitted as decel = c0 + c2 v^2, compared as distance to shed
  the same speed;
* cornering: minimum speed at each grip-limited corner, converted to lateral
  grip. Cars take the same corner radius, so lateral acceleration scales with
  v^2 and the apex-speed ratio squared is a grip ratio. A local minimum is
  also insensitive to small distance-registration errors.

Results are still delivered performance (car + driver + setup + energy
deployment), not isolated drag, horsepower or brake hardware.
"""
import math
import hashlib
import numpy as np
from pace_models import robust_fit as _robust_fit

from lap_rules import CAR_LAP_RATIO, REPEAT_LAP_RATIO, SESSION_LAP_RATIO

G = 9.80665
METHOD = 'speed-domain-v6-common-gates'
# Field-median apex speed thresholds, the same convention as performance_tracks.
CORNER_BANDS = (('low', 0., 120.), ('medium', 120., 200.), ('high', 200., 300.))
# Above this, a "corner" is flat out and not grip-limited for qualifying cars.
FLAT_OUT_KMH = 300.
# ...or where the median car stays at or above this throttle through the apex.
FLAT_THROTTLE = 95.
# A car's speed minimum must lie within this distance of the corner's track point.
APEX_MATCH_M = 70.
# Dwell near the apex: time within this fraction above the apex speed.
DWELL_MARGIN = .15
# Laps slower than this multiple of the car's own best are not flying laps...
MAX_LAP_RATIO = CAR_LAP_RATIO
# ...nor laps outside the 107% rule (SESSION_LAP_RATIO, lap_rules.py).
# Longitudinal speed ranges (km/h). Traction is wheelspin-limited out of slow
# corners; the straight-line range is power/drag (and energy deployment).
TRACTION_RANGE = (70., 170.)
EXIT_PHASE_KMH = 30.
# Split of the straight-line range. Above ~250 km/h 2026 cars are commonly
# energy-limited (deployment taper / clipping), so the top end reflects energy
# management as much as drag or engine power; keep it separately visible.
STRAIGHT_MID_RANGE = (160., 250.)
STRAIGHT_TOP_RANGE = (250., 360.)
MIN_WEIGHT_COVERAGE = .6
# From docs/speed-domain-methodology-20261020.md: teammate agreement after
# removing overall lap time, 21 qualifying sessions (2025 + 2026). Traction
# fails in 2025 (too few slow exits with clean samples); show it as evidence.
# Native distance is the integral of 4 Hz speed, so laps of one circuit agree to within about 1%. A lap whose distance differs from
# the field's median by more than this has speed or time samples that are not comparable (16 of 879 captured qualifying laps, up to
# 55% off, one with a minimum speed of 278 km/h; a team's laps at one circuit read 3-4% long), not an unusual line. Measured on 22
# qualifying sessions, excluding them raises teammate agreement of the straight-line metrics from 0.56 to 0.64 after lap time.
MAX_DISTANCE_ERROR = .03
RELIABILITY = {'straight': 'established', 'straight_mid': 'moderate', 'straight_top': 'established',
               'energy': 'low', 'cornering': 'moderate', 'braking': 'moderate', 'traction': 'low',
               'track_straights': 'moderate'}
# Columns of performance_tracks.prepare()['a'].
D, T, V, THR, BRK, X, Y, DRS = range(8)


def _lap(a):
    a = np.asarray(a, dtype=float)
    keep = np.isfinite(a[:, [D, T, V, THR, BRK]]).all(axis=1)
    a = a[keep]
    order = np.argsort(a[:, T], kind='stable')
    a = a[order]
    a = a[np.r_[True, np.diff(a[:, T]) > 0]]
    if len(a) < 40:
        raise ValueError('Too few native samples')
    return a


def local_slope(t, y, half_window):
    """Local least-squares slope over +/- half_window seconds (uneven sampling).

    A windowed regression rather than a point difference: ~4 Hz packets with
    1 km/h quantisation make two-point differences far too noisy.
    """
    t = t - t[0]
    lo = np.searchsorted(t, t - half_window, side='left')
    hi = np.searchsorted(t, t + half_window, side='right')
    c = lambda z: np.r_[0., np.cumsum(z)]
    s1, st, sy, stt, sty = c(np.ones_like(t)), c(t), c(y), c(t*t), c(t*y)
    n = s1[hi]-s1[lo]
    sum_t, sum_y = st[hi]-st[lo], sy[hi]-sy[lo]
    sum_tt, sum_ty = stt[hi]-stt[lo], sty[hi]-sty[lo]
    denominator = n*sum_tt-sum_t**2
    with np.errstate(divide='ignore', invalid='ignore'):
        slope = (n*sum_ty-sum_t*sum_y)/denominator
    slope[(n < 3) | (denominator <= 1e-9)] = np.nan
    return slope, lo, hi


def window_all(mask, lo, hi):
    """True where every sample inside [lo, hi) satisfies mask."""
    bad = np.r_[0, np.cumsum(~mask)]
    return (bad[hi]-bad[lo]) == 0


def track_reference(a, step=5.):
    """Smoothed centreline and signed curvature of one reference lap.

    Position units differ between feeds (FastF1 uses decimetres), so the XY
    path is rescaled to the lap's integrated distance.
    """
    gps = np.isfinite(a[:, [X, Y]]).all(axis=1)
    if gps.mean() < .65:
        return None
    a = a[gps]
    length = float(a[-1, D]-a[0, D])
    grid = np.arange(0., length, step)
    x = np.interp(grid, a[:, D]-a[0, D], a[:, X])
    y = np.interp(grid, a[:, D]-a[0, D], a[:, Y])
    # Position feeds are ~4 Hz and linearly interpolated, so the raw path is
    # a polyline whose kinks read as huge curvature. Smooth over ~45 m.
    k = np.ones(9)/9
    for _ in range(2):
        x = np.convolve(np.pad(x, 4, mode='edge'), k, mode='valid')
        y = np.convolve(np.pad(y, 4, mode='edge'), k, mode='valid')
    path = float(np.sum(np.hypot(np.diff(x), np.diff(y))))
    if path <= 0:
        return None
    scale = length/path
    radius = max(2, int(20/step))
    i = np.arange(len(grid))
    left, right = np.maximum(0, i-radius), np.minimum(len(grid)-1, i+radius)
    heading = np.unwrap(np.arctan2(y[right]-y[left], x[right]-x[left]))
    curvature = (heading[right]-heading[left])/np.maximum(step, grid[right]-grid[left])
    curvature = np.convolve(np.pad(curvature, 4, mode='edge'), k, mode='valid')
    return {'grid': grid, 'length': length, 'x': x, 'y': y, 'scale': scale, 'curvature': curvature}


def speed_since_minimum(speed_kmh, braking):
    """Speed gained since the lowest point after the last brake application.

    At equal absolute speed a high-grip car may still be rotating through the
    corner on part throttle while a slower car is already exiting; requiring
    the same gain over each car's own apex puts every car in the exit phase.
    """
    gained = np.zeros(len(speed_kmh))
    low = speed_kmh[0]
    for i, v in enumerate(speed_kmh):
        low = v if braking[i] else min(low, v)
        gained[i] = v-low
    return gained


LIFT_DROP_PCT = 10.
LIFT_WINDOW_S = .5


def throttle_lifting(t, throttle):
    """True where the throttle sits LIFT_DROP_PCT or more below its peak of the previous LIFT_WINDOW_S."""
    out = np.zeros(len(t), dtype=bool)
    start = 0
    for i in range(len(t)):
        while t[i]-t[start] > LIFT_WINDOW_S:
            start += 1
        out[i] = throttle[i] <= np.max(throttle[start:i+1])-LIFT_DROP_PCT
    return out


def lap_signals(a, track, pos=None):
    """Acceleration and lateral-load estimate for every packet of one lap."""
    t, v = a[:, T], a[:, V]/3.6
    accel, lo, hi = local_slope(t, v, .45)
    if pos is None and track:
        pos = (a[:, D]-a[0, D])/max(1., a[-1, D]-a[0, D])*track['length']
    curvature = np.interp(pos, track['grid'], track['curvature']) if track else np.zeros(len(a))
    lateral_g = v**2*np.abs(curvature)/G
    full = (a[:, THR] >= 98) & (a[:, BRK] < .5)
    # Out of slow corners drivers feed throttle in as grip allows (often only
    # reaching 100% near 150 km/h), so the throttle position itself is the
    # traction limit. Exit phase: on throttle, off the brake, gaining speed.
    exiting = (a[:, THR] >= 20) & (a[:, BRK] < .5) & (speed_since_minimum(a[:, V], a[:, BRK] >= .5) >= EXIT_PHASE_KMH)
    # A driver backing off the throttle is setting up the next corner, not limited by traction.
    exiting &= ~throttle_lifting(t, a[:, THR])
    braking = a[:, BRK] >= .5
    # DRS codes 10/12/14 mean the flap is open (2018-2025). Mixing open- and
    # closed-wing packets in one curve would compare different drag states,
    # so curves are built per state. Where the feed carries no aero state
    # (2026 active aero is not published) everything is one stratum.
    drs = a[:, DRS] if a.shape[1] > DRS else np.full(len(a), np.nan)
    drs_open = np.isin(drs, [10, 12, 14])
    drs_closed = np.isin(drs, [0, 1, 8])
    drs_unknown = ~(drs_open | drs_closed)
    return {'speed_kmh': a[:, V], 'accel': accel, 'lateral_g': lateral_g,
            'full_throttle': window_all(full, lo, hi), 'exiting': window_all(exiting, lo, hi),
            'drs_open': window_all(drs_open, lo, hi), 'drs_closed': window_all(drs_closed, lo, hi),
            'aero_unknown': window_all(drs_unknown, lo, hi)}


NODE_KMH = 10.
BANDWIDTH_KMH = 12.
# Top-end straight: a fixed run from 250 km/h; long enough to reach the
# speeds where 2026 deployment taper/clipping dominates.
TOP_END_DISTANCE_M = 500.


def acceleration_curve(speed_kmh, accel, lo, hi, edge_constant=False):
    """Full-throttle acceleration at fixed speed nodes (kernel local-linear).

    Comparing cars at the *same speed* is what removes entry-speed effects:
    a car that exits a corner faster must not look stronger on the straight.
    One lap has few packets per 10 km/h, so each node borrows nearby speeds
    with a Gaussian weight. A node is only reported where the car itself has
    packets close by; nothing is extrapolated beyond what it reached.
    """
    nodes = np.arange(lo+NODE_KMH/2, hi, NODE_KMH)
    curve = np.full(len(nodes), np.nan)
    for i, node in enumerate(nodes):
        if np.sum(np.abs(speed_kmh-node) <= NODE_KMH) < 2:
            continue
        w = np.exp(-.5*((speed_kmh-node)/BANDWIDTH_KMH)**2)
        if w.sum() < 3:
            continue
        X = np.column_stack([np.ones(len(w)), speed_kmh-node])
        sw = np.sqrt(w)
        beta, *_ = np.linalg.lstsq(X*sw[:, None], accel*sw, rcond=None)
        # edge_constant: a node beyond the speeds the car reached is left empty, so the straight simulation takes the
        # field reference there, shifted to meet the car's own first value (simulate_straight). Extending the local-linear
        # slope past the last packet read about 0 g where the car never was (Mexico City 2026, Russell: -0.02 g at
        # 105 km/h, his slowest exit packet 110 km/h); the kernel mean that replaced it read too high, because out of a
        # corner acceleration rises with speed and the mean sits up to ~25 km/h above the node (an identical car whose
        # data started 16 km/h higher gained 0.58 s). Nodes inside the car's range keep the fit, so sparse laps keep
        # their coverage.
        if edge_constant and not speed_kmh.min() <= node <= speed_kmh.max():
            continue
        curve[i] = beta[0]
    return nodes, curve


def simulate_straight(nodes, curve, v0_kmh, distance_m, fallback, step=2.):
    """Time to cover distance_m from v0 under acceleration curve a(v).

    Interior gaps in a car's curve are interpolated; beyond its fastest
    supported node the field reference is used, shifted to meet the car's
    last value, so nothing is invented about the car's top end beyond a
    constant offset (and the result says so).
    """
    finite = np.isfinite(curve)
    known_v, known_a = nodes[finite]/3.6, curve[finite]
    ref_v, ref_a = nodes/3.6, fallback
    offset = known_a[-1]-np.interp(known_v[-1], ref_v, ref_a)
    # Below the car's slowest supported node the field reference is used the same way, shifted to meet its first value.
    # Holding that first value constant instead credited a car whose data starts at a higher speed: out of a corner
    # acceleration rises with speed, so its first value overstates what it had below it.
    low_offset = known_a[0]-np.interp(known_v[0], ref_v, ref_a)
    v, t, extrapolated = v0_kmh/3.6, 0., False
    if not math.isfinite(distance_m) or distance_m < 0 or not math.isfinite(step) or step <= 0:
        raise ValueError('Distance must be non-negative and step must be positive')
    for i in range(math.ceil(distance_m/step)):
        ds = min(step, distance_m-i*step)
        if v < known_v[0]:
            a = float(np.interp(v, ref_v, ref_a))+low_offset
        elif v <= known_v[-1]:
            a = float(np.interp(v, known_v, known_a))
        else:
            a = float(np.interp(v, ref_v, ref_a))+offset
            extrapolated = True
        v_next = math.sqrt(max(v*v+2*a*ds, (5/3.6)**2))
        t += 2*ds/(v+v_next)
        v = v_next
    return t, v*3.6, extrapolated


def acceleration_index(curves, nodes, v_start, v_end=None, distance_m=None):
    """Time over the same straight for every car, relative to the median car.

    The straight starts at v_start and is as long as the median car needs to
    reach v_end (or distance_m). Simulating time over a fixed distance is
    what lap time depends on; it is also well conditioned near terminal
    speed, where comparing 1/acceleration would amplify noise without bound
    (2026 power units taper to ~0 g long before the end of a straight).
    """
    if v_end is None and distance_m is None:
        raise ValueError('acceleration_index needs v_end or distance_m to define the straight')
    names = [n for n in curves if curves[n] is not None]
    if len(names) < 3:
        return {}, None
    stack = np.array([curves[n] for n in names])
    supported = np.sum(np.isfinite(stack), axis=0) >= max(3, math.ceil(.5*len(names)))
    if supported.sum() < 3:
        return {}, None
    reference = np.full(len(nodes), np.nan)
    reference[supported] = np.nanmedian(stack[:, supported], axis=0)
    # Only fill interior gaps up to the highest supported speed node so
    # acceleration_index never invents constant high-speed acceleration above support.
    ok = np.isfinite(reference)
    supported_top = float(nodes[ok][-1] + NODE_KMH/2)
    reference = np.interp(nodes, nodes[ok], reference[ok])
    start = max(v_start, float(nodes[ok][0]-NODE_KMH/2))
    if distance_m is None:
        v, distance = start/3.6, 0.
        while v*3.6 < v_end and v*3.6 <= supported_top and distance < 3000:
            a = float(np.interp(v, nodes/3.6, reference))
            if a <= .05:
                break
            v = math.sqrt(v*v+2*a*2.)
            distance += 2.
        distance_m = distance
    if distance_m < 20:
        return {}, None
    reference_time, reference_exit, _ = simulate_straight(nodes, reference, start, distance_m, reference)
    result = {}
    lower = np.searchsorted(nodes, start)
    upper = np.searchsorted(nodes, min(reference_exit, nodes[-1]+NODE_KMH/2))
    span = slice(lower, max(lower+1, upper))
    for name, curve in zip(names, stack):
        needed = supported[span]
        coverage = float(np.mean(np.isfinite(curve[span])[needed])) if needed.any() else 0.
        if coverage < MIN_WEIGHT_COVERAGE or not np.isfinite(curve).any():
            result[name] = {'index': None, 'coverage': coverage,
                            'exclusion': 'Acceleration observed over too little of the shared speed range'}
            continue
        duration, exit_kmh, extrapolated = simulate_straight(nodes, curve, start, distance_m, reference)
        result[name] = {'index': duration/reference_time, 'time_s': duration, 'gap_to_median_s': duration-reference_time,
                        'exit_kmh': exit_kmh, 'coverage': coverage, 'top_end_from_reference': extrapolated,
                        'exclusion': None}
    return result, {'start_kmh': start, 'distance_m': distance_m, 'reference_time_s': reference_time,
                    'reference_exit_kmh': reference_exit}


def speed_minima(a, prominence=6.):
    """Local speed minima of one lap: the lowest packet within +/-0.7 s that
    is at least `prominence` km/h below the highest speed in the 3 s either side."""
    t, v = a[:, T], a[:, V]
    found = []
    for i in range(1, len(v)-1):
        near = (t >= t[i]-.7) & (t <= t[i]+.7)
        if v[i] > v[near].min() or (found and found[-1] == i-1 and v[i] == v[i-1]):
            continue
        before = v[(t >= t[i]-3) & (t < t[i])]
        after = v[(t > t[i]) & (t <= t[i]+3)]
        if len(before) and len(after) and min(before.max(), after.max())-v[i] >= prominence:
            found.append(i)
    return found


def apex_dwell(a, i, margin=DWELL_MARGIN):
    """Seconds the car spends within `margin` of its apex speed around minimum i.

    Time lost to a slower apex scales with how long the car is near that
    speed: dt ~ dwell * (v_field / v_car - 1).
    """
    limit = a[i, V]*(1+margin)
    lo = hi = i
    while lo > 0 and a[lo-1, V] <= limit:
        lo -= 1
    while hi < len(a)-1 and a[hi+1, V] <= limit:
        hi += 1
    # Extend to the interpolated crossings either side.
    def crossing(j, k):
        v0, v1 = a[j, V], a[k, V]
        return a[j, T]+(limit-v0)/(v1-v0)*(a[k, T]-a[j, T]) if v1 != v0 else a[j, T]
    start = crossing(lo, lo-1) if lo > 0 else a[lo, T]
    end = crossing(hi, hi+1) if hi < len(a)-1 else a[hi, T]
    return float(max(0., end-start))


# --- shared circuit segmentation ----------------------------------------
# Validated against every 2025/2026 qualifying session in
# scripts/audit-circuit-segments.py (circuit segment audit report).
SEGMENT_STEP = 5.
CORNER_PROMINENCE_KMH = 10.
APEX_PHASE = .15            # apex phase: within 15% of the corner's minimum speed
GRIP_THROTTLE = 90.         # an unbraked minimum above this throttle is a lift / energy dip
# A bend taken flat out at this sustained lateral load is still tyre-load
# limited (Spa Pouhon ~4 g, Silverstone Abbey, Suzuka 130R); flat kinks on a
# straight sit well below it (Baku T20 ~1.3 g, Singapore T6 ~1.9 g).
LOAD_LIMIT_G = 3.
# Entry-speed scaling assumes a near-constant-speed bend; an accelerating exit
# (Shanghai T13) or a braking entry is not one.
FLAT_SPEED_CHANGE = .08
ODOMETER_SMOOTH_M = 100.


def project_lap(a, track):
    """Centreline distance of every packet by GPS projection.

    Nearest centreline point within a progress window (no snapping across
    hairpins or crossovers), forced to move forward; packets without a fix
    are placed by the car's own integrated distance between neighbours.
    """
    grid, cx, cy, scale = track['grid'], track['x'], track['y'], track['scale']
    d = a[:, D]-a[0, D]
    frac = d/max(1., d[-1])
    pos = np.full(len(a), np.nan)
    gps = np.isfinite(a[:, [X, Y]]).all(axis=1)
    window = max(20, int(300/SEGMENT_STEP))
    for j in np.flatnonzero(gps):
        centre = int(frac[j]*len(grid))
        lo, hi = max(0, centre-window), min(len(grid), centre+window)
        dist = np.hypot(cx[lo:hi]-a[j, X], cy[lo:hi]-a[j, Y])*scale
        k = int(np.argmin(dist))
        if dist[k] < 40:
            pos[j] = grid[lo+k]
    last = -np.inf
    for j in range(len(pos)):
        if np.isfinite(pos[j]):
            if pos[j] < last:
                pos[j] = np.nan
            else:
                last = pos[j]
    good = np.isfinite(pos)
    if good.sum() < .6*len(pos):
        return None
    # Nearest-point projection snaps to the 5 m grid (0.1 s at 90 km/h) and
    # carries GPS jitter. The car's own integrated distance is smooth but
    # drifts slowly, so keep its shape and take only the slowly varying
    # offset from GPS (moving average over +-ODOMETER_SMOOTH_M).
    dg, residual = d[good], pos[good]-d[good]
    lo = np.searchsorted(dg, dg-ODOMETER_SMOOTH_M)
    hi = np.searchsorted(dg, dg+ODOMETER_SMOOTH_M, side='right')
    csum = np.r_[0., np.cumsum(residual)]
    offset = (csum[hi]-csum[lo])/(hi-lo)
    return np.maximum.accumulate(d+np.interp(d, dg, offset))


def field_segments(laps, track, markers=()):
    """Corner events and straights from the field median at each position."""
    grid = track['grid']
    v, thr, brk = [], [], []
    for a, pos in laps:
        v.append(np.interp(grid, pos, a[:, V]))
        thr.append(np.interp(grid, pos, a[:, THR]))
        brk.append(np.interp(grid, pos, a[:, BRK]) >= .5)
    v, thr, brk = np.median(v, axis=0), np.median(thr, axis=0), np.mean(brk, axis=0)
    lateral = (v/3.6)**2*np.abs(track['curvature'])/G
    radius, near = int(300/SEGMENT_STEP), int(60/SEGMENT_STEP)
    apexes = []
    for i in range(1, len(grid)-1):
        if v[i] > v[max(0, i-near):i+near+1].min():
            continue
        if min(v[max(0, i-radius):i+1].max(), v[i:i+radius+1].max())-v[i] < CORNER_PROMINENCE_KMH:
            continue
        if apexes and grid[i]-grid[apexes[-1]] < 60:
            if v[i] < v[apexes[-1]]:
                apexes[-1] = i
            continue
        apexes.append(i)
    corners = []
    for n, i in enumerate(apexes):
        previous = apexes[n-1] if n else 0
        following = apexes[n+1] if n+1 < len(apexes) else len(grid)-1
        start = previous+int(np.argmax(v[previous:i+1]))
        end = i
        while end < following and thr[end] < 98:
            end += 1
        phase = np.flatnonzero(v[start:end+1] <= v[i]*(1+APEX_PHASE))+start
        braked = bool((brk[start:i+1] >= .5).any())
        load = float(np.median(lateral[max(0, i-16):i+17]))
        corner = {'apex_m': float(grid[i]), 'start_m': float(grid[start]), 'end_m': float(grid[end]),
                  'apex_phase_m': [float(grid[phase[0]]), float(grid[phase[-1]])],
                  'field_apex_kmh': float(v[i]), 'apex_throttle': float(thr[i]), 'braked': braked,
                  'lateral_g': load, 'entry_kmh': float(v[start]),
                  'flat_load': bool(not braked and thr[i] >= GRIP_THROTTLE and v[i] > 200 and load >= LOAD_LIMIT_G
                                    and abs(v[i]/v[start]-1) <= FLAT_SPEED_CHANGE),
                  'grip_limited': bool(braked or thr[i] < GRIP_THROTTLE or (v[i] > 200 and load >= LOAD_LIMIT_G)),
                  'band': next(b for b, lo, hi in CORNER_BANDS if lo < v[i] <= hi) if v[i] <= CORNER_BANDS[-1][2] else 'high',
                  'turn': None}
        if markers:
            label, mx, my = min(markers, key=lambda m: (m[1]-track['x'][i])**2+(m[2]-track['y'][i])**2)
            if math.hypot(mx-track['x'][i], my-track['y'][i])*track['scale'] <= 150:
                corner['turn'] = label
        corners.append(corner)
    # A fast S-bend need not produce two longitudinal speed dips. Recover each
    # mapped turn from a sustained curvature arc, bounded by neighbouring map
    # turns. Speed and curvature must both be observed; markers alone add no data.
    mapped = sorted([(int(np.argmin((track['x']-mx)**2+(track['y']-my)**2)), label)
                     for label, mx, my in markers])
    for n, (centre, label) in enumerate(mapped):
        before = (mapped[n-1][0]+centre)//2 if n else 0
        after = (centre+mapped[n+1][0])//2 if n+1 < len(mapped) else len(grid)-1
        lo, hi = max(before, centre-16), min(after, centre+16)
        if hi-lo < 6:
            continue
        curve = track['curvature'][lo:hi+1]
        speed = float(np.median(v[lo:hi+1]))
        lateral_g = (v[lo:hi+1]/3.6)**2*np.abs(curve)/G
        # Reject straight-line noise and isolated GPS kinks.
        if speed <= 200 or np.median(lateral_g) < 1.2 or abs(np.sum(curve)*SEGMENT_STEP) < .15:
            continue
        start, end = float(grid[lo]), float(grid[hi])
        # A speed-minimum corner already measures this turn over its full
        # braking-to-exit extent; the narrow curvature arc would cut its apex
        # off (Bahrain T13 read 204-250 km/h across the field). Label it only.
        nearby = [c for c in corners if start <= c['apex_m'] <= end and not c.get('mapped_fast_bend')]
        if nearby:
            for c in nearby:
                c['turn'] = c['turn'] or label
            continue
        i = min(range(lo, hi+1), key=lambda k: v[k])
        braked = bool((brk[lo:hi+1] >= .5).any())
        # A braked turn has a real speed minimum, found above when the field
        # slows; an arc around its map marker is only the braking entry (China
        # T1 read 192-309 km/h mid-braking). Never measure that as an apex.
        if braked:
            continue
        load = float(np.median(lateral_g))
        corners.append({'apex_m': float(grid[centre]), 'start_m': start, 'end_m': end,
                        'apex_phase_m': [start, end], 'field_apex_kmh': float(v[i]),
                        'apex_throttle': float(np.median(thr[lo:hi+1])),
                        'braked': False, 'lateral_g': load, 'entry_kmh': float(v[lo]),
                        'flat_load': bool(np.median(thr[lo:hi+1]) >= GRIP_THROTTLE and load >= LOAD_LIMIT_G
                                          and abs(v[i]/v[lo]-1) <= FLAT_SPEED_CHANGE),
                        'grip_limited': bool(np.median(thr[lo:hi+1]) < GRIP_THROTTLE or load >= LOAD_LIMIT_G),
                        'mapped_fast_bend': True, 'band': 'high', 'turn': label,
                        'geometry_source': 'mapped-curvature'})
    corners.sort(key=lambda c: c['apex_m'])
    straight = (thr >= 98) & (lateral < 1.)
    straights = []
    i = 0
    while i < len(grid):
        if straight[i]:
            j = i
            while j < len(grid) and straight[j]:
                j += 1
            if grid[j-1]-grid[i] >= 100:
                straights.append((float(grid[i]), float(grid[j-1])))
            i = j
        else:
            i += 1
    exits = [(c['apex_m'], c['end_m']) for c in corners if c['grip_limited']]
    return {'corners': corners, 'straights': straights, 'exits': exits, 'field_speed': v, 'field_throttle': thr}


def in_ranges(pos, ranges):
    mask = np.zeros(len(pos), bool)
    for lo, hi in ranges:
        mask |= (pos >= lo) & (pos <= hi)
    return mask


def car_apex(a, pos, corner, minima=None):
    """This car's own speed minimum inside the corner's extent, or None."""
    if corner.get('flat_load'):
        return _flat_bend_speed(a, pos, corner)
    inside = (pos >= corner['start_m']) & (pos <= corner['end_m'])
    candidates = [i for i in (speed_minima(a) if minima is None else minima) if inside[i]]
    if not candidates:
        # Fast corners can have a broad, almost constant-speed apex: requiring
        # another 6 km/h dip in every car removes valid packets at the same bend.
        # Use a fully observed local window about the field apex, and flag it.
        # A mapped bend has no field speed dip to bound the window: its edge
        # can reach the next braking zone (Suzuka 130R read 189 km/h).
        if corner.get('band') != 'high' or corner.get('mapped_fast_bend'):
            return None
        lo = max(corner['start_m'], corner['apex_m']-35.)
        hi = min(corner['end_m'], corner['apex_m']+35.)
        ids = np.flatnonzero((pos >= lo) & (pos <= hi))
        if len(ids) < 3 or pos[ids[0]]-lo > 20 or hi-pos[ids[-1]] > 20:
            return None
        if np.max(np.diff(a[ids, T])) > .6:
            return None
        i = int(ids[np.argmin(a[ids, V])])
        method = 'bounded-apex-window'
    else:
        i = min(candidates, key=lambda j: abs(pos[j]-corner['apex_m']))
        method = 'local-speed-minimum'
    if (i and a[i, T]-a[i-1, T] > .6) or (i+1 < len(a) and a[i+1, T]-a[i, T] > .6):
        return None
    # A fast apex's 15% speed envelope can otherwise run through neighbouring
    # slow corners for 20+ seconds. Only this corner's local phase contributes.
    local_start = float(np.interp(corner['start_m'], pos, a[:, T]))
    local_end = float(np.interp(corner['end_m'], pos, a[:, T]))
    dwell = min(apex_dwell(a, i), max(0., local_end-local_start))
    return {'index': i, 'kmh': float(a[i, V]), 'pos': float(pos[i]), 'dwell': dwell,
            'method': method}


def _flat_bend_speed(a, pos, corner):
    """Speed through a high-load bend the field takes flat out.

    With no speed dip, a window minimum lands wherever the window ends (Suzuka
    130R read 189-314 km/h as it reached the chicane braking) and mostly
    measures entry speed, i.e. power. Instead take the car's speed at the
    bend's apex scaled to the field's entry speed: what remains is speed
    scrubbed or lifted away in the bend itself.
    """
    lo, apex = corner['start_m'], corner['apex_m']
    ids = np.flatnonzero((pos >= lo-25) & (pos <= apex+25))
    if len(ids) < 2 or pos[ids[0]] > lo or pos[ids[-1]] < apex or np.max(np.diff(a[ids, T])) > .6:
        return None
    entry, at_apex = float(np.interp(lo, pos, a[:, V])), float(np.interp(apex, pos, a[:, V]))
    field_ratio = corner['field_apex_kmh']/corner['entry_kmh']
    if entry <= 0 or abs(at_apex/entry-field_ratio) > FLAT_SPEED_CHANGE:
        return None
    i = int(ids[np.argmin(np.abs(pos[ids]-apex))])
    local_start = float(np.interp(lo, pos, a[:, T]))
    local_end = float(np.interp(corner['end_m'], pos, a[:, T]))
    return {'index': i, 'kmh': at_apex*corner['entry_kmh']/entry, 'raw_kmh': at_apex, 'pos': apex,
            'dwell': max(0., local_end-local_start), 'method': 'entry-normalised-flat-bend'}


def braking_into(a, pos, corner, apex):
    """Average deceleration from brake onset to this car's own apex.

    Distances come from GPS projection over ~100-200 m, so the 4 Hz brake flag
    only matters at onset. The onset time is placed between the last off and
    first on packet from the speed already lost by that packet.
    """
    i = apex['index']
    on = np.flatnonzero((a[:i+1, BRK] >= .5) & (pos[:i+1] >= corner['start_m']))
    if not len(on):
        return None
    j = int(on[0])
    if j == 0 or a[j, T]-a[j-1, T] > .6:
        return None
    v0, v1 = a[j-1, V]/3.6, a[j, V]/3.6
    nxt = min(i, j+2)
    decel = (a[j, V]-a[nxt, V])/3.6/max(.05, a[nxt, T]-a[j, T]) if nxt > j else 0.
    lost = max(0., v0-v1)
    t_on = a[j, T]-min(a[j, T]-a[j-1, T], lost/decel) if decel > 1. else .5*(a[j-1, T]+a[j, T])
    w = (t_on-a[j-1, T])/max(1e-6, a[j, T]-a[j-1, T])
    pos_on = pos[j-1]+w*(pos[j]-pos[j-1])
    v_on = v0
    # Deceleration ends where the car first gets within 3 km/h of its apex
    # speed; the near-constant-speed arc or trail-off before the apex is
    # cornering, not braking. The crossing is interpolated between packets.
    target = apex['kmh']+3.
    k = j+int(np.flatnonzero(a[j:i+1, V] <= target)[0]) if (a[j:i+1, V] <= target).any() else i
    if k > j and a[k-1, V] != a[k, V]:
        f = (a[k-1, V]-target)/(a[k-1, V]-a[k, V])
        pos_end, v_end = pos[k-1]+f*(pos[k]-pos[k-1]), target/3.6
    else:
        pos_end, v_end = pos[k], a[k, V]/3.6
    distance = pos_end-pos_on
    if distance < 20 or v_on-v_end < 15/3.6:
        return None
    if np.any(np.diff(a[j-1:k+1, T]) > .6) or (a.shape[1] >= 10 and np.max(a[j:k+1, 9]) > .6):
        return None
    start = j-1
    while (start > 0 and pos[start-1] >= corner['start_m'] and a[start-1, BRK] < .5
           and a[start, T]-a[start-1, T] <= .6 and a[start-1, V] >= a[start, V]):
        start -= 1
    return {'pre_drop': float(a[start, V]-a[j-1, V]),
            'lift': bool(np.any(a[start:j, THR] < 98)),
            'early_m': float(pos_end-pos[j-1]), 'late_m': float(max(0., pos_end-pos[j])),
            'entry_kmh': v_on*3.6, 'distance_m': float(distance),
            'decel': float((v_on**2-v_end**2)/(2*distance)), 'mean_v2': float((v_on**2+v_end**2)/2)}


def common_gates(projected, ranges, *, exit_zone=False, curve=None):
    """Freeze the field boundaries on first laps. Never fill a missing run."""
    from scipy.interpolate import PchipInterpolator
    from fia_energy_params import electrical_ceiling_kw, fuel_input_kw
    output = {name: [] for name in projected}

    def interval(a, p, lo, hi):
        on = (p >= lo) & (p <= hi) & (a[:, THR] >= (20 if exit_zone else 98)) & (a[:, BRK] < .5)
        dt = np.diff(a[:, T])
        idx = np.flatnonzero(on[1:] & on[:-1] & (dt > 0) & (dt <= .6))
        runs = []
        for run in np.split(idx, np.where(np.diff(idx) > 1)[0]+1):
            if len(run) < 3:
                continue
            i, j = run[0], run[-1]+1
            if not exit_zone and np.max(a[i:j+1, V]) < 250:
                continue
            runs.append((p[j]-p[i], p[i], p[j]))
        return max(runs, default=None)

    minimum = 50 if exit_zone else 100
    for number, (lo, hi) in enumerate(ranges, 1):
        bounds = [interval(*laps[0], lo, hi) for laps in projected.values()]
        good = [v for v in bounds if v and v[0] >= minimum]
        if len(good) < max(3, .7*len(projected)):
            continue
        x = float(np.percentile([v[1] for v in good], 90)+5)
        z = float(np.percentile([v[2] for v in good], 10)-5)
        if z-x < minimum:
            continue
        cars = {}
        for name, laps in projected.items():
            samples = []
            for a, p in laps:
                i, j = np.searchsorted(p, [x, z])
                i -= 1
                if i < 0 or j >= len(p) or j-i < 3:
                    continue
                u = a[i:j+1]
                t = u[:, T]
                if (np.any(np.diff(t) <= 0) or np.max(np.diff(t)) > .6 or
                        not np.all(u[:, THR] >= (20 if exit_zone else 98)) or not np.all(u[:, BRK] < .5)):
                    continue
                if u.shape[1] >= 10 and np.max(u[1:, 9]) > .6:
                    continue
                duration = _speed_trace_time(p, a, x, z)
                if not duration or not math.isfinite(duration):
                    continue
                # Only interpolate bracketed boundary speeds. Timing stays
                # on the distance integral and peaks use observed samples.
                ends = PchipInterpolator(t, u[:, V], extrapolate=False)(np.interp([x,z], p[i:j+1], t))
                v = np.r_[ends[0], u[1:-1,V], ends[1]]
                if not np.all(np.isfinite(v)):
                    continue
                if exit_zone and v[-1] <= v[0]:
                    continue
                d = np.r_[x,p[i+1:j],z]
                dv = np.diff(v)
                onset = np.flatnonzero((dv[:-1]<0) & (dv[1:]<0) & (dv[:-1]+dv[1:]<=-5))
                # Integrate the qualifying cap over the observed path. This
                # scenario ignores charge availability and cannot infer SOC.
                cap = energy = fuel = None
                if curve:
                    limits = np.array([electrical_ceiling_kw(speed, curve) for speed in v])
                    # The energy quadrature must use the same ds/v clock
                    # as traversal time, independent of display interpolation.
                    timing_speed = np.sqrt(np.interp(d, p, a[:, V]**2))
                    dt = 7.2*np.diff(d)/(timing_speed[1:]+timing_speed[:-1])
                    cap = float(min(limits))
                    energy = float(dt @ (limits[1:]+limits[:-1])/2000)
                    if u.shape[1] >= 10:
                        inputs = [fuel_input_kw(rpm) for rpm in u[1:-1, 8]]
                        if inputs and all(value is not None for value in inputs):
                            fuel = float(np.mean(inputs))
                # Count only contiguous sustained deceleration under full throttle.
                clock = np.interp(d, p[i:j+1], t)
                runs = np.flatnonzero(dv < 0)
                losses = []
                for run in np.split(runs, np.where(np.diff(runs) != 1)[0]+1):
                    if len(run) < 2:
                        continue
                    lo_i, hi_i = run[0], run[-1]+1
                    if v[lo_i]-v[hi_i] >= 5 and clock[hi_i]-clock[lo_i] >= .4:
                        losses.append((lo_i, hi_i))
                active = np.isin(u[:, DRS], [10,12,14]) if u.shape[1] > DRS else None
                state = None
                if not curve and active is not None and np.isfinite(u[:, DRS]).all():
                    state = int(active[0]) if np.all(active == active[0]) else -1
                samples.append(dict(acceleration=(v[-1]-v[0])/(3.6*duration),
                                    loss_seconds=sum(clock[b]-clock[a] for a,b in losses),
                                    sustained_drop=sum(v[a]-v[b] for a,b in losses),
                                    sustained_onset=d[losses[0][0]]-x if losses else None,
                                    aero_state=state,
                                    min_cap_kw=cap, cap_mj=energy, fuel_input_kw=fuel,
                                    seconds=duration, entry=v[0], peak=max(v), end=v[-1],
                                    drop=max(v)-v[-1], gain=v[-1]-v[0],
                                    onset=d[onset[0]]-x if len(onset) else None))
            if samples:
                cars[name] = {k: float(np.median([r[k] for r in samples]))
                              if all(r[k] is not None for r in samples) else None for k in samples[0]}
                cars[name]['laps'] = len(samples)
                cars[name]['repeat_drop_range'] = float(np.ptp([r['drop'] for r in samples])) if len(samples)>1 else None
                if len({r['aero_state'] for r in samples}) > 1:
                    cars[name]['aero_state'] = -1
        if len(cars) < 3:
            continue
        for name, row in cars.items():
            peers = [v['seconds'] for v in cars.values() if abs(row['entry']-v['entry']) <= 5]
            matched = [v for v in cars.values() if abs(row['entry']-v['entry']) <= 5
                       and row['aero_state'] != -1 and v['aero_state'] == row['aero_state']]
            row['accel_delta'] = row['acceleration']-float(np.median([v['acceleration'] for v in matched])) if len(matched)>=3 else None
            row['matched_time_delta'] = row['seconds']-float(np.median([v['seconds'] for v in matched])) if len(matched)>=3 else None
            output[name].append(dict(row, gate=number, start=x, metres=z-x, field=len(cars),
                                     matched=len(peers), delta=row['seconds']-float(np.median(peers))
                                     if len(peers)>=3 else None))
    return output


def braking_opportunity(a):
    """Observed kinetic energy decrease per tonne, without a regen efficiency assumption."""
    dt = np.diff(a[:, T])
    ok = (dt > 0) & (dt <= .6) & (a[:-1, BRK] >= .5) & (a[1:, BRK] >= .5)
    if a.shape[1] >= 10:
        ok &= a[1:, 9] <= .6
    if not ok.any():
        return None
    return float(np.maximum(0., -np.diff((a[:, V]/3.6)**2)[ok]).sum()/2000)


def full_throttle_fade(a, pos, accel, straights):
    """Cumulative downward speed steps, not a battery measurement."""
    dt = np.diff(a[:, T])
    on = (a[:, THR] >= 98) & (a[:, BRK] < .5)
    valid = (dt > 0) & (dt <= .6) & on[1:] & on[:-1]
    same = np.zeros_like(valid)
    for lo, hi in straights:
        within = (pos >= lo) & (pos <= hi)
        same |= within[1:] & within[:-1]
    mask = valid & same
    if a.shape[1] >= 10:
        mask &= a[1:, 9] <= .6
    if not mask.any():
        return None
    return float(np.maximum(0., -np.diff(a[:, V])[mask]).sum())


def braking_comparison(corner_rows, names):
    """Braking at equal speed, corner by corner.

    Deceleration grows with speed (downforce and drag ~v^2), so a car that
    brakes from a higher entry speed or to a higher apex speed would look like
    a better braker. Fit the field's decel = c0 + c2 v^2 over all events, take
    each event's ratio to that curve at its own speeds, centre each corner on
    its field median, and compare cars on the median over corners.
    """
    events = [e for r in corner_rows for laps in r['braking'].values() for e in laps]
    empty = {n: {'index': None, 'exclusion': 'Too few braked corners with a clean onset'} for n in names}
    if len(events) < 12:
        return empty
    X = np.column_stack([np.ones(len(events)), [e['mean_v2'] for e in events]])
    beta, _, _ = _robust_fit(X, np.array([e['decel'] for e in events], float), floor=.15)
    c0, c2 = float(beta[0]), float(beta[1])
    min_v2 = min(e['mean_v2'] for e in events)
    if c2 < 0 or c0 + c2*min_v2 <= 0:
        c0, c2 = float(np.median([e['decel'] for e in events])), 0.
    per_car = {n: [] for n in names}
    braked = 0
    for r in corner_rows:
        ratios = {n: float(np.median([e['decel']/max(.5, c0+c2*e['mean_v2']) for e in laps])) for n, laps in r['braking'].items()}
        if len(ratios) < 3:
            continue
        braked += 1
        centre = float(np.median(list(ratios.values())))
        for n, v in ratios.items():
            per_car[n].append(v/centre)
    out = {}
    for n in names:
        values = per_car[n]
        if len(values) < max(3, math.ceil(.6*braked)):
            out[n] = {'index': None, 'corners': len(values), 'expected': braked,
                      'exclusion': 'Too few braked corners with a clean onset'}
            continue
        # Distance needed scales with 1/deceleration.
        rel_distances = [1/v for v in values]
        index = float(np.median(rel_distances))
        mad = float(np.median([abs(x - index) for x in rel_distances]))
        out[n] = {'index': index, 'distance_vs_median_pct': 100*(index-1),
                  'spread_pct': round(100 * 1.4826 * mad, 3),
                  'corners': len(values), 'expected': braked, 'exclusion': None}
    return out


# --- corner timing on fixed field lines ----------------------------------
# Compare measured speed over a common path, not timestamps stretched by each
# lap's GPS/odometer registration. This is a common-distance estimate, NOT an
# actual racing-line traversal time or an isolated grip measurement.
LINE_MARGIN_M = 10.
LINE_REACH_M = 150.          # lines never move further than this from the field's own
EXIT_CREDIT_MAX_M = 500.     # exit speed pays off over at most this much of the next straight
FULL_THROTTLE = 98.
UNBRAKED_REACH_M = 200.      # an unbraked corner's lift starts within this of its apex
ONSET_GAP_M = 60.            # a gap this long without braking ends the braking run
EXIT_SPEED_LIMIT = .12       # entry/exit speed this far off the field is a lift or a glitch
CORNER_OUTLIER = .10         # 10% slower or faster than the field through one corner
CORNER_COMMON_SHARE = .6     # corners every car has must hold this share of a band's field time to be compared
BRAKING_SEARCH_M = 400.      # braking for a corner starts within this of its apex
ONSET_SPREAD_M = 80.         # real braking points sit within this of the field's median
FLAT_THROTTLE = 95.          # minimum throttle through a bend that still counts as flat out
MAX_PACKET_GAP_S = 1.5       # OpenF1 car data often skips 1-1.4 s; see _time_at
REGISTRATION_SHIFT_M = 5.   # disclosed sensitivity scenario, not a confidence interval


def _monotonic(a, p):
    keep = np.concatenate([[True], np.diff(p) > 0])
    return p[keep], a[keep]


def _own_onset(p, a, apex_m, lo_m, braked):
    """Where this lap began slowing for the corner at apex_m.

    Braked corners use the brake: 2026 cars also lift and coast mid-straight
    to harvest energy, and a throttle lift 600 m before the corner is not the
    corner. Unbraked corners use the lift, but only near the apex.
    """
    lo_m = lo_m if braked else max(lo_m, apex_m-UNBRAKED_REACH_M)
    idx = np.flatnonzero((p >= lo_m) & (p <= apex_m))
    if len(idx) < 2:
        return None
    off = (a[idx, BRK] >= .5) if braked else (a[idx, BRK] >= .5) | (a[idx, THR] < FULL_THROTTLE)
    hits = np.flatnonzero(off)
    if not len(hits):
        return None
    # The run of slowing that reaches nearest the apex; short gaps inside it
    # (a brake release mid-zone, a 4 Hz dropout) do not split it.
    at = p[idx[hits]]
    k = len(hits)-1
    while k > 0 and at[k]-at[k-1] <= ONSET_GAP_M:
        k -= 1
    first = hits[k]
    return float(p[idx[first-1]] if first > 0 else p[idx[first]])


def _own_full_throttle(p, a, apex_m, hi_m):
    idx = np.flatnonzero((p >= apex_m) & (p <= hi_m))
    on = (a[idx, THR] >= FULL_THROTTLE) & (a[idx, BRK] < .5)
    for j in range(len(idx)-1):
        if on[j] and on[j+1]:
            return float(p[idx[j]])
    return None


def _time_at(p, a, x):
    """Time at distance x, assuming constant acceleration between packets.

    Linear time-vs-distance interpolation errs by ~a*dt^2/(8v): 0.1 s inside
    a 1.2 s packet gap under 4 g braking. With speed linear in time the
    distance covered is quadratic in time; it is scaled to the measured
    distance between the packets and solved for the time.
    """
    i = int(np.clip(np.searchsorted(p, x, side='right')-1, 0, len(p)-2))
    dt, span = a[i+1, T]-a[i, T], p[i+1]-p[i]
    v0, v1 = a[i, V]/3.6, a[i+1, V]/3.6
    if dt <= 0 or span <= 0 or v0+v1 <= 0:
        return float(np.interp(x, p, a[:, T]))
    target = (x-p[i])/span*(v0+v1)/2*dt     # distance at model scale
    accel = (v1-v0)/dt
    if abs(accel) < 1e-6:
        tau = target/max(v0, 1e-6)
    else:
        tau = (-v0+math.sqrt(max(v0*v0+2*accel*target, 0.)))/accel
    return float(a[i, T]+min(max(tau, 0.), dt))


def _own_release(p, a, start_m, apex_m):
    idx = np.flatnonzero((p >= start_m) & (p <= apex_m) & (a[:, BRK] >= .5))
    return float(p[idx[-1]]) if len(idx) else None


def _speed_trace_time(p, a, lo, hi):
    """Integral ds/v on the shared track path, using native speed packets.

    Constant acceleration between packets makes v^2 linear in distance.
    Integrating each clipped interval as 2*ds/(v_left+v_right) is exact for
    that assumption. GPS chooses where a packet belongs, but its residual
    gradient must not multiply the inferred local time as timestamp timing did.
    This deliberately assumes equal path length; real racing-line differences
    below the public position feed's resolution are not claimed as measured.
    """
    if hi <= lo:
        return 0.
    points = np.r_[lo, p[(p > lo) & (p < hi)], hi]
    speeds = np.sqrt(np.maximum(np.interp(points, p, (a[:, V]/3.6)**2), 1.))
    return float(np.sum(2*np.diff(points)/(speeds[:-1]+speeds[1:])))


def _entry_saving(grid, v_ms, start, apex, v_in):
    """Time a car saves (negative: loses) only from its speed at the line.

    It is assumed to hold that speed until it meets the field's speed trace:
    a faster car joins the common braking curve almost at once, a car that
    arrives slow (an energy lift on the straight) stays slower until the
    field has braked down to its speed.
    """
    inside = (grid >= start) & (grid <= apex)
    s_, vf = grid[inside], v_ms[inside]
    if len(s_) < 2:
        return 0.
    if v_in >= vf[0]:
        meet = np.flatnonzero(vf < vf[0]-.5)
        stop = meet[0] if len(meet) else 0
    else:
        meet = np.flatnonzero(vf <= v_in)
        stop = meet[0] if len(meet) else len(vf)-1
    if stop < 1:
        return 0.
    seg = slice(0, stop+1)
    return float(np.trapezoid(1/np.maximum(vf[seg], 1.)-1/max(v_in, 1.), s_[seg]))


def corner_timing(projected, corners, track, field_speed):
    """Common-distance speed-trace estimates, split into three shared phases.

    Actual timestamp timing and the former entry/exit model remain diagnostics.
    Neither GPS path-length residuals nor hypothetical gains on the following
    straight enter the headline score. Power, setup, driver and entry context
    still affect observed speed; this method does not pretend to isolate grip.
    """
    grid = track['grid']
    lap_end = float(grid[-1])
    picked = [c for c in corners if c['grip_limited']]
    laps = {n: [_monotonic(a, p) for a, p in values] for n, values in projected.items()}
    lines = []
    for k, c in enumerate(picked):
        prev_apex = picked[k-1]['apex_m'] if k else 0.
        next_apex = picked[k+1]['apex_m'] if k+1 < len(picked) else lap_end
        # Not the field's top-speed point: 2026 cars peak mid-straight and then
        # clip, 600 m before the brakes at Shanghai T14. Search back from the apex.
        lo_m = max(prev_apex, c['apex_m']-BRAKING_SEARCH_M)
        hi_m = min(next_apex, c['end_m']+LINE_REACH_M)
        onsets, ends = [], [c['end_m']]
        for values in laps.values():
            for p, a in values:
                if (x := _own_onset(p, a, c['apex_m'], lo_m, c['braked'])) is not None:
                    onsets.append(x)
                if (x := _own_full_throttle(p, a, c['apex_m'], hi_m)) is not None:
                    ends.append(x)
        # The earliest braker sets the line, but a lone brake flag far ahead of
        # everyone (a noisy channel) does not.
        onsets = [x for x in onsets if x >= np.median(onsets)-ONSET_SPREAD_M] if onsets else []
        start = max(lo_m, (min(onsets) if onsets else max(c['start_m'], lo_m))-LINE_MARGIN_M)
        lines.append({'corners': [c], 'start_m': start, 'end_m': min(hi_m, max(ends)+LINE_MARGIN_M),
                      'onset_m': float(np.median(onsets)) if onsets else start})
    merged = []
    for seg in lines:
        if merged and seg['start_m'] < merged[-1]['end_m']:
            merged[-1]['corners'] += seg['corners']
            merged[-1]['end_m'] = max(merged[-1]['end_m'], seg['end_m'])
        else:
            merged.append(seg)
    merged = [m for m in merged if m['start_m'] > grid[0] and m['end_m'] < lap_end]
    v_ms = field_speed/3.6

    def mean_speed(lo, hi):
        inside = (grid >= lo) & (grid <= hi)
        return float(np.mean(v_ms[inside])) if inside.any() else float(np.interp(lo, grid, v_ms))

    rows = []
    for n, seg in enumerate(merged):
        first, last = seg['corners'][0], seg['corners'][-1]
        start, end = seg['start_m'], seg['end_m']
        apex_line = float(min(max(last['apex_m'], start), end))
        releases = [r for values in laps.values() for p, a in values[:1]
                    if first['braked'] and (r := _own_release(p, a, start, first['apex_m'])) is not None]
        release_line = float(min(max(np.median(releases), start), apex_line)) if releases else start
        nxt = merged[n+1]['start_m'] if n+1 < len(merged) else merged[0]['start_m']+lap_end
        straight = min(EXIT_CREDIT_MAX_M, max(0., nxt-end))
        cars = {}
        for name, values in laps.items():
            # Aggregate across valid fast laps (teammates in team mode, repeats in driver mode)
            # instead of stopping at the first covering lap.
            entries = []
            for p, a in values:
                # Lines fall between packets (~21 m apart at 300 km/h) and are
                # interpolated; a dropout longer than MAX_PACKET_GAP_S is not.
                # Only intervals intersecting this window matter. A gap 100 m
                # outside it must not disqualify an otherwise measured corner.
                ids = np.arange(max(0, np.searchsorted(p, start, side='right')-1),
                                min(len(p), np.searchsorted(p, end, side='left')+1))
                if len(ids) < 3 or p[ids[0]] > start or p[ids[-1]] < end or np.max(np.diff(a[ids, T])) > MAX_PACKET_GAP_S:
                    continue
                t = lambda x: _time_at(p, a, x)
                v = lambda x: float(np.interp(x, p, a[:, V]))/3.6
                phase_lines = (start, release_line, apex_line, end)
                trace = [_speed_trace_time(p, a, lo, hi) for lo, hi in zip(phase_lines, phase_lines[1:])]
                shifted = [_speed_trace_time(p, a, start+shift, end+shift)
                           for shift in (-REGISTRATION_SHIFT_M, REGISTRATION_SHIFT_M)
                           if p[0] <= start+shift and p[-1] >= end+shift]
                inside = (p >= start) & (p <= end)
                entries.append({'phases_raw': [t(release_line)-t(start), t(apex_line)-t(release_line), t(end)-t(apex_line)],
                                'phases_adj': trace,
                                'registration_sensitivity_s': max((abs(x-sum(trace)) for x in shifted), default=0.),
                                'max_packet_gap_s': float(np.max(np.diff(a[ids, T]))),
                                'v_in': v(start), 'v_out': v(end), 'v_min_kmh': float(a[inside, V].min()),
                                'min_throttle': float(a[inside, THR].min()), 'braked': bool((a[inside, BRK] >= .5).any()),
                                'lap_s': float(a[-1, T] - a[0, T])})
            if entries:
                fastest_s = min(e['lap_s'] for e in entries)
                valid_e = [e for e in entries if e['lap_s'] <= fastest_s * REPEAT_LAP_RATIO] or entries[:1]
                cars[name] = {'phases_raw': [float(np.median([e['phases_raw'][k] for e in valid_e])) for k in range(3)],
                              'phases_adj': [float(np.median([e['phases_adj'][k] for e in valid_e])) for k in range(3)],
                              'registration_sensitivity_s': float(np.median([e['registration_sensitivity_s'] for e in valid_e])),
                              'max_packet_gap_s': max(e['max_packet_gap_s'] for e in valid_e),
                              'v_in': float(np.median([e['v_in'] for e in valid_e])),
                              'v_out': float(np.median([e['v_out'] for e in valid_e])),
                              'v_min_kmh': float(np.median([e['v_min_kmh'] for e in valid_e])),
                              'min_throttle': float(np.median([e['min_throttle'] for e in valid_e])),
                              'braked': any(e['braked'] for e in valid_e),
                              'source_laps': len(valid_e)}
        if len(cars) < max(3, math.ceil(.5*len(laps))):
            continue
        v_in_f = float(np.median([c_['v_in'] for c_ in cars.values()]))
        v_out_f = float(np.median([c_['v_out'] for c_ in cars.values()]))
        v_exit = mean_speed(end, end+straight)
        # A lap that is wildly off the field here is a mistake or a position
        # glitch (Shanghai: +3.6 s in one corner; 55 km/h slower in yet faster
        # through), not car performance. Leave that car out of this corner.
        raw_f = float(np.median([sum(c_['phases_raw']) for c_ in cars.values()]))
        cars = {n_: c_ for n_, c_ in cars.items()
                if abs(c_['v_out']/v_out_f-1) <= EXIT_SPEED_LIMIT and abs(c_['v_in']/v_in_f-1) <= EXIT_SPEED_LIMIT
                and abs(sum(c_['phases_raw'])/raw_f-1) <= CORNER_OUTLIER}
        if len(cars) < max(3, math.ceil(.5*len(laps))):
            continue
        for c_ in cars.values():
            c_['entry_correction_s'] = _entry_saving(grid, v_ms, start, apex_line, c_['v_in'])
            c_['exit_credit_s'] = .5*(c_['v_out']-v_out_f)*straight/max(v_exit, 1.)**2
        field_phases = [float(np.median([c_['phases_adj'][i] for c_ in cars.values()])) for i in range(3)]
        field_raw = float(np.median([sum(c_['phases_raw']) for c_ in cars.values()]))
        flat_bend = all(c.get('flat_load') for c in seg['corners'])
        if flat_bend:
            # A high-load bend the field takes flat out limits only the cars
            # that have to lift. Among cars that stay flat, time differences
            # are power and energy deployment (Baku T19: 300->305 km/h at
            # full throttle), so they score zero: taking it flat is the best
            # possible. A car that lifts loses its time against them, never
            # gains. If nobody lifts, the bend says nothing about cornering.
            flat = [c_ for c_ in cars.values() if c_['min_throttle'] >= FLAT_THROTTLE and not c_['braked']]
            if not flat or len(flat) == len(cars):
                continue
            ref = [float(np.median([c_['phases_adj'][i] for c_ in flat])) for i in range(3)]
            for c_ in cars.values():
                lifted = c_ not in flat
                c_['lifted'] = lifted
                c_['phases_adj'] = [ref[0], ref[1]+(max(0., sum(c_['phases_adj'])-sum(ref)) if lifted else 0.), ref[2]]
            field_phases = [float(np.median([c_['phases_adj'][i] for c_ in cars.values()])) for i in range(3)]
        apex_kmh = min(c['field_apex_kmh'] for c in seg['corners'])
        labels = [c['turn'] or f"{c['apex_m']:.0f} m" for c in seg['corners']]
        band = next(b for b, lo, hi in CORNER_BANDS if lo < apex_kmh <= hi) if apex_kmh <= CORNER_BANDS[-1][2] else 'high'
        rows.append({'corner': labels[0] if len(labels) == 1 else f"{labels[0]}–{labels[-1]}",
                     'turns': labels, 'band': band, 'field_apex_kmh': apex_kmh,
                     'start_m': start, 'end_m': end, 'release_m': release_line, 'apex_m': apex_line,
                     'metres': end-start, 'field_time_s': sum(field_phases), 'field_raw_time_s': field_raw,
                     'field_entry_kmh': v_in_f*3.6, 'field_exit_kmh': v_out_f*3.6, 'exit_straight_m': straight,
                     'braked': bool(first['braked']), 'flat_load': any(bool(c.get('flat_load')) for c in seg['corners']),
                     'flat_bend': flat_bend,
                     'timing_method': 'common-distance-speed-integral',
                     'registration_shift_m': REGISTRATION_SHIFT_M,
                     'cars': {name: {'time_s': sum(c_['phases_adj']),
                                     'delta_s': sum(c_['phases_adj'])-sum(field_phases),
                                     'raw_delta_s': sum(c_['phases_raw'])-field_raw,
                                     'raw_time_s': sum(c_['phases_raw']),
                                     'registration_sensitivity_s': c_['registration_sensitivity_s'],
                                     'max_packet_gap_s': c_['max_packet_gap_s'],
                                     'source_laps': c_.get('source_laps', 1),
                                     'phases_s': {k: c_['phases_adj'][i]-field_phases[i] for i, k in enumerate(('braking', 'mid', 'exit'))},
                                     'entry_correction_s': c_['entry_correction_s'], 'exit_credit_s': c_['exit_credit_s'],
                                     'entry_kmh': c_['v_in']*3.6, 'exit_kmh': c_['v_out']*3.6, 'min_kmh': c_['v_min_kmh'],
                                     'min_throttle': c_['min_throttle'], 'lifted': c_.get('lifted')}
                              for name, c_ in cars.items()}})
    return rows, band_totals(rows, laps)


def band_totals(rows, names):
    """Each car's time in each corner band (low, medium, high speed), over the corners it is compared on.

    As with the straights (straight_totals): every car is compared over the band's corners that all measured cars share,
    as long as those keep CORNER_COMMON_SHARE of the band's field time; only below that does a car missing a corner (a
    telemetry gap, a lift) lose the band at that GP. Before, one missing corner dropped the car from the whole band.
    """
    bands = {name: {} for name in names}
    for band, _, _ in CORNER_BANDS:
        in_band = [r for r in rows if r['band'] == band]
        if not in_band:
            for name in names:
                bands[name][band] = None
            continue
        measured = [name for name in names if any(name in r['cars'] for r in in_band)]
        common = [r for r in in_band if all(name in r['cars'] for name in measured)]
        total = sum(r['field_time_s'] for r in in_band)
        use = common if common and total and sum(r['field_time_s'] for r in common)/total >= CORNER_COMMON_SHARE else in_band
        for r in in_band:
            r['compared'] = r in use
        for name in names:
            mine = [r for r in use if name in r['cars']]
            if len(mine) != len(use):
                bands[name][band] = {'index': None, 'corners': len(mine), 'expected': len(use),
                                     'exclusion': 'Incomplete shared corner coverage; measured corners remain in the evidence'}
                continue
            delta = sum(r['cars'][name]['delta_s'] for r in mine)
            field = sum(r['field_time_s'] for r in mine)
            bands[name][band] = {'index': field/(field+delta), 'corners': len(mine), 'expected': len(in_band),
                                 'time_vs_median_s': delta, 'pct_vs_median': delta/field*100,
                                 'registration_sensitivity_s': sum(r['cars'][name]['registration_sensitivity_s'] for r in mine),
                                 'provisional': any(r['cars'][name]['max_packet_gap_s'] > .6 for r in mine),
                                 'phases_s': {k: sum(r['cars'][name]['phases_s'][k] for r in mine) for k in ('braking', 'mid', 'exit')},
                                 'exclusion': None, **({'common_corners': True} if len(use) < len(in_band) else {})}
    return bands


STRAIGHT_MIN_M = 100.        # session analysis offers straights of at least this length
STRAIGHT_COMMON_SHARE = .6   # straights every car has must hold this share of the straight distance to be compared
STRAIGHT_FLAT_SHARE = .9     # a link is a straight when the field is flat out over this share of it
LAP_EDGE_M = 50.             # a lap's first/last packet this close to the timing line still covers it


def track_straight_timing(projected, rows, track, field_throttle):
    """Time on the track's own straights: the stretches between consecutive timed corners.

    These are the straights session analysis offers ("Straight T14-T1"), each
    measured over the same distance for every car with the speed-trace
    integral, not a simulated common straight. Because it is the real
    straight, a car's time includes the speed it carries out of the previous
    corner. The main straight wraps over the timing line. A link the field is
    not flat out through (a corner skipped for coverage) is not a straight.
    """
    grid = track['grid']
    lap_end = float(grid[-1])
    ordered = sorted(rows, key=lambda r: r['start_m'])
    laps = {n: [_monotonic(a, p) for a, p in values] for n, values in projected.items()}

    def flat(lo, hi):
        inside = (grid >= lo) & (grid <= hi)
        return bool(inside.any()) and float(np.mean(field_throttle[inside] >= FULL_THROTTLE)) >= STRAIGHT_FLAT_SHARE

    def measured(p, a, lo, hi):
        # At the timing line a lap's first or last packet can fall a few metres
        # inside the lap. The field is flat out there, so cover that edge at the
        # packet's own speed instead of losing the whole main straight.
        edge = 0.
        if lo < p[0] <= lo+LAP_EDGE_M and np.isclose(lo, grid[0]):
            edge += (p[0]-lo)/max(a[0, V]/3.6, 1.)
            lo = float(p[0])
        if hi-LAP_EDGE_M <= p[-1] < hi and np.isclose(hi, lap_end):
            edge += (hi-p[-1])/max(a[-1, V]/3.6, 1.)
            hi = float(p[-1])
        ids = np.arange(max(0, np.searchsorted(p, lo, side='right')-1), min(len(p), np.searchsorted(p, hi, side='left')+1))
        if len(ids) < 2 or p[ids[0]] > lo or p[ids[-1]] < hi:
            return None
        gap = float(np.max(np.diff(a[ids, T])))
        return None if gap > MAX_PACKET_GAP_S else (_speed_trace_time(p, a, lo, hi)+edge, gap)

    straights = []
    for k, row in enumerate(ordered):
        following = ordered[(k+1) % len(ordered)]
        if k+1 < len(ordered):
            pieces = [(row['end_m'], following['start_m'])]
        else:  # the main straight crosses the timing line
            pieces = [(row['end_m'], lap_end), (float(grid[0]), following['start_m'])]
        pieces = [(lo, hi) for lo, hi in pieces if hi > lo]
        metres = sum(hi-lo for lo, hi in pieces)
        if metres < STRAIGHT_MIN_M or not all(flat(lo, hi) for lo, hi in pieces):
            continue
        cars = {}
        for name, values in laps.items():
            for p, a in values:  # fastest lap first: the first lap covering the straight
                parts = [measured(p, a, lo, hi) for lo, hi in pieces]
                if all(parts):
                    cars[name] = {'time_s': sum(t for t, _ in parts), 'max_packet_gap_s': max(g for _, g in parts),
                                  'entry_kmh': float(np.interp(pieces[0][0], p, a[:, V])),
                                  'exit_kmh': float(np.interp(pieces[-1][1], p, a[:, V]))}
                    break
        if len(cars) < max(3, math.ceil(.5*len(laps))):
            continue
        field = float(np.median([c['time_s'] for c in cars.values()]))
        cars = {n: c for n, c in cars.items() if abs(c['time_s']/field-1) <= CORNER_OUTLIER}
        if len(cars) < max(3, math.ceil(.5*len(laps))):
            continue
        field = float(np.median([c['time_s'] for c in cars.values()]))
        straights.append({'straight': f"{row['turns'][-1]}–{following['turns'][0]}", 'pieces': pieces, 'metres': metres,
                          'field_time_s': field,
                          'cars': {n: {**c, 'delta_s': c['time_s']-field} for n, c in cars.items()}})
    return straights, straight_totals(straights, laps)


def straight_totals(straights, names):
    """Each car's straight-line total over the straights it is compared on (see the comment below)."""
    # Every car is compared over the same straights. When a car's lap misses a straight (a telemetry gap, a tow), the
    # comparison uses the straights every measured car has, as long as they still hold STRAIGHT_COMMON_SHARE of the
    # straight distance; only below that does a car missing a straight lose the GP. Before, one missing straight dropped
    # the car from the whole GP, so a team could be absent at a circuit for a gap on one short straight.
    measured_names = [name for name in names if any(name in s['cars'] for s in straights)]
    common = [s for s in straights if all(name in s['cars'] for name in measured_names)]
    total_m = sum(s['metres'] for s in straights)
    use = common if common and total_m and sum(s['metres'] for s in common)/total_m >= STRAIGHT_COMMON_SHARE else straights
    for s in straights:
        s['compared'] = s in use
    totals = {}
    for name in names:
        mine = [s for s in use if name in s['cars']]
        if not straights:
            totals[name] = {'index': None, 'exclusion': 'No designated straight could be measured'}
        elif len(mine) != len(use):
            totals[name] = {'index': None, 'straights': len(mine), 'expected': len(use),
                            'exclusion': 'Incomplete straight coverage; measured straights remain in the evidence'}
        else:
            delta = sum(s['cars'][name]['delta_s'] for s in mine)
            field = sum(s['field_time_s'] for s in mine)
            totals[name] = {'index': field/(field+delta), 'straights': len(mine), 'expected': len(straights),
                            'time_vs_median_s': delta, 'pct_vs_median': delta/field*100,
                            'provisional': any(s['cars'][name]['max_packet_gap_s'] > .6 for s in mine), 'exclusion': None,
                            **({'common_straights': True} if len(use) < len(straights) else {})}
    return totals


def _reference_lap(laps, timing):
    """Official timing decides the reference, never packet endpoint coverage.

    Completion times must share the session clock. Missing chronology is
    disclosed; a stable identity is only a reproducibility fallback, not a
    claim about which driver achieved an equal official time first.
    """
    candidates=[(name,a,timing.get(id(a),{})) for name,values in laps.items() for a in values]
    def finite(value):
        return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)
    timed=[row for row in candidates if finite(row[2].get('official_time_s')) and row[2]['official_time_s']>0]
    if timed:
        fastest=min(row[2]['official_time_s'] for row in timed)
        tied=[row for row in timed if row[2]['official_time_s']==fastest]
        basis='official-lap-time'
    else:
        fastest=min(a[-1,T]-a[0,T] for _,a,_ in candidates)
        tied=[row for row in candidates if row[1][-1,T]-row[1][0,T]==fastest]
        basis='packet-span-fallback-no-official-timing'
    chronological=len(tied)>1 and all(finite(row[2].get('completed_at_s')) for row in tied)
    if chronological:
        first=min(row[2]['completed_at_s'] for row in tied)
        tied=[row for row in tied if row[2]['completed_at_s']==first]
    def identity(row):
        name,a,info=row
        return (str(name),str(info.get('driver','')),str(info.get('lap','')),hashlib.sha256(a.tobytes()).hexdigest())
    name,a,info=min(tied,key=identity)
    return a,{'car':name,'driver':info.get('driver'),'lap':info.get('lap'),
              'official_time_s':info.get('official_time_s') if timed else None,
              'basis':basis,'tie_break':'earliest-completion' if chronological else
                  'stable-identity-chronology-unavailable' if len(tied)>1 else 'not-needed'}


def _valid_duration(value):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


def speed_domain_metrics(cars, corners=(), *, lap_info=None, year=None, event=None):
    """cars: {name: [lap_array, ...]} using prepare()['a'] columns.

    Every lap is registered to one centreline by GPS and the circuit is split
    once, from the field, into corners (with braking, apex and exit phases)
    and straights. Each category is then measured only in its own phase.
    """
    laps, timing = {}, {}
    for name, items in cars.items():
        valid = []
        for index,item in enumerate(items):
            try:
                clean=_lap(item)
                valid.append(clean)
                info=(lap_info or {}).get(name,[])
                if index<len(info):timing[id(clean)]=info[index]
            except ValueError:
                continue
        if valid:
            laps[name] = valid
    excluded = {name: 'No usable native telemetry' for name in cars if name not in laps}
    lengths = [a[-1, D]-a[0, D] for values in laps.values() for a in values]
    if len(lengths) >= 3:
        circuit = float(np.median(lengths))
        laps = {name: kept for name, values in laps.items()
                if (kept := [a for a in values if abs((a[-1, D]-a[0, D])/circuit-1) <= MAX_DISTANCE_ERROR])}
        excluded.update({name: 'Lap distance differs from the field by more than 3%: its speed or time samples are not comparable'
                         for name in cars if name not in laps and name not in excluded})
    durations = [a[-1, T]-a[0, T] for values in laps.values() for a in values]
    if durations:
        fastest = min(durations)
        # A flying lap: inside 107% of the session's fastest (the sporting
        # rule; 2026 spreads exceed 4%) and within 3% of the car's own best.
        laps = {name: kept for name, values in laps.items()
                if (kept := [a for a in values if a[-1, T]-a[0, T] <= min(fastest*SESSION_LAP_RATIO,
                             min(b[-1, T]-b[0, T] for b in values)*MAX_LAP_RATIO) and a[:, V].min() >= 30])}
        excluded.update({name: 'Lap outside 107% of the fastest, or not a flying lap' for name in cars
                         if name not in laps and name not in excluded})
    if len(laps) < 3:
        return {'method': METHOD, 'cars': {}, 'error': 'Fewer than three cars have usable telemetry'}
    reference_lap, reference = _reference_lap(laps,timing)
    track = track_reference(reference_lap)
    if track is None:
        return {'method': METHOD, 'cars': {}, 'error': 'Reference lap has too little position data'}
    projected = {name: [(a, p) for a in values if (p := project_lap(a, track)) is not None] for name, values in laps.items()}
    excluded.update({name: 'Lap does not register to the circuit by GPS' for name, values in projected.items() if not values})
    projected = {name: values for name, values in projected.items() if values}
    if len(projected) < 3:
        return {'method': METHOD, 'cars': {}, 'error': 'Fewer than three cars register to the circuit by GPS'}
    markers = []
    for c in corners or ():
        if c.get('x') is None or c.get('y') is None:
            continue
        x, y = c['x'], c['y']
        if c.get('normalized'):
            x = float(np.min(track['x'])+x*np.ptp(track['x']))
            y = float(np.min(track['y'])+y*np.ptp(track['y']))
            error = np.min(np.hypot(track['x']-x, track['y']-y))*track['scale']
            if error > 150:
                continue
        markers.append((str(c['number'])+str(c.get('letter') or ''), x, y))
    segments = field_segments([lp for values in projected.values() for lp in values], track, markers)
    results = {name: {} for name in projected}
    reference_ranges = {}

    # --- straight line and traction: equal-speed acceleration ---------------
    states = ('drs_closed', 'drs_open', 'aero_unknown')
    ranges = (('traction', TRACTION_RANGE), ('straight_mid', STRAIGHT_MID_RANGE), ('straight_top', STRAIGHT_TOP_RANGE))
    accel_fits = {(key, state): {} for key, _ in ranges for state in states}
    nodes, fades = {}, {}
    for name, values in projected.items():
        sig = [lap_signals(a, track, p) for a, p in values]
        if year and int(year) >= 2026:
            for data in sig:
                data['aero_unknown'] = np.ones_like(data['drs_closed'])
                data['drs_closed'] = data['drs_open'] = np.zeros_like(data['drs_closed'])
        cat = lambda key: np.concatenate([s_[key] for s_ in sig])
        pos = np.concatenate([p for _, p in values])
        speed, accel = cat('speed_kmh'), cat('accel')
        on_straight = cat('full_throttle') & np.isfinite(accel) & in_ranges(pos, segments['straights'])
        exiting = cat('exiting') & np.isfinite(accel) & (accel > 0) & in_ranges(pos, segments['exits'])
        for key, (lo, hi) in ranges:
            for state in states:
                chosen = (exiting if key == 'traction' else on_straight) & cat(state)
                nodes[key], accel_fits[(key, state)][name] = acceleration_curve(speed[chosen], accel[chosen], lo, hi,
                                                                                 edge_constant=key == 'traction')
        observed = [full_throttle_fade(a, p, sig_i['accel'], segments['straights'])
                    for (a, p), sig_i in zip(values, sig)]
        supported = [v for v in observed if v is not None]
        if supported:
            fades[name] = float(np.median(supported))
        results[name]['energy'] = {'fade_kmh': None, 'fade_vs_median_kmh': None,
                                   'laps': len(supported), 'exclusion': 'No paired full-throttle samples'}
        brake = [braking_opportunity(a) for a, _ in values]
        results[name]['energy'].update(
            braking_mj_per_tonne=float(np.median(brake)) if brake and None not in brake else None,
            fade_range_kmh=float(np.ptp(supported)) if len(supported)>1 else None)
        results[name]['counts'] = {'straight_samples': int(on_straight.sum()), 'exit_samples': int(exiting.sum())}
        results[name]['lap_evidence'] = {
            'laps': len(values),
            'drivers': sorted({timing[id(a)]['driver'] for a, _ in values
                               if timing.get(id(a), {}).get('driver')}),
        }
    for key, _ in ranges:
        per_state, totals = {}, {}
        for state in states:
            lo_kmh, hi_kmh = dict(ranges)[key]
            index, info = acceleration_index(accel_fits[(key, state)], nodes[key], lo_kmh,
                                             v_end=hi_kmh if key != 'straight_top' else None,
                                             distance_m=TOP_END_DISTANCE_M if key == 'straight_top' else None)
            if info:
                per_state[state], totals[state] = index, info
        reference_ranges[key] = totals or None
        for name in projected:
            parts = [(per_state[st][name], totals[st]['reference_time_s']) for st in per_state
                     if per_state[st].get(name, {}).get('index') is not None]
            if not parts:
                seen = [per_state[st][name] for st in per_state if name in per_state[st]]
                results[name][key] = seen[0] if seen else None
                continue
            weight = sum(w for _, w in parts)
            results[name][key] = {'index': sum(p['index']*w for p, w in parts)/weight,
                                  'gap_to_median_s': sum(p['gap_to_median_s'] for p, _ in parts),
                                  'coverage': sum(p['coverage']*w for p, w in parts)/weight,
                                  'reference_time_s': weight,
                                  'aero_states': [st for st in per_state if per_state[st].get(name, {}).get('index') is not None],
                                  'exclusion': None}
    for name in projected:
        keys = [k for k in ('straight_mid', 'straight_top') if results[name].get(k) and results[name][k].get('index') is not None]
        results[name]['straight'] = ({'index': sum(results[name][k]['index']*results[name][k]['reference_time_s'] for k in keys)
                                      / sum(results[name][k]['reference_time_s'] for k in keys), 'parts': keys,
                                      'gap_to_median_s': sum(results[name][k]['gap_to_median_s'] for k in keys), 'exclusion': None}
                                     if keys else {'index': None, 'exclusion': 'No supported full-throttle straight-line range'})
        results[name]['top_speed'] = float(max(a[:, V].max() for a, _ in projected[name]))
    centre = float(np.median(list(fades.values()))) if fades else None
    for name, fade in fades.items():
        results[name]['energy'].update(fade_kmh=fade, fade_vs_median_kmh=fade-centre, exclusion=None)

    # --- corners and braking, corner by corner ------------------------------
    corner_rows = []
    minima_by_lap = {id(a): speed_minima(a) for values in projected.values() for a, _ in values}
    for corner in segments['corners']:
        # A low-load bend the field takes flat out is limited by power and
        # energy deployment, not grip: its "apex" speed is straight-line speed
        # (Baku T18-T20 sit on the main straight). Only grip- or load-limited
        # corners rank cornering, so the high band can be empty at a circuit.
        if not corner['grip_limited']:
            continue
        speeds, dwells, braking, apex_methods = {}, [], {}, {}
        for name, values in projected.items():
            apexes, brakes = [], []
            for a, p in values:
                apex = car_apex(a, p, corner, minima_by_lap[id(a)])
                if apex:
                    apexes.append(apex)
                    if corner['braked'] and (b := braking_into(a, p, corner, apex)):
                        brakes.append(b)
            if apexes:
                speeds[name] = float(np.median([x['kmh'] for x in apexes]))
                dwells.append(float(np.median([x['dwell'] for x in apexes])))
                apex_methods[name] = sorted({x['method'] for x in apexes})
            if brakes:
                braking[name] = brakes
        if len(speeds) < max(3, math.ceil(.5*len(projected))):
            continue
        field = float(np.median(list(speeds.values())))
        corner_rows.append({**corner, 'corner': corner['turn'] or f"{corner['apex_m']:.0f} m", 'field_apex_kmh': field,
                            'band': next(b for b, lo, hi in CORNER_BANDS if lo < field <= hi) if field <= CORNER_BANDS[-1][2] else 'high',
                            'dwell_s': float(np.median(dwells)), 'speeds': speeds, 'braking': braking,
                            'apex_methods': apex_methods})
    braking_by_car = braking_comparison(corner_rows, list(projected))
    from fia_energy_params import get_fia_energy_envelope
    envelope = get_fia_energy_envelope(year, event, 'Q') or {}
    gates = common_gates(projected, segments['straights'], curve=envelope.get('qualifying_curve'))
    exits = common_gates(projected, segments['exits'], exit_zone=True)
    for name in projected:
        results[name]['gates'] = gates[name]
        results[name]['exit_gates'] = exits[name]
        results[name]['brake_windows'] = [
            dict(turn=row['corner'], **{k: float(np.median([b[k] for b in records]))
                 for k in ('early_m','late_m','pre_drop','decel')}, lifts=sum(b['lift'] for b in records), laps=len(records))
            for row in corner_rows if (records := row['braking'].get(name))]
    timed, bands = corner_timing(projected, segments['corners'], track, segments['field_speed'])
    track_straights, straight_totals = track_straight_timing(projected, timed, track, segments['field_throttle'])
    # Each car's fastest-lap time and the field's, so a band or straight gap can
    # also be read as a share of the lap (comparable with the qualifying gap).
    # Use a single timing basis across all entrants for the lap-share denominator.
    use_official = all(_valid_duration(timing.get(id(a), {}).get('official_time_s'))
                       for values in projected.values() for a, _ in values)
    lap_times = {name: min(float(timing[id(a)]['official_time_s']) if use_official
                           else float(a[-1, T]-a[0, T]) for a, _ in values)
                 for name, values in projected.items()}
    field_lap = float(np.median(list(lap_times.values())))
    for name in projected:
        results[name]['braking'] = braking_by_car[name]
        results[name]['cornering'] = bands[name]
        results[name]['track_straights'] = straight_totals[name]
        results[name]['lap_time_basis'] = 'official' if use_official else 'packet-span'
        results[name]['lap_time_s'] = lap_times[name]
        results[name]['field_lap_time_s'] = field_lap
        results[name]['corners'] = [{'corner': r['corner'], 'band': r['band'], **r['cars'][name]} for r in timed if name in r['cars']]
    _attach_gaps(results)
    return {'method': METHOD, 'cars': results, 'reliability': RELIABILITY, 'excluded': excluded, 'reference': reference,
            'corner_count': len(timed), 'reference_ranges': reference_ranges,
            'segments': {'corners': [{k: v for k, v in r.items() if k != 'cars'} for r in timed],
                         'timed_corners': timed, 'straights': segments['straights'], 'track_straights': track_straights},
            'interpretation': {
                'cornering': 'Time over the same fixed stretch of each grip-limited corner, corrected for entry and exit speed, against the median car.',
                'straight': 'Full-throttle acceleration on the audited straights, simulated over the same straight for every car.',
                'track_straights': "Time on the track's own straights between timed corners, the same distance for every car, against the median car; includes exit speed from the previous corner.",
                'straight_mid': '160-250 km/h part of the straight-line comparison.',
                'straight_top': '250 km/h and above; shaped by energy deployment on 2026 cars.',
                'traction': 'Acceleration in the exit phase of grip-limited corners, 70-170 km/h.',
                'braking': 'Average deceleration from brake onset to the car\'s own apex, per braked corner, against the field.',
                'energy': 'Cumulative speed decreases at full throttle. Cause unknown.'}}


def _attach_gaps(results):
    """Gaps to the best car: % for index categories, seconds for corner bands."""
    for key in ('traction', 'straight', 'straight_mid', 'straight_top', 'braking'):
        values = {n: r[key]['index'] for n, r in results.items() if isinstance(r.get(key), dict) and r[key].get('index') is not None}
        if values:
            best = min(values.values())
            for n, v in values.items():
                results[n][key]['gap_pct'] = (v/best-1)*100
    for band, _, _ in CORNER_BANDS:
        times = {n: r['cornering'][band]['time_vs_median_s'] for n, r in results.items()
                 if r.get('cornering', {}).get(band) and r['cornering'][band].get('index') is not None}
        if times:
            fastest = min(times.values())
            for n, v in times.items():
                results[n]['cornering'][band]['gap_s'] = v-fastest
    fades = {n: r['energy']['fade_kmh'] for n, r in results.items() if r.get('energy', {}).get('fade_kmh') is not None}
    if fades:
        least = min(fades.values())
        for n, v in fades.items():
            results[n]['energy']['gap_kmh'] = v-least
