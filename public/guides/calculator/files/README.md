# Calculator: the finished files

These are the finished files from the guide
[Building a calculator language with the Syntax Diagram Workbench](https://gahrae.github.io/syntax-diagram-workbench/guides/calculator/),
with all four additions from its "Where to go next" section: `^`, functions, variables and statements.

| File | What it is |
| --- | --- |
| `calculator.grammar.json` | The grammar, its 14 tests and its language notes. Open it in the workbench with **Import**. |
| `calculator.peggy` | The Peggy grammar exported from the workbench. |
| `calculator.mjs` | The parser Peggy generated from `calculator.peggy`. |
| `calc.mjs` | The evaluator. |
| `package.json` | Only needed if you change the grammar and want to regenerate the parser. |

## Run it

You need [Node.js](https://nodejs.org/) 20 or later. The generated parser is included, so there's
nothing to install:

```
node calc.mjs "10 + 1 - 1 * 4 / 2"
node calc.mjs "width = 3; height = 4; sqrt(width ^ 2 + height ^ 2)"
node calc.mjs "price * quantity" price=2.5 quantity=4
```

These print 9, 5 and 10.

## Change it

1. Import `calculator.grammar.json` into the workbench and make your changes.
2. On the Generate tab, export it as Peggy and save the file over `calculator.peggy`.
3. Run `npm install` once, then `npm run generate` to rebuild `calculator.mjs`.
4. Add cases for any new kinds of node to `evaluate` in `calc.mjs`.
