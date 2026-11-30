/*!
 * PHP Icon Name Updater — Code Changes & Final Code views
 * ---------------------------------------------------------------
 * Cursor-style review of the REAL original vs. REAL generated source:
 *   - Side-by-side (or unified) diff, line numbers, PHP/HTML highlighting,
 *     character-level change marks, synchronized scrolling, overview ruler.
 *   - Accept / Reject all changes, or each change block individually.
 *   - Copy / download the proposed code at any time (accepting is optional).
 *   - Final Code tab with the complete, ready-to-use file.
 *
 * Depends on script.js (window.PHPIconNameUpdater + window.PHPIconNameUpdaterUI)
 * and php-highlighter.js (window.PHPHighlighter). Talks to script.js only through
 * the events it emits: piu:analysis, piu:output, piu:reset.
 *
 * Every final file is produced by the engine's own buildOutput(), so partial
 * accept/reject results pass exactly the same safety checks as the full update.
 * The uploaded file's bytes are never modified.
 */
(function () {
  'use strict';

  const LINE_H = 20;           // px, must match .cv-row height in review.css
  const BAR_H = 32;            // px, hunk header / fold rows
  const OVERSCAN = 40;         // rows rendered above/below the viewport
  const CONTEXT = 3;           // unchanged lines kept around changes when folding
  const AUTO_HIDE_LINES = 4000;
  const NARROW = 820;

  let Engine;
  let HL;
  let els;
  let S = freshState();

  function freshState() {
    return {
      file: null, analysis: null, output: null, canOpen: false,
      origText: '', propText: '', origLines: [], propLines: [],
      tokO: null, tokP: null, tokF: null, tokFText: null,
      changed: null, blockOf: null, blocks: [], decisions: [], intra: new Map(),
      mapError: '', final: null, accepted: null,
      view: 'dashboard', mode: 'split', hideUnchanged: false, expanded: new Set(),
      current: -1, hunkRow: [], viewer: null, viewerKey: '', finalViewer: null, finalKey: ''
    };
  }

  /* =============================================================
   * Helpers
   * ============================================================= */

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ESC[c]);

  function formatBytes(n) {
    const ui = window.PHPIconNameUpdaterUI;
    if (ui && ui.formatBytes) return ui.formatBytes(n);
    return n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB';
  }

  function log(type, text) {
    const ui = window.PHPIconNameUpdaterUI;
    if (ui && ui.log) ui.log(type, text);
  }

  function toast(text, type) {
    const el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    el.textContent = text;
    els.toastStack.appendChild(el);
    while (els.toastStack.children.length > 3) els.toastStack.firstElementChild.remove();
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 3200);
  }

  function maxCols(lines) {
    let m = 0;
    for (const l of lines) {
      let w = l.length;
      for (let k = l.indexOf('\t'); k !== -1; k = l.indexOf('\t', k + 1)) w += 3;
      if (w > m) m = w;
    }
    return m;
  }

  /** Render a line's tokens, optionally marking the changed character range. */
  function codeHtml(toks, range) {
    if (!toks) return '';
    let out = '';
    let col = 0;
    for (let k = 0; k < toks.length; k += 2) {
      const t = toks[k];
      const c = toks[k + 1];
      const s = col;
      const e = col + t.length;
      col = e;
      if (!range || e <= range[0] || s >= range[1] || range[0] === range[1]) {
        out += '<span class="' + c + '">' + esc(t) + '</span>';
        continue;
      }
      const a = Math.max(range[0], s) - s;
      const b = Math.min(range[1], e) - s;
      if (a > 0) out += '<span class="' + c + '">' + esc(t.slice(0, a)) + '</span>';
      out += '<span class="' + c + ' dx">' + esc(t.slice(a, b)) + '</span>';
      if (b < t.length) out += '<span class="' + c + '">' + esc(t.slice(b)) + '</span>';
    }
    return out;
  }

  function intraRange(i) {
    if (S.intra.has(i)) return S.intra.get(i);
    const a = S.origLines[i] || '';
    const b = S.propLines[i] || '';
    const m = Math.min(a.length, b.length);
    let p = 0;
    while (p < m && a[p] === b[p]) p++;
    let s = 0;
    while (s < m - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    // Snap to whole words (like Cursor) so "Old Icon Nam|e" reads as "Old Icon Name".
    const word = (c) => !!c && /[A-Za-z0-9_]/.test(c);
    while (p > 0 && word(a[p - 1])) p--;
    while (s > 0 && word(a[a.length - s])) s--;
    const r = [[p, a.length - s], [p, b.length - s]];
    S.intra.set(i, r);
    return r;
  }

  function tokO(i) { if (!S.tokO) S.tokO = HL.tokenizeLines(S.origText); return S.tokO[i]; }
  function tokP(i) {
    if (!S.tokP) S.tokP = S.propText === S.origText ? (S.tokO || (S.tokO = HL.tokenizeLines(S.origText))) : HL.tokenizeLines(S.propText);
    return S.tokP[i];
  }

  /* =============================================================
   * Clipboard + download
   * ============================================================= */

  async function writeClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }

  async function copyCode(text, what) {
    // A UTF-8 BOM is invisible and would break PHP headers when pasted into an editor.
    const hadBom = text.charCodeAt(0) === 0xFEFF;
    const clean = hadBom ? text.slice(1) : text;
    const lines = HL.splitLines(clean).length;
    const ok = await writeClipboard(clean);
    if (ok) {
      const msg = what + ' copied — complete file, ' + lines.toLocaleString() + ' lines, ' + clean.length.toLocaleString() + ' characters' + (hadBom ? ' (BOM left out of clipboard; downloads keep it)' : '') + '.';
      toast(msg, 'success');
      log('success', msg);
    } else {
      openCopyDialog(clean, what);
    }
    return ok;
  }

  function openCopyDialog(text, what) {
    els.copyDialogTitle.textContent = 'Copy ' + what;
    els.copyDialogText.value = text;
    els.copyDialog.hidden = false;
    els.copyDialogText.focus();
    els.copyDialogText.select();
    log('warning', 'Automatic copy was blocked by the browser — the code was opened in a dialog for manual copying.');
  }

  function downloadBytes(bytes, what) {
    if (!bytes || !S.file) return;
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = S.file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    const msg = 'Downloaded ' + what + ' as "' + S.file.name + '" (' + formatBytes(bytes.length) + '). Your original file was not changed.';
    toast(msg, 'success');
    log('success', msg);
  }

  /* =============================================================
   * Data: blocks, decisions, final output
   * ============================================================= */

  function load(detail) {
    const view = S.view;
    const mode = S.mode;
    S = freshState();
    S.view = view;
    S.mode = window.innerWidth < NARROW ? 'unified' : mode;
    S.file = detail.file;
    S.analysis = detail.analysis;
    S.output = detail.output;
    S.canOpen = true;

    S.origText = S.analysis._ctx.text;
    S.propText = S.output && S.output.text ? S.output.text : S.origText;
    S.origLines = HL.splitLines(S.origText);
    S.propLines = HL.splitLines(S.propText);
    S.hideUnchanged = S.origLines.length > AUTO_HIDE_LINES;

    buildBlocks();
    S.decisions = S.blocks.map(() => 'pending');
    computeFinal();
    updateTabs();
    if (S.view === 'changes') renderChanges();
    else if (S.view === 'final') renderFinal();
  }

  /** Change blocks come from comparing the actual original and generated lines. */
  function buildBlocks() {
    const o = S.origLines;
    const p = S.propLines;
    const n = Math.max(o.length, p.length);
    S.changed = new Uint8Array(n);
    S.blockOf = new Array(n);
    const blocks = [];
    let cur = null;
    for (let i = 0; i < n; i++) {
      if (o[i] !== p[i]) {
        S.changed[i] = 1;
        if (!cur) { cur = { id: blocks.length, start: i, end: i, edits: [], rows: [] }; blocks.push(cur); }
        cur.end = i;
        S.blockOf[i] = cur;
      } else {
        cur = null;
      }
    }
    const edits = S.output && S.output.ok && !S.output.noChanges ? S.analysis.edits : [];
    edits.forEach((e) => {
      const b = S.blockOf[e.line - 1];
      if (b) b.edits.push(e);
    });
    blocks.forEach((b) => { b.rows = S.analysis.rows.filter((r) => r.edit && b.edits.indexOf(r.edit) !== -1); });

    // Every edit must belong to a block and every block must be explained by edits.
    const mapped = blocks.reduce((s, b) => s + b.edits.length, 0);
    if (S.output && S.output.ok && (mapped !== edits.length || blocks.some((b) => !b.edits.length))) {
      S.mapError = 'Change blocks could not be mapped 1:1 to the planned filename edits. Per-block decisions are disabled.';
    }
    S.blocks = blocks;
  }

  function materialize(edits) {
    const all = S.analysis.edits;
    if (!edits.length || !S.output || !S.output.ok || S.output.noChanges) {
      return {
        text: S.origText, bytes: S.analysis._bytes, ok: true, applied: 0,
        checks: [{ ok: true, label: 'Original content', detail: 'No proposed changes applied — identical to the uploaded file, byte for byte.' }]
      };
    }
    if (edits.length === all.length) {
      return { text: S.output.text, bytes: S.output.bytes, ok: S.output.ok, applied: edits.length, checks: S.output.checks };
    }
    let out;
    try {
      out = Engine.buildOutput(S.analysis, { edits });
    } catch (err) {
      out = { ok: false, checks: [{ ok: false, label: 'Processing error', detail: err.message }] };
    }
    return { text: out.text || S.origText, bytes: out.bytes || null, ok: !!out.ok, applied: edits.length, checks: out.checks };
  }

  function editsWhere(pred) {
    const list = [];
    S.blocks.forEach((b) => { if (pred(S.decisions[b.id])) list.push.apply(list, b.edits); });
    return list;
  }

  function computeFinal() {
    S.final = materialize(editsWhere((d) => d !== 'rejected'));
    const acc = editsWhere((d) => d === 'accepted');
    S.accepted = acc.length ? materialize(acc) : null;
  }

  function counts() {
    const c = { accepted: 0, rejected: 0, pending: 0, total: S.blocks.length };
    S.decisions.forEach((d) => { c[d]++; });
    return c;
  }

  function reviewState() {
    if (!S.output) return 'none';
    if (!S.output.ok) return 'blocked';
    if (!S.blocks.length) return 'nochanges';
    const c = counts();
    if (c.accepted === c.total) return 'accepted';
    if (c.rejected === c.total) return 'rejected';
    if (c.pending === c.total) return 'pending';
    return 'partial';
  }

  function decide(ids, decision) {
    if (!S.output || !S.output.ok || S.mapError) return;
    ids.forEach((id) => { S.decisions[id] = decision; });
    computeFinal();
    if (!S.final.ok) {
      log('error', 'The selected combination of changes failed a safety check — copy/download of the final code is blocked.');
    }
    S.finalKey = '';
    refreshChanges();
    updateTabs();
    if (S.view === 'final') renderFinal();
  }

  /* =============================================================
   * Virtualized code viewer (one or more synchronized panes)
   * ============================================================= */

  function createViewer(host, sides, renderRow, onScroll) {
    host.textContent = '';
    host.className = 'cv-host cv-sides-' + sides.length;
    const panes = sides.map((side) => {
      const el = document.createElement('div');
      el.className = 'cv-pane cv-pane-' + side;
      el.tabIndex = 0;
      const inner = document.createElement('div');
      inner.className = 'cv-inner';
      const win = document.createElement('div');
      win.className = 'cv-win';
      inner.appendChild(win);
      el.appendChild(inner);
      host.appendChild(el);
      return { side, el, inner, win };
    });
    const v = { panes, rows: [], tops: new Float64Array(1), total: 0, first: -1, last: -1, lock: null, raf: 0 };

    function indexAt(y) {
      let lo = 0;
      let hi = v.rows.length - 1;
      if (hi < 0) return 0;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (v.tops[mid] <= y) lo = mid; else hi = mid - 1;
      }
      return lo;
    }

    function paint(force) {
      const p0 = panes[0].el;
      const h = p0.clientHeight || 600;
      const vf = indexAt(p0.scrollTop);
      const vl = Math.min(v.rows.length, indexAt(p0.scrollTop + h) + 1);
      if (!force && v.first !== -1 && vf >= v.first && vl <= v.last) return;
      const first = Math.max(0, vf - OVERSCAN);
      const last = Math.min(v.rows.length, vl + OVERSCAN);
      v.first = first;
      v.last = last;
      panes.forEach((p) => {
        p.el.style.setProperty('--pane-w', p.el.clientWidth + 'px');
        let html = '';
        for (let i = first; i < last; i++) html += renderRow(p.side, v.rows[i], i);
        p.win.style.top = v.tops[first] + 'px';
        p.win.innerHTML = html;
      });
    }

    function schedule() {
      if (v.raf) return;
      v.raf = requestAnimationFrame(() => {
        v.raf = 0;
        v.lock = null;
        paint(false);
        if (onScroll) onScroll(v);
      });
    }

    panes.forEach((p) => p.el.addEventListener('scroll', () => {
      if (v.lock && v.lock !== p) return;
      v.lock = p;
      panes.forEach((q) => {
        if (q === p) return;
        if (q.el.scrollTop !== p.el.scrollTop) q.el.scrollTop = p.el.scrollTop;
        if (q.el.scrollLeft !== p.el.scrollLeft) q.el.scrollLeft = p.el.scrollLeft;
      });
      schedule();
    }, { passive: true }));

    v.setRows = function (rows, widthCh) {
      v.rows = rows;
      const tops = new Float64Array(rows.length + 1);
      let y = 0;
      for (let i = 0; i < rows.length; i++) { tops[i] = y; y += rows[i].h; }
      tops[rows.length] = y;
      v.tops = tops;
      v.total = y;
      panes.forEach((p) => {
        p.inner.style.height = y + 'px';
        p.inner.style.width = (widthCh[p.side] || 0) + 'ch';
      });
      paint(true);
      if (onScroll) onScroll(v);
    };
    v.repaint = () => { paint(true); if (onScroll) onScroll(v); };
    v.scrollTo = (y) => {
      const top = Math.max(0, Math.min(y, v.total - panes[0].el.clientHeight));
      panes.forEach((p) => { p.el.scrollTop = top; });
      paint(true);
      if (onScroll) onScroll(v);
    };
    return v;
  }

  /* =============================================================
   * Code Changes view
   * ============================================================= */

  function buildRows() {
    const n = Math.max(S.origLines.length, S.propLines.length);
    const visible = new Uint8Array(n);
    if (!S.hideUnchanged) {
      visible.fill(1);
    } else {
      for (let i = 0; i < n; i++) {
        if (!S.changed[i]) continue;
        for (let k = Math.max(0, i - CONTEXT); k <= Math.min(n - 1, i + CONTEXT); k++) visible[k] = 1;
      }
    }
    const rows = [];
    S.hunkRow = [];
    const unified = S.mode === 'unified';
    let i = 0;
    while (i < n) {
      if (!visible[i]) {
        let j = i;
        while (j < n && !visible[j]) j++;
        if (S.expanded.has(i)) {
          for (let k = i; k < j; k++) visible[k] = 1;
        } else {
          rows.push({ t: 'fold', from: i, to: j, h: BAR_H });
          i = j;
          continue;
        }
      }
      const b = S.blockOf[i];
      if (b && b.start === i) {
        S.hunkRow[b.id] = rows.length;
        rows.push({ t: 'hunk', b, h: BAR_H });
      }
      if (unified && S.changed[i]) {
        if (i < S.origLines.length) rows.push({ t: 'del', i, h: LINE_H });
        if (i < S.propLines.length) rows.push({ t: 'add', i, h: LINE_H });
      } else {
        rows.push({ t: unified ? 'ctx' : 'line', i, h: LINE_H });
      }
      i++;
    }
    return rows;
  }

  function blockTitle(b) {
    const first = b.rows[0];
    const where = first ? first.section + ' · line ' + (b.start + 1) : 'Line ' + (b.start + 1);
    return { label: 'Change ' + (b.id + 1) + ' of ' + S.blocks.length, where, names: b.rows.map((r) => r.name) };
  }

  function hunkActions(b) {
    const st = S.decisions[b.id];
    const disabled = !S.output.ok || S.mapError ? ' disabled' : '';
    if (st === 'accepted') {
      return '<span class="cv-state st-accepted">✓ Accepted</span><button type="button" class="cv-hk-btn" data-act="undo" data-b="' + b.id + '"' + disabled + '>Undo</button>';
    }
    if (st === 'rejected') {
      return '<span class="cv-state st-rejected">✕ Rejected</span><button type="button" class="cv-hk-btn" data-act="undo" data-b="' + b.id + '"' + disabled + '>Undo</button>';
    }
    return '<button type="button" class="cv-hk-btn cv-hk-reject" data-act="reject" data-b="' + b.id + '"' + disabled + '>Reject</button>' +
      '<button type="button" class="cv-hk-btn cv-hk-accept" data-act="accept" data-b="' + b.id + '"' + disabled + '>Accept</button>';
  }

  function hunkHtml(side, b) {
    const t = blockTitle(b);
    const st = S.decisions[b.id];
    const cls = 'cv-row cv-hunk st-' + st + (b.id === S.current ? ' is-current' : '');
    if (side === 'L') {
      return '<div class="' + cls + '"><div class="cv-hk"><span class="cv-hk-title">' + esc(t.label) + '</span><span class="cv-hk-meta">' + esc(t.where) + '</span></div></div>';
    }
    const names = t.names.length ? '<span class="cv-hk-meta cv-hk-name" title="' + esc(t.names.join(', ')) + '">→ ' + esc(t.names.join(', ')) + '</span>' : '';
    const title = side === 'U' ? '<span class="cv-hk-title">' + esc(t.label) + '</span><span class="cv-hk-meta">' + esc(t.where) + '</span>' : '';
    return '<div class="' + cls + '"><div class="cv-hk">' + title + names + '<span class="cv-hk-actions">' + hunkActions(b) + '</span></div></div>';
  }

  function foldHtml(row) {
    const count = row.to - row.from;
    return '<div class="cv-row cv-fold"><div class="cv-hk"><button type="button" class="cv-fold-btn" data-act="expand" data-from="' + row.from + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9l4-4 4 4M8 15l4 4 4-4"/></svg>' +
      count.toLocaleString() + ' unchanged line' + (count === 1 ? '' : 's') + ' · ' + (row.from + 1) + '–' + row.to + '</button></div></div>';
  }

  function lineRow(cls, n1, n2, mark, code) {
    const g = n2 === null
      ? '<span class="cv-g"><span class="cv-n">' + n1 + '</span><span class="cv-m">' + mark + '</span></span>'
      : '<span class="cv-g cv-g2"><span class="cv-n">' + n1 + '</span><span class="cv-n">' + n2 + '</span><span class="cv-m">' + mark + '</span></span>';
    return '<div class="' + cls + '">' + g + '<span class="cv-c">' + code + '</span></div>';
  }

  function renderChangeRow(side, row) {
    if (row.t === 'hunk') return hunkHtml(side, row.b);
    if (row.t === 'fold') return foldHtml(row);
    const i = row.i;
    if (side === 'U') {
      if (row.t === 'ctx') return lineRow('cv-row', i + 1, i + 1, '', codeHtml(tokO(i), null));
      const b = S.blockOf[i];
      const st = ' st-' + S.decisions[b.id] + (b.id === S.current ? ' is-current' : '');
      if (row.t === 'del') return lineRow('cv-row is-del' + st, i + 1, '', '−', codeHtml(tokO(i), intraRange(i)[0]));
      return lineRow('cv-row is-add' + st, '', i + 1, '+', codeHtml(tokP(i), intraRange(i)[1]));
    }
    const left = side === 'L';
    const lines = left ? S.origLines : S.propLines;
    if (i >= lines.length) return lineRow('cv-row cv-void', '', null, '', '');
    if (!S.changed[i]) return lineRow('cv-row', i + 1, null, '', codeHtml(left ? tokO(i) : tokP(i), null));
    const b = S.blockOf[i];
    const cls = 'cv-row ' + (left ? 'is-del' : 'is-add') + ' st-' + S.decisions[b.id] + (b.id === S.current ? ' is-current' : '');
    return lineRow(cls, i + 1, null, left ? '−' : '+', codeHtml(left ? tokO(i) : tokP(i), intraRange(i)[left ? 0 : 1]));
  }

  function renderChanges() {
    if (!S.output) return;
    const key = S.mode;
    const sides = S.mode === 'split' ? ['L', 'R'] : ['U'];
    if (!S.viewer || S.viewerKey !== key) {
      S.viewer = createViewer(els.rvHost, sides, renderChangeRow, updateRuler);
      S.viewerKey = key;
    }
    const digits = String(Math.max(S.origLines.length, S.propLines.length)).length;
    els.rvHost.style.setProperty('--ln-w', digits + 'ch');
    els.rvBody.classList.toggle('is-unified', S.mode === 'unified');
    els.rvPaneHead.hidden = S.mode === 'unified';
    const gutter = S.mode === 'split' ? digits + 5 : digits * 2 + 7;
    const wO = maxCols(S.origLines);
    const wP = maxCols(S.propLines);
    S.viewer.setRows(buildRows(), { L: wO + gutter + 4, R: wP + gutter + 4, U: Math.max(wO, wP) + gutter + 4 });
    updateChangesChrome();
  }

  function refreshChanges() {
    if (S.view !== 'changes' || !S.viewer) return;
    S.viewer.repaint();
    updateChangesChrome();
  }

  function updateRuler(v) {
    const r = els.rvRuler;
    if (!v || !v.total) { r.innerHTML = ''; return; }
    const p0 = v.panes[0].el;
    let html = '';
    S.blocks.forEach((b) => {
      const row = S.hunkRow[b.id];
      if (row === undefined) return;
      const top = (v.tops[row] / v.total) * 100;
      const span = ((b.end - b.start + 1) * LINE_H * (S.mode === 'unified' ? 2 : 1) + BAR_H) / v.total * 100;
      html += '<span class="cv-mark st-' + S.decisions[b.id] + (b.id === S.current ? ' is-current' : '') + '" style="top:' + top.toFixed(3) + '%;height:max(4px,' + span.toFixed(3) + '%)" data-b="' + b.id + '"></span>';
    });
    const vt = (p0.scrollTop / v.total) * 100;
    const vh = Math.min(100, (p0.clientHeight / v.total) * 100);
    html += '<span class="cv-thumb" style="top:' + vt.toFixed(3) + '%;height:' + vh.toFixed(3) + '%"></span>';
    r.innerHTML = html;
  }

  let chPx = 0;
  function charWidth(pane) {
    if (chPx) return chPx;
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    probe.textContent = 'x'.repeat(100);
    pane.appendChild(probe);
    chPx = probe.getBoundingClientRect().width / 100 || 7.5;
    probe.remove();
    return chPx;
  }

  /** Scroll horizontally so the changed characters are visible (long, deeply indented lines). */
  function revealColumn(viewer, line, range, gutterCh) {
    const pane = viewer.panes[0].el;
    const line$ = S.propLines[line] || '';
    const colOf = (n) => { const t = line$.slice(0, n); return t.length + (t.split('\t').length - 1) * 3; };
    const px = charWidth(pane);
    const visibleCodePx = pane.clientWidth - (gutterCh + 2) * px;
    const startPx = colOf(range[0]) * px;
    const endPx = (colOf(range[1]) + 8) * px; // include the extension / closing quote
    // Scroll only as far as needed to show the whole change, never past its start.
    const target = endPx <= visibleCodePx ? 0 : Math.min(startPx - 4 * px, endPx - visibleCodePx);
    viewer.panes.forEach((p) => { p.el.scrollLeft = Math.max(0, target); });
  }

  function goTo(id) {
    if (!S.blocks.length || !S.viewer) return;
    const n = S.blocks.length;
    S.current = ((id % n) + n) % n;
    const row = S.hunkRow[S.current];
    if (row !== undefined) S.viewer.scrollTo(S.viewer.tops[row] - 3 * LINE_H);
    const b = S.blocks[S.current];
    const digits = String(Math.max(S.origLines.length, S.propLines.length)).length;
    revealColumn(S.viewer, b.start, intraRange(b.start)[1], S.mode === 'split' ? digits + 5 : digits * 2 + 7);
    S.viewer.repaint();
    updateChangesChrome();
  }

  function setBanner(el, type, html) {
    if (!type) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.className = 'ide-banner banner-' + type;
    el.innerHTML = html;
  }

  const STATE_CHIP = {
    pending: ['Pending review', 'chip-pending'],
    accepted: ['All changes accepted', 'chip-accepted'],
    rejected: ['All changes rejected', 'chip-rejected'],
    partial: ['Partially reviewed', 'chip-partial'],
    nochanges: ['No changes', 'chip-accepted'],
    blocked: ['Blocked by safety checks', 'chip-rejected'],
    none: ['—', 'chip-pending']
  };

  function updateChangesChrome() {
    const st = reviewState();
    const c = counts();
    const ok = S.output && S.output.ok;
    const fileName = S.file ? S.file.name : 'index.php';
    els.rvFileName.textContent = fileName;
    els.rvLeftName.textContent = fileName;
    els.rvRightName.textContent = fileName;
    const changedLines = S.changed ? S.changed.reduce((s, x) => s + x, 0) : 0;
    els.rvStats.innerHTML = '<span class="st-add">+' + changedLines + '</span><span class="st-del">−' + changedLines + '</span><span>' +
      S.blocks.length + ' change' + (S.blocks.length === 1 ? '' : 's') + '</span>';
    els.rvStatus.textContent = STATE_CHIP[st][0] + (st === 'partial' ? ' · ' + c.accepted + '✓ ' + c.rejected + '✕ ' + c.pending + ' pending' : '');
    els.rvStatus.className = 'ide-chip ' + STATE_CHIP[st][1];
    els.rvPos.textContent = (S.current >= 0 ? S.current + 1 : 0) + ' / ' + S.blocks.length;
    els.rvPrev.disabled = els.rvNext.disabled = !S.blocks.length;

    const decidable = ok && S.blocks.length > 0 && !S.mapError;
    els.rvAcceptAll.disabled = !decidable || st === 'accepted';
    els.rvRejectAll.disabled = !decidable || st === 'rejected';
    els.rvCopyUpdated.disabled = !ok;
    els.rvDownloadUpdated.disabled = !ok;
    els.rvCopyAccepted.disabled = !(S.accepted && S.accepted.ok);
    els.rvModeSplit.classList.toggle('active', S.mode === 'split');
    els.rvModeSplit.setAttribute('aria-pressed', String(S.mode === 'split'));
    els.rvModeUnified.classList.toggle('active', S.mode === 'unified');
    els.rvModeUnified.setAttribute('aria-pressed', String(S.mode === 'unified'));
    els.rvHideUnchanged.checked = S.hideUnchanged;
    els.rvStatusLeft.textContent = 'PHP · ' + S.analysis.encoding + ' · ' + S.analysis.lineEnding + ' · ' + S.origLines.length.toLocaleString() + ' lines';

    const goFinal = '<button type="button" class="ide-link" data-act="goto-final">Open Final Code →</button>';
    if (!ok) {
      setBanner(els.rvBanner, 'error', '<strong>Safety checks failed.</strong> The updated code is blocked from copying and downloading. See Dashboard → Safety Validation. ' + goFinal);
    } else if (S.mapError) {
      setBanner(els.rvBanner, 'error', esc(S.mapError));
    } else if (st === 'nochanges') {
      setBanner(els.rvBanner, 'success', '<strong>No changes needed.</strong> Every icon filename already matches its topic or industry name. Both panes show the same, unchanged file.');
    } else if (st === 'accepted') {
      setBanner(els.rvBanner, 'success', '<strong>All ' + c.total + ' change' + (c.total === 1 ? '' : 's') + ' accepted.</strong> The Final Code tab now holds the accepted version. ' +
        '<button type="button" class="ide-link" data-act="copy-accepted">Copy Accepted Code</button> ' + goFinal);
    } else if (st === 'rejected') {
      setBanner(els.rvBanner, 'warning', '<strong>All changes rejected.</strong> Final Code is the original file, unchanged. ' +
        '<button type="button" class="ide-link" data-act="undo-all">Undo</button> ' + goFinal);
    } else if (st === 'partial') {
      setBanner(els.rvBanner, 'info', '<strong>' + c.accepted + ' accepted · ' + c.rejected + ' rejected · ' + c.pending + ' pending.</strong> Pending changes stay in the Final Code until you reject them. ' + goFinal);
    } else {
      setBanner(els.rvBanner, 'info', '<strong>Review is optional.</strong> You can copy or download the complete updated PHP right now — accepting is not required. ' +
        '<button type="button" class="ide-link" data-act="copy-updated">Copy Updated Code</button>');
    }
  }

  /* =============================================================
   * Final Code view
   * ============================================================= */

  const FINAL_STATE = {
    pending: ['Proposed update', 'chip-pending', 'info', '<strong>Proposed updated code.</strong> These are the generated changes, ready to use. You have not reviewed them yet — accepting is optional.'],
    accepted: ['Accepted', 'chip-accepted', 'success', '<strong>Accepted code.</strong> All proposed changes were accepted.'],
    rejected: ['Original (all rejected)', 'chip-rejected', 'warning', '<strong>Original code.</strong> All proposed changes were rejected, so this is your uploaded file unchanged.'],
    partial: ['Partially accepted', 'chip-partial', 'info', ''],
    nochanges: ['No changes', 'chip-accepted', 'success', '<strong>No changes needed.</strong> This is your uploaded file — every icon filename already matches.'],
    blocked: ['Original (update blocked)', 'chip-rejected', 'error', '<strong>The update failed a safety check,</strong> so this shows your original file unchanged.']
  };

  function finalTokens() {
    const t = S.final.text;
    if (t === S.origText) { tokO(0); return S.tokO; }
    if (t === S.propText) { tokP(0); return S.tokP; }
    if (S.tokFText !== t) { S.tokF = HL.tokenizeLines(t); S.tokFText = t; }
    return S.tokF;
  }

  function renderFinal() {
    if (!S.final) return;
    const st = reviewState();
    const c = counts();
    const f = S.final;
    const lines = HL.splitLines(f.text);
    const toks = finalTokens();
    const meta = FINAL_STATE[st] || FINAL_STATE.pending;
    const fileName = S.file ? S.file.name : 'index.php';

    els.fnFileName.textContent = fileName;
    els.fnStatus.textContent = meta[0] + (st === 'partial' ? ' · ' + (c.total - c.rejected) + ' of ' + c.total + ' changes' : '');
    els.fnStatus.className = 'ide-chip ' + meta[1];
    const diffLines = [];
    for (let i = 0; i < lines.length; i++) if (lines[i] !== S.origLines[i]) diffLines.push(i);
    const partialMsg = '<strong>' + c.accepted + ' accepted · ' + c.pending + ' pending · ' + c.rejected + ' rejected.</strong> Accepted and pending changes are applied; rejected ones keep the original filename.';
    setBanner(els.fnBanner, f.ok ? meta[2] : 'error', (f.ok ? (st === 'partial' ? partialMsg : meta[3]) :
      '<strong>This combination failed a safety check.</strong> Copy and download are blocked. Accept or reject differently, or use the full update.') +
      ' Complete file — ' + lines.length.toLocaleString() + ' lines.');
    els.fnStats.innerHTML = '<span>' + lines.length.toLocaleString() + ' lines</span><span>' + formatBytes(f.bytes ? f.bytes.length : f.text.length) + '</span><span class="st-add">' +
      diffLines.length + ' line' + (diffLines.length === 1 ? '' : 's') + ' changed</span>';
    els.fnStatusLeft.textContent = 'PHP · ' + S.analysis.encoding + ' · ' + S.analysis.lineEnding;

    const passed = f.checks.filter((x) => x.ok).length;
    els.fnChecksSummary.textContent = (f.ok ? '✓ ' : '✕ ') + passed + ' / ' + f.checks.length + ' safety checks passed';
    els.fnChecks.className = 'ide-checks ' + (f.ok ? 'is-ok' : 'is-fail');
    els.fnCheckList.innerHTML = f.checks.map((x) => '<li class="' + (x.ok ? 'ok' : 'fail') + '"><strong>' + (x.ok ? '✓ ' : '✕ ') + esc(x.label) + '</strong>' +
      (x.detail ? '<span>' + esc(x.detail) + '</span>' : '') + '</li>').join('');
    els.fnCopy.disabled = !f.ok;
    els.fnDownload.disabled = !f.ok || !f.bytes;

    const key = f.text.length + ':' + st + ':' + S.decisions.join(',');
    if (!S.finalViewer) {
      S.finalViewer = createViewer(els.fnHost, ['F'], (side, row) => {
        const i = row.i;
        const chg = S.finalChanged[i];
        return lineRow('cv-row' + (chg ? ' is-chg' : ''), i + 1, null, chg ? '●' : '', codeHtml(S.finalToks[i], chg ? S.finalRanges[i] : null));
      }, updateFinalRuler);
    }
    if (S.finalKey !== key) {
      S.finalKey = key;
      S.finalDiffLines = diffLines;
      S.finalToks = toks;
      S.finalChanged = new Uint8Array(lines.length);
      S.finalRanges = {};
      diffLines.forEach((i) => {
        S.finalChanged[i] = 1;
        S.finalRanges[i] = S.changed && S.changed[i] && lines[i] === S.propLines[i] ? intraRange(i)[1] : null;
      });
      const digits = String(lines.length).length;
      els.fnHost.style.setProperty('--ln-w', digits + 'ch');
      const rows = new Array(lines.length);
      for (let i = 0; i < lines.length; i++) rows[i] = { t: 'line', i, h: LINE_H };
      S.finalViewer.setRows(rows, { F: maxCols(lines) + digits + 9 });
    } else {
      S.finalViewer.repaint();
    }
  }

  function updateFinalRuler(v) {
    const r = els.fnRuler;
    if (!v || !v.total || !S.finalDiffLines) { r.innerHTML = ''; return; }
    const p0 = v.panes[0].el;
    let html = '';
    S.finalDiffLines.forEach((i) => {
      html += '<span class="cv-mark st-accepted" style="top:' + ((v.tops[i] / v.total) * 100).toFixed(3) + '%;height:4px" data-line="' + i + '"></span>';
    });
    html += '<span class="cv-thumb" style="top:' + ((p0.scrollTop / v.total) * 100).toFixed(3) + '%;height:' +
      Math.min(100, (p0.clientHeight / v.total) * 100).toFixed(3) + '%"></span>';
    r.innerHTML = html;
  }

  /* =============================================================
   * Tabs
   * ============================================================= */

  function updateTabs() {
    const enabled = !!(S.output || S.canOpen);
    els.tabChanges.disabled = !enabled;
    els.tabFinal.disabled = !enabled;
    els.reviewBtn.disabled = !enabled;
    const n = S.output ? S.blocks.length : 0;
    els.tabChangesBadge.hidden = !S.output;
    els.tabChangesBadge.textContent = String(n);
    const st = reviewState();
    els.tabFinalDot.hidden = !S.output;
    els.tabFinalDot.className = 'view-tab-dot dot-' + st;
    els.tabFinalDot.title = (FINAL_STATE[st] || FINAL_STATE.pending)[0];
  }

  function ensureOutput() {
    if (S.output) return true;
    const ui = window.PHPIconNameUpdaterUI;
    if (ui && ui.canPreview()) ui.preview({ scroll: false }); // emits piu:output → load()
    return !!S.output;
  }

  function setView(v) {
    if (v !== 'dashboard' && !ensureOutput()) return;
    S.view = v;
    const map = { dashboard: [els.tabDashboard, els.viewDashboard], changes: [els.tabChanges, els.viewChanges], final: [els.tabFinal, els.viewFinal] };
    Object.keys(map).forEach((k) => {
      const on = k === v;
      map[k][0].classList.toggle('active', on);
      map[k][0].setAttribute('aria-selected', String(on));
      map[k][1].hidden = !on;
    });
    document.body.classList.toggle('is-review', v !== 'dashboard');
    if (v === 'changes') {
      renderChanges();
      if (S.current === -1 && S.blocks.length) goTo(0);
    } else if (v === 'final') {
      renderFinal();
    }
    const navTop = els.viewNav.getBoundingClientRect().top;
    if (navTop < 0) els.viewNav.scrollIntoView({ block: 'start' });
  }

  function clear() {
    const view = S.view;
    S = freshState();
    if (els.rvHost) { els.rvHost.textContent = ''; els.fnHost.textContent = ''; els.rvRuler.innerHTML = ''; els.fnRuler.innerHTML = ''; }
    updateTabs();
    if (view !== 'dashboard') setView('dashboard');
  }

  /* =============================================================
   * Wiring
   * ============================================================= */

  function onAction(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.getAttribute('data-act');
    const id = Number(btn.getAttribute('data-b'));
    if (act === 'accept') { decide([id], 'accepted'); S.current = id; toast('Change ' + (id + 1) + ' accepted', 'success'); }
    else if (act === 'reject') { decide([id], 'rejected'); S.current = id; toast('Change ' + (id + 1) + ' rejected', 'warning'); }
    else if (act === 'undo') { decide([id], 'pending'); S.current = id; }
    else if (act === 'undo-all') { decide(S.blocks.map((b) => b.id), 'pending'); log('info', 'Review reset: all changes are pending again.'); }
    else if (act === 'expand') {
      S.expanded.add(Number(btn.getAttribute('data-from')));
      const y = S.viewer.panes[0].el.scrollTop;
      renderChanges();
      S.viewer.scrollTo(y);
    }
    else if (act === 'goto-final') setView('final');
    else if (act === 'copy-accepted') els.rvCopyAccepted.click();
    else if (act === 'copy-updated') els.rvCopyUpdated.click();
    refreshChanges();
  }

  function init() {
    Engine = window.PHPIconNameUpdater;
    HL = window.PHPHighlighter;
    if (!Engine || !HL) return;
    const $ = (id) => document.getElementById(id);
    els = {};
    ['tabDashboard', 'tabChanges', 'tabFinal', 'tabChangesBadge', 'tabFinalDot', 'viewDashboard', 'viewChanges', 'viewFinal', 'reviewBtn',
      'rvFileName', 'rvStats', 'rvStatus', 'rvPrev', 'rvNext', 'rvPos', 'rvModeSplit', 'rvModeUnified', 'rvHideUnchanged',
      'rvCopyUpdated', 'rvDownloadUpdated', 'rvCopyAccepted', 'rvRejectAll', 'rvAcceptAll', 'rvBanner', 'rvPaneHead', 'rvLeftName', 'rvRightName',
      'rvBody', 'rvHost', 'rvRuler', 'rvStatusLeft',
      'fnFileName', 'fnStats', 'fnStatus', 'fnBanner', 'fnChecks', 'fnChecksSummary', 'fnCheckList', 'fnCopy', 'fnDownload', 'fnHost', 'fnRuler', 'fnStatusLeft',
      'copyDialog', 'copyDialogTitle', 'copyDialogText', 'copyDialogClose', 'toastStack'
    ].forEach((id) => { els[id] = $(id); });
    els.viewNav = document.querySelector('.view-nav');

    els.tabDashboard.addEventListener('click', () => setView('dashboard'));
    els.tabChanges.addEventListener('click', () => setView('changes'));
    els.tabFinal.addEventListener('click', () => setView('final'));
    els.reviewBtn.addEventListener('click', () => setView('changes'));

    els.rvPrev.addEventListener('click', () => goTo(S.current - 1));
    els.rvNext.addEventListener('click', () => goTo(S.current + 1));
    els.rvModeSplit.addEventListener('click', () => { S.mode = 'split'; renderChanges(); if (S.current >= 0) goTo(S.current); });
    els.rvModeUnified.addEventListener('click', () => { S.mode = 'unified'; renderChanges(); if (S.current >= 0) goTo(S.current); });
    els.rvHideUnchanged.addEventListener('change', () => {
      S.hideUnchanged = els.rvHideUnchanged.checked;
      S.expanded.clear();
      renderChanges();
      if (S.current >= 0) goTo(S.current);
    });

    els.rvAcceptAll.addEventListener('click', () => {
      decide(S.blocks.map((b) => b.id), 'accepted');
      const msg = 'All ' + S.blocks.length + ' change(s) accepted. Final Code now holds the accepted version.';
      toast(msg, 'success');
      log('success', msg);
    });
    els.rvRejectAll.addEventListener('click', () => {
      decide(S.blocks.map((b) => b.id), 'rejected');
      const msg = 'All changes rejected. Final Code is the original file, unchanged.';
      toast(msg, 'warning');
      log('warning', msg);
    });

    // Always available (when the update passed its safety checks) — no accept needed.
    els.rvCopyUpdated.addEventListener('click', () => { if (S.output && S.output.ok) copyCode(S.propText, 'Updated code'); });
    els.rvDownloadUpdated.addEventListener('click', () => {
      if (!S.output || !S.output.ok) return;
      downloadBytes(S.output.noChanges ? S.analysis._bytes : S.output.bytes, 'updated PHP');
    });
    els.rvCopyAccepted.addEventListener('click', () => { if (S.accepted && S.accepted.ok) copyCode(S.accepted.text, 'Accepted code'); });

    els.fnCopy.addEventListener('click', () => { if (S.final && S.final.ok) copyCode(S.final.text, 'Final code'); });
    els.fnDownload.addEventListener('click', () => { if (S.final && S.final.ok && S.final.bytes) downloadBytes(S.final.bytes, 'final PHP'); });

    els.rvHost.addEventListener('click', onAction);
    els.rvBanner.addEventListener('click', onAction);
    els.rvRuler.addEventListener('click', (e) => {
      if (!S.viewer) return;
      const mark = e.target.closest('.cv-mark');
      if (mark) { goTo(Number(mark.getAttribute('data-b'))); return; }
      const rect = els.rvRuler.getBoundingClientRect();
      const y = ((e.clientY - rect.top) / rect.height) * S.viewer.total;
      S.viewer.scrollTo(y - S.viewer.panes[0].el.clientHeight / 2);
    });

    els.fnRuler.addEventListener('click', (e) => {
      const v = S.finalViewer;
      if (!v) return;
      const mark = e.target.closest('.cv-mark');
      const h = v.panes[0].el.clientHeight;
      if (mark) { v.scrollTo(v.tops[Number(mark.getAttribute('data-line'))] - h / 3); return; }
      const rect = els.fnRuler.getBoundingClientRect();
      v.scrollTo(((e.clientY - rect.top) / rect.height) * v.total - h / 2);
    });

    els.copyDialogClose.addEventListener('click', () => { els.copyDialog.hidden = true; });
    els.copyDialog.addEventListener('click', (e) => { if (e.target === els.copyDialog) els.copyDialog.hidden = true; });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.copyDialog.hidden) { els.copyDialog.hidden = true; return; }
      if (S.view !== 'changes' || !e.altKey) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); goTo(S.current + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); goTo(S.current - 1); }
    });

    let resizeRaf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        if (S.view === 'changes' && S.viewer) S.viewer.repaint();
        if (S.view === 'final' && S.finalViewer) S.finalViewer.repaint();
      });
    });

    document.addEventListener('piu:analysis', (e) => { S.canOpen = !!(e.detail.analysis && e.detail.analysis.canProcess); S.file = e.detail.file; updateTabs(); });
    document.addEventListener('piu:output', (e) => load(e.detail));
    document.addEventListener('piu:reset', clear);
    updateTabs();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
