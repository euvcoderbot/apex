import type {CSSProperties, ReactNode} from 'react';
import {useMemo} from 'react';

/** Sort state computed by car-performance.js (sortHeaderModel), rendered here. */
export type SortHeaderModel = {key: string; label: string; state: 'ascending' | 'descending' | 'none'; group: string; direction: number};
export type Header = string | SortHeaderModel;

const SORT_PATHS = {ascending: 'M3 8 6 5 9 8', descending: 'M3 5 6 8 9 5', none: 'M3 7 6 4 9 7 M3 11 6 14 9 11'};

/** Sortable column header: the page's delegated handler owns the click. */
export function SortHeader({model}: {model: SortHeaderModel}) {
  return (
    <button className={`perf-sort-btn ${model.state !== 'none' ? 'is-sorted' : ''}`.trim()} data-sort-state={model.state}
      data-performance-sort={model.key} data-sort-table={model.group} data-sort-direction={model.direction}
      aria-label={`${model.label}, sort column`} title={`Sort by ${model.label}`} type="button">
      <span>{model.label}</span>
      <svg className="sort-icon" aria-hidden="true" width="12" height="16" viewBox="0 0 12 18" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={SORT_PATHS[model.state]} /></svg>
    </button>
  );
}

/** A shaded column: each row's raw value (null when not measured) and which way is better. Deeper shading is better,
 *  as in the Season tables; the worst value gets none. */
export type HeatColumn = {col: number; values: (number | null | undefined)[]; better: 'high' | 'low'};

function heatColumn({values, better}: HeatColumn) {
  const finite = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const lo = Math.min(...finite), hi = Math.max(...finite);
  if (finite.length < 2 || hi === lo) return () => null;
  return (row: number) => {
    const value = values[row];
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    const share = (value - lo) / (hi - lo);
    return better === 'high' ? share : 1 - share;
  };
}

/** Measurement table (`.performance-table` inside its own scrollable region). */
export function DataTable({headers, rows, heat = [], evidenceFrom = Infinity}: {
  headers: Header[]; rows: ReactNode[][]; heat?: HeatColumn[]; evidenceFrom?: number;
}) {
  const heatByColumn = useMemo(() => new Map(heat.map(column => [column.col, heatColumn(column)])), [heat]);
  return (
    <div className={`performance-table-wrap${headers.length >= 3 && headers.length <= 6 ? ' is-compact-table' : ''}`} tabIndex={0} role="region" aria-label="Measurement table">
      <table className="performance-table">
        <thead><tr>{headers.map((h, i) => (
          <th key={i} scope="col" className={i >= evidenceFrom ? 'explanation-only' : heatByColumn.has(i) ? 'perf-heat-head' : undefined} aria-sort={typeof h === 'object' && h.state !== 'none' ? h.state : undefined}>
            {typeof h === 'object' ? <SortHeader model={h} /> : h}
          </th>
        ))}</tr></thead>
        <tbody>
          {rows.length ? rows.map((row, i) => <tr key={i}>{row.map((cell, j) => {
            const column = heatByColumn.get(j);
            if (j === 0 && !column) return <th key={j} scope="row">{cell}</th>;
            if (!column) return <td key={j} className={j >= evidenceFrom ? 'explanation-only' : undefined}>{cell}</td>;
            const share = column(i);
            return <td key={j} className="perf-heat-cell"><span className="perf-heat-value"
              style={share ? {'--heat': share.toFixed(3)} as CSSProperties : undefined}>{cell}</span></td>;
          })}</tr>)
            : <tr><td colSpan={headers.length} className="section-empty">No eligible data yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
