'use strict';
/* Minimal MCP stdio server (JSON-RPC 2.0, newline-delimited).
   Tools are read/compute only: nothing here writes files. */
const readline = require('node:readline');
const { Sheet, parseCSV, toCSV, toMarkdownTable, demoSheet } = require('./sheet');

const TOOLS = [
  {
    name: 'evaluate_sheet',
    description: 'Evaluate a sheet given as {name, cells:{A1:"...", B1:"=SUM(A1:A3)"}} or as CSV text. Returns computed values, stats and validation issues.',
    inputSchema: {
      type: 'object',
      properties: {
        sheet: { type: 'object' },
        csv: { type: 'string' },
      },
    },
  },
  {
    name: 'convert_sheet',
    description: 'Convert a sheet (object or CSV text) to csv, markdown or json, using computed values by default.',
    inputSchema: {
      type: 'object',
      properties: {
        sheet: { type: 'object' },
        csv: { type: 'string' },
        format: { type: 'string', enum: ['csv', 'markdown', 'json'] },
        values: { type: 'boolean' },
      },
    },
  },
  {
    name: 'cell_value',
    description: 'Return the computed value and dependencies of one cell in a sheet.',
    inputSchema: {
      type: 'object',
      properties: {
        sheet: { type: 'object' },
        csv: { type: 'string' },
        ref: { type: 'string' },
      },
      required: ['ref'],
    },
  },
  {
    name: 'demo_sheet',
    description: 'Return the built-in demo budget sheet with computed values.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function sheetFrom(args) {
  if (args && args.csv) return Sheet.fromRows(parseCSV(args.csv));
  return Sheet.fromJSON((args && args.sheet) || {});
}

function callTool(name, args) {
  args = args || {};
  if (name === 'evaluate_sheet') {
    const sheet = sheetFrom(args);
    return { values: sheet.evaluate(), stats: sheet.stats(), validation: sheet.validate() };
  }
  if (name === 'convert_sheet') {
    const sheet = sheetFrom(args);
    const format = args.format || 'csv';
    if (format === 'json') return { format, output: JSON.stringify(sheet.toJSON(), null, 2) };
    const rows = sheet.toRows(args.values !== false);
    return { format, output: format === 'markdown' ? toMarkdownTable(rows) : toCSV(rows) };
  }
  if (name === 'cell_value') {
    const sheet = sheetFrom(args);
    return { ref: args.ref, raw: sheet.getRaw(args.ref), value: sheet.value(args.ref), dependencies: sheet.dependencies(args.ref) };
  }
  if (name === 'demo_sheet') {
    const sheet = demoSheet();
    return { sheet: sheet.toJSON(), values: sheet.evaluate() };
  }
  throw new Error('Unknown tool: ' + name);
}

function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'tb-7', version: '1.0.0' },
      },
    };
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    try {
      const result = callTool(params.name, params.arguments);
      return {
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
      };
    } catch (e) {
      return {
        jsonrpc: '2.0', id,
        result: { isError: true, content: [{ type: 'text', text: e.message }] },
      };
    }
  }
  if (id === undefined) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
}

function run() {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const reply = handle(message);
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  });
}
module.exports = { TOOLS, callTool, handle, run };
