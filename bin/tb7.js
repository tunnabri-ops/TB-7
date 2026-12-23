#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {
  Sheet, parseCSV, parseTSV, parseMarkdownTable, toCSV, toMarkdownTable,
  toHTML, demoSheet, formatValue,
} = require('../src/sheet');
const { serve } = require('../src/server');
const mcp = require('../src/mcp');

const HELP = `TB-7 — a minimal spreadsheet that lives in plain text

Usage:
  tb7 demo                          Print the demo budget, computed
  tb7 print <file>                  Print a sheet as a table (computed values)
  tb7 cell <file> <ref>             Print one cell, e.g. tb7 cell budget.csv D7
  tb7 stats <file>                  Cell/formula/error counts
  tb7 validate <file>               Report formula errors (exit 1 if any)
  tb7 convert <file> --to <fmt>     Convert to csv | markdown | html | json
  tb7 serve [--port 4177]           Local web studio on 127.0.0.1
  tb7 mcp                           MCP stdio server (read/compute tools)

Input files: .csv, .tsv, .md (Markdown table), .json (TB-7 sheet).
Cells starting with = are formulas: =SUM(B2:B9), =IF(A1>5,"yes","no").
`;

function loadSheet(file) {
  const text = fs.readFileSync(file, 'utf8');
  const ext = path.extname(file).toLowerCase();
  const name = path.basename(file, ext);
  if (ext === '.json') return Sheet.fromJSON(JSON.parse(text));
  if (ext === '.tsv') return Sheet.fromRows(parseTSV(text), name);
  if (ext === '.md') return Sheet.fromRows(parseMarkdownTable(text), name);
  return Sheet.fromRows(parseCSV(text), name);
}
function printTable(sheet) {
  const rows = sheet.toRows(true).map((r) => r.map((c) => formatValue(c)));
  if (!rows.length) { console.log('(empty sheet)'); return; }
  const width = Math.max(...rows.map((r) => r.length));
  const widths = Array.from({ length: width }, (_, i) =>
    Math.max(...rows.map((r) => (r[i] || '').length), 3));
  rows.forEach((row, i) => {
    console.log(row.map((c, j) => c.padEnd(widths[j])).join('  ').trimEnd());
    if (i === 0) console.log(widths.map((w) => '-'.repeat(w)).join('  '));
  });
}
function flag(args, name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

async function main(argv) {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return 0;
    case 'demo':
      printTable(demoSheet());
      return 0;
    case 'print':
      if (!rest[0]) throw new Error('print needs a file');
      printTable(loadSheet(rest[0]));
      return 0;
    case 'cell': {
      if (!rest[0] || !rest[1]) throw new Error('cell needs a file and a reference, e.g. tb7 cell budget.csv D7');
      const sheet = loadSheet(rest[0]);
      console.log(formatValue(sheet.value(rest[1])));
      return 0;
    }
    case 'stats':
      if (!rest[0]) throw new Error('stats needs a file');
      console.log(JSON.stringify(loadSheet(rest[0]).stats(), null, 2));
      return 0;
    case 'validate': {
      if (!rest[0]) throw new Error('validate needs a file');
      const result = loadSheet(rest[0]).validate();
      if (result.ok) { console.log('OK — no formula errors.'); return 0; }
      for (const issue of result.issues) console.log(issue.ref + ': ' + issue.message);
      return 1;
    }
    case 'convert': {
      if (!rest[0]) throw new Error('convert needs a file');
      const sheet = loadSheet(rest[0]);
      const to = flag(rest, '--to', 'csv');
      const rows = sheet.toRows(!rest.includes('--raw'));
      if (to === 'csv') process.stdout.write(toCSV(rows));
      else if (to === 'markdown' || to === 'md') process.stdout.write(toMarkdownTable(rows));
      else if (to === 'html') process.stdout.write(toHTML(sheet));
      else if (to === 'json') console.log(JSON.stringify(sheet.toJSON(), null, 2));
      else throw new Error('Unknown format: ' + to + ' (csv | markdown | html | json)');
      return 0;
    }
    case 'serve': {
      const port = Number(flag(rest, '--port', '4177'));
      const server = await serve(port);
      console.log('TB-7 studio: http://127.0.0.1:' + server.address().port + '/');
      return new Promise(() => {}); // run until interrupted
    }
    case 'mcp':
      mcp.run();
      return new Promise(() => {});
    default:
      console.error('Unknown command: ' + command + '\n');
      console.log(HELP);
      return 2;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { if (typeof code === 'number') process.exit(code); },
    (e) => { console.error('Error: ' + e.message); process.exit(1); },
  );
}
module.exports = { loadSheet, main };
