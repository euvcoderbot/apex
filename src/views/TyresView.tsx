import {finite, fmt, signed} from '../../performance-format.js';
import {BarChart, type BarChartOptions} from '../components/BarChart';
import {Card} from '../components/Card';
import {DataTable, type SortHeaderModel} from '../components/DataTable';
import {DivergingBarChart} from '../components/DivergingBarChart';
import {SegmentedControl} from '../components/SegmentedControl';
import {EventLabel, TeamLabel, type TeamLike} from '../components/TeamLabel';
import {TyreStintPlot, type StintPlotModel} from '../components/TyreStintPlot';
import {ValueNote} from '../components/ValueNote';

type Team = TeamLike & {team: string};
type RunMetrics = Record<'start'|'observed'|'warmup'|'late'|'acceleration'|'cliff'|'rivals'|'count'|'initial'|'retention'|'total'|'rate'|'known'|'laps'|'traffic'|'lag'|'traps'|'flagged',number|null> & {forecast: number[]|null};
type Compound = {choices: string[]; value: string; overallLabel: string};
type Picker = {teams: string[]; team: string; drivers: string[]; driver: string; events: string[]; event: string;
  runs: {key: string; label: string}[]; run: string; total: number; teamCount: number};
export type TyresViewProps = {metric: 'age' | 'relative' | 'matched'; subject: 'team' | 'driver'; inspect?: boolean} & (
  | {metric: 'matched'; compound: Compound; season: boolean; energy: boolean;
     rows: {team: Team; n: number; runs: number; laps: number; score: number|null; rank: number[]|null; range: number[]|null;
       raw: number|null; clear: number|null; stable: number|null}[]}
  | {metric: 'relative'; compound: Compound; chart: {rows: Team[]; options: BarChartOptions};
     sort: Record<'team' | 'norm' | 'stints', SortHeaderModel>;
     rows: {team: Team; norm: {value: number | null; provisional: string | null}; ageRange: string; sample: string; observed: number | null;
       fieldSupported: boolean; compound: string; notes: string[]}[]}
  | {metric: 'age'; noGrades: true}
  | {metric: 'age'; noGrades?: false; note: string; compound: Compound; correction: 'raw' | 'fuel'; correctionText: string;
     quality: string; commonCoverage: string | null;
     coverage: {mapped: number; loaded: number; unmapped: number; source: string}; legacy: boolean; joint?: boolean;
     chart: {title: string; rows: (Team & {value: number})[]; extent: number} | null; driverChart?: {title: string; rows: (Team & {value: number})[]; extent: number} | null; emptyMessage: string;
     sort: Record<'name' | 'value' | 'events' | 'stints' | 'laps', SortHeaderModel>;
     rows: {team: Team; value: number | null; shortfall: string | null; events: number; stints: number; laps: number; outliers: number; coverage: string}[];
     comparison?: RunMetrics; picker: Picker | null; plot: StintPlotModel | null;
     fuelSensitivity: {observed: number; scenarios: {rate: number; slope: number}[]; steady: boolean; changesSign: boolean} | null;
     evidence: {team: Team; driver: string; event: string; grade: string; run: string; ages: string; laps: number; trend: string; earlyLate: string;
       error: string; sensitivity: string; status: string; inspect: string | null}[];
     auditOpen: boolean});

function CompoundControl({compound}: {compound: Compound}) {
  return (
    <div className="performance-compound-control">
      <span className="compound-control-label" id="performanceTyreCompoundLabel">Compound</span>
      <div className="performance-tyre-options" role="group" aria-labelledby="performanceTyreCompoundLabel">
        {compound.choices.map(c => <button key={c} type="button" data-tyre-compound={c} aria-pressed={compound.value === c}>{c === 'OVERALL' ? compound.overallLabel : c}</button>)}
      </div>
    </div>
  );
}

