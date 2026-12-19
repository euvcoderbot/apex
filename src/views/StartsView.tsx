import {useEffect,useState} from 'react';
import {LaunchProfile} from '../components/LaunchProfile';
import {DataTable} from '../components/DataTable';
import {TeamLabel} from '../components/TeamLabel';
import {median} from '../../performance-format.js';

type Race = {year:number; event:string; session?:'Race'|'Sprint'; unavailable?:string; standing:Launch[]; rolling:{driver:string;team:string;release:number;speeds:number[]}[]};
const raceKey = (race: Race) => JSON.stringify([race.event, race.session || 'Race']);
const raceLabel = (race: Race) => race.session === 'Sprint' ? race.event + ' · Sprint' : race.event;
let request: Promise<Race[]> | undefined;
async function readStarts(path: string){
  const response = await fetch(path, {cache:'no-cache'});
  if(!response.ok)throw Error('unavailable');
  const data=await response.json();
  if(data.method!=='start-execution-v1'||!Array.isArray(data.races))throw Error('unsupported');
  return data.races as Race[];
}
async function loadStarts(year: number){
  request ??= readStarts('assets/data/start-execution.json').catch(error=>{request=undefined;throw error;});
  const [bundled, live] = await Promise.allSettled([request, readStarts(`assets/data/starts/${year}.json`)]);
  if(bundled.status==='rejected' && live.status==='rejected')throw Error('unavailable');
  const races = new Map<string,Race>();
  for(const result of [bundled, live]){
    if(result.status==='fulfilled')for(const race of result.value){
      if(race.year===year)races.set(raceKey(race),race);
    }
  }
  return [...races.values()];
}

type Mark = {seconds: number; kmh: number; packet_s: number};
type Launch = {driver: string; team: string; grid: number; marks: Record<string, Mark>};
export function StartsView({year, events}: {year: number; events: string[]}) {
  const [result, setResult] = useState<{year: number; rows: Race[]} | null>(null);
  const all = result?.year === year ? result.rows : null;
  const [attempt,setAttempt]=useState(0);
  const [failedYear, setFailedYear] = useState<number | null>(null);
  const failed = failedYear === year;
  useEffect(()=>{
    let active=true;
    loadStarts(year).then(
      rows => { if (active) { setResult({year, rows}); setFailedYear(null); } },
      () => { if (active) setFailedYear(year); },
    );
    return ()=>{active=false;};
  },[attempt,year]);
  const hasMeasurements = (r: Race) => r.standing.length > 0 || r.rolling.length > 0;
  const races = events.flatMap(name => (all || [])
    .filter(r => r.event === name && r.year === Number(year))
    .sort((a, b) => Number(a.session === 'Sprint') - Number(b.session === 'Sprint')));
  const covered = (all || []).filter(r => r.year === Number(year) && hasMeasurements(r));
  const [selection, setSelection] = useState<{year: number; key: string}>();
  const race = races.find(r => selection?.year === year && raceKey(r) === selection.key) || races.find(hasMeasurements) || races[0];
  const [startType, setStartType] = useState<{race: Race; rolling: boolean}>();
  const rolling = startType && startType.race === race ? startType.rolling : !!(race?.rolling.length && !race.standing.length);
  const [teams, setTeams] = useState(false);
  const [speed, setSpeed] = useState(false);
  return <section className="start-performance">
    <header className="metric-heading">
      <div className="metric-heading-copy">
        <h2>Starts &amp; restarts</h2>
        {race && <p className="start-context">{raceLabel(race)} · {race.year}</p>}
      </div>
      {races.length > 1 && <label>Session <select value={raceKey(race)} onChange={e => setSelection({year, key: e.target.value})}>{races.map(r => <option key={raceKey(r)} value={raceKey(r)}>{raceLabel(r)}</option>)}</select></label>}
    </header>
    {failed ? <p className="performance-quality-status" role="status">Start measurements could not load. <button type="button" onClick={() => { setFailedYear(null); setResult(null); setAttempt(attempt + 1); }}>Retry</button></p> :
    !all ? <p className="performance-quality-status" role="status">Loading start measurements…</p> : !race ? <p className="performance-quality-status">
      {covered.length
        ? `No verified launches for the selected weekends. Choose a covered weekend: ${[...new Set(covered.map(r => r.event))].join(', ')}.`
        : `No verified launches for ${year} yet.`}
    </p> : <>
      <div className="start-type">
        <div className="performance-scope-toggle" role="group" aria-label="Start type">
          <button type="button" aria-pressed={!rolling} onClick={() => setStartType({race, rolling: false})}>Standing start</button>
          <button type="button" aria-pressed={rolling} onClick={() => setStartType({race, rolling: true})}>Safety-car releases</button>
        </div>
      </div>
      {rolling ? race.rolling.length === 0
        ? <p className="performance-quality-status">No verified safety-car release measurements for this session.</p>
        : <section className="start-table">
        <div className="start-section-heading">
          <h3 className="perf-chart-heading">Speed around green</h3>
          <span className="start-context">km/h</span>
        </div>
        <p className="start-context">Track position and the leader’s pace affect each reading.</p>
        <DataTable headers={['Driver','Release','At green','+2 s','+4 s']} rows={race.rolling.map(r => [
          <><TeamLabel team={{displayName:r.driver,logoTeam:r.team}}/><small className="start-release-team">{r.team}</small></>,
          r.release,...r.speeds
        ])}/>
      </section> : race.standing.length === 0
        ? <p className="performance-quality-status">{race.unavailable || (race.session === 'Sprint' ? 'No verified standing start measurements for this sprint.' : 'No verified standing start measurements for this race.')}</p>
        : <>
        <div className="start-comparison">
          <LaunchProfile starts={race.standing}/>
          <section className="start-table start-table-standing">
            <div className="start-section-heading">
              <h3 className="perf-chart-heading">Launch comparison</h3>
              <span className="start-context"><span className="explanation-only">{race.standing.length} launches · </span>{speed ? 'km/h' : 's'}</span>
            </div>
            <div className="start-table-controls">
              <div className="performance-scope-toggle" role="group" aria-label="Comparison subject">
                <button type="button" aria-pressed={!teams} onClick={() => setTeams(false)}>Drivers</button>
                <button type="button" aria-pressed={teams} onClick={() => setTeams(true)}>Teams</button>
              </div>
              <div className="performance-scope-toggle" role="group" aria-label="Launch measurement">
                <button type="button" aria-pressed={!speed} onClick={() => setSpeed(false)}>Time to distance</button>
                <button type="button" aria-pressed={speed} onClick={() => setSpeed(true)}>Speed at distance</button>
              </div>
            </div>
            <LaunchTable starts={race.standing} teams={teams} speed={speed}/>
          </section>
        </div>
        <details className="start-method">
          <summary>Measurement limits</summary>
          <p>Distances are measured from each driver’s grid slot. Checkpoints appear only where the trace reaches them before braking, stopping or a packet gap over 0.6 s.</p>
          <p>Timing starts halfway between the last stopped packet and the first moving one. The longest accepted packet gap here was {Math.max(0,...race.standing.flatMap(r=>Object.values(r.marks).map(m=>m.packet_s))).toFixed(1)} s, so close times may be indistinguishable. Half the largest gap is a resolution guide, not a confidence interval.</p>
          <p>Team values are medians of the drivers measured at each distance. Lights-out reaction, clutch performance and wheelspin are unresolved.</p>
        </details>
      </>}
    </>}
  </section>;
}

