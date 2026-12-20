import {color, finite, fmt, signed} from '../../performance-format.js';
import {TeamLabel, type TeamLike} from './TeamLabel';
import {useExplanations} from './useExplanations';
import {visibleBarValue} from '../../lib/chart-bar.mjs';

type Row = TeamLike & Record<string, unknown> & {missingReason?: string; traceProvisional?: boolean; coverageLabel?: string; evidenceLabel?: string; evidenceBadge?: string; evidenceWarning?: boolean};
export type BarChartOptions = {
  title?: string; subtitle?: string; valueKey?: string; labelKey?: string; colorKey?: string;
  unit?: string; digits?: number; signedValue?: boolean; zeroBaseline?: boolean;
  preserveSignedValues?: boolean; invertBest?: boolean;
  /** Describe zero for a signed comparison whose values already have a benchmark. */
  benchmark?: string;
  sharedDomain?: [number,number];
  /** Row key holding a [low, high] range for the value (same units, before rebasing): drawn as a whisker. */
  intervalKey?: string;
  evidenceSummary?: string;
  /** Typical lap in seconds: a % gap is also shown as seconds per lap. */
  perLapSeconds?: number | null;
};

/** Evidence counts ("19 GPs") show only on a row whose count differs from the most common one (usually fewer races),
 *  so a full field stays one line per entrant with no repeated count. */
function evidenceNote(rows: {evidenceLabel?: string}[]) {
  const counts = new Map<string, number>();
  for (const r of rows) if (r.evidenceLabel) counts.set(r.evidenceLabel, (counts.get(r.evidenceLabel) || 0) + 1);
  const common = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return {common};
}

/**
 * Ranked horizontal bars (`.performance-chart-card`), the component form of
 * renderHorizontalBarChart in car-performance.js: same scaling, rebasing to
 * the best entrant, and unranked rows for missing values (never zero).
 */
export function barDomain(rows: Row[], options: BarChartOptions) {
  const {valueKey='value',signedValue=true,zeroBaseline=true,preserveSignedValues=false,invertBest=false,intervalKey}=options;
  const valid = (rows || []).filter(r => r && finite(r[valueKey] as number)).map((r): Row & {chart: number} => ({...r, chart: 0}));
  const values = valid.map(r => r[valueKey] as number);
  // Whiskers move with the bar: shifted to best when rebased, or kept exact when preserving signed / raw units.
  const range = (r: Row, shift: number, clampZero: boolean): [number, number] | null => {
    const v = intervalKey ? r[intervalKey] as [number, number] | undefined : undefined;
    if (!v || !finite(v[0]) || !finite(v[1])) return null;
    const lo = v[0] - shift, hi = v[1] - shift;
    return clampZero ? [Math.max(0, lo), Math.max(0, hi)] : [lo, hi];
  };
  const ranges = new Map<Row, [number, number]>();
  if (signedValue && !preserveSignedValues) {
    const best = invertBest ? Math.max(...values) : Math.min(...values);
    for (const r of valid) { const w = !invertBest && range(r, best, true); if (w) ranges.set(r, w); }
    for (const r of valid) r.chart = Math.max(0, invertBest ? best - (r[valueKey] as number) : (r[valueKey] as number) - best);
    valid.sort((a, b) => a.chart - b.chart);
  } else {
    for (const r of valid) { const w = range(r, 0, false); if (w) ranges.set(r, w); }
    for (const r of valid) r.chart = r[valueKey] as number;
    valid.sort((a, b) => invertBest ? b.chart - a.chart : a.chart - b.chart);
  }
  const charted = valid.map(r => r.chart);
  // The bars set the scale. An interval may widen it by at most a quarter of the bars' own span, so one wide interval
  // (a few slow pit stops) cannot squash every bar; longer whiskers run to the edge and their exact ends are in the label.
  const barLo = Math.min(...charted), barHi = Math.max(...charted), reach = 0.25 * Math.max(Math.abs(barHi - Math.min(0, barLo)), 0.001);
  const ends = [...ranges.values()];
  // A dot plot (estimates with ranges, no bars drawn) is scaled to its data, not from zero: stop times of 2.4–3.5 s drawn
  // from 0 s put every dot in the last third of the track. A small margin keeps the lowest range off the edge.
  // Its ranges may widen the scale by a quarter of the dots' own spread.
  const dotPlot = ends.length > 0 && barLo > 0;
  const spread = dotPlot ? 0.25 * Math.max(barHi - barLo, 0.001) : reach;
  const floor = Math.min(barLo, ...ends.map(w => Math.max(w[0], barLo - spread)));
  const lo = dotPlot ? Math.max(0, floor - 0.06 * Math.max(barHi - floor, 0.001))
    : Math.min(zeroBaseline ? 0 : barLo, barLo, ...ends.map(w => Math.max(w[0], barLo - reach)));
  const hi = Math.max(lo + 0.001, barHi, ...ends.map(w => Math.min(w[1], barHi + spread)), preserveSignedValues ? 0 : -Infinity);
  return {lo,hi,ranges,valid,ends};
}

