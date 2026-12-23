'use strict';
/* TB-7 core: a small, dependency-free spreadsheet engine.
   Cells are stored as raw text ("42", "hello", "=SUM(A1:A3)").
   Evaluation is pure and deterministic: no Date, no randomness. */

const ERR = {
  div0: '#DIV/0!', ref: '#REF!', value: '#VALUE!',
  name: '#NAME?', cycle: '#CYCLE!', num: '#NUM!',
};
class CellError extends Error {
  constructor(code) { super(code); this.code = code; }
}

function colToNum(col) {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function numToCol(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function parseRef(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]*)$/.exec(String(ref).trim());
  if (!m) return null;
  return { col: colToNum(m[1]), row: Number(m[2]), ref: m[1].toUpperCase() + m[2] };
}
function makeRef(col, row) { return numToCol(col) + row; }
function expandRange(a, b) {
  const out = [];
  const c1 = Math.min(a.col, b.col), c2 = Math.max(a.col, b.col);
  const r1 = Math.min(a.row, b.row), r2 = Math.max(a.row, b.row);
  if ((c2 - c1 + 1) * (r2 - r1 + 1) > 100000) throw new CellError(ERR.ref);
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push(makeRef(c, r));
  return out;
}

/* ---------- formula tokenizer / parser ---------- */
function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      if (src[j] === 'e' || src[j] === 'E') {
        let k = j + 1;
        if (src[k] === '+' || src[k] === '-') k++;
        if (/[0-9]/.test(src[k] || '')) { while (k < src.length && /[0-9]/.test(src[k])) k++; j = k; }
      }
      const text = src.slice(i, j);
      const value = Number(text);
      if (!Number.isFinite(value)) throw new CellError(ERR.value);
      toks.push({ t: 'num', v: value }); i = j; continue;
    }
    if (ch === '"') {
      let j = i + 1, out = '';
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') { out += '"'; j += 2; continue; }
          break;
        }
        out += src[j]; j++;
      }
      if (j >= src.length) throw new CellError(ERR.value);
      toks.push({ t: 'str', v: out }); i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_.$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      const upper = word.toUpperCase();
      if (upper === 'TRUE') toks.push({ t: 'bool', v: true });
      else if (upper === 'FALSE') toks.push({ t: 'bool', v: false });
      else if (src[j] === '(') toks.push({ t: 'fn', v: upper });
      else if (parseRef(word)) toks.push({ t: 'ref', v: parseRef(word).ref });
      else toks.push({ t: 'name', v: upper });
      i = j; continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(two)) { toks.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/%^&(),:=<>'.includes(ch)) { toks.push({ t: 'op', v: ch }); i++; continue; }
    throw new CellError(ERR.value);
  }
  toks.push({ t: 'end', v: null });
  return toks;
}

