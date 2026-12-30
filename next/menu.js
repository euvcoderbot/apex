// The drop-down: one list for every choice on the site, the same in every browser. The page holds a plain select, which keeps the value and tells of a change; this draws what is seen.
import {$, $$, esc, plain, faceOf, icon} from './core.js';

const LONG = 12; // From this many choices on, the list can be searched.
let open = null;

/** Brings a closed drop-down in line with its select, after a value was set from the page. */
export function syncMenu(select) {
  const face = select?.closest('.select')?.querySelector('.face'); if (!face) return;
  const own = select.selectedOptions[0]; face.innerHTML = faceOf(own?.dataset.face || own?.textContent || '', own?.dataset.mark || ''); face.classList.toggle('empty', Boolean(own?.dataset.face));
}
export function closeMenu(back = false) {
  if (!open) return; const {box, face} = open; open = null; box.remove(); face.setAttribute('aria-expanded', 'false'); if (back) face.focus({preventScroll: true});
}
function show(select, face) {
  // No one is a choice only once someone has been chosen.
  closeMenu(); const every = [...select.options].filter(o => !o.hidden && !(o.dataset.face && o.selected)), long = every.length > LONG, box = document.createElement('div'), name = face.getAttribute('aria-label') || '';
  box.className = `menu-list${every.length > LONG && every.length <= LONG * 3 && every.some(o => o.dataset.mark) ? ' two' : ''}`; box.innerHTML = `${long ? `<label class="menu-find">${icon('find', 14)}<input type="search" role="combobox" aria-expanded="true" aria-controls="menu-options" aria-label="Search" placeholder="Search" autocomplete="off" spellcheck="false"></label>` : ''}<div class="menu-options" id="menu-options" role="listbox" aria-label="${esc(name)}" tabindex="-1"></div>`;
  const list = $('.menu-options', box), input = $('input', box), keys = input || list; let shown = [], at = 0, typed = '', typing;
  const mark = (i, near = true) => { at = Math.max(0, Math.min(shown.length - 1, i)); $$('[role=option]', list).forEach((o, j) => o.classList.toggle('at', j === at)); const o = $(`#menu-${at}`, list); if (o) { keys.setAttribute('aria-activedescendant', o.id); if (near) o.scrollIntoView({block: 'nearest'}); } };
  const draw = () => {
    const words = plain(input?.value || '').split(/\s+/).filter(Boolean); shown = every.filter(o => words.every(w => plain(o.textContent + ' ' + (o.dataset.words || '')).includes(w))); let group = null;
    list.innerHTML = shown.map((o, i) => { const own = o.parentElement.label || ''; const title = own !== group && own ? `<div class="menu-group" role="presentation">${esc(own)}</div>` : ''; group = own; return `${title}<div role="option" id="menu-${i}" data-i="${i}"${o.dataset.face ? ' class="none"' : ''} aria-selected="${o.selected}">${o.dataset.face ? icon('close', 12) : o.dataset.mark || ''}<span>${esc(o.textContent)}</span>${o.selected ? icon('check', 14) : ''}</div>`; }).join('') || '<p class="mu">No match</p>';
    // Two columns read down, then across, and are as long as each other.
    list.style.setProperty('--rows', Math.ceil(shown.filter(o => !o.dataset.face).length / 2));
    mark(words.length ? 0 : Math.max(0, shown.findIndex(o => o.selected)));
  };
  const take = i => { const o = shown[i]; if (!o) return; const same = o.selected; closeMenu(true); if (same) return; select.value = o.value; select.dispatchEvent(new Event('change', {bubbles: true})); };
  box.addEventListener('pointerdown', e => { if (e.target !== input) e.preventDefault(); });
  box.addEventListener('click', e => { const o = e.target.closest('[role=option]'); if (o) take(Number(o.dataset.i)); });
  box.addEventListener('pointermove', e => { const o = e.target.closest('[role=option]'); if (o && Number(o.dataset.i) !== at) mark(Number(o.dataset.i), false); });
  input?.addEventListener('input', draw);
  box.addEventListener('keydown', e => {
    const step = {ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8}[e.key];
    const beside = {ArrowRight: 1, ArrowLeft: -1}[e.key] * Number(list.style.getPropertyValue('--rows'));
    if (step) { e.preventDefault(); mark(at + step); } else if (beside && box.classList.contains('two') && list.scrollWidth && innerWidth > 600 && !(input?.value)) { e.preventDefault(); if (shown[at + beside]) mark(at + beside); } else if (e.key === 'Home' && !input) { e.preventDefault(); mark(0); } else if (e.key === 'End' && !input) { e.preventDefault(); mark(shown.length - 1); }
    else if (e.key === 'Enter' || (e.key === ' ' && !input)) { e.preventDefault(); take(at); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); } else if (e.key === 'Tab') closeMenu(true);
    else if (!input && e.key.length === 1 && !e.ctrlKey && !e.metaKey) { clearTimeout(typing); typed += plain(e.key); typing = setTimeout(() => { typed = ''; }, 700); const i = shown.findIndex(o => plain(o.textContent).split(/\s+/).some(w => w.startsWith(typed)) || plain(o.textContent).startsWith(typed)); if (i >= 0) mark(i); }
  });
  // Inside a dialog the list belongs to it; everywhere else it stands over the page.
  (face.closest('dialog') || document.body).append(box); face.setAttribute('aria-expanded', 'true'); open = {box, face, select}; draw(); place(); keys.focus({preventScroll: true});
}
function place() {
  if (!open) return; const {box, face} = open, r = face.getBoundingClientRect(), room = [innerHeight - r.bottom - 14, r.top - 14], below = room[0] >= Math.min(320, box.scrollHeight) || room[0] >= room[1];
  box.style.minWidth = `${Math.round(Math.max(r.width, 150))}px`; box.style.maxHeight = `${Math.round(Math.min(560, room[below ? 0 : 1]))}px`; const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - w - 8, r.left)))}px`; box.style.top = `${Math.round(below ? r.bottom + 6 : r.top - 6 - h)}px`;
}
document.addEventListener('click', e => { const face = e.target.closest?.('.select .face'); if (!face) return; const select = face.parentElement.querySelector('select'), mine = open?.face === face; if (mine) closeMenu(true); else show(select, face); });
document.addEventListener('keydown', e => { const face = e.target.closest?.('.select .face'); if (face && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); show(face.parentElement.querySelector('select'), face); } });
document.addEventListener('pointerdown', e => { if (open && !open.box.contains(e.target) && !open.face.contains(e.target)) closeMenu(); });
document.addEventListener('change', e => { if (e.target.matches?.('.select select')) syncMenu(e.target); }, true);
addEventListener('resize', () => closeMenu()); addEventListener('popstate', () => closeMenu());
addEventListener('scroll', e => { if (open && !open.box.contains(e.target)) { if (open.face.isConnected) place(); else closeMenu(); } }, {capture: true, passive: true});
