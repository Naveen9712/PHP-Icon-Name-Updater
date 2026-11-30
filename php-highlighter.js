/*!
 * PHP Icon Name Updater — PHP / HTML syntax highlighter
 * ---------------------------------------------------------------
 * Dependency-free, single-pass tokenizer for mixed HTML + PHP source.
 * It is used only for DISPLAY. It never changes the text: the tokens of every
 * line concatenate back to exactly that line's original characters.
 *
 * API (window.PHPHighlighter):
 *   splitLines(text)     -> string[]            lines without terminators
 *   tokenizeLines(text)  -> Array<Array<string>> per line: [text, cls, text, cls, ...]
 */
(function (global) {
  'use strict';

  const KEYWORDS = new Set(('abstract and array as break callable case catch class clone const continue declare default do echo ' +
    'else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach ' +
    'function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or ' +
    'print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield').split(' '));
  const CONSTANTS = new Set(['true', 'false', 'null', 'TRUE', 'FALSE', 'NULL', '__DIR__', '__FILE__', '__LINE__', '__CLASS__', '__FUNCTION__', '__METHOD__', '__NAMESPACE__']);

  const RE_TAG_OPEN = /<\/?([A-Za-z][A-Za-z0-9:-]*)/y;
  const RE_WORD = /[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*/y;
  const RE_NUM = /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;
  const RE_VAR = /\$\$?[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*/y;
  const RE_ATTR = /[^\s"'>\/=<]+/y;
  const RE_ENTITY = /&(?:#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/g;

  function isWordStart(c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c > '\x7f';
  }

  /** Returns a flat array of [start, end, cls, start, end, cls, ...] covering the whole text. */
  function tokenize(src) {
    const out = [];
    const n = src.length;
    const push = (s, e, c) => { if (e > s) out.push(s, e, c); };

    function text(s, e) {
      const chunk = src.slice(s, e);
      RE_ENTITY.lastIndex = 0;
      let last = 0;
      let m;
      while ((m = RE_ENTITY.exec(chunk))) {
        push(s + last, s + m.index, 'tk-text');
        push(s + m.index, s + m.index + m[0].length, 'tk-entity');
        last = m.index + m[0].length;
      }
      push(s + last, e, 'tk-text');
    }

    function php(j) {
      const open = src.startsWith('<?php', j) ? 5 : src.startsWith('<?=', j) ? 3 : 2;
      push(j, j + open, 'tk-phptag');
      j += open;
      let plain = j;
      while (j < n) {
        const c = src[j];
        if (c === '?' && src[j + 1] === '>') {
          push(plain, j, 'tk-op');
          push(j, j + 2, 'tk-phptag');
          return j + 2;
        }
        let end = -1;
        let cls = '';
        if (c === '/' && src[j + 1] === '*') {
          const x = src.indexOf('*/', j + 2);
          end = x === -1 ? n : x + 2;
          cls = 'tk-comment';
        } else if ((c === '/' && src[j + 1] === '/') || c === '#') {
          let x = j;
          while (x < n && src[x] !== '\n' && src[x] !== '\r' && !(src[x] === '?' && src[x + 1] === '>')) x++;
          end = x;
          cls = 'tk-comment';
        } else if (c === '"' || c === "'" || c === '`') {
          let x = j + 1;
          while (x < n && src[x] !== c) { if (src[x] === '\\') x++; x++; }
          end = Math.min(n, x + 1);
          cls = 'tk-string';
        } else if (c === '$') {
          RE_VAR.lastIndex = j;
          const m = RE_VAR.exec(src);
          if (m) { end = j + m[0].length; cls = 'tk-var'; }
        } else if (c >= '0' && c <= '9') {
          RE_NUM.lastIndex = j;
          const m = RE_NUM.exec(src);
          end = j + (m ? m[0].length : 1);
          cls = 'tk-number';
        } else if (isWordStart(c)) {
          RE_WORD.lastIndex = j;
          const m = RE_WORD.exec(src);
          end = j + m[0].length;
          const w = m[0];
          if (KEYWORDS.has(w.toLowerCase())) cls = 'tk-keyword';
          else if (CONSTANTS.has(w)) cls = 'tk-const';
          else {
            let x = end;
            while (x < n && (src[x] === ' ' || src[x] === '\t')) x++;
            cls = src[x] === '(' ? 'tk-func' : 'tk-ident';
          }
        }
        if (end > j) {
          push(plain, j, 'tk-op');
          push(j, end, cls);
          j = end;
          plain = j;
        } else {
          j++;
        }
      }
      push(plain, n, 'tk-op');
      return n;
    }

    function tagBody(j) {
      let plain = j;
      let afterEq = false;
      while (j < n) {
        const c = src[j];
        if (c === '<' && src[j + 1] === '?') {
          push(plain, j, 'tk-punct');
          j = php(j);
          plain = j;
          continue;
        }
        if (c === '>') {
          push(plain, j + 1, 'tk-punct');
          return j + 1;
        }
        if (c === '"' || c === "'") {
          push(plain, j, 'tk-punct');
          let x = j + 1;
          let seg = j;
          while (x < n && src[x] !== c) {
            if (src[x] === '<' && src[x + 1] === '?') {
              push(seg, x, 'tk-string');
              x = php(x);
              seg = x;
              continue;
            }
            x++;
          }
          x = Math.min(n, x + 1);
          push(seg, x, 'tk-string');
          j = x;
          plain = j;
          afterEq = false;
          continue;
        }
        if (c === '=') { afterEq = true; j++; continue; }
        if (c === '/' || c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') { j++; continue; }
        RE_ATTR.lastIndex = j;
        const m = RE_ATTR.exec(src);
        if (m) {
          push(plain, j, 'tk-punct');
          push(j, j + m[0].length, afterEq ? 'tk-string' : 'tk-attr');
          j += m[0].length;
          plain = j;
          afterEq = false;
        } else {
          j++;
        }
      }
      push(plain, n, 'tk-punct');
      return n;
    }

    function rawContent(s, e) {
      let j = s;
      while (j < e) {
        const x = src.indexOf('<?', j);
        if (x === -1 || x >= e) { push(j, e, 'tk-raw'); return; }
        push(j, x, 'tk-raw');
        j = php(x);
      }
    }

    let i = 0;
    while (i < n) {
      const lt = src.indexOf('<', i);
      if (lt === -1) { text(i, n); break; }
      if (lt > i) text(i, lt);
      i = lt;
      if (src.startsWith('<!--', i)) {
        const x = src.indexOf('-->', i + 4);
        const e = x === -1 ? n : x + 3;
        push(i, e, 'tk-comment');
        i = e;
        continue;
      }
      if (src[i + 1] === '?') { i = php(i); continue; }
      if (src[i + 1] === '!') {
        const x = src.indexOf('>', i);
        const e = x === -1 ? n : x + 1;
        push(i, e, 'tk-doctype');
        i = e;
        continue;
      }
      RE_TAG_OPEN.lastIndex = i;
      const m = RE_TAG_OPEN.exec(src);
      if (!m) { push(i, i + 1, 'tk-text'); i++; continue; }
      const closing = src[i + 1] === '/';
      const nameStart = i + (closing ? 2 : 1);
      push(i, nameStart, 'tk-punct');
      push(nameStart, i + m[0].length, 'tk-tag');
      i = tagBody(i + m[0].length);
      const name = m[1].toLowerCase();
      if (!closing && (name === 'script' || name === 'style')) {
        const re = new RegExp('</' + name + '\\s*>', 'ig');
        re.lastIndex = i;
        const cm = re.exec(src);
        const e = cm ? cm.index : n;
        rawContent(i, e);
        i = e;
      }
    }
    return out;
  }

  /** [start, end, start, end, ...] for every line, terminators excluded. A trailing newline adds no extra line. */
  function lineRanges(src) {
    const r = [];
    const re = /\r\n|\r|\n/g;
    let last = 0;
    let m;
    while ((m = re.exec(src))) {
      r.push(last, m.index);
      last = re.lastIndex;
    }
    if (last < src.length || r.length === 0) r.push(last, src.length);
    return r;
  }

  function splitLines(src) {
    const r = lineRanges(src);
    const lines = new Array(r.length / 2);
    for (let k = 0; k < r.length; k += 2) lines[k / 2] = src.slice(r[k], r[k + 1]);
    return lines;
  }

  function tokenizeLines(src) {
    const segs = tokenize(src);
    const ranges = lineRanges(src);
    const lines = new Array(ranges.length / 2);
    let k = 0;
    for (let li = 0; li < ranges.length; li += 2) {
      const ls = ranges[li];
      const le = ranges[li + 1];
      const arr = [];
      let cursor = ls;
      while (k < segs.length && segs[k + 1] <= ls) k += 3;
      let j = k;
      while (j < segs.length && segs[j] < le) {
        const s = Math.max(segs[j], ls);
        const e = Math.min(segs[j + 1], le);
        if (s > cursor) arr.push(src.slice(cursor, s), 'tk-text');
        if (e > s) arr.push(src.slice(s, e), segs[j + 2]);
        cursor = Math.max(cursor, e);
        if (segs[j + 1] <= le) j += 3; else break;
      }
      if (cursor < le) arr.push(src.slice(cursor, le), 'tk-text');
      k = j;
      lines[li / 2] = arr;
    }
    return lines;
  }

  const API = { tokenize, tokenizeLines, splitLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  global.PHPHighlighter = API;
})(typeof window !== 'undefined' ? window : globalThis);
