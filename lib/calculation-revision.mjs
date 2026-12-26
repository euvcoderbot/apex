// What a calculation file contributes to the data identities (cache, source and backend revisions in
// scripts/sync-static.mjs). Only code that can change a published number counts:
//  - Python comments and blank lines are left out, so explaining code never invalidates prepared data;
//  - server.py's HTTP-only handlers (health check, asset headers, error page, the / redirect) are left out, so
//    editing them never does either;
//  - the site's address in server.py is read as the one it had when the data was first published, so moving the site never does.
// Everything else is the file as sourceRevisionBytes gives it (CRLF line endings, binary files untouched).
import {sourceRevisionBytes} from './source-revision.mjs';

// server.py functions that only shape HTTP responses; none reads or computes data.
export const HTTP_ONLY_HANDLERS = Object.freeze(['health', 'prevent_stale_local_assets', 'unexpected_error', 'frontend_index']);

/** The site's address now, and the one the published data's versions were made with (changed 26 December 2026). */
export const SITE = 'https://app.apexdata.chatgpt.site', FIRST_SITE = 'https://f1apexdata.eufrandota14.chatgpt.site';

/** Python source without comments, trailing spaces or blank lines. Strings (any quotes or prefix) are kept exactly. */
export function pythonLogic(text) {
  let out = '', i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '#') { while (i < n && text[i] !== '\n') i++; continue; }
    if (c === '"' || c === "'") {
      const triple = text.startsWith(c.repeat(3), i), end = triple ? c.repeat(3) : c;
      let j = i + end.length;
      while (j < n && !text.startsWith(end, j)) {
        if (text[j] === '\\') j++;
        else if (!triple && text[j] === '\n') break; // unterminated: stop at the line end
        j++;
      }
      j = Math.min(n, j + end.length);
      out += text.slice(i, j); i = j; continue;
    }
    if (c === '\n') {
      // End of a code line: drop its trailing spaces, and the line itself when nothing but a comment was on it.
      out = out.replace(/[ \t]+$/, '');
      if (out && !out.endsWith('\n')) out += '\n';
      i++; continue;
    }
    out += c; i++;
  }
  out = out.replace(/[ \t]+$/, '');
  return out && !out.endsWith('\n') ? out + '\n' : out;
}

/** server.py without the HTTP-only handlers (decorators included). */
export function withoutHttpOnlyHandlers(text, names = HTTP_ONLY_HANDLERS) {
  const lines = text.split('\n'), keep = [];
  for (let i = 0; i < lines.length; i++) {
    let j = i;
    while (j < lines.length && lines[j].startsWith('@')) j++;
    const match = /^(?:async\s+)?def\s+(\w+)\s*\(/.exec(lines[j] || '');
    if (match && names.includes(match[1]) && (j > i || lines[i].startsWith('def') || lines[i].startsWith('async'))) {
      j++;
      while (j < lines.length && (!lines[j] || /^\s/.test(lines[j]))) j++;
      i = j - 1; continue;
    }
    keep.push(lines[i]);
  }
  return keep.join('\n');
}

export function calculationRevisionBytes(file, bytes) {
  if (!/\.py$/.test(file)) return sourceRevisionBytes(file, bytes);
  let text = pythonLogic(bytes.toString('utf8').replace(/\r\n?/g, '\n'));
  if (/(^|\/)server\.py$/.test(file)) text = withoutHttpOnlyHandlers(text).replaceAll(SITE, FIRST_SITE);
  return sourceRevisionBytes(file, Buffer.from(text));
}
