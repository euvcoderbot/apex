/* Keeps text and lines in the hand-drawn SVG charts at their real size. These charts are drawn on a fixed canvas (viewBox) and
   stretched to their card, so on a wide card an 11 px label would render at 18 px and a 1.5 px line at 2.5 px. This measures
   each chart's stretch and stores it as --chart-scale; the CSS divides font sizes by it, and lines use non-scaling strokes.
   Charts drawn at their real width (session-overview.js) have a scale of 1 and are unaffected. */
(() => {
  const SELECTOR = 'svg.season-chart, svg.trade-off-plot, svg.overview-lap-chart, svg.stint-plot';
  const sized = new WeakSet();
  const measure = svg => {
    const vb = svg.viewBox?.baseVal, box = svg.getBoundingClientRect(), w = box.width;
    if (!vb?.width || !w) return;
    // A chart that keeps its aspect ratio is fitted inside its box: when a height cap binds, the height sets the stretch.
    const fitted = svg.getAttribute('preserveAspectRatio') !== 'none' && vb.height && box.height;
    const scale = fitted ? Math.min(w / vb.width, box.height / vb.height) : w / vb.width;
    svg.style.setProperty('--chart-scale', String(Math.round(scale * 1000) / 1000));
    svg.classList.toggle('is-small', scale < .8);   // drawn small (phones): marks that need room, like round flags, shrink
    // Round labels: every one where the widest fits between its neighbours (measured on screen), every other one where not.
    const labels = [...svg.querySelectorAll('text.x-label')];
    if (labels.length > 1) {
      svg.classList.remove('is-crowded', 'is-very-crowded');
      const boxes = labels.map(t => t.getBoundingClientRect());
      const spacing = Math.min(...boxes.slice(1).map((b, i) => b.left + b.width / 2 - (boxes[i].left + boxes[i].width / 2)));
      const widest = Math.max(...boxes.map(b => b.width)) + 1.5;
      svg.classList.toggle('is-crowded', spacing < widest);
      svg.classList.toggle('is-very-crowded', spacing * 2 < widest);   // every other label would still touch: every fourth
    }
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => requestAnimationFrame(() => entries.forEach(e => measure(e.target)))) : null;
  const scan = () => { for (const svg of document.querySelectorAll(SELECTOR)) if (!sized.has(svg)) { sized.add(svg); measure(svg); observer?.observe(svg); } };
  new MutationObserver(records => { if (records.some(r => r.addedNodes.length)) scan(); }).observe(document.documentElement, {childList: true, subtree: true});
  scan();
})();
