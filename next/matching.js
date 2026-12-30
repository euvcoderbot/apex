export function matched(drivers, mode, valid) {
  const lists = drivers.map(d => d.laps.filter(l => valid(l) && !l.deleted && l.time > 0).sort((a,b) => a.time-b.time));
  if (!lists.length || lists.some(v => !v.length)) return null;
  if (mode === 'phase') {
    for (const phase of ['Q3','SQ3','Q2','SQ2','Q1','SQ1']) {
      const laps = lists.map(v => v.find(l => l.phase === phase));
      if (laps.every(Boolean)) return laps;
    }
    return null;
  }
  if (mode === 'fastest') return lists.map(v => v[0]);
  if (mode === 'pace') return lists.some(v => v.length < 3) ? null : lists.map(v => v[Math.floor(v.length / 2)]);
  const tyres = mode === 'tyres', field = tyres ? 'tyre_life' : 'lap_start_seconds';
  for (const ref of lists[0]) {
    if (!Number.isFinite(ref[field]) || (tyres && (!ref.compound || ref.compound === 'UNKNOWN'))) continue;
    const laps = lists.map(v => v.filter(l => Number.isFinite(l[field]) && (!tyres || l.compound === ref.compound))
      .sort((x,y) => Math.abs(x[field]-ref[field])-Math.abs(y[field]-ref[field]))[0]);
    if (laps.every(Boolean)) return [ref,...laps.slice(1)];
  }
  return null;
}
