'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Sheet, parseRef, makeRef, colToNum, numToCol, parseCSV, toCSV,
  parseMarkdownTable, toMarkdownTable, toHTML, formatValue, demoSheet,
} = require('../src/sheet');
const { serve } = require('../src/server');
const mcp = require('../src/mcp');

function sheetWith(cells) { return Sheet.fromJSON({ name: 'T', cells }); }

test('cell references round-trip, including past Z', () => {
  assert.deepEqual(parseRef('b12'), { col: 2, row: 12, ref: 'B12' });
  assert.equal(parseRef('$C$3').ref, 'C3');
  assert.equal(parseRef('12B'), null);
  assert.equal(numToCol(27), 'AA');
  assert.equal(colToNum('AA'), 27);
  assert.equal(makeRef(28, 5), 'AB5');
});

test('plain values keep their type', () => {
  const s = sheetWith({ A1: '42', A2: 'hello', A3: 'true', A4: '3.5' });
  assert.deepEqual(s.evaluate(), { A1: 42, A2: 'hello', A3: true, A4: 3.5 });
});

test('arithmetic respects precedence and parentheses', () => {
  const s = sheetWith({ A1: '=1+2*3', A2: '=(1+2)*3', A3: '=2^3^2', A4: '=-4+10/4', A5: '=10%3' });
  assert.equal(s.value('A1'), 7);
  assert.equal(s.value('A2'), 9);
  assert.equal(s.value('A3'), 512);
  assert.equal(s.value('A4'), -1.5);
  assert.equal(s.value('A5'), 1);
});

test('formulas read other cells and ranges', () => {
  const s = sheetWith({ A1: '2', A2: '3', A3: '5', B1: '=SUM(A1:A3)', B2: '=A1*A3+B1' });
  assert.equal(s.value('B1'), 10);
  assert.equal(s.value('B2'), 20);
  assert.deepEqual(s.dependencies('B1'), ['A1', 'A2', 'A3']);
});

test('aggregate functions skip blanks where they should', () => {
  const s = sheetWith({
    A1: '10', A3: '20', A4: 'text',
    B1: '=AVERAGE(A1:A3)', B2: '=COUNT(A1:A4)', B3: '=COUNTA(A1:A4)',
    B4: '=MIN(A1:A3)', B5: '=MAX(A1:A3)', B6: '=PRODUCT(A1,A3)',
  });
  assert.equal(s.value('B1'), 15);
  assert.equal(s.value('B2'), 2);
  assert.equal(s.value('B3'), 3);
  assert.equal(s.value('B4'), 10);
  assert.equal(s.value('B5'), 20);
  assert.equal(s.value('B6'), 200);
});

test('IF is lazy and IFERROR catches errors', () => {
  const s = sheetWith({
    A1: '=IF(1>2,1/0,"safe")', A2: '=IFERROR(1/0,"fallback")',
    A3: '=IF(2>=2,"yes","no")',
  });
  assert.equal(s.value('A1'), 'safe');
  assert.equal(s.value('A2'), 'fallback');
  assert.equal(s.value('A3'), 'yes');
});

test('text functions and concatenation', () => {
  const s = sheetWith({
    A1: 'Ada', A2: '="Hello, "&A1&"!"', A3: '=UPPER(A1)', A4: '=LEN(A1)',
    A5: '=CONCAT(A1," ","Lovelace")', A6: '=TRIM("  a   b ")',
  });
  assert.equal(s.value('A2'), 'Hello, Ada!');
  assert.equal(s.value('A3'), 'ADA');
  assert.equal(s.value('A4'), 3);
  assert.equal(s.value('A5'), 'Ada Lovelace');
  assert.equal(s.value('A6'), 'a b');
});

test('comparisons work for numbers and text', () => {
  const s = sheetWith({ A1: '=3<5', A2: '="b">"a"', A3: '=4<>4', A4: '=4=4' });
  assert.deepEqual([s.value('A1'), s.value('A2'), s.value('A3'), s.value('A4')],
    [true, true, false, true]);
});

test('errors are reported as spreadsheet error codes', () => {
  const s = sheetWith({
    A1: '=1/0', A2: '=NOSUCHFN(1)', A3: '="x"+1', A4: '=SQRT(-1)', A5: '=B5+1', B5: '=A5+1',
  });
  assert.equal(s.value('A1'), '#DIV/0!');
  assert.equal(s.value('A2'), '#NAME?');
  assert.equal(s.value('A3'), '#VALUE!');
  assert.equal(s.value('A4'), '#NUM!');
  assert.equal(s.value('A5'), '#CYCLE!');
  assert.equal(s.validate().ok, false);
});

test('an error in a dependency propagates', () => {
  const s = sheetWith({ A1: '=1/0', A2: '=A1+1' });
  assert.equal(s.value('A2'), '#DIV/0!');
});

