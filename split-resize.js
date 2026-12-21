/* A draggable divider between the page and the right-hand inspector (Session analysis), as in the Claude desktop app.
   Dragging the line sets --linear-inspector, the inspector column's width; everything else follows it: the charts on both
   sides redraw from their own ResizeObservers. The width is remembered (localStorage), double-clicking the line restores the
   default, and the line is a focusable separator: the arrow keys move it 16 px (Shift: 64 px), Home and End go to the limits.
   Desktop only (a fine pointer and the two-column layout from 1200 px); on touch and narrow windows nothing changes. */
(() => {
  const KEY = 'apex.inspectorWidth', MIN = 300, MAIN_MIN = 560, root = document.documentElement;
  const desktop = matchMedia('(min-width: 1200px) and (pointer: fine)');
  let handle = null, main = null, inspector = null;

  const store = {
    get: () => { try { return Number(localStorage.getItem(KEY)) || null; } catch { return null; } },
    set: v => { try { v == null ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, String(Math.round(v))); } catch {} },
  };
  const limits = () => {
    const width = main?.getBoundingClientRect().width || innerWidth;
    return [MIN, Math.max(MIN, Math.min(width * .6, width - MAIN_MIN))];
  };
  const current = () => inspector?.getBoundingClientRect().width || MIN;
  const apply = width => {
    if (width == null) { root.style.removeProperty('--linear-inspector'); }
    else { const [lo, hi] = limits(); width = Math.min(hi, Math.max(lo, width)); root.style.setProperty('--linear-inspector', `${Math.round(width)}px`); }
    if (handle) {
      const [lo, hi] = limits();
      handle.setAttribute('aria-valuemin', String(Math.round(lo))); handle.setAttribute('aria-valuemax', String(Math.round(hi)));
      handle.setAttribute('aria-valuenow', String(Math.round(width ?? current())));
    }
    place();
    return width;
  };
  // The handle sits on the inspector's left edge, the full height of the viewport the inspector occupies.
  const place = () => {
    if (!handle) return;
    const visible = desktop.matches && inspector && inspector.getClientRects().length && getComputedStyle(inspector).position !== 'absolute'
      && main && getComputedStyle(main).gridTemplateColumns.split(' ').length > 1;
    handle.hidden = !visible;
    if (!visible) return;
    const box = inspector.getBoundingClientRect(), top = Math.max(0, box.top);
    handle.style.left = `${box.left - 4}px`;
    handle.style.top = `${top}px`;
    handle.style.height = `${Math.max(0, Math.min(innerHeight, box.bottom) - top)}px`;
  };
  const settle = () => dispatchEvent(new Event('resize'));   // charts that redraw only on window resize catch up once

  const mount = () => {
    main = document.querySelector('body > main#top');
    inspector = document.getElementById('sessionInspector');
    if (!main || !inspector || handle) return;
    handle = document.createElement('div');
    handle.className = 'inspector-resizer';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-label', 'Resize the side panel');
    handle.title = 'Drag to resize · double-click to reset';
    handle.tabIndex = 0;
    document.body.append(handle);

    let start = null, frame = 0, next = null;
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      start = {x: e.clientX, width: current()};
      root.classList.add('is-resizing-inspector');
    });
    handle.addEventListener('pointermove', e => {
      if (!start) return;
      next = start.width + (start.x - e.clientX);   // dragging left widens the inspector
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; apply(next); });
    });
    const end = () => {
      if (!start) return;
      start = null; root.classList.remove('is-resizing-inspector');
      store.set(apply(next ?? current())); next = null; settle();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', () => { store.set(null); apply(null); settle(); });
    handle.addEventListener('keydown', e => {
      const step = e.shiftKey ? 64 : 16, [lo, hi] = limits();
      const to = {ArrowLeft: current() + step, ArrowRight: current() - step, Home: hi, End: lo}[e.key];
      if (to == null) return;
      e.preventDefault();
      store.set(apply(to)); settle();
    });

    const saved = store.get();
    apply(saved);
    new ResizeObserver(() => place()).observe(inspector);
    new ResizeObserver(() => { if (store.get()) apply(store.get()); else place(); }).observe(main);
    addEventListener('scroll', place, {passive: true});
    addEventListener('resize', place);
    desktop.addEventListener?.('change', () => (desktop.matches ? apply(store.get()) : root.style.removeProperty('--linear-inspector'), place()));
    // The session pane switches (overview, laps, telemetry) move or hide the inspector.
    new MutationObserver(place).observe(document.body, {attributes: true, attributeFilter: ['data-session-pane', 'class']});
    new MutationObserver(place).observe(inspector, {attributes: true, attributeFilter: ['hidden', 'style', 'class']});
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