/* Recursive descent: comparison > concat > add > mul > power > unary > atom */
function parseFormula(src) {
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const next = () => toks[pos++];
  const expect = (v) => {
    const tk = next();
    if (tk.t !== 'op' || tk.v !== v) throw new CellError(ERR.value);
  };
  function comparison() {
    let left = concat();
    while (peek().t === 'op' && ['=', '<>', '<', '<=', '>', '>='].includes(peek().v)) {
      const op = next().v;
      left = { kind: 'bin', op, left, right: concat() };
    }
    return left;
  }
  function concat() {
    let left = additive();
    while (peek().t === 'op' && peek().v === '&') {
      next();
      left = { kind: 'bin', op: '&', left, right: additive() };
    }
    return left;
  }
  function additive() {
    let left = multiplicative();
    while (peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = next().v;
      left = { kind: 'bin', op, left, right: multiplicative() };
    }
    return left;
  }
  function multiplicative() {
    let left = power();
    while (peek().t === 'op' && ['*', '/', '%'].includes(peek().v)) {
      const op = next().v;
      left = { kind: 'bin', op, left, right: power() };
    }
    return left;
  }
  function power() {
    const base = unary();
    if (peek().t === 'op' && peek().v === '^') {
      next();
      return { kind: 'bin', op: '^', left: base, right: power() };
    }
    return base;
  }
  function unary() {
    if (peek().t === 'op' && peek().v === '-') { next(); return { kind: 'un', op: '-', arg: unary() }; }
    if (peek().t === 'op' && peek().v === '+') { next(); return unary(); }
    return atom();
  }
  function atom() {
    const tk = next();
    if (tk.t === 'num' || tk.t === 'str' || tk.t === 'bool') return { kind: 'lit', v: tk.v };
    if (tk.t === 'ref') {
      if (peek().t === 'op' && peek().v === ':') {
        next();
        const end = next();
        if (end.t !== 'ref') throw new CellError(ERR.ref);
        return { kind: 'range', from: tk.v, to: end.v };
      }
      return { kind: 'ref', ref: tk.v };
    }
    if (tk.t === 'fn') {
      expect('(');
      const args = [];
      if (!(peek().t === 'op' && peek().v === ')')) {
        args.push(comparison());
        while (peek().t === 'op' && peek().v === ',') { next(); args.push(comparison()); }
      }
      expect(')');
      return { kind: 'call', name: tk.v, args };
    }
    if (tk.t === 'op' && tk.v === '(') {
      const inner = comparison();
      expect(')');
      return inner;
    }
    if (tk.t === 'name') throw new CellError(ERR.name);
    throw new CellError(ERR.value);
  }
  const ast = comparison();
  if (peek().t !== 'end') throw new CellError(ERR.value);
  return ast;
}

function collectRefs(node, out) {
  out = out || new Set();
  if (!node) return out;
  if (node.kind === 'ref') out.add(node.ref);
  else if (node.kind === 'range') {
    for (const r of expandRange(parseRef(node.from), parseRef(node.to))) out.add(r);
  } else if (node.kind === 'bin') { collectRefs(node.left, out); collectRefs(node.right, out); }
  else if (node.kind === 'un') collectRefs(node.arg, out);
  else if (node.kind === 'call') for (const a of node.args) collectRefs(a, out);
  return out;
}

/* ---------- value coercion ---------- */
function toNumber(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(String(v).trim());
  if (String(v).trim() === '' || !Number.isFinite(n)) throw new CellError(ERR.value);
  return n;
}
function toText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}
function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).trim().toUpperCase();
  if (s === 'TRUE') return true;
  if (s === 'FALSE' || s === '') return false;
  throw new CellError(ERR.value);
}

const FUNCTIONS = {
  SUM: (vals) => vals.reduce((a, v) => a + toNumber(v), 0),
  AVERAGE: (vals) => {
    const nums = vals.filter((v) => v !== null && v !== '');
    if (!nums.length) throw new CellError(ERR.div0);
    return nums.reduce((a, v) => a + toNumber(v), 0) / nums.length;
  },
  MIN: (vals) => {
    const nums = vals.filter((v) => v !== null && v !== '').map(toNumber);
    return nums.length ? Math.min(...nums) : 0;
  },
  MAX: (vals) => {
    const nums = vals.filter((v) => v !== null && v !== '').map(toNumber);
    return nums.length ? Math.max(...nums) : 0;
  },
  COUNT: (vals) => vals.filter((v) => typeof v === 'number' ||
    (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))).length,
  COUNTA: (vals) => vals.filter((v) => v !== null && v !== undefined && v !== '').length,
  PRODUCT: (vals) => vals.filter((v) => v !== null && v !== '')
    .reduce((a, v) => a * toNumber(v), 1),
  CONCAT: (vals) => vals.map(toText).join(''),
  AND: (vals) => vals.every(toBool),
  OR: (vals) => vals.some(toBool),
};
const SCALAR = {
  ABS: (a) => Math.abs(toNumber(a)),
  SQRT: (a) => { const n = toNumber(a); if (n < 0) throw new CellError(ERR.num); return Math.sqrt(n); },
  ROUND: (a, d) => {
    const places = d === undefined ? 0 : Math.trunc(toNumber(d));
    const f = Math.pow(10, places);
    return Math.round(toNumber(a) * f) / f;
  },
  POWER: (a, b) => Math.pow(toNumber(a), toNumber(b)),
  LEN: (a) => toText(a).length,
  UPPER: (a) => toText(a).toUpperCase(),
  LOWER: (a) => toText(a).toLowerCase(),
  TRIM: (a) => toText(a).trim().replace(/\s+/g, ' '),
  NOT: (a) => !toBool(a),
  INT: (a) => Math.floor(toNumber(a)),
};