test('empty cells count as zero in arithmetic', () => {
  const s = sheetWith({ A1: '=B9+5' });
  assert.equal(s.value('A1'), 5);
  assert.equal(s.value('B9'), null);
});

test('undo and redo restore earlier states', () => {
  const s = new Sheet();
  s.set('A1', '1');
  s.set('A1', '2');
  assert.equal(s.value('A1'), 2);
  assert.equal(s.undo(), true);
  assert.equal(s.value('A1'), 1);
  assert.equal(s.redo(), true);
  assert.equal(s.value('A1'), 2);
  assert.equal(new Sheet().undo(), false);
});

test('CSV round-trips quotes, commas and newlines', () => {
  const rows = [['name', 'note'], ['Ada', 'said "hi", twice'], ['Bo', 'line1\nline2']];
  assert.deepEqual(parseCSV(toCSV(rows)), rows);
});

test('Markdown tables round-trip', () => {
  const rows = [['Item', 'Qty'], ['Pen | pencil', '2']];
  assert.deepEqual(parseMarkdownTable(toMarkdownTable(rows)), rows);
});

test('formulas survive a CSV round-trip and still compute', () => {
  const csv = 'Item,Qty,Price,Total\nPen,10,1.2,=B2*C2\n';
  const s = Sheet.fromRows(parseCSV(csv));
  assert.equal(s.value('D2'), 12);
  assert.match(toCSV(s.toRows(false)), /=B2\*C2/);
  assert.match(toCSV(s.toRows(true)), /Pen,10,1\.2,12/);
});

test('number formats: currency, percent, decimals, float noise', () => {
  assert.equal(formatValue(1234.5, { type: 'currency' }), '$1,234.50');
  assert.equal(formatValue(-9, { type: 'currency', symbol: '£' }), '-£9.00');
  assert.equal(formatValue(0.125, { type: 'percent' }), '12.5%');
  assert.equal(formatValue(3.14159, { decimals: 2 }), '3.14');
  assert.equal(formatValue(0.1 + 0.2), '0.3');
});

test('sortRows orders by a column and keeps the header', () => {
  const s = Sheet.fromRows([
    ['Name', 'Score'],
    ['Bo', '30'],
    ['Ada', '90'],
    ['Cy', '60'],
  ]);
  s.sortRows('B', { startRow: 2, desc: true });
  assert.deepEqual(s.toRows(true).map((r) => r[0]), ['Name', 'Ada', 'Cy', 'Bo']);
});

test('find and stats describe the sheet', () => {
  const s = demoSheet();
  assert.ok(s.find('total').length >= 2);
  const stats = s.stats();
  assert.equal(stats.errors, 0);
  assert.ok(stats.formulas >= 6);
});

test('demo sheet computes the expected budget', () => {
  const s = demoSheet();
  assert.equal(s.value('D5'), 50.5);
  assert.equal(s.value('D6'), 4.04);
  assert.equal(s.value('D7'), 54.54);
  assert.equal(s.value('A10') !== null, true);
  assert.equal(s.value('D10'), 'Over budget');
});

test('HTML export escapes cell content', () => {
  const s = Sheet.fromRows([['<script>', 'x'], ['<b>bold</b>', '1']]);
  const html = toHTML(s);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;b&gt;bold&lt;/b&gt;'));
});

test('JSON round-trip preserves cells and formats', () => {
  const s = sheetWith({ A1: '5', A2: '=A1*2' });
  s.setFormat('A2', { type: 'currency' });
  const copy = Sheet.fromJSON(JSON.parse(JSON.stringify(s.toJSON())));
  assert.equal(copy.value('A2'), 10);
  assert.equal(copy.display('A2'), '$10.00');
});

test('server serves the studio and evaluates over HTTP', async () => {
  const server = await serve(0);
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /TB-7/);
    const res = await fetch(base + '/api/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sheet: { cells: { A1: '2', A2: '=A1*21' } } }),
    });
    const data = await res.json();
    assert.equal(data.values.A2, 42);
    const demo = await (await fetch(base + '/api/demo')).json();
    assert.equal(demo.values.D7, 54.54);
    assert.equal((await fetch(base + '/nope')).status, 404);
  } finally {
    server.close();
  }
});

test('MCP tools evaluate, convert and answer cell queries', () => {
  const evaluated = mcp.callTool('evaluate_sheet', { csv: 'a,b\n2,=A2*3\n' });
  assert.equal(evaluated.values.B2, 6);
  const converted = mcp.callTool('convert_sheet', {
    sheet: { cells: { A1: 'x', A2: '=1+1' } }, format: 'markdown',
  });
  assert.match(converted.output, /\| x \|/);
  const cell = mcp.callTool('cell_value', { sheet: { cells: { A1: '2', B1: '=A1+1' } }, ref: 'B1' });
  assert.equal(cell.value, 3);
  assert.deepEqual(cell.dependencies, ['A1']);
  const list = mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.result.tools.length, 4);
});
