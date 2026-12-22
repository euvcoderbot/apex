// Car performance calculations, extracted unchanged from car-performance.js (the classic site's file) so both sites give the
// same numbers. The page state they read from globals (the loaded GPs and the selection) is set with useEvents().
import {finite, avg, median, percentile, medianInterval, parseUtc, sharedPace} from '../../performance-format.js';
import {verifiedDryGrade} from '../../performance-identity.js';

let events = [], context = null;
const pitVisitMode = 'service';
let racePaceModel = 'dry';
export function useEvents(list, year, model = 'dry') { racePaceModel = model; events = list; context = {year, season: list.length > 1}; }

export function rebase(rows, keys) {
  for(const key of keys) {
    const values=rows.map(row=>row[key]).filter(finite);
    if(!values.length)continue;
    const best=Math.min(...values);
    for(const row of rows)if(finite(row[key]))row[key]=Math.max(0,((100+row[key])/(100+best)-1)*100);
  }
  return rows;
}
export function performanceSessionTime(value) {
  return parseUtc(value);
}
export function completed(event, session, now=Date.now()) {
  const status=String(event.session_statuses?.[session]||'').toLowerCase();
  if(['completed','finished','final','ended'].includes(status))return true;
  if(['live','started','running','in_progress','interrupted','suspended','cancelled','canceled','aborted','upcoming'].includes(status))return false;
  const end=performanceSessionTime(event.session_end_dates?.[session]);
  return Number.isFinite(end)&&end<=now;
}
export function sessionAvailable(event, session, now=Date.now()) {
  const status=String(event.session_statuses?.[session]||'').toLowerCase();
  if(['cancelled','canceled','aborted'].includes(status))return false;
  if(completed(event,session,now)||['live','started','running','in_progress','interrupted','suspended'].includes(status))return true;
  const start=performanceSessionTime(event.session_dates?.[session]);
  // Permission to request observations, not a promise that the source has
  // already published usable laps. A stale "upcoming" flag cannot add a delay.
  return Number.isFinite(start)&&start<=now;
}
export function selectedRace(team){
  if(!team||racePaceModel==='dry')return team;
  return {...team,...(team.pace_views?.[racePaceModel]??{
    pace:null,samples:0,race_drivers:[],pace_checks:null,fastest_race_driver:null,
    race_pace_basis:'unavailable',traffic_common_cohort:null,pace_weight:0
  })};
}
export function qualifyingEvolutionSample(teams) {
  const dry=new Set(['SOFT','MEDIUM','HARD','HYPERSOFT','ULTRASOFT','SUPERSOFT','SUPERHARD']);
  const details=teams.flatMap(t=>(t.phase_details||[]).map(p=>({...p,team:t.team})))
    .filter(p=>finite(p.time)&&dry.has(String(p.compound).toUpperCase())&&p.rain!==true);
  const support=[...new Set(details.map(p=>p.compound))].map(compound=>({compound,
    count:Math.min(...['Q1','Q2','Q3'].map(phase=>new Set(details.filter(p=>p.compound===compound&&p.phase===phase).map(p=>p.driver)).size))}));
  const selected=support.sort((a,b)=>b.count-a.count||a.compound.localeCompare(b.compound))[0];
  return selected?.count>0?details.filter(p=>p.compound===selected.compound):[];
}
export function calculateAggregate() {
  const map=new Map();
  const eventQ1Deficits = new Map();
  const eventAdjDeficits = new Map();
  const evolutionEvents = new Set();

  for (const e of events) {
    if (!e.Q?.teams) continue;
    const qTeams = e.Q.teams;

    // Q1 deficit (all teams present on identical green track)
    const q1Times = new Map();
    for (const t of qTeams) {
      const p1 = t.phase_details?.find(p => p.phase === 'Q1');
      if (p1 && finite(p1.time)) q1Times.set(t.team, p1.time);
    }
    const minQ1 = Math.min(...q1Times.values());
    const q1Map = new Map();
    if (finite(minQ1) && minQ1 > 0) {
      for (const [tm, tmTime] of q1Times.entries()) {
        q1Map.set(tm, Math.max(0, (tmTime / minQ1 - 1) * 100));
      }
    }
    eventQ1Deficits.set(e.name, q1Map);

    // Track evolution adjusted deficit (Q3 baseline)
    // Only compute deltas when dry, >= 6 common drivers, deltas in [-0.2, 1.5] s, and MAD <= 0.35 s
    const q1_d = new Map();
    const q2_d = new Map();
    const q3_d = new Map();
    const q1_tm = new Map();
    const q2_tm = new Map();
    const q3_tm = new Map();
    const isDryComp = c => ['SOFT','MEDIUM','HARD','HYPERSOFT','ULTRASOFT','SUPERSOFT','SUPERHARD'].includes(String(c).toUpperCase());
    const dryDetails=qualifyingEvolutionSample(qTeams);
    const matchedCompound=dryDetails[0]?.compound;

    for (const t of qTeams) {
      for (const p of (t.phase_details || [])) {
        if (!finite(p.time)) continue;
        const dry = isDryComp(p.compound)&&p.compound===matchedCompound&&p.rain!==true;
        if(!dry)continue;
        if (p.phase === 'Q1') {
          if (dry && p.driver) q1_d.set(p.driver, p.time);
          if (!q1_tm.has(t.team) || p.time < q1_tm.get(t.team)) q1_tm.set(t.team, p.time);
        } else if (p.phase === 'Q2') {
          if (dry && p.driver) q2_d.set(p.driver, p.time);
          if (!q2_tm.has(t.team) || p.time < q2_tm.get(t.team)) q2_tm.set(t.team, p.time);
        } else if (p.phase === 'Q3') {
          if (dry && p.driver) q3_d.set(p.driver, p.time);
          if (!q3_tm.has(t.team) || p.time < q3_tm.get(t.team)) q3_tm.set(t.team, p.time);
        }
      }
    }

    const deltas12 = [];
    for (const [drv, t1] of q1_d.entries()) {
      if (q2_d.has(drv)) {
        const d = t1 - q2_d.get(drv);
        if (Math.abs(d) <= 1.5) deltas12.push(d);
      }
    }
    const deltas23 = [];
    for (const [drv, t2] of q2_d.entries()) {
      if (q3_d.has(drv)) {
        const d = t2 - q3_d.get(drv);
        if (Math.abs(d) <= 1.5) deltas23.push(d);
      }
    }

    const med12 = deltas12.length ? median(deltas12) : null;
    const mad12 = (deltas12.length && finite(med12))
      ? median(deltas12.map(d => Math.abs(d - med12)))
      : null;
    const gate12Valid = deltas12.length >= 6 && finite(mad12) && mad12 <= 0.35;

    const med23 = deltas23.length ? median(deltas23) : null;
    const mad23 = (deltas23.length && finite(med23))
      ? median(deltas23.map(d => Math.abs(d - med23)))
      : null;
    const gate23Valid = deltas23.length >= 6 && finite(mad23) && mad23 <= 0.35;

    const evolutionValid = gate12Valid && gate23Valid;

    if (evolutionValid) {
      evolutionEvents.add(e.name);
      const ev12 = med12;
      const ev23 = med23;
      const adjTimes = new Map();
      for (const t of qTeams) {
        const tm = t.team;
        // Best of every phase this team reached, each moved to Q3 track
        // conditions; a scrappy Q3 lap must not hide a stronger Q2 lap.
        const options = [q3_tm.has(tm) ? q3_tm.get(tm) : null,
          q2_tm.has(tm) ? q2_tm.get(tm) - ev23 : null,
          q1_tm.has(tm) ? q1_tm.get(tm) - ev12 - ev23 : null].filter(finite);
        if (options.length) adjTimes.set(tm, Math.min(...options));
      }
      const minAdj = Math.min(...adjTimes.values());
      const adjMap = new Map();
      if (finite(minAdj) && minAdj > 0) {
        for (const [tm, tmTime] of adjTimes.entries()) {
          adjMap.set(tm, Math.max(0, (tmTime / minAdj - 1) * 100));
        }
      }
      eventAdjDeficits.set(e.name, adjMap);
    } else {
      // Evolution not identifiable (wet, too few comparable sets): keep the
      // GP with its fastest-lap gap rather than dropping it from the season.
      eventAdjDeficits.set(e.name, new Map(qTeams.filter(t => finite(t.pace)).map(t => [t.team, t.pace])));
    }
  }

  for(const e of [...events].sort((a,b)=>a.round-b.round)) for(const session of ['Q','R']) {
    for(const original of e[session]?.teams || []) {
      const t=session==='R'&&typeof selectedRace==='function'?selectedRace(original):original;
      if(!map.has(t.team)) {
        map.set(t.team,{
          team:t.team,color:t.color,q:[],r:[],
          sectors:[[],[],[]],idealSectors:[[],[],[]],idealGaps:[],
          q1Deficits:[],adjDeficits:[],
          points:0,pointsKnown:true,starts:0,finishes:0,mechanical:0,incidents:0,other:0,
          completedLaps:0,lapExposureEntries:0,
          puRetirements:0,chassisRetirements:0,incidentRetirements:0,otherRetirements:0,unknownRetirements:0,
          positions:[],samples:0,coverage:[],stints:[],tyreAgeStints:[],results:0,
          fastestRaceDrivers:[],retirements:[],phaseDetails:[],raceDrivers:[],raceCoverage:[],
          sampleTiers:[],sensitivityBrackets:[],provisionalFlags:[],fallbackFlags:[],
          trafficSensitivity:{'1.5s':[],'2.0s':[],'2.5s':[]},teammateSpreads:[],
          fieldNormalizedStints:[]
        });
      }
      const item=map.get(t.team);
      if(session==='Q') {
        const adjustedPace=eventAdjDeficits.get(e.name)?.get(t.team);
        item.q.push({
          round:e.round,event:e.name,pace:t.pace,adjusted:finite(adjustedPace)?adjustedPace:t.pace,
          adjustedPace, adjustmentFallback:!evolutionEvents.has(e.name),
          conditionAdjusted:t.pace_condition_adjusted,conditionDiagnostic:t.qualifying_condition_diagnostic,
          paceDeltaS:t.pace_delta_s,
          idealPace:t.ideal_pace,
          idealPaceDeltaS:t.ideal_pace_delta_s,
          idealLapTime:t.ideal_lap_time,
          idealGapS:t.ideal_vs_complete_gap_s,
          idealCompound:t.ideal_compound,
          idealSectors:t.ideal_sectors,
          completedSectors:t.completed_sectors,
          lap:t.lap
        });
        item.phaseDetails.push(...(t.phase_details||[]).map(p=>({...p,event:e.name})));
        t.sector_deficits?.forEach((v,i)=>{if(finite(v))item.sectors[i].push(v);});
        t.ideal_sector_deficits?.forEach((v,i)=>{if(finite(v))item.idealSectors[i].push(v);});
        if (finite(t.ideal_vs_complete_gap_s)) item.idealGaps.push(t.ideal_vs_complete_gap_s);
        const q1Def = eventQ1Deficits.get(e.name)?.get(t.team);
        if (finite(q1Def)) item.q1Deficits.push(q1Def);
        const adjDef = eventAdjDeficits.get(e.name)?.get(t.team);
        if (finite(adjDef)) item.adjDeficits.push(adjDef);
      } else {
        const raceValue=t.pace;
        item.r.push(raceValue);
        item.samples+=t.samples;
        item.raceCoverage.push({event:e.name,value:raceValue,weight:t.pace_weight,supported:finite(t.pace),basis:t.race_pace_basis||'clear-air',
          provisional:!!t.provisional,samples:t.samples||0});
        if(finite(t.pace)&&t.sample_tier) item.sampleTiers.push(t.sample_tier);
        if(t.traffic_sensitivity_bracket) item.sensitivityBrackets.push(t.traffic_sensitivity_bracket);
        if(finite(t.pace)&&t.provisional) item.provisionalFlags.push(t.provisional);
        if(t.fallback_used) item.fallbackFlags.push(t.fallback_used);
        if(finite(t.traffic_coverage)) item.coverage.push(t.traffic_coverage);
        if(t.fastest_race_driver)item.fastestRaceDrivers.push(t.fastest_race_driver);
        item.points+=t.points; item.pointsKnown&&=t.points_known; item.starts+=t.starts; item.finishes+=t.finishes;
        item.completedLaps+=t.completed_laps||0;item.lapExposureEntries+=t.lap_exposure_entries||0;
        item.mechanical+=t.mechanical;
        item.puRetirements+=(t.pu_retirements||0);
        item.chassisRetirements+=(t.chassis_retirements||0);
        item.incidentRetirements+=(t.incident_retirements||(t.incidents||0));
        item.otherRetirements+=(t.other_retirements||0);
        item.unknownRetirements+=(t.unknown_retirements||0);
        item.incidents+=t.incidents; item.other+=t.other_retirements;
        item.positions.push(...t.positions); item.results++;
        item.stints.push(...(t.degradation || []).map(s=>({
          ...s,
          event:e.name,
          relativeSlope: s.relative_slope ?? s.field_normalized_slope ?? null,
          usedStart: s.used_start ?? (finite(s.min_age) && s.min_age > 3),
          minAge:s.min_age,
          maxAge:s.max_age,
          ageSpan:s.age_span,
          matchedLaps:s.matched_laps,
          fieldSupport:s.field_support,
          lowSample:s.low_sample,
          cliffDetected:s.cliff_detected,
          cliffAge:s.cliff_age
        })));
        item.tyreAgeStints.push(...(t.tyre_age_stints||[]).map(s=>({
          ...s,event:e.name,round:e.round,
          compound_grade:verifiedDryGrade(context?.year,e.round,s.compound)
        })));
        item.retirements.push(...(t.retirements||[]).map(r=>({...r,event:e.name})));
        item.raceDrivers.push(...(t.race_drivers||[]).map(r=>({...r,event:e.name,selected:r.driver===t.fastest_race_driver})));
        item.raceDrivers.push(...(t.pace_diagnostics||[]).map(r=>({...r,event:e.name,diagnostic:true})));
        const s15 = t.traffic_sensitivity?.['1.5s'] ?? t.traffic_sensitivity?.loose_15;
        const s20 = t.traffic_sensitivity?.['2.0s'] ?? t.traffic_sensitivity?.standard_20;
        const s25 = t.traffic_sensitivity?.['2.5s'] ?? t.traffic_sensitivity?.strict_25;
        if (finite(s15)) item.trafficSensitivity['1.5s'].push(s15);
        if (finite(s20)) item.trafficSensitivity['2.0s'].push(s20);
        if (finite(s25)) item.trafficSensitivity['2.5s'].push(s25);
        if (finite(t.teammate_spread)) item.teammateSpreads.push(t.teammate_spread);
      }
    }
  }
  return rebase([...map.values()].map(t=>({
    ...t,
    qualy:avg(t.q.map(q=>q.pace)),
    qualyQ1:avg(t.q1Deficits),
    qualyAdjusted:avg(t.adjDeficits),
    race:avg(t.r),
    paceDeltaS:t.q.length ? t.q.at(-1)?.paceDeltaS : null,
    idealGapS:t.idealGaps.length ? avg(t.idealGaps) : null,
    idealCompound:t.q.length ? t.q.at(-1)?.idealCompound : null,
    idealLapTime:t.q.length ? t.q.at(-1)?.idealLapTime : null,
    s1:avg(t.sectors[0]),s2:avg(t.sectors[1]),s3:avg(t.sectors[2]),
    idealS1:avg(t.idealSectors[0]),idealS2:avg(t.idealSectors[1]),idealS3:avg(t.idealSectors[2]),
    sampleTier:t.sampleTiers.at(-1) || 'normal',
    sensitivityBracket:events.filter(e=>e.R).length===1?(t.sensitivityBrackets.at(-1)||null):null,
    provisional:t.provisionalFlags.some(Boolean),
    fallbackUsed:t.fallbackFlags.some(Boolean),
    qCount:t.q.filter(q=>finite(q.pace)).length,
    rCount:t.r.filter(finite).length
  })),['qualy','qualyQ1','qualyAdjusted','race','s1','s2','s3','idealS1','idealS2','idealS3']);
}
export function summarisePaceTeams(teams,stat) {
  const series={
    qualy:t=>t.q.map(q=>({event:q.event,value:q.pace})),
    // Where a GP has no supported evolution estimate for this team, its raw gap stands in and counts as provisional.
    qualyAdjusted:t=>t.q.map(q=>({event:q.event,value:q.adjusted,provisional:q.adjustmentFallback||!finite(q.adjustedPace)})),
    qualyCondition:t=>t.q.map(q=>({event:q.event,value:q.conditionAdjusted})),
    race:t=>t.raceCoverage.map(r=>({...r,provisional:r.provisional||r.basis!=='clear-air'}))
  };
  const rows=teams.map(t=>({...t}));
  for(const [key,observations] of Object.entries(series)){
    const data=teams.map(observations);
    sharedPace(data,stat).forEach(({value,range,count,provisional,own,seen,rivalOverlap},i)=>{
      Object.assign(rows[i],{[key]:value,[key+'Range']:range,[key+'Count']:count,[key+'Provisional']:provisional,[key+'Own']:own,[key+'Seen']:seen,
        [key+'HasData']:data[i].some(row=>finite(row.value)),[key+'RivalOverlap']:rivalOverlap});
    });
  }
  return rows;
}
export function tyreComparisonRows(teams, grade, season, field='rate') {
  const group=(rows,key)=>Object.values(Object.groupBy(rows,key));
  const mid=values=>{
    const v=values.filter(Number.isFinite).sort((a,b)=>a-b);
    return v.length?(v[(v.length-1)>>1]+v[v.length>>1])/2:null;
  };
  const average=values=>values.reduce((a,b)=>a+b,0)/values.length;
  const rows=teams.map(team=>{
    const runs=team.tyreAgeStints.filter(s=>s.comparison && Number.isFinite(s.comparison[field])
      && (grade==='OVERALL'||s.compound_grade===grade));
    const events={};
    for(const gp of group(runs,s=>s.event)){
      const compounds=group(gp,s=>s.compound).map(c=>average(group(c,s=>s.driver).map(d=>
        mid(group(d,s=>s.stint).map(st=>mid(st.map(s=>s.comparison[field])))))));
      events[gp[0].event]=average(compounds);
    }
    const values=Object.values(events);
    const score=values.length>=(season?5:1)?mid(values):null;
    return {team,events,score,n:values.length,runs:runs.length,
      laps:runs.reduce((n,s)=>n+s.comparison.laps,0),range:null,rank:null};
  });
  const active=rows.filter(r=>r.score!==null);
  if(season && active.length>1){
    // Re-draw the same calendar for every team, preserving paired observations.
    const gps=[...new Set(active.flatMap(r=>Object.keys(r.events)))].sort();
    let seed=312;
    const draws=active.map(()=>[]);
    for(let i=0;i<1000;i++){
      const sample=gps.map(()=>gps[Math.floor(((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)*gps.length)]);
      const scores=active.map(r=>mid(sample.map(g=>r.events[g])));
      scores.forEach((v,j)=>{if(v!==null)draws[j].push([v,1+scores.filter(x=>x!==null&&x<v).length]);});
    }
    active.forEach((r,i)=>{
      const bounds=k=>{
        const v=draws[i].map(d=>d[k]).sort((a,b)=>a-b);
        return [.05,.95].map(p=>v[Math.floor(p*v.length)]);
      };
      r.range=bounds(0);
      r.rank=bounds(1);
    });
  }
  return rows.sort((a,b)=>(a.score??Infinity)-(b.score??Infinity));
}
export function sprintPointsForTeam(selectedEvents,team) {
  let points=0,known=true;
  for(const event of selectedEvents){
    if(!sessionAvailable(event,'Sprint'))continue;
    const roster=event.R?.teams?.find(t=>t.team===team)?.drivers||[];
    const drivers=(event.S?.drivers||[]).filter(d=>roster.length?roster.includes(d.code):d.team===team);
    if(!drivers.length||roster.length&&drivers.length!==roster.length||drivers.some(d=>!finite(d.result?.points))){known=false;continue;}
    points+=drivers.reduce((sum,d)=>sum+d.result.points,0);
  }
  return {points,known};
}
export function pitSummary(events, teams) {
  const teamColors=new Map(teams.map(t=>[t.team,t.color]));
  const visits=[];
  const loadedRaces=events.filter(e=>e.pits);
  const groups=new Map(), drivers=new Map();
  // A driver's team anywhere in the loaded season: a weekend saved before its team was published (a stand-in, an older
  // snapshot) still finds it. Within one weekend the race classification wins; this is only the last resort before Unknown.
  const seasonTeam=new Map();
  for(const event of loadedRaces){
    for(const entrant of event.pits.entrants||[])if(entrant.team&&entrant.driver&&!seasonTeam.has(entrant.driver))seasonTeam.set(entrant.driver,entrant.team);
    for(const team of event.R?.teams||[])for(const driver of team.drivers||[])if(!seasonTeam.has(driver))seasonTeam.set(driver,team.team);
  }
  // Pit timing should not depend on first loading the unrelated race-pace API.
  for(const event of loadedRaces)for(const entrant of event.pits.entrants||[]) {
    const driver=entrant.driver||`#${entrant.driver_number}`;
    // The pit feed can list a stand-in without a team; the race's own classification may still name it.
    const team=entrant.team||event.R?.teams?.find(t=>t.drivers?.includes(driver))?.team||seasonTeam.get(driver)||'Unknown team';
    if(!groups.has(team))groups.set(team,{team,color:teamColors.get(team),visits:[],events:new Set()});
    const key=`${team}:${driver}`;
    if(!drivers.has(key))drivers.set(key,{team,driver,color:teamColors.get(team),visits:[],events:new Set()});
  }
  for(const event of loadedRaces) for(const team of event.R?.teams||[]) {
    if(!groups.has(team.team)) groups.set(team.team,{team:team.team,color:teamColors.get(team.team)||team.color,visits:[],events:new Set()});
    for(const driver of team.drivers||[]) {
      const key=`${team.team}:${driver}`;
      if(!drivers.has(key)) drivers.set(key,{team:team.team,color:teamColors.get(team.team)||team.color,driver,visits:[],events:new Set()});
    }
  }
  for(const event of loadedRaces) for(const visit of event.pits.visits||[]) {
    const driver=String(visit.driver||'').trim() || `#${visit.driver_number}`;
    const team=event.R?.teams?.find(t=>t.drivers?.includes(driver))?.team || visit.team || seasonTeam.get(driver) || 'Unknown team';
    // Retained 2026 pit review. Only untimed visits with matching identity.
    const reviewed = Number(event.pits.year ?? event.R?.year ?? (typeof context==='undefined'?0:context?.year))===2026
      && !finite(visit.stop_duration) && ({
        'Azerbaijan Grand Prix':'PER36 ANT36 LEC36 HUL36 VER36 OCO36 LIN36 HAM36 BOR36 SAI36 HAD36 RUS36 BOT36 PIA36 BEA36',
        'Dutch Grand Prix':'LIN5 COL8','Miami Grand Prix':'BOT30','Mexico City Grand Prix':'PER45',
        'Monaco Grand Prix':'HUL58 BOR58 ALO59 ALB59 HUL59 OCO59 LIN59 COL59 SAI59 GAS60 LAW60 HAD60 PIA60 LEC61 HAM61 PER65 ALO65 ALB65 HUL65 OCO65 LIN65 COL65 BOR65 SAI65 GAS66 ANT66 LAW66 HAM66 HAD66 RUS66 PIA66 PER9 RUS72 COL68 BOR68'
      })[event.name]?.split(' ').includes(driver+visit.lap);
    visits.push({...visit,driver,team,event:event.name,source:event.pits.source,
      ...(reviewed?{visit_type:'non-service',visit_evidence:'Reviewed transit, drive-through or restart wait'}:{})});
  }
  for(const visit of visits) {
    // A penalty served in the box is not a pit-crew time; keep it as evidence only.
    if(pitVisitMode==='service'&&(visit.visit_type==='penalty-served'||visit.visit_type!=='service'&&!finite(visit.stop_duration)))continue;
    const teamKey=visit.team, driverKey=`${teamKey}:${visit.driver}`;
    if(!groups.has(teamKey)) groups.set(teamKey,{team:teamKey,color:teamColors.get(teamKey),visits:[],events:new Set()});
    if(!drivers.has(driverKey)) drivers.set(driverKey,{team:teamKey,color:teamColors.get(teamKey),driver:visit.driver,visits:[],events:new Set()});
    for(const group of [groups.get(teamKey),drivers.get(driverKey)]) {
      group.visits.push(visit); group.events.add(visit.event);
    }
  }
  // A team that could not be resolved and has no stops is not a result; leave it out instead of an empty Unknown row.
  for(const [key,group] of groups)if(group.team==='Unknown team'&&!group.visits.length)groups.delete(key);
  for(const [key,entry] of drivers)if(entry.team==='Unknown team'&&!entry.visits.length)drivers.delete(key);
  const summarizeTimes=values=>{
    const timed=values.filter(finite);
    const ordered=[...timed].sort((a,b)=>a-b),cut=Math.floor(ordered.length*.1),trimmed=ordered.slice(cut,ordered.length-cut);
    const winsorized=ordered.map((v,i)=>i<cut?ordered[cut]:i>=ordered.length-cut?ordered[ordered.length-cut-1]:v);
    return {mean:avg(timed),median:median(timed),fastest:timed.length?Math.min(...timed):null,
      trimmed:timed.length>=10?avg(trimmed):null,winsorized:timed.length>=10?avg(winsorized):null,
      mad:timed.length>=4?median(timed.map(v=>Math.abs(v-median(timed)))):null,
      ci90:medianInterval(timed),outliers5s:timed.filter(v=>v>5).length,
      p10:timed.length>=10?percentile(timed,.1):null,p25:percentile(timed,.25),p75:percentile(timed,.75),p90:timed.length>=10?percentile(timed,.9):null,count:timed.length};
  };
  const laneByEvent=new Map();
  for(const visit of visits)if(finite(visit.lane_duration)&&(pitVisitMode==='all'||visit.visit_type!=='penalty-served'&&(visit.visit_type==='service'||finite(visit.stop_duration)))){
    if(!laneByEvent.has(visit.event))laneByEvent.set(visit.event,new Map());
    const teamVisits=laneByEvent.get(visit.event);
    if(!teamVisits.has(visit.team))teamVisits.set(visit.team,[]);
    teamVisits.get(visit.team).push(visit.lane_duration);
  }
  // A team making several stops must not move the whole GP's field baseline.
  const laneBaselines=new Map([...laneByEvent].map(([event,teamVisits])=>
    [event,median([...teamVisits.values()].map(median))]));
  const summarize=group=>{
    const stop=summarizeTimes(group.visits.map(v=>v.stop_duration));
    const lane=summarizeTimes(group.visits.map(v=>v.lane_duration));
    const groupEvents=new Map();
    for(const visit of group.visits)if(finite(visit.lane_duration)&&finite(laneBaselines.get(visit.event))){
      if(!groupEvents.has(visit.event))groupEvents.set(visit.event,[]);
      groupEvents.get(visit.event).push(visit.lane_duration);
    }
    const laneRelative=summarizeTimes([...groupEvents].map(([event,times])=>median(times)-laneBaselines.get(event)));
    return {...group,stop,lane,laneRelative,avgStop:stop.mean,avgLane:lane.mean,
      stopCount:stop.count,laneCount:lane.count,eventCount:group.events.size};
  };
  return {teams:[...groups.values()].map(summarize),drivers:[...drivers.values()].map(summarize),visits,
    loaded:loadedRaces.length,total:events.filter(e=>sessionAvailable(e,'Race')).length};
}
export function huberRegression(rounds, paces) {
  const n = rounds.length;
  if (n < 2) return { slope: null, intercept: null };
  const meanR = avg(rounds);
  const meanP = avg(paces);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (rounds[i] - meanR) * (paces[i] - meanP);
    den += (rounds[i] - meanR) * (rounds[i] - meanR);
  }
  let b = den > 0 ? num / den : 0;
  let a = meanP - b * meanR;

  let res = paces.map((p, i) => p - (a + b * rounds[i]));
  let medRes = median(res);
  let mad = median(res.map(r => Math.abs(r - medRes)));
  let s = 1.4826 * mad;
  if (!finite(s) || s < 1e-6) return { slope: b, intercept: a, slopeSe: 0, tStat: Math.abs(b) > 1e-6 ? 999 : null };

  let slope=b,slopeSe=null,tStat=null;
  const c = 1.345;
  let finalWeights=Array(n).fill(1),finalWDen=den;
  for (let iter = 0; iter < 50; iter++) {
    let wSum = 0, wXSum = 0, wYSum = 0;
    const weights = [];
    for (let i = 0; i < n; i++) {
      const u = Math.abs(res[i]) / s;
      const w = u <= c ? 1.0 : c / u;
      weights.push(w);
      wSum += w;
      wXSum += w * rounds[i];
      wYSum += w * paces[i];
    }
    if (wSum <= 0) break;
    const wXMean = wXSum / wSum;
    const wYMean = wYSum / wSum;
    let wNum = 0, wDen = 0;
    for (let i = 0; i < n; i++) {
      wNum += weights[i] * (rounds[i] - wXMean) * (paces[i] - wYMean);
      wDen += weights[i] * (rounds[i] - wXMean) * (rounds[i] - wXMean);
    }
    finalWeights = weights; finalWDen = wDen;
    const bNew = wDen > 0 ? wNum / wDen : b;
    const aNew = wYMean - bNew * wXMean;
    if (Math.abs(bNew - b) < 1e-6) {
      b = bNew; a = aNew;
      break;
    }
    b = bNew; a = aNew;
    res = paces.map((p, i) => p - (a + b * rounds[i]));
    const newMed = median(res);
    const newMad = median(res.map(r => Math.abs(r - newMed)));
    s = Math.max(1e-6, 1.4826 * newMad);
  }
  if (n >= 3 && finalWDen > 0) {
    res = paces.map((p, i) => p - (a + b * rounds[i]));
    const wRss = res.reduce((acc, r, i) => acc + finalWeights[i] * r * r, 0);
    const sigma2 = wRss / Math.max(1, n - 2);
    slopeSe = Math.sqrt(sigma2 / finalWDen);
    tStat = slopeSe > 1e-9 ? Math.abs(b) / slopeSe : (Math.abs(b) > 1e-6 ? 999 : null);
  }
  return { slope: b, intercept: a, slopeSe, tStat };
}
export function topSpeedValues(event,subject){
  const out=new Map();
  for(const t of event.R?.teams||[]){
    if(subject==='driver')for(const d of t.race_speed_drivers||[]){if(Number.isFinite(d.race_speed_trap_median))out.set(d.driver,{median:d.race_speed_trap_median,peak:d.race_speed_trap_max});}
    else if(Number.isFinite(t.race_speed_trap_median))out.set(t.team,{median:t.race_speed_trap_median,peak:t.race_speed_trap_max});
  }
  return out;
}
export function trendRows(teams) {
  const wetRounds=new Set(events.filter(e=>e.Q?.teams?.some(t=>t.lap?.rain===true||['INTERMEDIATE','WET'].includes(String(t.lap?.compound||'').toUpperCase()))).map(e=>e.name));
  const dryTotal=events.filter(e=>e.Q&&!wetRounds.has(e.name)).length;
  const wetExcluded=dryTotal>=4?[...wetRounds]:[];
  const trendRows = teams.map(t => {
    // Track-evolution-adjusted gaps: a team moving from Q1 exits to Q3 runs
    // must not show the ~1% Q1->Q3 track gain as car development. Wet qualifying
    // events are screened out when >=4 dry events remain so wet lotteries do not masquerade as updates.
    const valid = t.q.filter(q => finite(q.adjusted)&&!wetExcluded.includes(q.event)).map(q => ({...q, pace: q.adjusted})).sort((a,b)=>a.round-b.round);
    let first = null, last = null, label = '';
    let slopePerRound = null, shiftSe = null, ci90 = null, tStat = null, significant = false;
    let modelledShift = null;
    let leaveEventRange = null, fit = null;
    const n = valid.length;

    if (n >= 2) {
      const k = n >= 4 ? Math.max(2, Math.min(6, Math.floor(n / 4))) : 1;
      first = median(valid.slice(0, k).map(q => q.pace));
      last = median(valid.slice(-k).map(q => q.pace));
      label = n >= 4 ? `Median first ${k} → last ${k}` : `R${valid[0].round} → R${valid.at(-1).round}`;

      const h = huberRegression(valid.map(q => q.round), valid.map(q => q.pace));
      slopePerRound = h.slope;
      if(finite(h.slope)&&finite(h.intercept))fit=[valid[0].round,valid.at(-1).round].map(round=>({round,pace:h.intercept+h.slope*round}));
      const roundSpan = valid.at(-1).round - valid[0].round;
      modelledShift = finite(slopePerRound) ? slopePerRound * roundSpan : null;
      if (finite(h.slopeSe) && finite(modelledShift)) {
        shiftSe = h.slopeSe * roundSpan;
        ci90 = [modelledShift - 1.645 * shiftSe, modelledShift + 1.645 * shiftSe];
        tStat = h.tStat;
        significant = n >= 6 && finite(tStat) && tStat >= 1.96;
      }
      if(n>=5){
        const rates=valid.map((_,i)=>{const subset=valid.filter((_,j)=>j!==i);return huberRegression(subset.map(q=>q.round),subset.map(q=>q.pace)).slope;}).filter(finite);
        if(rates.length)leaveEventRange=[Math.min(...rates),Math.max(...rates)];
        if(leaveEventRange && leaveEventRange[0]<=0 && leaveEventRange[1]>=0)significant=false;
      }
    }

    const change = (finite(first) && finite(last)) ? last - first : null;
    // A season that dips (or rises) in the middle and comes back is not a
    // trend: the endpoint change and a straight-line fit both understate it.
    let midSeason = null;
    if (n >= 8 && finite(change)) {
      const k = Math.max(2, Math.min(6, Math.floor(n / 4)));
      const middle = median(valid.slice(k, -k).map(q => q.pace));
      if (finite(middle) && Math.abs(middle-(first+last)/2) >= Math.max(.15, Math.abs(change))) midSeason = middle;
    }
    const sampleTier = n >= 15 ? 'Broad (≥15 events)' : n >= 10 ? 'Moderate (10–14 events)' : 'Limited (<10 events)';
    const sampleTierClass = n >= 15 ? 'is-fast' : n >= 10 ? 'is-mid' : 'is-slow';
    return { team: t, valid, first, last, change, midSeason, modelledShift, slopePerRound, shiftSe, ci90, tStat, significant, fit, leaveEventRange, sampleTier, sampleTierClass, label, count: n };
  });

  return trendRows;
}