function RunEvidence({data: d}: {data: RunMetrics}) {
  const seconds = (v: number|null) => v == null ? '—' : signed(v,3,' s');
  return <section aria-label="Stint performance">
    <h4 className="perf-chart-heading">Stint performance</h4>
    <DataTable headers={['Start pace','Observed / lap','Warm-up / lap','Late / lap','Late minus early','Possible cliff']}
      rows={[[fmt(d.start,3,' s'),seconds(d.observed),seconds(d.warmup),seconds(d.late),seconds(d.acceleration),d.cliff ? 'Age '+d.cliff : '—']]}/>
    <p className="performance-note">Start pace uses the first three screened laps. Warm-up covers ages 1–5 when available. Late pace uses the last five. Phase trends include available traffic corrections.</p>
    <DataTable headers={['Rival teams','Shared laps¹','Starting gap','Gap change','Cumulative gap','Relative / lap']}
      rows={[[d.rivals,d.count ?? '—',seconds(d.initial),seconds(d.retention),seconds(d.total),seconds(d.rate)]]}/>
    <p className="performance-note">¹ Median across comparisons. Gap change compares the last three shared laps with the first three. Positive means time lost.</p>
    <DataTable headers={['Known gaps','Proximity cost','Previous lap cost','Speed flags','Next three laps · estimate']}
      rows={[[d.known+' / '+d.laps,seconds(d.traffic),seconds(d.lag),d.traps ? d.flagged+' / '+d.traps : '—',d.forecast?.map(v=>fmt(v,3,' s')).join(' · ') ?? '—']]}/>
    <p className="performance-note">Traffic estimates use full proximity within a two-second window. Speed flags apply from 2026. The projection blends this run with peers, assuming uninterrupted running on the same set.</p>
  </section>;
}