/* ---------- sheet ---------- */
class Sheet {
  constructor(name) {
    this.name = name || 'Sheet1';
    this.cells = {};   // ref -> raw string
    this.formats = {}; // ref -> {type:'number'|'currency'|'percent'|'text', decimals, symbol}
    this._undo = [];
    this._redo = [];
  }
  _snapshot() { return JSON.stringify({ cells: this.cells, formats: this.formats }); }
  _restore(s) { const d = JSON.parse(s); this.cells = d.cells; this.formats = d.formats; }
  _pushHistory() {
    this._undo.push(this._snapshot());
    if (this._undo.length > 100) this._undo.shift();
    this._redo = [];
  }
  set(ref, raw) {
    const p = parseRef(ref);
    if (!p) throw new Error('Invalid cell reference: ' + ref);
    this._pushHistory();
    if (raw === null || raw === undefined || raw === '') delete this.cells[p.ref];
    else this.cells[p.ref] = String(raw);
    return this;
  }
  getRaw(ref) {
    const p = parseRef(ref);
    return p ? (this.cells[p.ref] ?? '') : '';
  }
  setFormat(ref, format) {
    const p = parseRef(ref);
    if (!p) throw new Error('Invalid cell reference: ' + ref);
    this._pushHistory();
    if (!format) delete this.formats[p.ref];
    else this.formats[p.ref] = format;
    return this;
  }
  undo() {
    if (!this._undo.length) return false;
    this._redo.push(this._snapshot());
    this._restore(this._undo.pop());
    return true;
  }
  redo() {
    if (!this._redo.length) return false;
    this._undo.push(this._snapshot());
    this._restore(this._redo.pop());
    return true;
  }
  bounds() {
    let maxCol = 0, maxRow = 0;
    for (const ref of Object.keys(this.cells)) {
      const p = parseRef(ref);
      if (p) { maxCol = Math.max(maxCol, p.col); maxRow = Math.max(maxRow, p.row); }
    }
    return { cols: maxCol, rows: maxRow };
  }
  /* Evaluate every cell. Returns {ref: value}; errors are error-code strings. */
  evaluate() {
    const cache = {};
    const visiting = new Set();
    const evalRef = (ref) => {
      if (ref in cache) return cache[ref];
      const raw = this.cells[ref];
      if (raw === undefined || raw === '') { cache[ref] = null; return null; }
      if (!raw.startsWith('=')) {
        const trimmed = raw.trim();
        let v = raw;
        if (trimmed !== '' && Number.isFinite(Number(trimmed))) v = Number(trimmed);
        else if (/^(true|false)$/i.test(trimmed)) v = trimmed.toLowerCase() === 'true';
        cache[ref] = v;
        return v;
      }
      if (visiting.has(ref)) throw new CellError(ERR.cycle);
      visiting.add(ref);
      try {
        const ast = parseFormula(raw.slice(1));
        const v = evalNode(ast, evalRef);
        cache[ref] = v;
        return v;
      } catch (e) {
        if (e instanceof CellError) { cache[ref] = e.code; return e.code; }
        throw e;
      } finally {
        visiting.delete(ref);
      }
    };
    const out = {};
    for (const ref of Object.keys(this.cells)) out[ref] = evalRef(ref);
    return out;
  }
  value(ref) {
    const p = parseRef(ref);
    if (!p) return ERR.ref;
    const all = this.evaluate();
    return p.ref in all ? all[p.ref] : null;
  }
  display(ref) {
    const p = parseRef(ref);
    if (!p) return ERR.ref;
    return formatValue(this.value(p.ref), this.formats[p.ref]);
  }
  dependencies(ref) {
    const raw = this.getRaw(ref);
    if (!raw.startsWith('=')) return [];
    try { return [...collectRefs(parseFormula(raw.slice(1)))].sort(); }
    catch { return []; }
  }
  validate() {
    const issues = [];
    const values = this.evaluate();
    for (const [ref, raw] of Object.entries(this.cells)) {
      if (raw.startsWith('=')) {
        try { parseFormula(raw.slice(1)); }
        catch (e) { issues.push({ ref, kind: 'parse', message: 'Formula does not parse (' + (e.code || e.message) + ')' }); }
      }
      if (typeof values[ref] === 'string' && values[ref].startsWith('#')) {
        issues.push({ ref, kind: 'error', message: 'Evaluates to ' + values[ref] });
      }
    }
    return { ok: issues.length === 0, issues };
  }
  stats() {
    const values = this.evaluate();
    let formulas = 0, numbers = 0, text = 0, errors = 0;
    for (const [ref, raw] of Object.entries(this.cells)) {
      if (raw.startsWith('=')) formulas++;
      const v = values[ref];
      if (typeof v === 'number') numbers++;
      else if (typeof v === 'string' && v.startsWith('#')) errors++;
      else if (v !== null && v !== '') text++;
    }
    const b = this.bounds();
    return { name: this.name, cells: Object.keys(this.cells).length, formulas, numbers, text, errors, cols: b.cols, rows: b.rows };
  }
  /* Sort data rows (from startRow) by a column's evaluated values. */
  sortRows(column, options) {
    const opts = options || {};
    const startRow = opts.startRow || 1;
    const desc = !!opts.desc;
    const { cols, rows } = this.bounds();
    const colNum = typeof column === 'number' ? column : colToNum(String(column));
    const values = this.evaluate();
    const rowData = [];
    for (let r = startRow; r <= rows; r++) {
      const cells = {};
      for (let c = 1; c <= cols; c++) {
        const ref = makeRef(c, r);
        if (ref in this.cells) cells[c] = this.cells[ref];
      }
      rowData.push({ key: values[makeRef(colNum, r)], cells });
    }
    const cmp = (a, b) => {
      if (a === null || a === undefined) return 1;
      if (b === null || b === undefined) return -1;
      if (typeof a === 'number' && typeof b === 'number') return a - b;
      return String(a).localeCompare(String(b));
    };
    rowData.sort((x, y) => (desc ? -cmp(x.key, y.key) : cmp(x.key, y.key)));
    this._pushHistory();
    for (let r = startRow; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) delete this.cells[makeRef(c, r)];
    }
    rowData.forEach((row, i) => {
      for (const [c, raw] of Object.entries(row.cells)) this.cells[makeRef(Number(c), startRow + i)] = raw;
    });
    return this;
  }
  find(query) {
    const q = String(query).toLowerCase();
    return Object.entries(this.cells)
      .filter(([, raw]) => raw.toLowerCase().includes(q))
      .map(([ref, raw]) => ({ ref, raw }))
      .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  }
  toJSON() {
    return { name: this.name, cells: { ...this.cells }, formats: { ...this.formats } };
  }
  static fromJSON(data) {
    const sheet = new Sheet(data && data.name);
    if (data && data.cells) {
      for (const [ref, raw] of Object.entries(data.cells)) {
        const p = parseRef(ref);
        if (p && raw !== '') sheet.cells[p.ref] = String(raw);
      }
    }
    if (data && data.formats) sheet.formats = { ...data.formats };
    return sheet;
  }
  static fromRows(rows, name) {
    const sheet = new Sheet(name);
    rows.forEach((row, r) => {
      row.forEach((cell, c) => {
        if (cell !== null && cell !== undefined && cell !== '') {
          sheet.cells[makeRef(c + 1, r + 1)] = String(cell);
        }
      });
    });
    return sheet;
  }
  toRows(useValues) {
    const { cols, rows } = this.bounds();
    const values = useValues ? this.evaluate() : null;
    const out = [];
    for (let r = 1; r <= rows; r++) {
      const row = [];
      for (let c = 1; c <= cols; c++) {
        const ref = makeRef(c, r);
        row.push(useValues ? (values[ref] ?? '') : (this.cells[ref] ?? ''));
      }
      out.push(row);
    }
    return out;
  }
}

