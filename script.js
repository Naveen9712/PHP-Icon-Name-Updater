/*!
 * PHP Icon Name Updater
 * ---------------------------------------------------------------
 * Runs 100% inside the browser:
 *   - The uploaded file is read with the File API and never leaves the machine.
 *   - PHP is never executed. No external requests are made.
 *   - The output is produced by splicing the ORIGINAL BYTES of the file, so
 *     everything outside the permitted filename ranges is byte-for-byte identical.
 *
 * Structure:
 *   1. CONFIG              – section headings / name element / defaults
 *   2. Engine (DOM-free)   – decoding, masking, parsing, matching, editing, verification
 *   3. UI                  – dashboard wiring (only runs when a document exists)
 */
(function (global) {
  'use strict';

  /* ================================================================
   * 1. CONFIGURATION
   * ================================================================ */
  const CONFIG = Object.freeze({
    // Headings are compared after stripping tags, decoding entities,
    // collapsing whitespace and trimming. Matching is case-insensitive.
    sections: Object.freeze([
      { key: 'topics', label: 'Topics We Cover', short: 'Topics', heading: /^topics we cover$/i },
      { key: 'industries', label: 'Industries', short: 'Industries', heading: /^industries$/i }
    ]),
    nameTag: 'h6',               // element holding the topic / industry name
    nameClass: 'topics-name',    // class that element must carry
    defaultExtension: '.png',    // used only when the current src has no extension
    maxFileSize: 10 * 1024 * 1024
  });

  const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'keygen', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea']);
  const TAG_PATTERN = '<(\\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"\']|"[^"]*"|\'[^\']*\')*)>';
  const ATTR_PATTERN = '([^\\s"\'>\\/=]+)(?:\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s"\'=<>`]+)))?';
  const UNSAFE_NAME_CHARS = /[\/\\:*?"<>|#\u0000-\u001F\u007F]/g;
  const EXTENSION_RE = /^\.[A-Za-z0-9]{1,5}$/;
  const INVISIBLE_CHARS = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;

  const STATUS_LABEL = Object.freeze({
    'found': 'Found',
    'not-found': 'Not Found',
    'empty': 'Found (no cards)',
    'ambiguous': 'Ambiguous'
  });

  const NAMED_ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0', ensp: '\u2002', emsp: '\u2003',
    thinsp: '\u2009', ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201A',
    ldquo: '\u201C', rdquo: '\u201D', bdquo: '\u201E', hellip: '\u2026', bull: '\u2022', middot: '\u00B7',
    copy: '\u00A9', reg: '\u00AE', trade: '\u2122', deg: '\u00B0', times: '\u00D7', divide: '\u00F7',
    laquo: '\u00AB', raquo: '\u00BB', euro: '\u20AC', pound: '\u00A3', yen: '\u00A5', cent: '\u00A2',
    sect: '\u00A7', para: '\u00B6', plusmn: '\u00B1', frac12: '\u00BD', frac14: '\u00BC', frac34: '\u00BE',
    eacute: '\u00E9', egrave: '\u00E8', aacute: '\u00E1', agrave: '\u00E0', oacute: '\u00F3', uacute: '\u00FA',
    iacute: '\u00ED', ntilde: '\u00F1', ccedil: '\u00E7', uuml: '\u00FC', ouml: '\u00F6', auml: '\u00E4',
    szlig: '\u00DF', zwj: '\u200D', zwnj: '\u200C', shy: '\u00AD'
  };

  /* ================================================================
   * 2. ENGINE
   * ================================================================ */

  /* ---------- Encoding ---------- */

  function decodeBytes(bytes) {
    const hasBOM = bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;
    try {
      // ignoreBOM keeps a BOM in the string so offsets map 1:1 back to the bytes.
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      return { text, mode: 'utf8', label: hasBOM ? 'UTF-8 (with BOM)' : 'UTF-8' };
    } catch (_) {
      // Not valid UTF-8: map every byte to one char so offsets equal byte offsets.
      let text = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        text += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
      }
      return { text, mode: 'latin1', label: 'Non-UTF-8 (byte-preserving mode)' };
    }
  }

  function encodeText(str, mode) {
    if (mode === 'utf8') return new TextEncoder().encode(str);
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c > 0xFF) throw new Error('Character U+' + c.toString(16).toUpperCase() + ' cannot be written in this file encoding.');
      out[i] = c;
    }
    return out;
  }

  /** Replace only the edit ranges inside the original byte array. */
  function spliceBytes(bytes, text, edits, mode) {
    const ranges = [];
    let charPos = 0;
    let bytePos = 0;
    const byteLen = (s) => (mode === 'utf8' ? new TextEncoder().encode(s).length : s.length);
    for (const e of edits) {
      bytePos += byteLen(text.slice(charPos, e.start));
      const bs = bytePos;
      bytePos += byteLen(text.slice(e.start, e.end));
      const be = bytePos;
      charPos = e.end;
      ranges.push({ bs, be, data: encodeText(e.newText, mode) });
    }
    let total = bytes.length;
    for (const r of ranges) total += r.data.length - (r.be - r.bs);
    const out = new Uint8Array(total);
    let src = 0;
    let dst = 0;
    for (const r of ranges) {
      out.set(bytes.subarray(src, r.bs), dst);
      dst += r.bs - src;
      out.set(r.data, dst);
      dst += r.data.length;
      src = r.be;
    }
    out.set(bytes.subarray(src), dst);
    return { bytes: out, ranges };
  }

  /* ---------- Text helpers ---------- */

  let decoderEl = null;
  function domDecode(s) {
    if (typeof document === 'undefined') return s;
    if (!decoderEl) decoderEl = document.createElement('textarea');
    decoderEl.innerHTML = s;
    return decoderEl.value;
  }

  function decodeEntities(str) {
    if (str.indexOf('&') === -1) return str;
    return str.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{0,31});?/g, function (match, body) {
      if (body[0] === '#') {
        const hex = body[1] === 'x' || body[1] === 'X';
        const cp = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
        if (!cp || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return '\uFFFD';
        return String.fromCodePoint(cp);
      }
      if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)) return NAMED_ENTITIES[body];
      return domDecode(match);
    });
  }

  function normalizeSpaces(s) {
    return s.replace(INVISIBLE_CHARS, '').replace(/\s+/g, ' ').trim();
  }

  /** Rendered text of an HTML fragment: comments and tags removed, entities decoded, whitespace collapsed. */
  function visibleText(fragment) {
    const noComments = fragment.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    const noTags = noComments.replace(/<br\b[^>]*>/gi, ' ').replace(/<\/?[a-zA-Z][^>]*>/g, '');
    return normalizeSpaces(decodeEntities(noTags));
  }

  function buildLineIndex(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 10) starts.push(i + 1);
      else if (c === 13 && text.charCodeAt(i + 1) !== 10) starts.push(i + 1);
    }
    return starts;
  }

  function lineAt(starts, offset) {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  }

  function countLines(text) {
    if (!text.length) return 0;
    const starts = buildLineIndex(text);
    return starts[starts.length - 1] === text.length ? starts.length - 1 : starts.length;
  }

  function detectLineEnding(text) {
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    const cr = (text.match(/\r(?!\n)/g) || []).length;
    const kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean);
    if (!kinds.length) return 'None (single line)';
    if (kinds.length > 1) return 'Mixed (' + kinds.join(' + ') + ')';
    return kinds[0] === 'CRLF' ? 'CRLF (Windows)' : kinds[0] === 'LF' ? 'LF (Unix)' : 'CR';
  }

  /* ---------- Masking: PHP blocks and HTML comments ---------- */

  /**
   * Returns a same-length copy of the text where every PHP block (<? ... ?>)
   * and HTML comment (<!-- ... -->) is replaced with spaces (line breaks kept).
   * All structure detection runs on this masked copy, so commented-out
   * sections and PHP code can never be matched or edited.
   */
  function buildMask(text) {
    const regions = [];
    const n = text.length;
    let i = 0;
    while (i < n) {
      const lt = text.indexOf('<', i);
      if (lt === -1) break;
      if (text.startsWith('<!--', lt)) {
        const close = text.indexOf('-->', lt + 4);
        const end = close === -1 ? n : close + 3;
        regions.push({ start: lt, end, type: 'comment' });
        i = end;
      } else if (text.charCodeAt(lt + 1) === 63 /* ? */) {
        const close = text.indexOf('?>', lt + 2);
        const end = close === -1 ? n : close + 2;
        regions.push({ start: lt, end, type: 'php' });
        i = end;
      } else {
        i = lt + 1;
      }
    }
    let masked = '';
    let last = 0;
    for (const r of regions) {
      masked += text.slice(last, r.start) + text.slice(r.start, r.end).replace(/[^\r\n]/g, ' ');
      last = r.end;
    }
    masked += text.slice(last);
    return { masked, regions };
  }

  function overlapsRegion(regions, start, end, type) {
    for (const r of regions) {
      if (type && r.type !== type) continue;
      if (r.start < end && r.end > start) return true;
    }
    return false;
  }

  /* ---------- Lightweight source-position HTML parser ---------- */

  function parseTree(masked) {
    const root = { name: '#root', start: 0, openEnd: 0, closeStart: masked.length, end: masked.length, children: [], parent: null };
    const stack = [root];
    const all = [];
    const re = new RegExp(TAG_PATTERN, 'g');
    let m;
    while ((m = re.exec(masked))) {
      const isClose = m[1] === '/';
      const name = m[2].toLowerCase();
      const start = m.index;
      const end = re.lastIndex;

      if (isClose) {
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].name !== name) continue;
          while (stack.length > k + 1) {
            const implicitNode = stack.pop();
            implicitNode.closeStart = start;
            implicitNode.end = start;
            implicitNode.implicit = true;
          }
          const node = stack.pop();
          node.closeStart = start;
          node.end = end;
          break;
        }
        continue;
      }

      const parent = stack[stack.length - 1];
      const node = {
        name, start, openEnd: end, attrsStart: start + 1 + m[2].length,
        closeStart: null, end: null, children: [], parent
      };
      parent.children.push(node);
      all.push(node);

      if (VOID_TAGS.has(name) || /\/\s*$/.test(m[3])) {
        node.closeStart = end;
        node.end = end;
        continue;
      }
      if (RAW_TEXT_TAGS.has(name)) {
        const closeRe = new RegExp('</' + name + '\\s*>', 'ig');
        closeRe.lastIndex = end;
        const cm = closeRe.exec(masked);
        if (cm) {
          node.closeStart = cm.index;
          node.end = cm.index + cm[0].length;
        } else {
          node.closeStart = node.end = masked.length;
          node.unclosed = true;
        }
        re.lastIndex = node.end;
        continue;
      }
      stack.push(node);
    }
    while (stack.length > 1) {
      const node = stack.pop();
      node.closeStart = node.end = masked.length;
      node.unclosed = true;
    }
    return { root, all };
  }

  function within(inner, outer) {
    return inner !== outer && inner.start >= outer.start && inner.end <= outer.end;
  }

  function parseAttrs(ctx, node) {
    if (node._attrs) return node._attrs;
    const base = node.attrsStart;
    const str = ctx.masked.slice(base, node.openEnd - 1);
    const re = new RegExp(ATTR_PATTERN, 'g');
    const out = [];
    let m;
    while ((m = re.exec(str))) {
      const a = { name: m[1].toLowerCase(), hasValue: false, quote: '', valueStart: -1, valueEnd: -1 };
      if (m[2] !== undefined || m[3] !== undefined) {
        const val = m[2] !== undefined ? m[2] : m[3];
        a.quote = m[2] !== undefined ? '"' : "'";
        a.valueEnd = base + m.index + m[0].length - 1;
        a.valueStart = a.valueEnd - val.length;
        a.hasValue = true;
      } else if (m[4] !== undefined) {
        a.valueEnd = base + m.index + m[0].length;
        a.valueStart = a.valueEnd - m[4].length;
        a.hasValue = true;
      }
      out.push(a);
    }
    node._attrs = out;
    return out;
  }

  function classList(ctx, node) {
    if (node._classes) return node._classes;
    const attr = parseAttrs(ctx, node).find((a) => a.name === 'class' && a.hasValue);
    node._classes = attr ? ctx.masked.slice(attr.valueStart, attr.valueEnd).split(/\s+/).filter(Boolean) : [];
    return node._classes;
  }

  function hasClass(ctx, node, cls) {
    return classList(ctx, node).indexOf(cls) !== -1;
  }

  function signature(ctx, node) {
    return node.name + '|' + classList(ctx, node).slice().sort().join(' ');
  }

  /* ---------- Section detection ---------- */

  function resolveRegion(heading, otherHeadings, nameNodes) {
    const containsOther = (node) => otherHeadings.some((h) => within(h, node));
    // Preferred: the nearest enclosing <section> element.
    for (let a = heading.parent; a && a.name !== '#root'; a = a.parent) {
      if (a.name === 'section') {
        if (!containsOther(a)) return { node: a, method: '<section> element' };
        break;
      }
    }
    // Fallback: the smallest ancestor that holds name cards but no other target heading.
    for (let a = heading.parent; a && a.name !== '#root'; a = a.parent) {
      if (containsOther(a)) break;
      if (nameNodes.some((n) => within(n, a))) return { node: a, method: 'nearest <' + a.name + '> container' };
    }
    return null;
  }

  /* ---------- Card matching ---------- */

  /**
   * Walk up from the name element until an ancestor contains an <img>.
   * Climbing stops (no guessing) when the next ancestor:
   *   - contains more than one name element, or
   *   - is a repeating list container (another child with the same tag+classes
   *     that holds an image or a name, i.e. a sibling card).
   */
  function matchCard(ctx, nameNode, regionNode, nameNodes, images) {
    let cur = nameNode;
    for (;;) {
      const imgs = images.filter((i) => within(i, cur));
      if (imgs.length) return { card: cur, imgs };
      if (cur === regionNode || !cur.parent || cur.parent.name === '#root') return { card: cur, imgs: [] };
      const parent = cur.parent;
      if (parent !== regionNode && !within(parent, regionNode)) return { card: cur, imgs: [] };
      if (nameNodes.filter((n) => within(n, parent)).length > 1) return { card: cur, imgs: [] };
      const sig = signature(ctx, cur);
      const siblingCard = parent.children.some((c) => c !== cur && signature(ctx, c) === sig &&
        (images.some((i) => i === c || within(i, c)) || nameNodes.some((n) => within(n, c))));
      if (siblingCard) return { card: cur, imgs: [] };
      cur = parent;
    }
  }

  function extractName(ctx, nameNode) {
    if (nameNode.unclosed || nameNode.implicit) {
      return { error: 'The <' + CONFIG.nameTag + ' class="' + CONFIG.nameClass + '"> tag is not properly closed — skipped.' };
    }
    const s = nameNode.openEnd;
    const e = nameNode.closeStart;
    if (overlapsRegion(ctx.regions, s, e, 'php')) {
      return { error: 'The name contains PHP code, so its final text is unknown — skipped.', name: visibleText(ctx.masked.slice(s, e)) };
    }
    const name = visibleText(ctx.text.slice(s, e));
    if (!name) return { error: 'The <' + CONFIG.nameTag + ' class="' + CONFIG.nameClass + '"> element is empty — skipped.' };
    return { name };
  }

  function analyzeSrc(ctx, img) {
    const attrs = parseAttrs(ctx, img);
    const srcAttrs = attrs.filter((a) => a.name === 'src');
    if (!srcAttrs.length) return { error: 'The icon <img> has no src attribute — skipped.' };
    if (srcAttrs.length > 1) return { error: 'The icon <img> has more than one src attribute — skipped.' };
    const a = srcAttrs[0];
    if (!a.hasValue) return { error: 'The icon <img> src attribute has no value — skipped.' };
    const value = ctx.text.slice(a.valueStart, a.valueEnd);
    if (overlapsRegion(ctx.regions, a.valueStart, a.valueEnd)) {
      return { error: 'The image src contains PHP code or a comment, so the final path is unknown — skipped.', value };
    }
    if (!value.trim()) return { error: 'The icon <img> src is empty — skipped.', value };
    if (/^\s*data:/i.test(value)) return { error: 'The image uses an inline data: URI, not a filename — skipped.', value: 'data:…' };

    const q = value.search(/[?#]/);
    const pathPart = q === -1 ? value : value.slice(0, q);
    const slash = Math.max(pathPart.lastIndexOf('/'), pathPart.lastIndexOf('\\'));
    const rawBase = pathPart.slice(slash + 1).replace(/\s+$/, '');
    const leadingWs = slash === -1 ? rawBase.match(/^\s*/)[0].length : 0;
    const base = rawBase.slice(leadingWs);
    if (!base) return { error: 'The image src does not end with a filename — skipped.', value };

    const dot = base.lastIndexOf('.');
    let stem = base;
    let ext = '';
    if (dot > 0 && EXTENSION_RE.test(base.slice(dot))) {
      stem = base.slice(0, dot);
      ext = base.slice(dot);
    }
    const stemStart = a.valueStart + slash + 1 + leadingWs;
    return {
      value, quote: a.quote, base, stem, ext,
      dir: value.slice(0, slash + 1),
      stemStart, stemEnd: stemStart + stem.length,
      srcAttr: a,
      hasSrcset: attrs.some((x) => x.name === 'srcset')
    };
  }

  function sameName(stem, name) {
    if (stem === name) return true;
    const decoded = decodeEntities(stem);
    if (decoded === name) return true;
    try { if (decodeURIComponent(decoded) === name) return true; } catch (_) { /* not URI-encoded */ }
    return false;
  }

  function uniqueChars(matches) {
    return Array.from(new Set(matches)).map((c) => (c.charCodeAt(0) < 32 ? 'control character' : c)).join(' ');
  }

  function processCard(ctx, def, region, nameNode, nameNodes, images, claimed, seenImages) {
    const row = {
      section: def.short, sectionKey: def.key, line: lineAt(ctx.lineIndex, nameNode.start),
      name: '', originalFile: '', originalSrc: '', updatedFile: '', status: 'skipped', reason: '', notes: []
    };
    if (claimed.has(nameNode)) {
      row.reason = 'This card was already assigned to the ' + claimed.get(nameNode) + ' section — skipped.';
      return row;
    }
    claimed.set(nameNode, def.label);

    const nameInfo = extractName(ctx, nameNode);
    row.name = nameInfo.name || '';
    const card = matchCard(ctx, nameNode, region.node, nameNodes, images);
    card.imgs.forEach((i) => seenImages.add(i));

    if (card.imgs.length === 1) {
      const pre = analyzeSrc(ctx, card.imgs[0]);
      row.originalFile = pre.base || pre.value || '';
      row.originalSrc = pre.value || '';
      row.imageLine = lineAt(ctx.lineIndex, card.imgs[0].start);
    }
    if (nameInfo.error) { row.reason = nameInfo.error; return row; }
    if (!card.imgs.length) { row.reason = 'No <img> was found inside this card — skipped.'; return row; }
    if (card.imgs.length > 1) {
      row.reason = card.imgs.length + ' images were found inside this card, so the icon cannot be identified unambiguously — skipped.';
      return row;
    }

    const img = card.imgs[0];
    const src = analyzeSrc(ctx, img);
    if (src.error) { row.reason = src.error; return row; }

    const name = nameInfo.name;
    const newFile = name + (src.ext || CONFIG.defaultExtension);
    if (src.hasSrcset) row.notes.push('This <img> also has a srcset attribute — srcset is not modified.');

    if (sameName(src.stem, name) && src.ext) {
      row.status = 'synced';
      row.updatedFile = src.base;
      return row;
    }

    const unsafe = name.match(UNSAFE_NAME_CHARS);
    if (unsafe) {
      row.reason = 'The name contains characters that are not valid in a filename / URL (' + uniqueChars(unsafe) + ') — skipped.';
      return row;
    }
    if (src.quote === "'" && name.indexOf("'") !== -1) {
      row.reason = 'The name contains an apostrophe but the src attribute uses single quotes — skipped to avoid breaking the HTML.';
      return row;
    }
    if (!src.quote && /[\s"'=<>`]/.test(name)) {
      row.reason = 'The src attribute is not quoted, so a name containing spaces or quotes cannot be written safely — skipped.';
      return row;
    }
    if (/&#?[a-zA-Z0-9]+;/.test(name)) {
      row.reason = 'The name contains text that a browser would read as an HTML entity inside src — skipped.';
      return row;
    }
    if (ctx.mode === 'latin1' && /[^\x00-\xFF]/.test(name)) {
      row.reason = 'The name contains characters that cannot be stored in this file\'s encoding — skipped.';
      return row;
    }
    if (name.indexOf('%') !== -1) row.notes.push('The name contains "%". Make sure the icon on the server is named exactly the same.');

    row.status = 'updated';
    row.updatedFile = newFile;
    row.edit = {
      start: src.stemStart,
      end: src.stemEnd,
      newText: src.ext ? name : name + CONFIG.defaultExtension,
      quote: src.quote,
      img,
      srcAttr: src.srcAttr,
      region: region.node,
      sectionKey: def.key,
      line: lineAt(ctx.lineIndex, src.stemStart)
    };
    return row;
  }

  /* ---------- Analysis ---------- */

  function analyze(bytes, fileName) {
    const dec = decodeBytes(bytes);
    const text = dec.text;
    const lineIndex = buildLineIndex(text);
    const mask = buildMask(text);
    const tree = parseTree(mask.masked);
    const ctx = { text, masked: mask.masked, regions: mask.regions, all: tree.all, lineIndex, mode: dec.mode };

    const result = {
      fileName,
      size: bytes.length,
      encoding: dec.label,
      mode: dec.mode,
      lineEnding: detectLineEnding(text),
      lineCount: countLines(text),
      phpBlocks: mask.regions.filter((r) => r.type === 'php').length,
      comments: mask.regions.filter((r) => r.type === 'comment').length,
      sections: {},
      rows: [],
      edits: [],
      unmatchedImages: [],
      messages: [],
      stats: {},
      _bytes: bytes,
      _ctx: ctx
    };
    const msg = (type, textMsg) => result.messages.push({ type, text: textMsg });

    const nameNodes = tree.all.filter((n) => n.name === CONFIG.nameTag && hasClass(ctx, n, CONFIG.nameClass));
    const images = tree.all.filter((n) => n.name === 'img');

    // Find heading candidates for each target section.
    const candidates = {};
    CONFIG.sections.forEach((d) => { candidates[d.key] = []; });
    for (const n of tree.all) {
      if (!/^h[1-6]$/.test(n.name) || n.closeStart == null || n.unclosed) continue;
      if (hasClass(ctx, n, CONFIG.nameClass)) continue;
      const t = visibleText(ctx.masked.slice(n.openEnd, n.closeStart));
      for (const d of CONFIG.sections) if (d.heading.test(t)) candidates[d.key].push(n);
    }

    const claimed = new Map();
    for (const d of CONFIG.sections) {
      const sec = {
        key: d.key, label: d.label, short: d.short, status: 'not-found',
        headingLine: null, startLine: null, endLine: null, method: '',
        cardCount: 0, matched: 0, updated: 0, synced: 0, skipped: 0
      };
      result.sections[d.key] = sec;
      const cands = candidates[d.key];
      if (!cands.length) {
        msg('warning', '"' + d.label + '" section was not found. No heading with that exact text exists outside comments and PHP code.');
        continue;
      }
      const otherHeadings = CONFIG.sections.filter((o) => o.key !== d.key).reduce((acc, o) => acc.concat(candidates[o.key]), []);
      const resolved = cands.map((h) => ({ heading: h, region: resolveRegion(h, otherHeadings, nameNodes) }));
      const withCards = resolved.filter((r) => r.region && nameNodes.some((n) => within(n, r.region.node)));
      const unique = Array.from(new Map(withCards.map((r) => [r.region.node, r])).values());

      if (unique.length > 1) {
        sec.status = 'ambiguous';
        const lines = unique.map((u) => lineAt(lineIndex, u.heading.start)).join(', ');
        msg('error', 'Found ' + unique.length + ' separate "' + d.label + '" sections (headings on lines ' + lines + '). This section was skipped to avoid guessing.');
        continue;
      }
      if (!unique.length) {
        sec.status = 'empty';
        sec.headingLine = lineAt(lineIndex, cands[0].start);
        msg('warning', '"' + d.label + '" heading found on line ' + sec.headingLine + ', but no <' + CONFIG.nameTag + ' class="' + CONFIG.nameClass + '"> cards were found in its section.');
        continue;
      }

      const chosen = unique[0];
      sec.status = 'found';
      sec.headingLine = lineAt(lineIndex, chosen.heading.start);
      sec.startLine = lineAt(lineIndex, chosen.region.node.start);
      sec.endLine = lineAt(lineIndex, Math.max(chosen.region.node.start, chosen.region.node.end - 1));
      sec.method = chosen.region.method;
      if (chosen.region.node.unclosed) msg('warning', 'The "' + d.label + '" container is not closed before the end of the file. Results may include content after it.');

      const regionNames = nameNodes.filter((n) => within(n, chosen.region.node));
      sec.cardCount = regionNames.length;
      const seen = new Set();
      for (const nn of regionNames) {
        result.rows.push(processCard(ctx, d, chosen.region, nn, nameNodes, images, claimed, seen));
      }
      images.filter((i) => within(i, chosen.region.node) && !seen.has(i)).forEach((i) => {
        const pre = analyzeSrc(ctx, i);
        result.unmatchedImages.push({ section: d.short, line: lineAt(lineIndex, i.start), src: pre.value || '(no src)' });
      });
    }

    // Duplicate names (same text => same icon file).
    const byName = new Map();
    result.rows.filter((r) => r.status !== 'skipped').forEach((r) => {
      if (!byName.has(r.name)) byName.set(r.name, []);
      byName.get(r.name).push(r);
    });
    byName.forEach((list) => {
      if (list.length < 2) return;
      list.forEach((r) => {
        const others = list.filter((o) => o !== r).map((o) => o.section + ' line ' + o.line).join(', ');
        r.notes.push('Duplicate name — also used on ' + others + '. Both cards will point to the same icon file.');
      });
    });

    // Per-section counts and totals.
    result.rows.forEach((r) => {
      const s = result.sections[r.sectionKey];
      if (r.status === 'updated') { s.updated++; s.matched++; }
      else if (r.status === 'synced') { s.synced++; s.matched++; }
      else s.skipped++;
    });
    result.edits = result.rows.filter((r) => r.status === 'updated').map((r) => r.edit);

    const secs = CONFIG.sections.map((d) => result.sections[d.key]);
    const found = secs.filter((s) => s.status === 'found');
    const skippedRows = result.rows.filter((r) => r.status === 'skipped');
    result.stats = {
      topics: result.sections.topics ? result.sections.topics.cardCount : 0,
      industries: result.sections.industries ? result.sections.industries.cardCount : 0,
      matched: result.rows.filter((r) => r.status !== 'skipped').length,
      updated: result.edits.length,
      synced: result.rows.filter((r) => r.status === 'synced').length,
      skipped: skippedRows.length,
      unmatchedImages: result.unmatchedImages.length,
      ambiguousSections: secs.filter((s) => s.status === 'ambiguous').length,
      problems: skippedRows.length + result.unmatchedImages.length + secs.filter((s) => s.status !== 'found').length
    };
    result.canProcess = found.length > 0;

    if (!found.length) {
      msg('error', 'Neither "Topics We Cover" nor "Industries" could be processed. The file will not be modified.');
    } else {
      found.forEach((s) => msg('info', '"' + s.label + '" found on line ' + s.headingLine + ' (' + s.method + ', lines ' + s.startLine + '–' + s.endLine + '): ' + s.cardCount + ' card(s).'));
    }
    skippedRows.forEach((r) => msg('warning', r.section + ' · line ' + r.line + (r.name ? ' · "' + r.name + '"' : '') + ': ' + r.reason));
    result.unmatchedImages.forEach((u) => msg('warning', u.section + ' · line ' + u.line + ': image "' + u.src + '" has no matching topic/industry name — skipped (not guessed).'));
    return result;
  }

  /* ---------- Output + verification ---------- */

  function tokenize(text) {
    const mask = buildMask(text);
    const tokens = [];
    const re = new RegExp(TAG_PATTERN, 'g');
    let m;
    let last = 0;
    while ((m = re.exec(mask.masked))) {
      if (m.index > last) tokens.push({ s: last, e: m.index, tag: false });
      tokens.push({ s: m.index, e: re.lastIndex, tag: true, name: m[2].toLowerCase(), close: m[1] === '/' });
      last = re.lastIndex;
    }
    if (last < mask.masked.length) tokens.push({ s: last, e: mask.masked.length, tag: false });
    return { tokens, regions: mask.regions };
  }

  function findToken(tokens, offset) {
    let lo = 0;
    let hi = tokens.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offset < tokens[mid].s) hi = mid - 1;
      else if (offset >= tokens[mid].e) lo = mid + 1;
      else return mid;
    }
    return -1;
  }

  function lineText(text, starts, line) {
    const s = starts[line - 1];
    const e = line < starts.length ? starts[line] : text.length;
    return text.slice(s, e).replace(/[\r\n]+$/, '');
  }

  /**
   * Builds and verifies the updated file.
   * options.edits (optional): apply only this subset of a.edits (used when the
   * user accepts/rejects individual change blocks). Every subset goes through
   * exactly the same safety checks as the full set.
   */
  function buildOutput(a, options) {
    const ctx = a._ctx;
    const checks = [];
    const check = (ok, label, detail) => { checks.push({ ok: !!ok, label, detail: detail || '' }); return !!ok; };
    const subset = options && Array.isArray(options.edits) ? options.edits : null;
    const edits = (subset || a.edits).slice().sort((x, y) => x.start - y.start);
    const secs = CONFIG.sections.map((d) => a.sections[d.key]);

    // 1. Sections inspected
    check(secs.some((s) => s.status === 'found'), 'Target sections inspected',
      secs.map((s) => s.label + ': ' + STATUS_LABEL[s.status]).join(' · '));

    if (subset && subset.some((e) => a.edits.indexOf(e) === -1)) {
      check(false, 'Edits restricted to permitted filename ranges', 'A requested edit is not one of the planned filename edits.');
      return { ok: false, checks, editCount: edits.length, diff: [] };
    }

    if (!edits.length) {
      return { ok: checks.every((c) => c.ok), noChanges: true, checks, editCount: 0, diff: [] };
    }

    // 2. Every edit is inside a permitted filename range
    let scopeOk = true;
    let scopeDetail = 'All ' + edits.length + ' edit(s) sit inside the src filename of an icon <img> within a target section.';
    for (let i = 0; i < edits.length && scopeOk; i++) {
      const e = edits[i];
      const prev = edits[i - 1];
      const at = ' (line ' + e.line + ')';
      if (prev && e.start < prev.end) { scopeOk = false; scopeDetail = 'Overlapping edits detected' + at; }
      else if (e.img.name !== 'img') { scopeOk = false; scopeDetail = 'Edit target is not an <img> tag' + at; }
      else if (!within(e.img, e.region)) { scopeOk = false; scopeDetail = 'Edit is outside its target section' + at; }
      else if (!(e.start >= e.srcAttr.valueStart && e.end <= e.srcAttr.valueEnd)) { scopeOk = false; scopeDetail = 'Edit is outside the src attribute value' + at; }
      else if (overlapsRegion(ctx.regions, e.start, e.end)) { scopeOk = false; scopeDetail = 'Edit touches PHP code or a comment' + at; }
      else if (/[\/\\?#]/.test(ctx.text.slice(e.start, e.end)) ||
        !(e.start === e.srcAttr.valueStart || /[\/\\\s]/.test(ctx.text[e.start - 1]))) {
        scopeOk = false; scopeDetail = 'Edit is not limited to the filename portion of src (directory path would change)' + at;
      }
      else if (/[<>\r\n"]/.test(e.newText) || (e.quote && e.newText.indexOf(e.quote) !== -1)) { scopeOk = false; scopeDetail = 'Replacement text contains characters that could alter HTML structure' + at; }
    }
    check(scopeOk, 'Edits restricted to permitted filename ranges', scopeDetail);
    if (!scopeOk) return { ok: false, checks, editCount: edits.length, diff: [] };

    // 3. Build text and bytes
    let newText = '';
    let last = 0;
    for (const e of edits) { newText += ctx.text.slice(last, e.start) + e.newText; last = e.end; }
    newText += ctx.text.slice(last);

    let spliced;
    try {
      spliced = spliceBytes(a._bytes, ctx.text, edits, a.mode);
    } catch (err) {
      check(false, 'Original encoding preserved', err.message);
      return { ok: false, checks, editCount: edits.length, diff: [] };
    }
    const out = spliced.bytes;

    // 4. Byte-level comparison outside the edit ranges
    const orig = a._bytes;
    let byteOk = true;
    let posO = 0;
    let posN = 0;
    const sameBytes = (aArr, aStart, bArr, bStart, len) => {
      for (let i = 0; i < len; i++) if (aArr[aStart + i] !== bArr[bStart + i]) return false;
      return true;
    };
    for (const r of spliced.ranges) {
      const len = r.bs - posO;
      if (!sameBytes(orig, posO, out, posN, len)) { byteOk = false; break; }
      posN += len + r.data.length;
      posO = r.be;
    }
    if (byteOk) {
      const tail = orig.length - posO;
      byteOk = out.length - posN === tail && sameBytes(orig, posO, out, posN, tail);
    }
    const untouched = orig.length - spliced.ranges.reduce((s, r) => s + (r.be - r.bs), 0);
    check(byteOk, 'All other bytes identical', untouched.toLocaleString() + ' of ' + orig.length.toLocaleString() + ' original bytes verified unchanged (' + a.encoding + ', ' + a.lineEnding + ').');

    // 5. Round trip
    const rt = decodeBytes(out);
    check(rt.mode === a.mode && rt.text === newText, 'Encoding preserved', 'Updated file decodes as ' + rt.label + ' and matches the expected text.');

    // 6. Structural token comparison
    const tOld = tokenize(ctx.text);
    const tNew = tokenize(newText);
    let tokOk = tOld.tokens.length === tNew.tokens.length;
    let tokDetail = tokOk ? '' : 'Tag/text token count changed (' + tOld.tokens.length + ' → ' + tNew.tokens.length + ').';
    let changed = 0;
    const editByToken = new Map();
    edits.forEach((e) => editByToken.set(findToken(tOld.tokens, e.start), e));
    if (tokOk) {
      for (let i = 0; i < tOld.tokens.length; i++) {
        const o = tOld.tokens[i];
        const n = tNew.tokens[i];
        const os = ctx.text.slice(o.s, o.e);
        const ns = newText.slice(n.s, n.e);
        if (os === ns) continue;
        const e = editByToken.get(i);
        const where = 'line ' + lineAt(ctx.lineIndex, o.s);
        if (!e || !o.tag || o.name !== 'img' || n.name !== 'img' || o.close || n.close) {
          tokOk = false; tokDetail = 'Unexpected difference outside an icon <img> tag near ' + where + '.'; break;
        }
        const expected = os.slice(0, e.start - o.s) + e.newText + os.slice(e.end - o.s);
        if (ns !== expected) { tokOk = false; tokDetail = 'Unexpected difference inside an <img> tag near ' + where + '.'; break; }
        changed++;
      }
    }
    if (tokOk && changed !== edits.length) { tokOk = false; tokDetail = changed + ' tag(s) changed, but ' + edits.length + ' edit(s) were planned.'; }
    check(tokOk, 'Only icon <img> src filenames differ', tokOk ? tOld.tokens.length.toLocaleString() + ' tags/text blocks compared; ' + changed + ' <img> tag(s) differ, only inside the filename.' : tokDetail);

    // 7. PHP + comments untouched
    const regText = (t, regs) => regs.map((r) => r.type + ':' + t.slice(r.start, r.end));
    const rOld = regText(ctx.text, tOld.regions);
    const rNew = regText(newText, tNew.regions);
    const regOk = rOld.length === rNew.length && rOld.every((v, i) => v === rNew[i]);
    check(regOk, 'PHP code and comments untouched', a.phpBlocks + ' PHP block(s) and ' + a.comments + ' comment(s) are identical.');

    // 8. Re-scan of the updated file
    const re = analyze(out, a.fileName);
    const sameSections = CONFIG.sections.every((d) => re.sections[d.key].status === a.sections[d.key].status && re.sections[d.key].cardCount === a.sections[d.key].cardCount);
    const sameNames = re.rows.length === a.rows.length && re.rows.every((r, i) => r.name === a.rows[i].name);
    const expectedPending = a.edits.length - edits.length; // > 0 only when a subset was applied
    const allSynced = re.edits.length === expectedPending && re.stats.synced === a.stats.synced + edits.length;
    check(sameSections && sameNames && allSynced, 'Re-scan of updated file',
      (sameSections ? 'Same sections and card counts. ' : 'Section detection changed! ') +
      (sameNames ? 'Topic/industry names unchanged. ' : 'Names changed! ') +
      re.stats.synced + ' icon(s) now synchronized, ' + re.edits.length + ' pending.');

    // 9. Line count
    const lc = countLines(newText);
    check(lc === a.lineCount, 'Line count unchanged', a.lineCount + ' → ' + lc + ' lines.');

    const newStarts = buildLineIndex(newText);
    const diffLines = Array.from(new Set(edits.map((e) => e.line))).sort((x, y) => x - y);
    const diff = diffLines.map((line) => ({
      line,
      before: lineText(ctx.text, ctx.lineIndex, line).trim(),
      after: lineText(newText, newStarts, line).trim()
    }));

    return {
      ok: checks.every((c) => c.ok),
      noChanges: false,
      checks,
      editCount: edits.length,
      bytes: out,
      text: newText,
      diff,
      sizeBefore: orig.length,
      sizeAfter: out.length
    };
  }

  function validateFile(name, size, bytes) {
    const errors = [];
    if (!/\.php$/i.test(name)) errors.push('Only .php files are accepted. "' + name + '" is not a PHP file.');
    if (size === 0) errors.push('The file is empty.');
    if (size > CONFIG.maxFileSize) errors.push('The file is larger than ' + (CONFIG.maxFileSize / 1048576) + ' MB.');
    if (bytes && bytes.indexOf(0) !== -1) errors.push('The file contains binary data (NUL bytes) and does not look like a PHP/HTML text file.');
    if (bytes && !errors.length) {
      const head = new TextDecoder('utf-8').decode(bytes.subarray(0, 65536));
      if (head.indexOf('<') === -1) errors.push('The file does not contain any HTML or PHP tags.');
    }
    return errors;
  }

  const Engine = { CONFIG, analyze, buildOutput, validateFile, decodeBytes, buildMask, visibleText, STATUS_LABEL };

  /* ================================================================
   * 3. UI
   * ================================================================ */

  function initUI() {
    const $ = (id) => document.getElementById(id);
    const els = {
      dropzone: $('dropzone'), fileInput: $('fileInput'), browseBtn: $('browseBtn'),
      fileInfo: $('fileInfo'), fileName: $('fileName'), fileMeta: $('fileMeta'), replaceBtn: $('replaceBtn'),
      detectGrid: $('detectGrid'), detectBadge: $('detectBadge'),
      previewBtn: $('previewBtn'), downloadBtn: $('downloadBtn'), downloadLabel: $('downloadLabel'), resetBtn: $('resetBtn'),
      actionHint: $('actionHint'),
      previewCard: $('previewCard'), summaryGrid: $('summaryGrid'), filterTabs: $('filterTabs'),
      tableBody: $('tableBody'), emptyRow: $('emptyRow'), diffBox: $('diffBox'), diffList: $('diffList'), diffCount: $('diffCount'),
      validationCard: $('validationCard'), checkList: $('checkList'), validationBadge: $('validationBadge'),
      statusList: $('statusList'), statusCount: $('statusCount')
    };

    const state = { file: null, bytes: null, analysis: null, output: null, filter: 'all', log: [], token: 0 };

    /* ---- DOM helper (all dynamic strings go through textContent) ---- */
    function h(tag, attrs) {
      const el = document.createElement(tag);
      if (attrs) {
        Object.keys(attrs).forEach((k) => {
          const v = attrs[k];
          if (v == null || v === false) return;
          if (k === 'class') el.className = v;
          else if (k === 'text') el.textContent = v;
          else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
          else el.setAttribute(k, v === true ? '' : v);
        });
      }
      for (let i = 2; i < arguments.length; i++) {
        const c = arguments[i];
        if (c == null || c === false) continue;
        el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      }
      return el;
    }

    function formatBytes(n) {
      if (n < 1024) return n + ' B';
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1048576).toFixed(2) + ' MB';
    }

    /* ---- Status log ---- */
    function log(type, text) {
      state.log.push({ type, text, time: new Date() });
      renderLog();
    }
    function renderLog() {
      els.statusList.textContent = '';
      if (!state.log.length) {
        els.statusList.appendChild(h('li', { class: 'status-item info' }, h('span', { class: 'status-dot' }), h('span', { text: 'Waiting for a PHP file. Everything runs locally in this browser.' })));
      }
      state.log.forEach((m) => {
        els.statusList.appendChild(h('li', { class: 'status-item ' + m.type },
          h('span', { class: 'status-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'status-text', text: m.text }),
          h('time', { class: 'status-time', text: m.time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })
        ));
      });
      const warn = state.log.filter((m) => m.type === 'warning').length;
      const err = state.log.filter((m) => m.type === 'error').length;
      els.statusCount.textContent = err ? err + ' error' + (err > 1 ? 's' : '') + (warn ? ' · ' + warn + ' warning' + (warn > 1 ? 's' : '') : '')
        : warn ? warn + ' warning' + (warn > 1 ? 's' : '') : 'All clear';
      els.statusCount.className = 'badge ' + (err ? 'badge-error' : warn ? 'badge-warning' : 'badge-success');
      els.statusList.scrollTop = els.statusList.scrollHeight;
    }

    /* ---- Detection grid ---- */
    function tile(label, value, sub, tone) {
      return h('div', { class: 'stat-tile' + (tone ? ' tone-' + tone : '') },
        h('span', { class: 'stat-label', text: label }),
        h('span', { class: 'stat-value', text: String(value) }),
        sub ? h('span', { class: 'stat-sub', text: sub }) : null
      );
    }

    function renderDetection() {
      const a = state.analysis;
      els.detectGrid.textContent = '';
      if (!a) {
        ['Total lines', 'Topics We Cover', 'Industries', 'Topic cards', 'Industry cards', 'Matched pairs'].forEach((l) => els.detectGrid.appendChild(tile(l, '—', null, 'muted')));
        els.detectBadge.textContent = 'No file';
        els.detectBadge.className = 'badge badge-muted';
        return;
      }
      const t = a.sections.topics;
      const i = a.sections.industries;
      const secTone = (s) => (s.status === 'found' ? 'success' : s.status === 'not-found' ? 'error' : 'warning');
      const secSub = (s) => (s.headingLine ? 'Heading on line ' + s.headingLine : 'Heading not detected');
      els.detectGrid.appendChild(tile('Total lines', a.lineCount.toLocaleString(), a.lineEnding));
      els.detectGrid.appendChild(tile('Topics We Cover', STATUS_LABEL[t.status], secSub(t), secTone(t)));
      els.detectGrid.appendChild(tile('Industries', STATUS_LABEL[i.status], secSub(i), secTone(i)));
      els.detectGrid.appendChild(tile('Topic cards', t.cardCount, t.status === 'found' ? 'Lines ' + t.startLine + '–' + t.endLine : null));
      els.detectGrid.appendChild(tile('Industry cards', i.cardCount, i.status === 'found' ? 'Lines ' + i.startLine + '–' + i.endLine : null));
      els.detectGrid.appendChild(tile('Matched pairs', a.stats.matched, a.stats.updated + ' need updating', a.stats.matched ? 'accent' : 'muted'));
      const both = t.status === 'found' && i.status === 'found';
      els.detectBadge.textContent = both ? 'Both sections found' : a.canProcess ? 'Partially found' : 'Not found';
      els.detectBadge.className = 'badge ' + (both ? 'badge-success' : a.canProcess ? 'badge-warning' : 'badge-error');
    }

    /* ---- Preview ---- */
    function renderSummary() {
      const s = state.analysis.stats;
      els.summaryGrid.textContent = '';
      els.summaryGrid.appendChild(tile('Topics detected', s.topics));
      els.summaryGrid.appendChild(tile('Industries detected', s.industries));
      els.summaryGrid.appendChild(tile('Filenames updated', s.updated, null, s.updated ? 'accent' : 'muted'));
      els.summaryGrid.appendChild(tile('Already synchronized', s.synced, null, 'success'));
      els.summaryGrid.appendChild(tile('Skipped items', s.skipped, null, s.skipped ? 'warning' : 'muted'));
      els.summaryGrid.appendChild(tile('Missing / ambiguous', s.problems, s.unmatchedImages ? s.unmatchedImages + ' unmatched image(s)' : null, s.problems ? 'warning' : 'muted'));
    }

    function renderTabs() {
      const rows = state.analysis.rows;
      const counts = {
        all: rows.length,
        updated: rows.filter((r) => r.status === 'updated').length,
        synced: rows.filter((r) => r.status === 'synced').length,
        skipped: rows.filter((r) => r.status === 'skipped').length
      };
      const labels = { all: 'All', updated: 'Updated', synced: 'Already synced', skipped: 'Skipped' };
      els.filterTabs.textContent = '';
      Object.keys(labels).forEach((k) => {
        els.filterTabs.appendChild(h('button', {
          type: 'button', role: 'tab', class: 'tab' + (state.filter === k ? ' active' : ''),
          'aria-selected': state.filter === k ? 'true' : 'false',
          onclick: () => { state.filter = k; renderTabs(); renderTable(); }
        }, labels[k], h('span', { class: 'tab-count', text: String(counts[k]) })));
      });
    }

    function statusBadge(status) {
      const map = { updated: ['Updated', 'badge-accent'], synced: ['Already synced', 'badge-success'], skipped: ['Skipped', 'badge-warning'] };
      return h('span', { class: 'badge ' + map[status][1], text: map[status][0] });
    }

    function renderTable() {
      const rows = state.analysis.rows.filter((r) => state.filter === 'all' || r.status === state.filter);
      els.tableBody.textContent = '';
      els.emptyRow.hidden = rows.length > 0;
      rows.forEach((r) => {
        const statusCell = h('td', { class: 'cell-status' }, statusBadge(r.status));
        if (r.reason) statusCell.appendChild(h('div', { class: 'cell-note warn', text: r.reason }));
        r.notes.forEach((n) => statusCell.appendChild(h('div', { class: 'cell-note', text: n })));
        els.tableBody.appendChild(h('tr', { class: 'row-' + r.status },
          h('td', { 'data-label': 'Section' }, h('span', { class: 'section-chip chip-' + r.sectionKey, text: r.section })),
          h('td', { 'data-label': 'Line', class: 'mono muted', text: String(r.imageLine || r.line) }),
          h('td', { 'data-label': 'Original Image Name', class: 'mono', title: r.originalSrc || null, text: r.originalFile || '—' }),
          h('td', { 'data-label': 'Topic/Industry Name', class: 'strong', text: r.name || '—' }),
          h('td', { 'data-label': 'Updated Image Name', class: 'mono' + (r.status === 'updated' ? ' highlight' : ''), text: r.status === 'skipped' ? '—' : r.updatedFile }),
          (statusCell.setAttribute('data-label', 'Status'), statusCell)
        ));
      });
    }

    function renderDiff(out) {
      els.diffList.textContent = '';
      const diff = (out && out.diff) || [];
      els.diffBox.hidden = !diff.length;
      els.diffCount.textContent = String(diff.length);
      diff.forEach((d) => {
        els.diffList.appendChild(h('div', { class: 'diff-item' },
          h('div', { class: 'diff-line del' }, h('span', { class: 'diff-ln', text: String(d.line) }), h('span', { class: 'diff-sign', text: '−' }), h('code', { text: d.before })),
          h('div', { class: 'diff-line add' }, h('span', { class: 'diff-ln', text: String(d.line) }), h('span', { class: 'diff-sign', text: '+' }), h('code', { text: d.after }))
        ));
      });
    }

    function renderChecks(out) {
      els.checkList.textContent = '';
      out.checks.forEach((c) => {
        els.checkList.appendChild(h('li', { class: 'check ' + (c.ok ? 'ok' : 'fail') },
          h('span', { class: 'check-icon', 'aria-hidden': 'true', text: c.ok ? '✓' : '✕' }),
          h('div', null, h('div', { class: 'check-label', text: c.label }), c.detail ? h('div', { class: 'check-detail', text: c.detail }) : null)
        ));
      });
      els.validationBadge.textContent = out.ok ? (out.noChanges ? 'Nothing to change' : 'Verified safe') : 'Download blocked';
      els.validationBadge.className = 'badge ' + (out.ok ? 'badge-success' : 'badge-error');
    }

    /* ---- Buttons ---- */
    function updateButtons() {
      const a = state.analysis;
      const o = state.output;
      els.previewBtn.disabled = !(a && a.canProcess);
      const canDownload = !!(o && o.ok && !o.noChanges && o.bytes);
      els.downloadBtn.disabled = !canDownload;
      els.resetBtn.disabled = !state.file && !state.log.length;
      els.downloadLabel.textContent = 'Download Updated ' + (state.file ? state.file.name : 'index.php');
      if (!a) els.actionHint.textContent = 'Upload a PHP file to begin.';
      else if (!a.canProcess) els.actionHint.textContent = 'No target sections found — the file cannot be processed.';
      else if (!o) els.actionHint.textContent = 'Review the detected sections, then click Preview Changes.';
      else if (!o.ok) els.actionHint.textContent = 'Download blocked: a safety check failed. See Validation below.';
      else if (o.noChanges) els.actionHint.textContent = 'All icon filenames are already synchronized. Nothing to download.';
      else els.actionHint.textContent = o.editCount + ' filename(s) verified. Ready to download.';
    }

    /* ---- File handling ---- */
    async function handleFile(file) {
      const token = ++state.token;
      resetState(false);
      state.file = file;
      log('info', 'Reading "' + file.name + '" (' + formatBytes(file.size) + ') locally…');
      const quickErrors = Engine.validateFile(file.name, file.size, null);
      if (quickErrors.length) { quickErrors.forEach((e) => log('error', e)); state.file = null; updateButtons(); return; }
      let bytes;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
      } catch (err) {
        log('error', 'Could not read the file: ' + err.message);
        state.file = null; updateButtons(); return;
      }
      if (token !== state.token) return;
      const errors = Engine.validateFile(file.name, file.size, bytes);
      if (errors.length) { errors.forEach((e) => log('error', e)); state.file = null; updateButtons(); return; }

      state.bytes = bytes;
      els.fileName.textContent = file.name;
      els.fileInfo.hidden = false;
      els.dropzone.hidden = true;

      try {
        state.analysis = Engine.analyze(bytes, file.name);
      } catch (err) {
        log('error', 'Analysis failed: ' + err.message + '. The file was not modified.');
        updateButtons(); return;
      }
      const a = state.analysis;
      els.fileMeta.textContent = formatBytes(a.size) + ' · ' + a.lineCount.toLocaleString() + ' lines · ' + a.encoding + ' · ' + a.lineEnding;
      a.messages.forEach((m) => log(m.type, m.text));
      if (a.canProcess) {
        log('success', 'Analysis complete: ' + a.stats.matched + ' matched image/name pair(s), ' + a.stats.updated + ' need updating. Click Preview Changes.');
      }
      renderDetection();
      updateButtons();
      emit('piu:analysis', { file: state.file, analysis: a });
    }

    /* Integration hook for add-on views (review.js): plain DOM events, no shared mutable state. */
    function emit(name, detail) {
      document.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
    }

    function preview(opts) {
      const a = state.analysis;
      if (!a || !a.canProcess) return;
      let out;
      try {
        out = Engine.buildOutput(a);
      } catch (err) {
        out = { ok: false, checks: [{ ok: false, label: 'Processing error', detail: err.message }], diff: [] };
      }
      state.output = out;
      state.filter = 'all';
      renderSummary();
      renderTabs();
      renderTable();
      renderDiff(out);
      renderChecks(out);
      els.previewCard.hidden = false;
      els.validationCard.hidden = false;
      if (!out.ok) {
        const failed = out.checks.filter((c) => !c.ok).map((c) => c.label + (c.detail ? ' — ' + c.detail : ''));
        log('error', 'Download blocked. Failed check(s): ' + failed.join('; '));
      } else if (out.noChanges) {
        log('success', 'All icon filenames are already synchronized with their names. No changes needed.');
      } else {
        log('success', 'Preview ready: ' + out.editCount + ' filename(s) will change. All safety checks passed.');
      }
      updateButtons();
      emit('piu:output', { file: state.file, analysis: a, output: out });
      if (!(opts && opts.scroll === false)) els.previewCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function download() {
      const o = state.output;
      if (!o || !o.ok || o.noChanges || !o.bytes || !state.file) return;
      const blob = new Blob([o.bytes], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = state.file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      log('success', 'Downloaded updated "' + state.file.name + '" (' + formatBytes(o.sizeAfter) + '). Your original file was not changed.');
    }

    function resetState(clearLog) {
      state.file = null;
      state.bytes = null;
      state.analysis = null;
      state.output = null;
      state.filter = 'all';
      if (clearLog) state.log = [];
      els.fileInput.value = '';
      els.fileInfo.hidden = true;
      els.dropzone.hidden = false;
      els.previewCard.hidden = true;
      els.validationCard.hidden = true;
      els.tableBody.textContent = '';
      els.diffList.textContent = '';
      els.checkList.textContent = '';
      renderDetection();
      renderLog();
      updateButtons();
      emit('piu:reset');
    }

    function pickFile() { els.fileInput.click(); }

    function acceptFiles(list) {
      if (!list || !list.length) return;
      if (list.length > 1) log('warning', list.length + ' files were dropped. Only the first one ("' + list[0].name + '") is processed.');
      handleFile(list[0]);
    }

    /* ---- Events ---- */
    els.browseBtn.addEventListener('click', (e) => { e.stopPropagation(); pickFile(); });
    els.replaceBtn.addEventListener('click', pickFile);
    els.dropzone.addEventListener('click', pickFile);
    els.dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile(); }
    });
    els.fileInput.addEventListener('change', () => acceptFiles(els.fileInput.files));

    ['dragenter', 'dragover'].forEach((ev) => els.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.dropzone.classList.add('dragging');
    }));
    ['dragleave', 'dragend'].forEach((ev) => els.dropzone.addEventListener(ev, (e) => {
      if (ev === 'dragleave' && els.dropzone.contains(e.relatedTarget)) return;
      els.dropzone.classList.remove('dragging');
    }));
    els.dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.dropzone.classList.remove('dragging');
      acceptFiles(e.dataTransfer && e.dataTransfer.files);
    });
    // Dropping a file anywhere else on the page should not navigate away.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!els.dropzone.hidden && els.dropzone.contains(e.target)) return;
      acceptFiles(e.dataTransfer && e.dataTransfer.files);
    });

    els.previewBtn.addEventListener('click', () => preview());
    els.downloadBtn.addEventListener('click', download);
    els.resetBtn.addEventListener('click', () => resetState(true));

    // Small public API used by review.js (Code Changes / Final Code tabs).
    global.PHPIconNameUpdaterUI = {
      canPreview: () => !!(state.analysis && state.analysis.canProcess),
      preview: (opts) => preview(opts),
      log: (type, text) => log(type, text),
      formatBytes
    };

    resetState(true);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  global.PHPIconNameUpdater = Engine;
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUI);
    else initUI();
  }
})(typeof window !== 'undefined' ? window : globalThis);
