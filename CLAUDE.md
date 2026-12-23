# Apex (Apex Data)

The site is `next/`, served at `/apex/`. The previous site (every other page script and stylesheet at the root, and `src/`) is
frozen: it stays available at `/apex/classic/` and gets no new features or restyling. Calculations it shares with the new site
(`next/engine/`, `speed-domain.js`, `performance-format.js`, `lap-rules.js`) must keep giving both the same numbers.
Race pace and tyre wear are the exception: `next/race-pace.js` replaced the old method on the new site only (`scripts/test-race-pace.mjs`).

How the site, Live and deploying work, and where things are: `AGENTS.md`.

## UI work: the Apex design system

Read `docs/apex-design/` before changing anything visible: `README.md` (rules), `01-layout.md` (where things go),
`02-motion.md` (every animation), `tokens.json` (values). It replaces the Linear documents, which describe the classic site only.

- `next/app.css` has one token block per theme. Use its names; never type a colour, a radius or a duration by hand.
- Corners: only `--r-pill`, `--r-cell`, `--r-control`, `--r-card`, `--r-panel` and `--r-full`. Never rounder than the scale.
  Marks of 5px or less are the only exception. `scripts/test-next-design.mjs` checks this.
- Dark is neutral black. Surfaces and shaded cells carry no hue; colour is only ever data.
- Data only: no explanatory sentences on analysis pages, no fold-outs. Keep every value and three decimals on times and gaps.
- Numbers never animate. Honour reduced motion.
- Every chart has one tab stop, arrow, Home and End keys, exact values in words, and Escape to dismiss.
- Look at dark and light, at 1440 and 390 px, with loaded data before calling a visible change done.
