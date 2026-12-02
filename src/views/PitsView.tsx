import {exactSeconds, finite, fmt, signed} from '../../performance-format.js';
import {BarChart, type BarChartOptions} from '../components/BarChart';
import {Card} from '../components/Card';
import {DataTable, type SortHeaderModel} from '../components/DataTable';
import {SegmentedControl} from '../components/SegmentedControl';
import {EventLabel, TeamLabel, type TeamLike} from '../components/TeamLabel';

type Sample = {mean: number | null; median: number | null; trimmed?: number | null; fastest: number | null; p25: number | null; p75: number | null; ci90?: [number, number] | null; outliers5s?: number; count: number; spread: number | null};
export type PitRow = TeamLike & {team: string; driver?: string; sample: Sample; eventCount: number};
export type PitsViewProps = {
  note: string; serviceNote: string; failures: {name: string; error: string}[]; noStationary: boolean;
  quality: {stationary: number; lane: number; visits: number; refresh: boolean; gaps?: {pack: number; awaiting: number; other: number}};
  isLane: boolean; isDriver: boolean; relativeLane: boolean; chartMetric: string;
  chartRows: (TeamLike & Record<string, unknown>)[]; driverChartRows?: (TeamLike & Record<string, unknown>)[]; chart: BarChartOptions; emptyMessage: string;
  rows: PitRow[]; sort: Record<string, SortHeaderModel>;
  visits: {event: string; team: TeamLike; driver: string; lap: number; stop: number | null; lane: number | null; source: string; evidence: string}[];
};

