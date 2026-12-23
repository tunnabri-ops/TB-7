# TB-7

A minimal spreadsheet that lives in plain text. Your sheet is a CSV file (or a
Markdown table, or a small JSON document); cells that start with `=` are
formulas. No accounts, no cloud, no dependencies — one folder, Node.js 18+.

Inspired by [taylorotwell/tables](https://github.com/taylorotwell/tables), a
minimal native spreadsheet app. TB-7 takes the same "small and calm" idea to
plain-text files you can keep in git.

## Quick start

```sh
node bin/tb7.js demo                    # computed demo budget
node bin/tb7.js print examples/budget.csv
node bin/tb7.js cell examples/budget.csv D7
node bin/tb7.js validate examples/budget.csv
node bin/tb7.js convert examples/budget.csv --to markdown
node bin/tb7.js serve                   # web studio at http://127.0.0.1:4177/
```

Or use it as a library:

```js
const { Sheet } = require('./src/sheet');

const sheet = Sheet.fromRows([
  ['Item', 'Qty', 'Price', 'Total'],
  ['Pen', 10, 1.2, '=B2*C2'],
]);
console.log(sheet.value('D2')); // 12
```

## Formulas

Arithmetic with the usual precedence, comparisons, text joining with `&`,
cell references (`B2`, `$B$2`), ranges (`B2:B9`), and these functions:

`SUM` `AVERAGE` `MIN` `MAX` `COUNT` `COUNTA` `PRODUCT` `CONCAT` `AND` `OR`
`IF` `IFERROR` `ABS` `SQRT` `ROUND` `POWER` `INT` `LEN` `UPPER` `LOWER`
`TRIM` `NOT`

```text
=SUM(D2:D9)
=IF(D10>50,"Over budget","Within budget")
=ROUND(AVERAGE(B2:B9),2)
="Hello, "&A1&"!"
=IFERROR(A1/B1,0)
```

Errors use the familiar codes: `#DIV/0!`, `#VALUE!`, `#NAME?`, `#NUM!`,
`#REF!`, and `#CYCLE!` for circular references. An error in a cell a formula
depends on propagates, and `tb7 validate` lists every problem cell — handy as
a CI check for sheets kept in a repository.

## What it does

- **Plain-text sheets** — CSV, TSV, Markdown tables and a small JSON format
  round-trip losslessly, formulas included.
- **A real formula engine** — tokenizer, parser, dependency evaluation with
  cycle detection; evaluation is deterministic (no clock, no randomness).
- **Number formats** — currency, percent and fixed decimals for display,
  without changing the stored value.
- **Sorting, search, undo/redo** in the library API.
- **Exports** — computed values (or raw formulas with `--raw`) to CSV,
  Markdown, standalone HTML and JSON.
- **Web studio** — an editable grid with a formula bar, live recomputation,
  undo/redo, CSV import/export. Binds to `127.0.0.1` only.
- **MCP server** — `tb7 mcp` exposes read/compute tools
  (`evaluate_sheet`, `convert_sheet`, `cell_value`, `demo_sheet`) so an AI
  agent can work with your sheets without writing files.

## Honest limits

- One sheet per file; there are no multiple tabs, charts, pivot tables,
  conditional formatting or collaborative editing.
- The function set is deliberately small (the list above) — no `VLOOKUP`,
  date functions or array formulas yet.
- Sorting moves raw cell text, so formulas with relative references are not
  rewritten after a sort.
- The web studio is a local single-user page, not a hosted service.

## Development

```sh
npm test   # 23 tests, node:test, no dependencies to install
```

## Licence

MIT — see [LICENSE](LICENSE).
