import './lap-rules.js';

// Braking is an exact-fastest-lap comparison, not a repeat-lap estimate.
// Keep this input identical for browser requests and verified cache capture.
export function fastestTeamTelemetrySelections(teams) {
  return (teams||[]).flatMap(team=>{
    const lap=team.lap;
    if(!lap||!Number.isFinite(lap.time)||!Number.isFinite(lap.start)||!Number.isFinite(lap.end))return [];
    return [{team:team.team,team_name:team.team,driver_number:lap.number,driver:lap.driver,lap:lap.lap,
      start:lap.start,end:lap.end,time:lap.time,sectors:lap.sectors,compound:lap.compound,phase:lap.phase,
      speed_st:lap.speed_st,speed_fl:lap.speed_fl,
      qualifying_best_time:lap.time,qualifying_best_driver:lap.driver,qualifying_best_lap:lap.lap}];
  });
}

// Keep physical laps distinct in the request and group them by the displayed
// entrant in the backend. The speed-batch estimator accepts up to two laps
// per entrant. Teams use one lap from each driver when both are available.
export function repeatQualifyingTelemetrySelections(teams, subject) {
  const windows = [];
  const expected = new Set();
  let repeats = 0;
  for (const team of teams || []) {
    if (subject === 'team' && Number.isFinite(team.lap?.time)) expected.add(team.team);
    if (subject === 'driver') {
      for (const lap of team.phase_details || []) if (lap.driver && Number.isFinite(lap.time)) expected.add(lap.driver);
    }
    const drivers = new Map(), seen = new Set();
    const candidates = [...(team.telemetry_candidates || []), ...(team.phase_details || [])]
      .filter(lap => lap.driver && /^\d+$/.test(String(lap.number)) && Number.isInteger(lap.lap)
        && globalThis.ApexLapRules.telemetryRecord(lap))
      .sort((a,b) => a.time-b.time || a.end-b.end || String(a.number).localeCompare(String(b.number)));
    for (const lap of candidates) {
      const key = lap.number+':'+lap.lap;
      if (seen.has(key)) continue;
      seen.add(key);
      const group = drivers.get(lap.driver) || [];
      if (!group.length || (lap.compound === group[0].compound && lap.time <= group[0].time*1.01)) group.push(lap);
      drivers.set(lap.driver, group);
    }
    const groups = subject === 'driver' ? [...drivers.values()].map(laps => [laps[0].driver, laps.slice(0,2)])
      : [[team.team, [...drivers.values()].map(laps => laps[0]).slice(0,2)]];
    for (const [entrant, laps] of groups) {
      if (laps.length > 1) repeats++;
      for (const lap of laps) windows.push({
        team: 'repeat:'+lap.number+':'+lap.lap, team_name: entrant, driver_number: lap.number,
        driver: lap.driver, lap: lap.lap, time: lap.time, start: lap.start, end: lap.end,
        phase: lap.phase, compound: lap.compound
      });
    }
  }
  const measured = new Set(windows.map(window => window.team_name));
  return repeats >= 3 && [...expected].every(name => measured.has(name)) ? windows : [];
}

export function speedBatchPath(year, gp, windows) {
  return '/api/performance/trace-batch?'+new URLSearchParams({year,gp,windows:JSON.stringify(windows),measures:'speed'});
}

// One rule for "each driver's qualifying lap" in driver mode, shared by the page (car-performance.js) and
// scripts/precompute-local.mjs so the published batch is byte-for-byte the one the page asks for.
// First choice: each driver's fastest lap in the qualifying analysis (phase_details, already screened by
// performance.py). Fallback, only when those laps lack exact timing boundaries: the session's representative
// laps (corner-geometry.js qualifyingRepresentatives), the same laps qualifying Cornering measures.
export function driverPhaseSelections(teams) {
  const best = new Map();
  for (const team of teams || []) for (const p of team.phase_details || []) {
    if (![p.time, p.start, p.end].every(Number.isFinite) || p.lap == null || p.number == null || !p.driver) return null;
    if (!best.has(p.driver) || p.time < best.get(p.driver).time) best.set(p.driver, {...p, teamName: team.team, color: team.color});
  }
  return best.size >= 3 ? [...best.values()] : null;
}

const driverWindow = p => ({driver:p.driver,number:p.number,lap:p.lap,time:p.time,start:p.start,end:p.end,sectors:p.sectors,phase:p.phase,
  compound:p.compound,team:p.driver,team_name:p.driver,driver_number:p.number,qualifying_best_time:p.time,qualifying_best_driver:p.driver,qualifying_best_lap:p.lap});

/** trace-batch windows from driverPhaseSelections. */
export function driverPhaseWindows(picked) {
  return (picked || []).map(driverWindow);
}

/** trace-batch windows from qualifyingRepresentatives rows (session laps). */
export function representativeWindows(rows) {
  return (rows || []).map(row => driverWindow({driver:row.driver.code,number:row.driver.number,lap:row.lap,time:row.time,
    start:row.lap_start_seconds,end:row.lap_end_seconds,sectors:[row.s1,row.s2,row.s3],phase:row.phase,compound:row.compound}));
}
