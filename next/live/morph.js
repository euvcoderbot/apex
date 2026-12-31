// Puts new HTML into an element by changing only what differs, so focus, scrolling, an open menu and half-typed text survive.
const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.dataset?.key || '') === (b.dataset?.key || '');
function patch(a, b) {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  if (a.isEqualNode(b)) return;
  // A table made smaller to fit its card (fit() in app.js) keeps that size: its new HTML knows nothing of it.
  const fitted = a.dataset?.row && a.style.getPropertyValue('--min') === b.style.getPropertyValue('--min'), kept = name => fitted && (name === 'style' || name === 'data-row');
  for (const {name, value} of b.attributes) if (a.getAttribute(name) !== value && !kept(name)) a.setAttribute(name, value);
  for (const {name} of [...a.attributes]) if (!b.hasAttribute(name) && !kept(name)) a.removeAttribute(name);
  if (a.nodeName !== 'SELECT' || a !== document.activeElement) children(a, b);
}
function children(a, b) {
  let at = a.firstChild; const next = [...b.childNodes], keyed = next.some(x => x.dataset?.key) ? new Map([...a.children].filter(x => x.dataset?.key).map(x => [x.dataset.key, x])) : null;
  for (const want of next) {
    const key = want.dataset?.key, held = key && keyed.get(key);
    if (held && held !== at) { a.insertBefore(held, at); patch(held, want); continue; }
    if (at && same(at, want)) { const now = at; at = at.nextSibling; patch(now, want); } else a.insertBefore(want, at);
  }
  while (at) { const gone = at; at = at.nextSibling; gone.remove(); }
}
export function morph(element, html) {
  if (!element || element.morphed === html) return; const t = document.createElement('template'); t.innerHTML = html; children(element, t.content); element.morphed = html;
}