function LaunchTable({starts,teams,speed}: {starts: Launch[]; teams: boolean; speed: boolean}) {
  const distances = [...new Set(starts.flatMap(r => Object.keys(r.marks).map(Number)))].filter(d=>d!==15).sort((a,b) => a-b);
  const groups = new Map<string,Launch[]>();
  for(const r of [...starts].sort((a,b) => a.grid-b.grid)){
    const key = teams ? r.team : r.driver;
    groups.set(key,[...(groups.get(key) || []),r]);
  }
  // The quickest reading at each distance (shortest time, or highest speed) is marked, so the strongest launch reads at a glance.
  const reading = (group: Launch[], d: number) => {
    const values = group.map(r => r.marks[d]).filter(Boolean);
    return values.length ? Number(speed ? median(values.map(v => v.kmh)).toFixed(0) : median(values.map(v => v.seconds)).toFixed(1)) : null;
  };
  const best = new Map(distances.map(d => {
    const all = Array.from(groups.values(), g => reading(g, d)).filter((v): v is number => v != null);
    return [d, all.length > 1 ? (speed ? Math.max(...all) : Math.min(...all)) : null];
  }));
  const split = (group: Launch[]) => {
    const values=group.filter(r=>r.marks[25] && r.marks[100]).map(r=>r.marks[100].seconds-r.marks[25].seconds);
    return values.length ? median(values).toFixed(2)+(teams?' · '+values.length+'/'+group.length:'') : '—';
  };
  const rows = Array.from(groups, ([name,group]) => [
    <TeamLabel team={{displayName:name,logoTeam:group[0].team}}/>,...(!teams ? ['P'+group[0].grid] : []),
    ...(!speed?[split(group)]:[]),...distances.map(d => {
      const values = group.map(r => r.marks[d]).filter(Boolean);
      if (!values.length) return '—';
      const secMed = median(values.map(v => v.seconds));
      const half = median(values.map(v => v.packet_s)) / 2;
      const value = speed ? median(values.map(v => v.kmh)).toFixed(0) : secMed.toFixed(1);
      const top = best.get(d) != null && Number(value) === best.get(d) && values.length===group.length && (speed || [...groups.values()].every(other => other===group || other.every(r=>!r.marks[d] || r.marks[d].seconds-secMed > half+r.marks[d].packet_s/2)));
      const noisy = !speed && half >= 0.15 * secMed;
      return <span title={!speed ? `±${half.toFixed(2)} s packet quantization bracket` : undefined}>{top ? <b className="start-best" title={speed ? 'Fastest at this distance' : 'Quickest to this distance'}>{value}</b> : value}{noisy && <small className="start-partial explanation-only"> ±{half.toFixed(2)}</small>}{teams && values.length<group.length && <small className="start-partial explanation-only" title={`${values.length} of ${group.length} drivers measured`}> {values.length}/{group.length}</small>}</span>;
    }),...(teams ? [group.length] : [])]);
  const markers = [...(!speed?['25–100 m · s']:[]),...distances.map(d => d+' m')];
  return <DataTable evidenceFrom={teams ? markers.length+1 : undefined}
    headers={teams ? ['Team',...markers,'Starts'] : ['Driver','Grid',...markers]} rows={rows}/>;
}
