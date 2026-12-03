# Syntax Diagram Workbench

A browser tool for designing grammars as railroad (syntax) diagrams.

**Try it at [gahrae.github.io/syntax-diagram-workbench](https://gahrae.github.io/syntax-diagram-workbench/).**
It runs entirely in your browser, with nothing to install. It works best on a desktop. On a phone or
tablet you get one view at a time (text, diagrams or tests), picked from a bar at the bottom.

![The workbench with the JavaScript example open: the EBNF for for-statement on the left, its railroad diagram on the right with the path a for...of loop takes outlined in orange, and the syntax tree for that loop in the Test panel below.](docs/screenshot.png)

You can:

- write a grammar in EBNF and watch the diagrams update as you type
- edit the diagrams directly (click a box, then insert, wrap, move or delete), and the text follows.
  The keyboard works too
- view the same grammar as ISO EBNF, plain BNF and ABNF, on their own or side by side with the editor
- import grammars written in ABNF, ISO EBNF, ANTLR 4 or Peggy
- test input against any rule, with a parse tree when it matches and a line and column when it doesn't
- see the path a test input takes through the diagrams, or where it went wrong
- get told when part of an input can be read in more than one way (an ambiguous grammar)
- keep a list of test inputs that should pass or fail, re-run whenever the grammar changes, and see which
  parts of the diagrams no test uses yet
- rename, inline and extract rules, and see which rules use which in a rule map
- add language notes (operator precedence, syntax-tree node and field names) that are kept beside the
  grammar rather than written into it, and see the syntax tree they describe
- generate a standalone validator as a single JavaScript file, and download diagrams as SVG, PNG or one HTML page
- export the grammar to Peggy, ANTLR 4 or tree-sitter as a starting point for a real parser
- export and import grammars, or share one as a link (the grammar lives in the link itself)

Three examples are included: JavaScript (ECMAScript 2023, scripts and modules, including
automatic semicolon insertion), JSON, and the arithmetic grammar from the Wikipedia article on
syntax diagrams.

## Why this exists

There are good tools for each part of working with a grammar, but they tend to stop at one part.
Diagram generators such as the Railroad Diagram Generator draw a grammar well, but you can't run
input against it. Parser playgrounds such as the Ohm editor and Peggy online let you test input, but they show
a parse tree rather than the railroad diagrams most people find easier to read. Parser generators
produce real parsers, but you have to learn their notation and build setup before you see anything.

This workbench keeps the grammar, its diagrams and its tests together in one page:

- **You can edit the diagrams.** Click a box to change it, and the EBNF is rewritten to match.
  Change the text, and the diagrams redraw.
- **Tests show up on the diagrams.** A passing input lights up the path it took, a failing one shows
  the boxes that were expected, and coverage marks the parts no saved test reaches.
- **It follows the grammar as written.** The matcher handles left recursion and ambiguous rules, and
  tries every alternative rather than using PEG's first-choice-wins rule. When an input can be read
  two ways, it says where.
- **One grammar, several notations.** Write W3C EBNF and read it as ISO EBNF, BNF or ABNF, or bring a
  grammar in from ABNF, ISO EBNF, ANTLR or Peggy.
- **Nothing to install, nothing uploaded.** It runs in the browser, keeps your grammars there, and the
  validator it generates is a single file with no dependencies.

It is meant for understanding, designing, documenting and checking syntax. If you need a fast parser
that builds a syntax tree for a compiler, use a parser generator. The exports give you a head start on
one, and the resources below list others.

## What it's useful for

- **Learning how a language is put together.** A railroad diagram shows a rule's shape at a
  glance: what's optional, what repeats, where the choices are. The JavaScript example covers
  modern JavaScript syntax, so you can look up what a `for` statement or an arrow function
  allows.
- **Designing a small language or data format.** Config files, query languages, command syntaxes
  and file formats all need a grammar. You can sketch one, try inputs against it straight away,
  and keep the tricky cases as saved tests.
- **Documenting syntax for other people.** Diagrams are easier for most readers than BNF. Export
  them as SVG files or a single HTML page for a spec, a README or a manual. SQLite's
  documentation is a well-known example of this style.
- **Translating between notations.** Standards and tools use different grammar notations (EBNF in
  W3C specs, ABNF in RFCs, plain BNF in textbooks). Write the grammar once and read it in each.
- **Checking text in a script or build.** The generated validator is one JavaScript file with no
  dependencies, so it can check input files in a CI job or a pre-commit hook.
- **Teaching.** Students can see a rule change in the diagram as they edit the text (and the other
  way round), and a failing test shows the line and column where the input went wrong.

## Running it

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests, plus the generated validators
npm run build    # static site in dist/
```

The build is plain static files with relative paths, so `dist/` can be served from anywhere.
`.github/workflows/deploy.yml` publishes it to GitHub Pages (the site linked above) on every push to `main`
(enable Pages with "GitHub Actions" as the source in the repo settings).

## Grammar notation

The editable notation is W3C-style EBNF, as used in the XML spec, plus PEG-style lookahead
and five directives:

```ebnf
@start program            /* rule the whole input must match (default: first rule) */
@skip whitespace          /* allowed between tokens in ordinary rules */
@lexical name number      /* token rules: nothing is skipped inside them */
@noskip line-break        /* token rules used without skipping first (they see whitespace) */
@syntactic substitution   /* rules that skip between tokens again inside a lexical rule */

name      ::= (letter (letter | digit | "_")*) - reserved-word
statement ::= "if" "(" expression ")" block ("else" block)?
digit     ::= [0-9]
newline   ::= #xA
```

`#xA` is a character written as its hexadecimal Unicode code point (here, line feed). It is used for
characters that are invisible or hard to type, such as `#x2028` (line separator). Diagram tooltips name them.

`a b` sequence, `a | b` choice, `a?` `a*` `a+` optional and repetition, `(...)` grouping,
`()` empty, `[a-z]` / `[^"]` character sets, `.` any character, `a - b` a but not b,
`&a` / `!a` followed by / not followed by a (consumes nothing).
The Help button in the app covers the details.

## Language notes

Some things a parser needs, such as how tightly operators bind and what each syntax-tree node is called,
can't be written in EBNF without inventing new notation. The workbench keeps them as language notes
instead: open them with Notes on a rule's card, and see the result in the Test panel's Syntax tree tab.

Precedence tables and syntax-tree names are stored next to the grammar (in the saved document, the
exported JSON file and share links) rather than in the EBNF, so the grammar text stays standard W3C
EBNF that other tools can read. `src/grammar/annotations.ts` defines them, `src/grammar/ast.ts` builds
the syntax tree from a traced parse, and the Peggy exporter generates actions that build the same tree.
Notes for an alternative are keyed by its EBNF text, so reordering alternatives keeps them, and a note
whose alternative was edited away is reported rather than silently dropped.

## How matching works

The engine (`src/engine/runtime.js`) works out, for each rule and position, every place a match
could end. Because it doesn't commit to the first alternative that works, it accepts exactly
what the grammar describes, including ambiguous rules and left recursion like
`expression ::= expression "+" expression | number`. Results are memoised per rule and position,
and left-recursive rules are re-evaluated until their result stops growing.

With tracing on, each match records which parts of its rule it used, which is how the diagrams can show
the path an input took and which parts the tests cover. To find ambiguity, the engine counts the ways each
part of a valid input can be matched (stopping at two) and reports the smallest part with more than one.

On top of that, a few lexer-like rules apply when a grammar has a `@skip` rule:

- tokens (lexical rules used from ordinary rules) take their longest match
- keyword terminals like `"var"` can't be followed directly by a letter or digit
- inside lexical rules, `a - b` takes the longest match of `a` before excluding `b`

The same file is copied into the generated JavaScript validator, so the validator and the
Test panel always agree.

## Layout

```
src/grammar/     model, EBNF parser/printer, other notations, importers, diagram edits, refactoring
src/engine/      the matching engine (plain JS, shared with generated validators)
src/diagram/     railroad diagram layout, SVG and PNG, the rule map
src/generators/  JavaScript validator generator, Peggy / ANTLR / tree-sitter exporters
src/ui/          editors, tester, coverage, storage
src/examples/    built-in example grammars and their tests
public/guides/   the calculator guide and its finished files, served alongside the app
```

## From a grammar to a working language

A grammar only says what a valid program looks like. It doesn't say what a program means or how to
run it. If you've designed a language here and want to make it real, these are the usual steps.

1. **Get the grammar ready for a parser.** Split operators into precedence levels so `a + b * c`
   has one reading, remove the ambiguity the Test panel reports, and decide exactly what the tokens
   are (keywords, operators, numbers, strings, comments). Coverage shows which rules still lack a test.
2. **Build a parser that produces a syntax tree.** Either generate one (Peggy, ANTLR, tree-sitter or
   Lezer) or write it by hand. Most production languages use a hand-written recursive-descent parser,
   often with a Pratt parser for expressions, because it gives the best error messages. Railroad
   diagrams map closely onto that style: each rule becomes a function, each choice an `if`, each loop
   a `while`.
3. **Design the syntax tree (AST).** Decide the node types (`IfStatement`, `Call`, `Binary` and so
   on) and what each one keeps. The parser drops punctuation and keeps meaning.
4. **Define what programs mean.** This is the biggest step and the grammar can't help with it: how
   names are looked up and scoped, whether there are types and when they're checked, the order things
   are evaluated in, how functions, closures and errors work. Write it down, even informally.
5. **Choose how programs run.** A tree-walking interpreter is quickest to build. Compiling to another
   language (JavaScript, C) reuses its runtime. A bytecode virtual machine is faster, as in Python and
   Lua. Native code or WebAssembly, through LLVM or Cranelift, is fastest and the most work.
6. **Write a standard library.** Input and output, strings, lists and maps, maths, files. Much of a
   language's usefulness lives here.
7. **Make errors helpful.** Say where something went wrong (line and column) and what was expected,
   for parse errors, type errors and runtime errors alike.
8. **Build the tools people expect.** Syntax highlighting, a language server for completion and
   go-to-definition, a formatter, a REPL, documentation (the diagrams page from Generate is a start)
   and eventually a package manager.
9. **Test and keep iterating.** Turn the saved tests into a conformance suite, add tests that check
   what programs do as well as whether they parse, and write real programs to find out what's missing.

This tool helps most with steps 1 to 3. The ambiguity warnings and coverage help with step 1.
The language notes record operator precedence and syntax-tree names without adding anything to the
grammar notation, and the Syntax tree tab shows the result. The Peggy, ANTLR and tree-sitter exports
use those notes to give you a parser to start step 2 from.

For a worked example, the guide
[Building a calculator language](https://gahrae.github.io/syntax-diagram-workbench/guides/calculator/)
goes from an empty grammar to a program that reads `10 + 1 - 1 * 4 / 2` and prints 9, then adds
powers, functions, variables and statements. Its finished files are in
[`public/guides/calculator/files`](public/guides/calculator/files): a grammar to import, the Peggy
export, the generated parser and the evaluator, ready to run with Node.

The free book [Crafting Interpreters](https://craftinginterpreters.com/) works through steps 2 to 7
in detail.

## Additional resources

Background:

- [Syntax diagram](https://en.wikipedia.org/wiki/Syntax_diagram) on Wikipedia, where the arithmetic example comes from
- [Backus-Naur form](https://en.wikipedia.org/wiki/Backus%E2%80%93Naur_form),
  [Extended Backus-Naur form](https://en.wikipedia.org/wiki/Extended_Backus%E2%80%93Naur_form) and
  [Augmented Backus-Naur form](https://en.wikipedia.org/wiki/Augmented_Backus%E2%80%93Naur_form) on Wikipedia
- [Parsing expression grammar](https://en.wikipedia.org/wiki/Parsing_expression_grammar) on Wikipedia, where `&` and `!` lookahead come from,
  and Bryan Ford's [original PEG paper](https://bford.info/pub/lang/peg.pdf) (PDF)
- [Representing Code](https://craftinginterpreters.com/representing-code.html), a free chapter of
  *Crafting Interpreters* that introduces grammars gently

The notations, as specified:

- [W3C EBNF](https://www.w3.org/TR/xml/#sec-notation), the notation section of the XML specification
- [ISO/IEC 14977](https://www.cl.cam.ac.uk/~mgk25/iso-14977.pdf) (PDF), the ISO EBNF standard
- [RFC 5234](https://www.rfc-editor.org/rfc/rfc5234), the ABNF standard

The languages in the examples:

- [json.org](https://www.json.org/json-en.html), the JSON grammar drawn as syntax diagrams
- [ECMAScript Language Specification](https://tc39.es/ecma262/), the full definition of JavaScript
- [AST Explorer](https://astexplorer.net/), to see how real JavaScript parsers read a piece of code

Other tools that draw railroad diagrams:

- [Railroad Diagram Generator](https://www.bottlecaps.de/rr/ui) by Gunther Rademacher, which also uses
  W3C-style EBNF ([source](https://github.com/GuntherRademacher/rr))
- [railroad-diagrams](https://github.com/tabatkins/railroad-diagrams), a JavaScript and Python library
  for drawing diagrams from code
- [SQLite syntax diagrams](https://www.sqlite.org/syntaxdiagrams.html), a large real-world set

Parser generators and grammar playgrounds (for when you need a full parser rather than a validator):

- [Ohm editor](https://ohmjs.org/editor/), an online PEG grammar editor with test inputs
- [Peggy online](https://peggyjs.org/online), PEG grammars that generate JavaScript parsers
- [nearley](https://nearley.js.org/), an Earley parser for JavaScript that also handles ambiguous grammars
- [ANTLR](https://www.antlr.org/), a widely used parser generator with grammars for many languages
- [Lezer](https://lezer.codemirror.net/), the incremental parser system behind CodeMirror (the editor this app uses)
- [Acorn](https://github.com/acornjs/acorn), a small, complete JavaScript parser

## Licence

MIT. See [LICENSE](LICENSE).
