// Match only immutable lap identities. A qualifying in-lap may include garage
// time in the provider total while the session summary uses the sector sum.
export function sameLap(lap,row) {
  if (!row) return false;
  if (lap.time==null || row.lap_duration==null || Math.abs(lap.time-row.lap_duration)<=.005) return true;
  const sectors=[lap.s1,lap.s2,lap.s3];
  return lap.in_lap===true && row.lap_number===lap.lap &&
    sectors.every((s,i)=>Number.isFinite(s)&&s>0&&s===row['duration_sector_'+(i+1)]) &&
    Math.abs(sectors.reduce((a,b)=>a+b,0)-lap.time)<.001;
}

export function addPitTimes(payload, rows, session) {
  if(!Number.isSafeInteger(session)||!rows.length||rows.some(r=>r.session_key!==session))throw Error('Pit session mismatch');
  let added=0;
  for(const v of payload.visits){
    if(v.stop_duration!=null || !Number.isFinite(v.lane_duration))continue;
    const matches=rows.filter(r=>String(r.driver_number)===v.driver_number && r.lap_number===v.lap);
    if(matches.length!==1)continue;
    const r=matches[0];
    if(!Number.isFinite(r.lane_duration)||Math.abs(r.lane_duration-v.lane_duration)>.1 ||
       !Number.isFinite(r.stop_duration)||r.stop_duration<=0||r.stop_duration>v.lane_duration)continue;
    v.stop_duration=r.stop_duration;
    v.visit_type='service';
    v.visit_evidence='OpenF1 stationary timing';
    added++;
  }
  const timed=payload.visits.filter(v=>v.stop_duration!=null).length;
  payload.timing_coverage.stationary_timed=timed;
  payload.stationary_status=timed===payload.visits.length?'complete':timed?'partial':'unavailable';
  return added;
}

// Season repairs may restore an already published partial table only when
// all visits survive and no previously measured duration changes or disappears.
export function preservesPitCoverage(before,after){
  if(!before?.visits?.length || before.event!==after.event || before.year!==after.year ||
    before.visits.length!==after.visits.length || before.stationary_status==='complete')return false;
  const timed=after.visits.filter(v=>v.stop_duration!=null).length;
  if(!timed || after.timing_coverage?.stationary_timed!==timed ||
    after.timing_coverage.visits!==after.visits.length ||
    after.timing_coverage.lane_timed!==after.visits.filter(v=>v.lane_duration!=null).length ||
    after.stationary_status!==(timed===after.visits.length?'complete':'partial'))return false;
  return before.visits.every((old,i)=>{
    const v=after.visits[i];
    return v.driver_number===old.driver_number && v.driver===old.driver && v.lap===old.lap &&
      v.lane_duration===old.lane_duration &&
      (old.stop_duration!=null ? old.stop_duration===v.stop_duration :
        v.stop_duration===null || (Number.isFinite(v.stop_duration)&&v.stop_duration>0&&
        v.stop_duration<=v.lane_duration && v.visit_evidence==='OpenF1 stationary timing'));
  });
}