function evalNode(node, evalRef) {
  switch (node.kind) {
    case 'lit': return node.v;
    case 'ref': {
      const v = evalRef(node.ref);
      if (typeof v === 'string' && v.startsWith('#')) throw new CellError(v);
      return v;
    }
    case 'range':
      throw new CellError(ERR.value); // ranges only make sense inside functions
    case 'un': return -toNumber(evalNode(node.arg, evalRef));
    case 'bin': {
      if (node.op === '&') return toText(evalNode(node.left, evalRef)) + toText(evalNode(node.right, evalRef));
      const l = evalNode(node.left, evalRef);
      const r = evalNode(node.right, evalRef);
      if (['=', '<>', '<', '<=', '>', '>='].includes(node.op)) {
        let cmp;
        const ln = typeof l === 'number' || (typeof l === 'string' && l.trim() !== '' && Number.isFinite(Number(l)));
        const rn = typeof r === 'number' || (typeof r === 'string' && r.trim() !== '' && Number.isFinite(Number(r)));
        if (ln && rn) cmp = toNumber(l) - toNumber(r);
        else cmp = toText(l).localeCompare(toText(r));
        switch (node.op) {
          case '=': return cmp === 0;
          case '<>': return cmp !== 0;
          case '<': return cmp < 0;
          case '<=': return cmp <= 0;
          case '>': return cmp > 0;
          case '>=': return cmp >= 0;
        }
      }
      const a = toNumber(l), b = toNumber(r);
      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': if (b === 0) throw new CellError(ERR.div0); return a / b;
        case '%': if (b === 0) throw new CellError(ERR.div0); return a % b;
        case '^': return Math.pow(a, b);
      }
      throw new CellError(ERR.value);
    }
    case 'call': {
      const name = node.name;
      if (name === 'IF') {
        if (node.args.length < 2) throw new CellError(ERR.value);
        const cond = toBool(evalNode(node.args[0], evalRef));
        if (cond) return evalNode(node.args[1], evalRef);
        return node.args[2] ? evalNode(node.args[2], evalRef) : false;
      }
      if (name === 'IFERROR') {
        if (node.args.length !== 2) throw new CellError(ERR.value);
        try { return evalNode(node.args[0], evalRef); }
        catch (e) {
          if (e instanceof CellError) return evalNode(node.args[1], evalRef);
          throw e;
        }
      }
      if (FUNCTIONS[name]) {
        const vals = [];
        for (const arg of node.args) {
          if (arg.kind === 'range') {
            for (const ref of expandRange(parseRef(arg.from), parseRef(arg.to))) {
              const v = evalRef(ref);
              if (typeof v === 'string' && v.startsWith('#')) throw new CellError(v);
              vals.push(v);
            }
          } else {
            vals.push(evalNode(arg, evalRef));
          }
        }
        return FUNCTIONS[name](vals);
      }
      if (SCALAR[name]) {
        const args = node.args.map((a) => evalNode(a, evalRef));
        return SCALAR[name](...args);
      }
      throw new CellError(ERR.name);
    }
  }
  throw new CellError(ERR.value);
}