export function BarChart({rows, options = {}}: {rows: Row[]; options?: BarChartOptions}) {
  const explanations = useExplanations();
  const {title = '', subtitle = '', valueKey = 'value', labelKey = 'team', colorKey = 'color', unit = '%', digits = 3,
    signedValue = true, preserveSignedValues = false, perLapSeconds = null,
    } = options;
  // A long unit ('% of lap') is said once, under the title; each value carries only its short form ('%').
  const shortUnit = unit.replace(/ of .*$/, ''), unitNote = shortUnit !== unit ? unit : '';
  const evidence = evidenceNote(rows || []);
  const computed=barDomain(rows,options), {valid}=computed;
  const missing = (rows || []).filter(r => r && !finite(r[valueKey] as number));
  const unranked = missing.map((r, i) => (
    <div key={'missing' + i} className="performance-bar-row is-unranked" title={explanations ? r.missingReason : undefined}
      role="img" data-chart-value={`${title}:${String(r[labelKey] || r.team || r.name || '')}`} tabIndex={!valid.length && i === 0 ? 0 : -1}
      aria-label={`${String(r.displayName || r.team || r.name || r[labelKey] || '')} Unranked`} aria-description={explanations && r.missingReason ? r.missingReason : undefined}>
      <div className="performance-bar-label"><TeamLabel team={r} /></div>
      <div className="performance-bar-track" />
      <span className="performance-bar-val">Unranked</span>
    </div>
  ));
  if (!valid.length) return missing.length ? (
    <div className="performance-chart-card"><h4 className="perf-chart-heading">{title}</h4>
      <div className="performance-bars">{unranked}</div></div>
  ) : null;

  const {ranges,ends,lo: localLo,hi: localHi}=computed;
  const lo=options.sharedDomain?.[0] ?? localLo, hi=options.sharedDomain?.[1] ?? localHi;
  const span = Math.max(0.0001, hi - lo);
  const zero = (-lo / span) * 100;

  return (
    // A long list (drivers) is laid out in two columns where the card is wide enough (season-style.css container query),
    // so it stands as tall as the teams beside it.
    <div className={`performance-chart-card${(rows || []).length > 14 ? ' is-long' : ''}`}>
      {title ? (
        <div className="perf-chart-header"><div className="perf-chart-title-group">
          <h4 className="perf-chart-heading">{title}</h4>
          {subtitle || unitNote ? <span className="perf-chart-sub">{subtitle || unitNote}</span> : null}
        </div></div>
      ) : null}
      {/* Data only: no key ("Dot = estimate · Line = 90% range"), coverage or evidence sentences above the rows. The
          range and evidence of each row stay in its tooltip and accessible description. */}
      <div className="performance-bars" data-intervals={ranges.size ? 'true' : undefined}>
        {valid.map((r, i) => {
          const value = r.chart, plotted = visibleBarValue(value, digits), position = ((plotted - lo) / span) * 100;
          const left = preserveSignedValues ? Math.min(zero, position) : 0;
          const width = preserveSignedValues ? Math.abs(position - zero) : Math.min(100, Math.max(0, position));
          const display = preserveSignedValues ? signed(value, digits, shortUnit) : signedValue
            ? (value <= 0.00001 ? fmt(0, digits, shortUnit) : `+${fmt(value, digits, shortUnit)}`) : fmt(value, digits, shortUnit);
          const gain = signedValue ? (preserveSignedValues ? (value < 0 ? 'is-gain' : 'is-loss') : value <= 0.00001 ? 'is-gain' : 'is-loss') : '';
          const label = String(r[labelKey] || r.team || r.name || '');
          const whisker = ranges.get(r);
          const badge = r.evidenceBadge ?? (r.evidenceLabel !== evidence.common ? r.evidenceLabel : '');
          const seconds = perLapSeconds && unit === '%' && signedValue && !preserveSignedValues && value > 0.00001 ? value / 100 * perLapSeconds : null;
          // The row is named by its own visible content (name, any evidence badge shown, value), so voice control and
          // screen readers always match what is on screen, with or without explanations; the estimate, range and notes
          // follow as its description.
          const details = [seconds != null ? `About ${seconds.toFixed(2)} s per lap` : '', whisker ? `90% ${signedValue ? 'GP-resample range' : 'interval'} ${fmt(whisker[0], digits, unit)} to ${fmt(whisker[1], digits, unit)}` : '',
            plotted === 0 && value !== 0 ? `Exact change ${value}${unit}; below displayed precision` : '', explanations && r.traceProvisional ? 'Provisional: source gaps over 0.6 s; inspect corner evidence' : '',
            explanations && r.evidenceLabel && r.evidenceLabel !== badge ? r.evidenceLabel : ''].filter(Boolean).join(' · ');
          const summary = `${label}: ${display}${seconds != null ? ` (about ${seconds.toFixed(2)} s per lap)` : ''}${whisker ? ` · 90% ${signedValue ? 'GP-resample range' : 'interval'} ${fmt(whisker[0], digits, unit)} to ${fmt(whisker[1], digits, unit)}` : ''}${plotted === 0 && value !== 0 ? ` · Exact change ${value}${unit}; below displayed precision` : ''}${r.evidenceBadge ? ' · ' + r.evidenceBadge : ''}${explanations && r.traceProvisional ? ' · Provisional: source gaps over 0.6 s; inspect corner evidence' : ''}${explanations && r.evidenceLabel ? ' · ' + r.evidenceLabel : ''}`;
          return (
            <div key={label + i} className="performance-bar-row"
              title={summary + " · Select to pin across charts"} data-tip={summary} role="button" aria-pressed="false" aria-description={`${details ? details + '. ' : ''}Select to pin across charts. Select again or press Escape to clear.`} data-chart-value={`${title}:${label}`} data-entrant={label} tabIndex={i === 0 ? 0 : -1}>
              <div className="performance-bar-label rank-label"><TeamLabel team={r} />{badge ? <small className={r.evidenceWarning ? 'rank-evidence is-warning' : 'rank-evidence'}>{badge}</small> : null}</div>
              <div className="performance-bar-track">
                {preserveSignedValues ? <i className="performance-zero" style={{left: `${zero.toFixed(2)}%`}} /> : null}
                <i className="performance-bar" data-dir={preserveSignedValues && plotted < 0 ? 'neg' : 'pos'} style={{'--bar-color': color(r[colorKey] as string), left: `${left.toFixed(2)}%`, width: `${width.toFixed(2)}%`} as React.CSSProperties} />
                {whisker ? (() => { const from = Math.min(hi, Math.max(lo, whisker[0])), to = Math.max(lo, Math.min(hi, whisker[1]));
                  return <i className="performance-bar-range" aria-hidden="true"
                    data-low={whisker[0] < lo ? 'clipped' : undefined} data-high={whisker[1] > hi ? 'clipped' : undefined} style={{left: `${((from - lo) / span * 100).toFixed(2)}%`, width: `${(Math.max(0, to - from) / span * 100).toFixed(2)}%`}} />; })() : null}
              </div>
              <span className={`performance-bar-val ${gain}${r.traceProvisional ? ' is-provisional' : ''}`.trim()}>
                {display}
              </span>
            </div>
          );
        })}
        {unranked}
      </div>
    </div>
  );
}
