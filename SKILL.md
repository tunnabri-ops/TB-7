---
name: tb-7
description: Work with plain-text spreadsheets (CSV, Markdown tables, JSON) whose cells can hold formulas. Use when a user wants to compute totals or other values in a CSV/table, validate a sheet for formula errors, convert between CSV/Markdown/HTML/JSON, or answer questions about a sheet's cells.
---

# TB-7

TB-7 is a zero-dependency spreadsheet engine for plain-text sheets. Cells
starting with `=` are formulas (`=SUM(B2:B9)`, `=IF(A1>5,"yes","no")`).

## Ways to use it

- CLI: `node bin/tb7.js print|cell|stats|validate|convert <file>` — input may
  be `.csv`, `.tsv`, `.md` (Markdown table) or `.json`.
- MCP: run `node bin/tb7.js mcp` and call `evaluate_sheet`, `convert_sheet`,
  `cell_value` or `demo_sheet`. These tools only read and compute.
- Library: `const { Sheet } = require('./src/sheet')`, then
  `Sheet.fromRows(rows)`, `sheet.value('D7')`, `sheet.evaluate()`.

## Notes

- Evaluation is deterministic; there are no date or random functions.
- Errors appear as `#DIV/0!`, `#VALUE!`, `#NAME?`, `#NUM!`, `#REF!`,
  `#CYCLE!`. Run `validate` before trusting a sheet someone handed you.
- Sorting moves raw cell text and does not rewrite relative references.
