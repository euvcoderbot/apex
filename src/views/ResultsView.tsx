import {avg, finite, fmt} from '../../performance-format.js';
import {BarChart, type BarChartOptions} from '../components/BarChart';
import {Card} from '../components/Card';
import {DataTable, type SortHeaderModel} from '../components/DataTable';
import {CountBadge, RetirementBadge} from '../components/RetirementBadge';
import {SegmentedControl} from '../components/SegmentedControl';
import {EventLabel, TeamLabel, type TeamLike} from '../components/TeamLabel';

export type ResultRow = TeamLike & {
  team: string; points: number | null; racePoints: number | null; sprintPoints: number | null; results?: unknown;
  pointsPerStart: number | null; finishRatePct: number | null; finishRateCi?: [number, number] | null; dnfInclusiveMedian?: number | null; fieldSize?: number;
  mechanicalRatePct: number | null; mechanicalUpperRatePct?: number | null; mechanicalPer1000Laps: number | null;
  positions: number[]; finishes: number; starts: number; completedLaps?: number; lapExposureEntries?: number;
  puRetirements: number; chassisRetirements: number; incidentRetirements: number; otherRetirements: number; unknownRetirements: number;
  retirements: {event: string; driver: string; category: string; cause?: string; verified?: boolean; source?: string; source_url?: string | null}[];
};
export type ResultsViewProps = {
  rows: ResultRow[];           // already sorted by the page's table sort state
  chartMetric: 'points' | 'perStart' | 'finishRate' | 'mechanicalRate' | 'exposure';
  chart: BarChartOptions;      // title, unit, valueKey… chosen by the page
  sort: Record<string, SortHeaderModel>;
};

const MEASURES = [['points', 'Points'], ['perStart', 'Points / start'], ['finishRate', 'Finish rate'], ['mechanicalRate', 'Mechanical retirements']] as const;
const value = (n: number | null | undefined) => (finite(n) ? n : '—');

/** Car performance · Reliability and results. */
export function ResultsView({rows, chartMetric, chart, sort}: ResultsViewProps) {
  // The overview table follows the chart's measure and ordering. Detailed
  // results below retain their independent user-selected table sort.
  const key = (chart.valueKey || 'value') as keyof ResultRow;
  const overview = [...rows].sort((a, b) => {
    const av = a[key], bv = b[key];
    if (!finite(av)) return finite(bv) ? 1 : 0;
    if (!finite(bv)) return -1;
    return chart.invertBest ? Number(bv) - Number(av) : Number(av) - Number(bv);
  });
  return (
    <>
      <Card title="Reliability and results"
        note="Total points include official race and sprint classifications. Points per start, finishes and reliability use races only. Missing sprint classifications leave totals unknown, not zero. Results are not isolated car performance.">
        <div className="performance-results-measure">
          <SegmentedControl name="results-chart" label="Results measure" value={chartMetric} options={MEASURES} />
        </div>
        <div className="results-overview">
        <BarChart rows={overview.map(row => ({...row, evidenceLabel: chartMetric === 'exposure'
          ? `${row.completedLaps ?? 0} laps`
          : `${row.starts} race starts`}))} options={chart} />
        <DataTable headers={['Team', 'Total points', 'Race', 'Sprint', 'Race points / start', 'Finished / starts']}
          heat={[{col: 1, values: overview.map(t => t.points), better: 'high'}, {col: 2, values: overview.map(t => t.racePoints), better: 'high'},
            {col: 3, values: overview.map(t => t.sprintPoints), better: 'high'}, {col: 4, values: overview.map(t => t.pointsPerStart), better: 'high'},
            {col: 5, values: overview.map(t => (t.starts ? t.finishes / t.starts : null)), better: 'high'}]}
          rows={overview.map(t => [<TeamLabel team={t} />, value(t.points), value(t.racePoints), value(t.sprintPoints),
            fmt(t.pointsPerStart, 2), `${t.finishes} / ${t.starts}`])} />
        </div>
        <details className="performance-evidence">
          <summary>Detailed results and reliability</summary>
          <DataTable
            headers={[sort.resultTeam, sort.points, 'Race points', 'Sprint points', sort.pointsPerStart, sort.finish, sort.finishRate,
              sort.mechanicalRate, sort.pu, sort.chassis, sort.incidents, sort.other, sort.mechanicalExposure, 'Official lap exposure']}
            rows={rows.map(t => [
              <TeamLabel team={t} />, t.results && finite(t.points) ? t.points : '—', value(t.racePoints), value(t.sprintPoints),
              fmt(t.pointsPerStart, 3),
              <>{fmt(avg(t.positions), 3)}{finite(t.dnfInclusiveMedian) ? <small className="explanation-only">DNF-inclusive median {t.dnfInclusiveMedian! > (t.fieldSize ?? 20) ? 'DNF' : `P${Math.round(t.dnfInclusiveMedian!)}`}</small> : null}</>,
              <>{`${t.finishes} / ${t.starts}`}{t.finishRateCi ? <small className="explanation-only">95% Wilson CI {(t.finishRateCi[0]*100).toFixed(0)}–{(t.finishRateCi[1]*100).toFixed(0)}%</small> : null}</>,
              <>{fmt(t.mechanicalRatePct, 3, '%')}<small>{t.unknownRetirements} unknown-cause retirements · not counted as mechanical{finite(t.mechanicalUpperRatePct) && t.unknownRetirements > 0 ? ` · up to ${fmt(t.mechanicalUpperRatePct, 1, '%')} if mechanical` : ''}</small></>,
              <CountBadge count={t.puRetirements} kind="pu" />, <CountBadge count={t.chassisRetirements} kind="chassis" />,
              <CountBadge count={t.incidentRetirements} kind="incident" />, <CountBadge count={t.otherRetirements + t.unknownRetirements} kind="other" />,
              fmt(t.mechanicalPer1000Laps, 3), `${t.completedLaps || 0} laps · ${t.lapExposureEntries || 0}/${t.starts} starts covered`,
            ])} />
        </details>
      </Card>
      <Card title="Retirement classifications"
        note="Causes are the reasons reported in each race's Wikipedia classification, used only when the car number, driver and laps completed match the timing data; each links to the page revision it came from. They are reported context, not verified failure analysis. Where no matching report exists the timing status is shown, and a generic Retired status counts as unknown, never as mechanical. DSQ and medical withdrawals do not count as mechanical failures.">
        <DataTable evidenceFrom={5} headers={['Team', 'Event', 'Driver', 'Category', 'Reported cause', 'Source']}
          rows={rows.flatMap(t => t.retirements.map(r => [
            <TeamLabel team={t} />, <EventLabel event={r.event} />, r.driver, <RetirementBadge category={r.category} />,
            <span className="retirement-cause">{r.cause || 'Unclassified retirement'}</span>,
            <>{r.verified !== true && <small>Unverified · </small>}{r.source_url
              ? <a className="perf-link" href={r.source_url} target="_blank" rel="noopener noreferrer" title="The Wikipedia revision this cause was read from">{r.source || 'Wikipedia'} ↗</a>
              : <small className="perf-tercile-badge is-mid">{r.source || 'Official Timing'}</small>}</>,
          ]))} />
      </Card>
    </>
  );
}