function RunPicker({picker: p}: {picker: Picker}) {
  const select = (label: string, filter: string, values: {value: string; label: string}[], value: string) => (
    <label>{label}<select data-tyre-plot-filter={filter} defaultValue={value}>
      {values.map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
    </select></label>
  );
  const plain = (list: string[]) => [...new Set(list)].map(v => ({value: v, label: v}));
  return (
    <>
      <div className="performance-tyre-plot-controls">
        {select('Team', 'team', plain(p.teams), p.team)}
        {select('Driver', 'driver', plain(p.drivers), p.driver)}
        {select('Grand Prix', 'event', plain(p.events), p.event)}
        {select('Stint / run', 'run', p.runs.map(r => ({value: r.key, label: r.label})), p.run)}
      </div>
      <p className="performance-quality-status">{p.total} recorded runs from {p.teamCount} teams in this compound selection.</p>
    </>
  );
}

/** Car performance · Tyre trend (tyre-age change, or extra ageing vs matched rivals). */
export function TyresView(p: TyresViewProps) {
  const toolbar = (
    <div className="performance-toolbar performance-tyre-toolbar">
      <SegmentedControl name="tyre-metric" label="Tyre trend measurement" value={p.inspect ? 'stint' : p.metric} options={[['matched', 'Relative degradation'], ['age', 'Tyre-age trend'], ['relative', 'Clean-air diagnostic'], ['stint', 'Inspect a stint']]} />
      {p.metric === 'age' && !p.inspect ? <SegmentedControl name="tyre-subject" label="Tyre trend subject" value={p.subject} options={[['team', 'Teams'], ['driver', 'Drivers']]} /> : null}
    </div>
  );
  if (p.metric === 'matched') {
    const ten = (v: number|null) => v == null ? '—' : signed(10*v, 3, '');
    const chart = p.rows.flatMap(r=>r.score == null ? [] : [{...r.team, value:r.score*10,
      evidenceLabel:r.rank ? 'P'+r.rank.join('–') : r.n+' GPs',
      ci90:r.range ? [r.range[0]*10,r.range[1]*10] as [number,number] : null}]);
    return <Card title="Relative degradation" note="Same compound and race laps, tyre ages within three laps. Each run needs six shared laps per rival and two rival teams. Current and previous traffic are adjusted where supported. Median across races, balanced across drivers and compounds.">
      <div className="performance-card-controls">{toolbar}<CompoundControl compound={p.compound} /></div>
      <p className="performance-quality-status" data-inline-evidence="">Seconds per 10 tyre laps vs rivals · negative means slower pace loss. {p.season ? 'Ranges cover 90% of resampled calendars. Overlapping estimates leave the order uncertain.' : 'Selected races only. Fewer than five GPs give limited evidence.'}</p>
      {chart.length ? <DivergingBarChart title="Pace loss vs rivals · seconds per 10 laps"
        subtitle={p.season ? 'Lower is better · 90% calendar rank ranges' : 'Lower is better · selected races'}
        rows={chart} unit=" s" extent={1}/> : <p className="section-empty">Insufficient shared laps for this selection.</p>}
      <details className="performance-table-fold" open={!chart.length || undefined}><summary>Values table</summary>
      <DataTable headers={['Team','Relative (s/10 laps)',...(p.season ? ['90% range (s)','Rank range'] : []),'GPs','Runs','Dry laps']}
        rows={p.rows.map(r=>[<TeamLabel team={r.team}/>,ten(r.score),
          ...(p.season ? [r.range?.map(ten).join(' to ') ?? '—',r.rank?.join('–') ?? '—'] : []),r.n,r.runs,r.laps])} /></details>
      <p className="performance-note">Observed pace includes driver strategy. {p.season ? 'At least five GPs required. ' : ''}Dry laps count the screened runs, including laps outside the paired comparisons.</p>
      <details><summary>Traffic and speed sensitivity</summary>
        <p className="performance-note">Seconds per 10 laps. Clean pairs require both cars over two seconds clear. Samples vary.{p.energy ? ' The speed check excludes unusual speed traps where recorded. Battery state is unknown.' : ''}</p>
        <DataTable headers={['Team','Adjusted','Unadjusted','Clean pairs',...(p.energy ? ['Speed check'] : [])]}
          rows={p.rows.map(r=>[<TeamLabel team={r.team}/>,ten(r.score),ten(r.raw),ten(r.clear),...(p.energy ? [ten(r.stable)] : [])])}/>
      </details>
    </Card>;
  }
  if (p.metric === 'relative') return (
    <>
      <Card title="Clean-air diagnostic"
        note="Legacy comparison using gaps above 1.5 seconds against overlapping rivals on the same compound. Each compound uses the selected GP statistic; Overall then averages supported compounds equally. P75 is a worse-end GP trend, not the 75th percentile of individual laps. One-compound or short-season results are provisional. Missing values mean no matched three-team cohort, not zero tyre wear. Traffic and management remain limitations.">
        <div className="performance-card-controls">{toolbar}<CompoundControl compound={p.compound} /></div>
        <BarChart rows={p.chart.rows} options={p.chart.options} />
        <DataTable evidenceFrom={2} headers={[p.sort.team, p.sort.norm, 'Observed age range', p.sort.stints, 'Field support', 'Compound mix']}
          heat={[{col: 1, values: p.rows.map(r => r.norm.value), better: 'low'}]}
          rows={p.rows.map(r => [
            <TeamLabel team={r.team} />,
            finite(r.norm.value) ? <ValueNote value={`${r.norm.value! > 0 ? '+' : ''}${fmt(r.norm.value, 3, ' s/lap')}`} note={r.norm.provisional ?? undefined} />
              : <small>Not enough overlapping rival stints</small>,
            r.ageRange,
            <ValueNote value={r.sample} note={r.observed ? `${r.observed} observed stints total` : undefined} />,
            r.fieldSupported ? <span className="perf-tercile-badge is-fast">≥2 overlapping rivals</span> : <span className="perf-tercile-badge is-mid">No matched cohort</span>,
            <>{r.compound}{r.notes.map((n, i) => <small key={i}>{n}</small>)}</>,
          ])} />
      </Card>
    </>
  );
  if (p.noGrades) return (
    <>
      <Card title="Tyre-age performance change" note="Exact C-grade allocations have not been verified for this season. Soft, Medium and Hard change meaning by race, so showing them here as C grades would be misleading.">
        {toolbar}
        <p className="section-empty">No exact-compound tyre-age results for this season. Relative degradation remains available.</p>
      </Card>
    </>
  );
  return (
    <>
      <Card title={p.inspect ? "Individual stint laps" : "Tyre-age performance change"} note={p.note}>
        <div className="performance-card-controls">
        {toolbar}
        <div className="performance-tyre-settings">
        <CompoundControl compound={p.compound} />
        <div className="performance-toolbar performance-tyre-toolbar">
          <SegmentedControl name="tyre-correction" label="Tyre trend fuel correction" value={p.correction} options={[['raw', 'Observed pace'], ['fuel', 'Fuel-adjusted estimate']]} />
          <p className="performance-quality-status">{p.joint ? 'Joint clean-air model estimates shared race-lap evolution from the field instead of applying the fixed fuel constant.' : p.correctionText}<span className="explanation-only"> Screened laps · balanced drivers · median GP trend.</span></p>
        </div>
        </div>
        </div>
        <p className="performance-quality-status explanation-only">{p.quality}</p>
        {p.commonCoverage ? <p className="performance-note">{p.commonCoverage}</p> : null}
        <p className="performance-note">
          Verified C grades for {p.coverage.mapped}/{p.coverage.loaded} loaded races. {p.coverage.unmapped ? `${p.coverage.unmapped} stint${p.coverage.unmapped === 1 ? '' : 's'} without a verified grade excluded. ` : ''}Fewer samples per grade can make rankings less stable.{' '}
          <a href={p.coverage.source} target="_blank" rel="noopener noreferrer">Pirelli allocation sources</a>
        </p>
        {p.legacy ? <p className="performance-note">Some loaded results lack the new curve. Refresh data to obtain the updated fits; missing nonlinear results use the previous linear diagnostic.</p> : null}
        {p.inspect ? <>
          {p.picker ? <RunPicker picker={p.picker} /> : null}
          {p.plot ? <TyreStintPlot model={p.plot} /> : <p className="section-empty">No individual lap readings for this compound selection.</p>}
          {p.comparison ? <RunEvidence data={p.comparison} /> : null}
          {p.picker ? <section aria-label="Fuel sensitivity">
            <h4 className="perf-chart-heading">Fuel sensitivity</h4>
            {p.fuelSensitivity ? <>
              <p className="performance-note">The selected run’s {p.fuelSensitivity.steady ? 'steady-segment' : 'observed'} slope plus each assumed fuel gain. Positive means lap times rise as the tyres age.</p>
              <DataTable headers={['Fuel assumption', 'Slope (s/lap)']}
                rows={[[ 'Observed', signed(p.fuelSensitivity.observed, 3, '')],
                  ...p.fuelSensitivity.scenarios.map(({rate, slope}) => [`+${rate.toFixed(2)} s/lap fuel gain`, signed(slope, 3, '')])]} />
              {p.fuelSensitivity.changesSign ? <p className="performance-quality-status" data-inline-evidence="">Sign depends on fuel assumption.</p> : null}
            </> : <p className="section-empty">No observed slope for this run and lap selection.</p>}
          </section> : null}
        </> : <>
        {p.chart ? <div className={p.driverChart ? 'subject-pair' : undefined}>
          <DivergingBarChart title={p.driverChart ? `${p.chart.title} · Teams` : p.chart.title} subtitle={p.joint ? 'Seconds per lap vs field median · left degrades slower, right degrades faster' : 'Seconds per additional tyre-age lap · left of zero improves, right of zero worsens'} rows={p.chart.rows} unit=" s/lap" extent={p.chart.extent} />
          {p.driverChart ? <DivergingBarChart title={`${p.driverChart.title} · Drivers`} subtitle={p.joint ? 'Seconds per lap vs field median · left degrades slower, right degrades faster' : 'Seconds per additional tyre-age lap · left of zero improves, right of zero worsens'} rows={p.driverChart.rows} unit=" s/lap" extent={p.driverChart.extent} /> : null}
        </div>
          : <p className="section-empty">{p.emptyMessage}</p>}
        {/* The bars above show these values; the table is for exact numbers and evidence, folded unless nothing was charted. */}
        <details className="performance-table-fold" open={!p.chart || undefined}>
          <summary>Values table</summary>
          <DataTable evidenceFrom={2} headers={[p.sort.name, p.sort.value, p.sort.events, p.sort.stints, p.sort.laps, 'Outlier laps removed', 'Coverage']}
            rows={p.rows.map(r => [<TeamLabel team={r.team} />,
              finite(r.value) ? signed(r.value, 3, ' s/lap') : r.shortfall ? <>—<small className="explanation-only">P75 needs {r.shortfall}</small></> : '—',
              r.events, r.stints, r.laps, r.outliers, r.coverage])} />
        </details>
        </>}
        <details className="dashboard-card performance-methods" open={p.auditOpen || undefined}>
          <summary>Stint evidence and early/late trends</summary>
          <p className="performance-note">A run needs six usable laps across at least five tyre-age steps to enter the ranking. Early/late rates need at least six laps in each half. Block sensitivity refits the trend after removing successive groups of adjacent laps; a wide range means sections of the stint strongly influence the result. It needs at least twelve laps. Neither this range nor typical fit error is a confidence interval. Short runs and unmapped compounds are listed but do not enter the ranking. View laps draws the selected run above this table.</p>
          <DataTable headers={['Team', 'Driver', 'Grand Prix', 'Compound', 'Stint / run', 'Observed tyre ages', 'Fit laps', 'Trend', 'Early → late', 'Typical fit error', 'Block sensitivity', 'Evidence', 'Lap plot']}
            rows={p.evidence.map(e => [<TeamLabel team={e.team} />, e.driver, <EventLabel event={e.event} />, e.grade, e.run, e.ages, e.laps, e.trend, e.earlyLate, e.error, e.sensitivity, e.status,
              e.inspect ? <button type="button" className="performance-stint-inspect" data-tyre-run={e.inspect}>View laps</button> : '—'])} />
        </details>
      </Card>
    </>
  );
}