/** Car performance · Pit stops & pit lane. */
export function PitsView(p: PitsViewProps) {
  const seconds = (n: number | null) => (p.relativeLane ? signed(n, 3, ' s') : fmt(n, 3, ' s'));
  const unit = p.relativeLane ? 'GPs' : 'visits';
  return (
    <>
      <Card title="Pit stops & pit lane" note={p.note}>
        <p className="performance-note">{p.serviceNote}</p>
        {p.failures.length ? (
          <p className="performance-error" role="alert">{p.failures.map(f => `${f.name}: ${f.error}`).join(' · ')}{' '}
            <button type="button" className="performance-explain-toggle" data-pit-retry="">Retry unavailable</button></p>
        ) : null}
        {p.noStationary ? <p className="performance-note">The source has no stationary-at-the-box values for this selection. “—” means unavailable, not a zero-second stop.</p> : null}
        <p className="performance-quality-status">
          <span className="explanation-only">
          {p.quality.stationary} / {p.quality.visits} stationary timings · {p.quality.lane} / {p.quality.visits} lane timings.{' '}
          {p.quality.gaps && p.quality.visits > p.quality.stationary ? <>
            Untimed: {[p.quality.gaps.pack ? `${p.quality.gaps.pack} came in together (likely red flag or safety car; DHL times none)` : '',
              p.quality.gaps.awaiting ? `${p.quality.gaps.awaiting} await DHL's table for that race` : '',
              p.quality.gaps.other ? `${p.quality.gaps.other} single visits (penalty, retirement or repair)` : ''].filter(Boolean).join(' · ')}.{' '}
          </> : null}
          {' '}Consistency (IQR) needs 4 samples. No recorded visit is not a zero-second stop.
          </span>
        </p>
        <div className="performance-pit-controls">
          <div className="performance-scope-toggle" role="group" aria-label="Pit timing measurement">
            <button type="button" data-pit-measure="stop" aria-pressed={!p.isLane} title={p.noStationary ? 'No published stationary times for these visits' : undefined}>Stationary stop</button>
            <button type="button" data-pit-measure="lane" aria-pressed={p.isLane}>Pit lane</button>
          </div>
          <SegmentedControl name="pit-subject" label="Pit timing subject" value={p.isDriver ? 'driver' : 'team'} options={[['team', 'Teams'], ['driver', 'Drivers']]} />
          {p.isLane ? <SegmentedControl name="pit-lane-basis" label="Pit-lane comparison basis" value={p.relativeLane ? 'event' : 'raw'} options={[['raw', 'Raw seconds'], ['event', 'Vs GP median']]} /> : null}
          <SegmentedControl name="pit-chart" label="Pit timing chart statistic" value={p.chartMetric}
            options={[['mean', 'Mean'], ['median', 'Median'], ['fastest', 'Quickest'], ['spread', 'Consistency · IQR'], ['trimmed', '10% trimmed']]} />
          {/* The refresh sits at the end of the controls row rather than alone on a line of its own. */}
          {p.quality.refresh ? <button type="button" className="performance-pit-retry" data-pit-retry="">Refresh missing timing</button> : null}
        </div>
        <p className="performance-note">Median describes a typical stop; mean includes slow stops; quickest shows the best visit; IQR describes consistency. Only confirmed service visits are ranked. Pit-lane time is not inferred pit loss.</p>
        {/* Unranked rows still draw (missing is not zero); only no rows at all is empty. */}
        {p.chartRows.length
          ? p.driverChartRows
            ? <div className="subject-pair">
                <BarChart rows={p.chartRows} options={p.chart} />
                <BarChart rows={p.driverChartRows} options={{...p.chart, title: String(p.chart.title).replace(/Teams$/, 'Drivers')}} />
              </div>
            : <BarChart rows={p.chartRows} options={p.chart} />
          : <p className="section-empty" role="status">{p.emptyMessage}</p>}
        {/* Mean, median, quickest and spread for every entrant: the chart above shows one of them, so the table folds. */}
        <details className="performance-table-fold" open={!p.chartRows.length || undefined}>
        <summary>Values table</summary>
        <DataTable
          evidenceFrom={p.isDriver ? 6 : 5}
          headers={[p.sort.pitName, ...(p.isDriver ? [p.sort.pitTeam] : []), p.sort.pitMean, p.sort.pitMedian, p.sort.pitFastest, p.sort.pitSpread, p.sort.pitCount, p.sort.pitEvents]}
          heat={(['mean', 'median', 'fastest'] as const).map((k, i) => ({col: (p.isDriver ? 2 : 1) + i, values: p.rows.map(r => r.sample[k]), better: 'low' as const}))}
          rows={p.rows.map(r => [
            p.isDriver ? r.driver : <TeamLabel team={r} />, ...(p.isDriver ? [<TeamLabel team={r} />] : []),
            <>{seconds(r.sample.mean)}{!p.isLane && r.sample.outliers5s ? <small className="explanation-only">{r.sample.outliers5s} slow stops &gt;5 s</small> : null}</>,
            <>{seconds(r.sample.median)}{r.sample.ci90 ? <small className="explanation-only">90% CI {seconds(r.sample.ci90[0])}–{seconds(r.sample.ci90[1])}</small> : null}</>,
            seconds(r.sample.fastest),
            finite(r.sample.spread)
              ? <>{fmt(r.sample.spread, 3, ' s')}<small>{fmt(r.sample.p25, 3)}–{fmt(r.sample.p75, 3)} s</small></>
              : <>—<small className="explanation-only">{r.sample.count ? `Needs 4 ${unit} · ${r.sample.count} measured` : 'No timed samples'}</small></>,
            r.sample.count, r.eventCount,
          ])} />
        </details>
      </Card>
      <details className="dashboard-card performance-methods">
        <summary>Exact times for individual pit visits and timing sources</summary>
        <DataTable headers={['Grand Prix', 'Team', 'Driver', 'In-lap', 'Stationary', 'Pit lane', 'Source', 'Visit evidence']}
          rows={p.visits.map(v => [<EventLabel event={v.event} />, <TeamLabel team={v.team} />, v.driver, `L${v.lap}`,
            exactSeconds(v.stop), exactSeconds(v.lane), v.source, v.evidence])} />
      </details>
    </>
  );
}
