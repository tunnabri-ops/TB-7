'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Sheet, demoSheet, parseCSV, toCSV, toMarkdownTable, toHTML } = require('./sheet');

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function createServer() {
  const publicDir = path.join(__dirname, '..', 'public');
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(path.join(publicDir, 'index.html')));
      }
      if (req.method === 'GET' && url.pathname === '/sheet.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return res.end(fs.readFileSync(path.join(__dirname, 'sheet.js')));
      }
      if (req.method === 'GET' && url.pathname === '/api/demo') {
        const sheet = demoSheet();
        return sendJSON(res, 200, { sheet: sheet.toJSON(), values: sheet.evaluate(), stats: sheet.stats() });
      }
      if (req.method === 'POST' && url.pathname === '/api/evaluate') {
        const data = JSON.parse(await readBody(req) || '{}');
        const sheet = Sheet.fromJSON(data.sheet || data);
        return sendJSON(res, 200, {
          values: sheet.evaluate(), stats: sheet.stats(), validation: sheet.validate(),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/convert') {
        const data = JSON.parse(await readBody(req) || '{}');
        let sheet;
        if (data.csv) sheet = Sheet.fromRows(parseCSV(data.csv), data.name);
        else sheet = Sheet.fromJSON(data.sheet || data);
        const format = data.format || 'csv';
        const rows = sheet.toRows(data.values !== false);
        if (format === 'csv') return sendJSON(res, 200, { format, output: toCSV(rows) });
        if (format === 'markdown') return sendJSON(res, 200, { format, output: toMarkdownTable(rows) });
        if (format === 'html') return sendJSON(res, 200, { format, output: toHTML(sheet) });
        if (format === 'json') return sendJSON(res, 200, { format, output: JSON.stringify(sheet.toJSON(), null, 2) });
        return sendJSON(res, 400, { error: 'Unknown format: ' + format });
      }
      return sendJSON(res, 404, { error: 'Not found' });
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }
  });
}

function serve(port) {
  const server = createServer();
  return new Promise((resolve) => {
    server.listen(port || 0, '127.0.0.1', () => resolve(server));
  });
}
module.exports = { createServer, serve };
