# Full UI/UX pass: execution plan

Branch `redesign/full-pass-960d3c10`, from `codex/linear-audit-84a56112` (960d3c10), which contains all of
`codex/season-2027` (84a56112). Nothing here is deployed, published or merged; performance data and publishing scripts are
not touched.

## Requirements

| ID | Requirement (brief section) |
| --- | --- |
| R1.1–R1.6 | Inspect Home, Session, Car performance, Live, Season and the global controls with real data loaded (1) |
| R2.1 | Type: weights, line heights, tabular numerals (2) |
| R2.2 | Spacing, density, borders, radii (2) |
| R2.3 | Buttons, segments, dropdowns: one look and one set of states (2) |
| R2.4 | Tables: header, sort, row, sticky column (2, 4) |
| R2.5 | Identity marks: photos, logos, flags, colours (2) |
| R2.6 | Conflicts resolved at the owning rule; no new layers or override blocks (2) |
| R3.1 | No excess whitespace, oversized cards or duplicated headings and controls (3) |
| R3.2 | Side-by-side placement, no bar charts stretched on ultrawide screens (3) |
| R3.3 | Related controls grouped, equivalent toggles in the same place (3) |
| R4.1 | Numbers aligned; labels and bars share columns; no needless wrapping or truncation (4) |
| R4.2 | Empty columns and unsupported ranks removed; missing never zero (4) |
| R4.3 | Highlights whole and consistent; sticky headers opaque (4) |
| R4.4 | Charts readable, proportional, keyboard accessible; corner labels apart (4) |
| R5.1 | Explanations, keys and dead controls removed or behind Show explanations; real warnings kept (5) |
| R6.1 | Every control works; scroll position kept; menus in the viewport and closing predictably (6) |
| R6.2 | Dialogs opaque, no overlays over controls, inspector bottom reachable, focus restored (6) |
| R6.3 | Loading, empty, error and partial states (6) |
| R7.1 | Ten viewports from 2560 to 320 px, in-between widths and zoom, portrait and landscape (7) |
| R7.2 | Phone: targets, wrapping, overflow, wide tables (7) |
| R7.3 | Dark, light and Black (7) |
| R8.1 | Gaps, signs, units, plurals, precision, identity and rank direction correct (8) |
| R9.1 | Baselines, matched before/after pairs, regression tests (9) |
| R9.2 | npm test, typecheck, test:visual, Playwright Chromium and WebKit, Linear audit (9) |
| R10.1 | Issue list, gallery, coverage matrix, traceability, limitations, branch and commit (10) |

## Method

1. Baseline copy pinned at 960d3c10; the same states, fixtures and scroll positions are captured from both copies.
2. `scripts/redesign/sweep.mjs` measures every state at every viewport (overflow, clipping, wrapped headers, nested
   scrollers, empty card area, controls covered, targets, type); `functional.mjs` and `interaction-checks.mjs` exercise the controls.
3. Screenshots are read by eye, bottoms of scrollers and open menus included. A view counts only with data in it.
4. Each fix goes to the rule or component that owns the problem, with a regression test when it was a bug.
