// Pit stops, sprint points and speed traps by team and driver, taken over from the site before this one. The page state they read from globals (the loaded GPs) is set with useEvents().
import {finite, avg, median, percentile, parseUtc} from '../../performance-format.js';

let events = [], context = null;
const pitVisitMode = 'service';
export function useEvents(list, year) { events = list; context = {year}; }

export function performanceSessionTime(value) {
  return parseUtc(value);
}
export function completed(event, session, now=Date.now()) {
  const status=String(event.session_statuses?.[session]||'').toLowerCase();
  if(['completed','finished','final','ended'].includes(status))return true;
  if(['live','started','running','in_progress','interrupted','suspended','cancelled','canceled','aborted','upcoming'].includes(status))return false;
  const end=performanceSessionTime(event.session_end_dates?.[session]);
  if(Number.isFinite(end))return end<=now;
  // A calendar that gives neither: no session lasts six hours.
  return performanceSessionTime(event.session_dates?.[session])+6*36e5<=now;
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
    return {mean:avg(timed),median:median(timed),fastest:timed.length?Math.min(...timed):null,p25:percentile(timed,.25),p75:percentile(timed,.75),count:timed.length};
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
    return {...group,stop,lane,laneRelative};
  };
  return {teams:[...groups.values()].map(summarize),drivers:[...drivers.values()].map(summarize),visits,
    loaded:loadedRaces.length,total:events.filter(e=>sessionAvailable(e,'Race')).length};
}
export function topSpeedValues(event,subject){
  const out=new Map();
  for(const t of event.R?.teams||[]){
    if(subject==='driver')for(const d of t.race_speed_drivers||[]){if(Number.isFinite(d.race_speed_trap_median))out.set(d.driver,{median:d.race_speed_trap_median,peak:d.race_speed_trap_max});}
    else if(Number.isFinite(t.race_speed_trap_median))out.set(t.team,{median:t.race_speed_trap_median,peak:t.race_speed_trap_max});
  }
  return out;
}
