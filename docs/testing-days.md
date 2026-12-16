# Pre-season testing

Season → Calendar → Testing selects a season, week and day. Session analysis lists testing before R1. Load the second day on the same circuit to retain compared laps from the first. The week and day belong to the comparison identity. The Barcelona private window in 2026 does not change Bahrain's week numbering.

## Coverage and sources

The archived date list in scripts/build-testing.py includes Barcelona from 2018, Bahrain from 2021 and the private Barcelona window in 2026. A calendar entry doesn't establish that a team drove that day. [F1's 2026 dates](https://www.formula1.com/en/latest/article/all-the-key-pre-season-dates-for-f1-2026.78yHe2X9REWIH1RXjCQoaJ) describe the private window. Older sessions without a usable timing stream remain calendar-only. The public FastF1 test feed starts with Bahrain in March 2022 in this archive.

Run from the project root with the project's Python environment and FastF1 cache.

```
python scripts/build-testing.py --years 2026 2025 2024 2023 2022
python scripts/build-testing.py --require-coverage
python scripts/check-testing.py
node scripts/sync-static.mjs
```

Use --dates YYYY-MM-DD with --years to retry an individual date. Use --refresh to replace already prepared days. A calendar-only build without --years reads the files on disk. The coverage check requires each expected FastF1 day. The second check decompresses each pack, checks session identity and lap numbers and counts missing trace coverage. Run both before release. The local archive is under assets/data/testing and is separate from published race and performance manifests. For an approved production release, run node scripts/publish-testing.mjs <Site-checkout> from the full repository after coverage validation. This signs immutable testing blobs in local-telemetry, verifies their SHA-256 digests, and writes a testing-only index with the file map to the Site checkout. Ship that index with the Site code. Do not copy local .gz files into Site source or overwrite the mapped index with the local calendar. No race, session or performance index is rewritten.

FastF1 supplies the lap timing, car packets, position stream, circuit information and weather where available. Day packs use the same session parser as normal sessions. Each driver file maps lap number to UTC start in milliseconds and rows of elapsed milliseconds, speed, throttle, brake, rpm, gear, DRS, X and Y. When circuit metadata is missing, markers from the same week and circuit key are projected onto the selected lap’s own X/Y samples. Reference distances and times are never carried over. Position interpolation uses the same bracketing limits as Session analysis. The viewer integrates speed on the packet clock and applies its normal distance and alignment processing. No interpolated samples are added to fill gaps. For a misplaced pit exit after the end of a timed lap, the recorded crossing can be used only when start, finish and lap duration agree within a millisecond.

## Interpretation

Timed mileage uses non-deleted timed laps times nominal circuit length and excludes untimed running. Best laps, long runs and hourly summaries also exclude in/out laps. Long-run change is the median of the last three flying laps minus the first three within a stint, with at least six laps. Fuel, traffic and run plans are unknown. This is an observed change, not a tyre model. A reported retirement needs an explicit status. Unreported stops and missing weather remain unknown. A driver listed without laps can be on the entry list without driving.

For 2027 the existing preseason schedule feeds both views. The archive job matches the session by timestamp, with a same-day source-key fallback for testing start time changes. Normal completion, classification, mirroring, lap and driver pack checks still apply. The scheduled job and public data publishing are independent of the historical build. Do not treat a future testing session as captured until both the session and telemetry entries are present.
