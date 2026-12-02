// Which laps count. Every view that filters laps uses these named rules, so a change here changes them all at once
// and two charts cannot disagree about the same lap. The Python side is lap_rules.py (records from performance.py).
//
// Loaded as a classic script before the session views, and imported for its side effect by ES modules
// (car-performance.js, race-cornering.js, corner-geometry.js, qualifying-telemetry.js). Both read
// globalThis.ApexLapRules. No page state, no DOM.
(() => {
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const status = lap => String(lap?.track_status || '');
  // Slick compounds, by the names FastF1 and OpenF1 report (2018-19 names included). Same set as lap_rules.DRY_COMPOUNDS.
  const DRY_COMPOUNDS = Object.freeze(['SOFT', 'MEDIUM', 'HARD', 'HYPERSOFT', 'ULTRASOFT', 'SUPERSOFT', 'SUPERHARD']);
  const rules = {
    DRY_COMPOUNDS,
    dry: compound => DRY_COMPOUNDS.includes(String(compound || '').toUpperCase()),

    // Session laps (/api/session: in_lap, out_lap, deleted, track_status, accurate, conditions).
    hasTime: lap => finite(lap?.time) && lap.time > 0,
    pit: lap => Boolean(lap?.in_lap || lap?.out_lap),
    /** Line to line without a pit stop, whether or not the time stands. */
    completed: lap => rules.hasTime(lap) && !rules.pit(lap),
    /** A completed lap whose time stands (not deleted): the lap a driver's best and every lap chart use. */
    timed: lap => rules.completed(lap) && !lap.deleted,
    /** Any flag, yellow included (track status 2-7): not a push lap. */
    flagged: lap => /[2-7]/.test(status(lap)),
    /** Safety car, virtual safety car or red flag: the whole field was slowed (status 4-7, or the neutralised field). */
    neutralised: lap => /[4567]/.test(status(lap)) || /^(SC|VSC|RED)$/.test(lap?.neutralised || ''),
    green: lap => status(lap) === '1',
    rain: lap => Boolean(lap?.conditions?.rainfall),
    /** Exact lap boundaries on the session clock, needed to cut its telemetry. */
    bounded: lap => finite(lap?.lap_start_seconds) && finite(lap?.lap_end_seconds),
    /**
     * A lap fit to compare cars on: timed, timing marked accurate, slicks, no rain, exact boundaries. Race cornering adds
     * a green flag, lap 1 excluded and a known tyre age; qualifying representatives add the phase (yellows stay in, as
     * they always have: a qualifying lap under a local yellow is still the lap that set the time).
     */
    comparable: lap => rules.timed(lap) && lap.accurate !== false && rules.dry(lap.compound) && !rules.rain(lap) && rules.bounded(lap),

    /** Fastest timed lap of these laps (optionally of one qualifying part, 'Q1'-'Q3'), or null. */
    bestTimed: (laps, phase = null) => {
      const times = (laps || []).filter(l => rules.timed(l) && (!phase || l.phase === phase)).map(l => l.time);
      return times.length ? Math.min(...times) : null;
    },
    /** A qualifying-style session's classification with each driver's best timed lap overall and per part. */
    partBests: session => (session?.drivers || []).map(d => ({code: d.code, position: d.position, best: rules.bestTimed(d.laps),
      q1: rules.bestTimed(d.laps, 'Q1'), q2: rules.bestTimed(d.laps, 'Q2'), q3: rules.bestTimed(d.laps, 'Q3')}))
      .filter(row => row.position).sort((a, b) => a.position - b.position),

    // performance.py records (pit, deleted, accurate, rain: true / false / null).
    /** A record usable as qualifying telemetry: exact window, slicks, known dry, accurate, not deleted, no pit. */
    telemetryRecord: lap => [lap?.time, lap?.start, lap?.end].every(finite) && lap.rain === false && rules.dry(lap.compound)
      && lap.accurate !== false && !lap.deleted && !lap.pit,
  };
  globalThis.ApexLapRules = Object.freeze(rules);
})();