function formatValue(v, format) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v !== 'number') return String(v);
  const f = format || {};
  const decimals = f.decimals === undefined ? null : f.decimals;
  if (f.type === 'percent') {
    return (v * 100).toFixed(decimals === null ? 1 : decimals) + '%';
  }
  if (f.type === 'currency') {
    const symbol = f.symbol || '$';
    const body = Math.abs(v).toLocaleString('en-US', {
      minimumFractionDigits: decimals === null ? 2 : decimals,
      maximumFractionDigits: decimals === null ? 2 : decimals,
    });
    return (v < 0 ? '-' : '') + symbol + body;
  }
  if (decimals !== null) return v.toFixed(decimals);
  // Trim float noise: 0.1 + 0.2 should display as 0.3
  return String(Math.round(v * 1e10) / 1e10);
}

/* ---------- CSV / TSV / Markdown ---------- */
function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const src = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r[0] !== undefined && r[0] !== ''));
}
function parseCSV(text) { return parseDelimited(text, ','); }
function parseTSV(text) { return parseDelimited(text, '\t'); }
function toCSV(rows) {
  return rows.map((row) => row.map((cell) => {
    const s = cell === null || cell === undefined ? '' : String(cell);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\n') + '\n';
}
function parseMarkdownTable(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('|'));
  const rows = lines
    .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
    .map((l) => l.replace(/^\||\|$/g, '').split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, '|')));
  return rows;
}
function toMarkdownTable(rows) {
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const esc = (c) => String(c === null || c === undefined ? '' : c).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const line = (r) => '| ' + Array.from({ length: width }, (_, i) => esc(r[i])).join(' | ') + ' |';
  return [line(rows[0]), '| ' + Array(width).fill('---').join(' | ') + ' |',
    ...rows.slice(1).map(line)].join('\n') + '\n';
}
function escapeHTML(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function toHTML(sheet, title) {
  const rows = sheet.toRows(true);
  const head = rows.length ? rows[0] : [];
  const body = rows.slice(1);
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<title>' + escapeHTML(title || sheet.name) + '</title>' +
    '<style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse}' +
    'th,td{border:1px solid #ccc;padding:.4rem .7rem;text-align:left}th{background:#f4f4f5}</style></head><body>' +
    '<h1>' + escapeHTML(title || sheet.name) + '</h1><table><thead><tr>' +
    head.map((c) => '<th>' + escapeHTML(formatValue(c)) + '</th>').join('') +
    '</tr></thead><tbody>' +
    body.map((r) => '<tr>' + r.map((c) => '<td>' + escapeHTML(formatValue(c)) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></body></html>\n';
}

function demoSheet() {
  return Sheet.fromRows([
    ['Item', 'Qty', 'Price', 'Total'],
    ['Notebook', 3, 4.5, '=B2*C2'],
    ['Pen', 10, 1.2, '=B3*C3'],
    ['Desk lamp', 1, 25, '=B4*C4'],
    ['Subtotal', '', '', '=SUM(D2:D4)'],
    ['Tax (8%)', '', '', '=ROUND(D5*0.08,2)'],
    ['Grand total', '', '', '=D5+D6'],
    ['Most expensive line', '', '', '=MAX(D2:D4)'],
    ['Average line', '', '', '=ROUND(AVERAGE(D2:D4),2)'],
    ['Status', '', '', '=IF(D7>50,"Over budget","Within budget")'],
  ], 'Budget');
}

const api = {
  Sheet, CellError, ERR, parseRef, makeRef, colToNum, numToCol, expandRange,
  parseFormula, collectRefs, formatValue, parseCSV, parseTSV, toCSV,
  parseMarkdownTable, toMarkdownTable, toHTML, escapeHTML, demoSheet,
  FUNCTION_NAMES: [...Object.keys(FUNCTIONS), ...Object.keys(SCALAR), 'IF', 'IFERROR'].sort(),
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.TB7 = api;
