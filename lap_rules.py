"""Which laps count: the lap rules and pace windows every calculation module uses.

One place, so changing a rule changes every result built on it, and the browser's
lap-rules.js can be checked against it (same dry compounds, same meanings).
Records are performance.py's lap rows: time, accurate, pit, deleted, track,
compound and rain (True, False or None when no weather reading is near).
"""

# Slick compounds by the names FastF1 and OpenF1 report (2018-19 names included).
DRY_COMPOUNDS = {'SOFT', 'MEDIUM', 'HARD', 'HYPERSOFT', 'ULTRASOFT',
                 'SUPERSOFT', 'SUPERHARD'}

# Pace windows. Each answers a different question, so they differ on purpose.
# Qualifying telemetry candidates: laps within 1% of the team's best lap.
TELEMETRY_CANDIDATE_RATIO = 1.01
# Speed-domain laps: within 3% of the car's own best...
CAR_LAP_RATIO = 1.03
# ...and inside the sporting 107% of the session's fastest.
SESSION_LAP_RATIO = 1.07
# Speed-domain corner timing: repeat laps within 1.5% of the entrant's quickest are pooled (median).
REPEAT_LAP_RATIO = 1.015
# OpenF1 qualifying: a final lap slower than 104% of the driver's quickest is
# taken to be the drive back to the pits.
OPENF1_IN_LAP_RATIO = 1.04


def clean(lap):
    """A lap that stands under green, on slicks, in known dry weather, with
    accurate timing and no pit stop. Unknown rain (None) is not dry."""
    return (lap['time'] is not None and lap['time'] > 0 and lap['accurate']
            and not lap['pit'] and not lap['deleted'] and lap['track'] == '1'
            and lap['compound'] in DRY_COMPOUNDS
            and lap.get('rain') is False)
