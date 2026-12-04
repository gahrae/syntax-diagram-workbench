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
- import grammars written in ABNF, ISO EBNF, ANTLR 4 or Peggy, from a file, pasted text or a GitHub link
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

## Grammars to start from

These public grammars have all been checked and import successfully. Most come in with notes about what was approximated.
In the app, press **Import** and pick one from **Ready-made grammar**, or paste any GitHub file link into
**GitHub link** and press **Fetch**. Check what was fetched, then press **Import**.
An ANTLR parser grammar brings its lexer with it: the lexer is fetched from the same folder, so you only
need the parser's link. Many of the ANTLR grammars are large, and they show the conversion notes at the top.

<!-- catalog:start (generated from src/grammar/catalog.ts by npm run catalog:readme) -->
### Languages

**General purpose**

- [Ada 2012](https://github.com/antlr/grammars-v4/blob/master/ada/ada2012/AdaParser.g4) (ANTLR 4)
- [C](https://github.com/antlr/grammars-v4/blob/master/c/CParser.g4) (ANTLR 4): C11
- [C#](https://github.com/antlr/grammars-v4/blob/master/csharp/v8-spec/CSharpParser.g4) (ANTLR 4): C# 8, written from the language spec
- [C++](https://github.com/antlr/grammars-v4/blob/master/cpp/CPP23Parser.g4) (ANTLR 4): C++23. The C++14 and C++20 grammars are in the same folder
- [COBOL 85](https://github.com/antlr/grammars-v4/blob/master/cobol85/Cobol85.g4) (ANTLR 4): over 1,100 rules
- [Dart](https://github.com/antlr/grammars-v4/blob/master/dart2/Dart2Parser.g4) (ANTLR 4)
- [Elixir](https://github.com/antlr/grammars-v4/blob/master/elixir/ElixirParser.g4) (ANTLR 4)
- [Erlang](https://github.com/antlr/grammars-v4/blob/master/erlang/Erlang.g4) (ANTLR 4)
- [Fortran 90](https://github.com/antlr/grammars-v4/blob/master/fortran/fortran90/Fortran90Parser.g4) (ANTLR 4)
- [Go](https://github.com/antlr/grammars-v4/blob/master/golang/GoParser.g4) (ANTLR 4)
- [Haskell](https://github.com/antlr/grammars-v4/blob/master/haskell/HaskellParser.g4) (ANTLR 4): the indentation (layout) rule comes from code in the original lexer, so end each declaration with a semicolon
- [Java](https://github.com/antlr/grammars-v4/blob/master/java/java/JavaParser.g4) (ANTLR 4)
- [JavaScript](https://github.com/antlr/grammars-v4/blob/master/javascript/javascript/JavaScriptParser.g4) (ANTLR 4)
- [JavaScript](https://github.com/peggyjs/peggy/blob/main/examples/javascript.pegjs) (Peggy): ES5 in a single file
- [Kotlin](https://github.com/antlr/grammars-v4/blob/master/kotlin/kotlin/KotlinParser.g4) (ANTLR 4): brings in the lexer and its Unicode classes
- [MATLAB](https://github.com/antlr/grammars-v4/blob/master/matlab/matlab.g4) (ANTLR 4)
- [Objective-C](https://github.com/antlr/grammars-v4/blob/master/objc/ObjectiveCParser.g4) (ANTLR 4)
- [Pascal](https://github.com/antlr/grammars-v4/blob/master/pascal/pascal.g4) (ANTLR 4)
- [PHP](https://github.com/antlr/grammars-v4/blob/master/php/PhpParser.g4) (ANTLR 4)
- [Python 3](https://github.com/antlr/grammars-v4/blob/master/python/python3/Python3Parser.g4) (ANTLR 4): INDENT and DEDENT come from code in the original lexer, so they show as undefined
- [R](https://github.com/antlr/grammars-v4/blob/master/r/R.g4) (ANTLR 4)
- [Ruby](https://github.com/antlr/grammars-v4/blob/master/ruby/RubyParser.g4) (ANTLR 4)
- [Rust](https://github.com/antlr/grammars-v4/blob/master/rust/RustParser.g4) (ANTLR 4)
- [Solidity](https://github.com/antlr/grammars-v4/blob/master/solidity/SolidityParser.g4) (ANTLR 4): Ethereum smart contracts
- [Swift 5](https://github.com/antlr/grammars-v4/blob/master/swift/swift5/Swift5Parser.g4) (ANTLR 4)
- [TypeScript](https://github.com/antlr/grammars-v4/blob/master/javascript/typescript/TypeScriptParser.g4) (ANTLR 4)
- [Zig](https://github.com/antlr/grammars-v4/blob/master/zig/ZigParser.g4) (ANTLR 4)

**BASIC**

- [Full BASIC](https://github.com/antlr/grammars-v4/blob/master/basic/fullbasic/FullBASICParser.g4) (ANTLR 4): ANSI X3.113, about 700 rules
- [jvmBasic](https://github.com/antlr/grammars-v4/blob/master/basic/jvmBasic/jvmBasic.g4) (ANTLR 4): a classic line-numbered BASIC
- [Minimal BASIC](https://github.com/antlr/grammars-v4/blob/master/basic/minimalbasic/MinimalBasicParser.g4) (ANTLR 4): the ECMA-55 standard
- [Tiny BASIC](https://github.com/antlr/grammars-v4/blob/master/tinybasic/tinybasic.g4) (ANTLR 4): 17 rules, small enough to see all at once
- [VBA 7.1](https://github.com/antlr/grammars-v4/blob/master/vba/vba7_1/vbaParser.g4) (ANTLR 4)
- [Visual Basic 6](https://github.com/antlr/grammars-v4/blob/master/vb6/VisualBasic6Parser.g4) (ANTLR 4)

**Small enough to read through**

- [Arithmetic](https://github.com/peggyjs/peggy/blob/main/examples/arithmetics.pegjs) (Peggy): a tiny expression grammar
- [Clojure](https://github.com/antlr/grammars-v4/blob/master/clojure/Clojure.g4) (ANTLR 4)
- [Lisp](https://github.com/antlr/grammars-v4/blob/master/lisp/lisp.g4) (ANTLR 4): 9 rules
- [Logo](https://github.com/antlr/grammars-v4/blob/master/logo/logo/logo.g4) (ANTLR 4)
- [Lua](https://github.com/antlr/grammars-v4/blob/master/lua/LuaParser.g4) (ANTLR 4): a good first try with a real language
- [Prolog](https://github.com/antlr/grammars-v4/blob/master/prolog/prolog.g4) (ANTLR 4)
- [S-expressions](https://github.com/antlr/grammars-v4/blob/master/sexpression/sexpression.g4) (ANTLR 4)
- [Smalltalk](https://github.com/antlr/grammars-v4/blob/master/smalltalk/Smalltalk.g4) (ANTLR 4)
- [Tcl](https://github.com/antlr/grammars-v4/blob/master/tcl/TclParser.g4) (ANTLR 4)

**Queries, databases and build tools**

- [awk](https://github.com/antlr/grammars-v4/blob/master/awk/awkParser.g4) (ANTLR 4)
- [CMake](https://github.com/antlr/grammars-v4/blob/master/cmake/CMake.g4) (ANTLR 4)
- [Cypher](https://github.com/antlr/grammars-v4/blob/master/cypher/CypherParser.g4) (ANTLR 4): the Neo4j graph query language
- [GraphQL](https://github.com/antlr/grammars-v4/blob/master/graphql/GraphQL.g4) (ANTLR 4)
- [Makefile](https://github.com/antlr/grammars-v4/blob/master/makefile/makefile.g4) (ANTLR 4)
- [MySQL](https://github.com/antlr/grammars-v4/blob/master/sql/mysql/Positive-Technologies/MySqlParser.g4) (ANTLR 4): very large
- [PL/SQL](https://github.com/antlr/grammars-v4/blob/master/sql/plsql/PlSqlParser.g4) (ANTLR 4): Oracle. The largest here, at over 3,700 rules
- [PostgreSQL](https://github.com/antlr/grammars-v4/blob/master/sql/postgresql/PostgreSQLParser.g4) (ANTLR 4): very large
- [PromQL](https://github.com/antlr/grammars-v4/blob/master/promql/PromQLParser.g4) (ANTLR 4): Prometheus queries
- [SPARQL](https://github.com/antlr/grammars-v4/blob/master/sparql/SparqlParser.g4) (ANTLR 4): RDF queries
- [SQLite](https://github.com/antlr/grammars-v4/blob/master/sql/sqlite/SQLiteParser.g4) (ANTLR 4)
- [T-SQL](https://github.com/antlr/grammars-v4/blob/master/sql/tsql/TSqlParser.g4) (ANTLR 4): Microsoft SQL Server. Very large
- [Terraform](https://github.com/antlr/grammars-v4/blob/master/terraform/terraform.g4) (ANTLR 4)
- [XPath 3.1](https://github.com/antlr/grammars-v4/blob/master/xpath/xpath31/XPath31Parser.g4) (ANTLR 4)

**Low-level and hardware**

- [LLVM IR](https://github.com/antlr/grammars-v4/blob/master/llvm-ir/LLVMIR.g4) (ANTLR 4)
- [Verilog](https://github.com/antlr/grammars-v4/blob/master/verilog/verilog/VerilogParser.g4) (ANTLR 4)
- [WebAssembly text](https://github.com/antlr/grammars-v4/blob/master/wat/WatParser.g4) (ANTLR 4): the .wat format

### Data formats

**Everyday files**

- [CSV](https://github.com/antlr/grammars-v4/blob/master/csv/CSV.g4) (ANTLR 4)
- [HTTP messages](https://github.com/antlr/grammars-v4/blob/master/http/http.g4) (ANTLR 4)
- [iCalendar](https://github.com/antlr/grammars-v4/blob/master/icalendar/ICalendar.g4) (ANTLR 4): calendar invites (.ics)
- [ISO 8601 dates and times](https://github.com/antlr/grammars-v4/blob/master/iso8601/iso8601.g4) (ANTLR 4)
- [Java .properties](https://github.com/antlr/grammars-v4/blob/master/properties/PropertiesParser.g4) (ANTLR 4)
- [JSON](https://github.com/antlr/grammars-v4/blob/master/json/JSON.g4) (ANTLR 4)
- [JSON](https://github.com/peggyjs/peggy/blob/main/examples/json.pegjs) (Peggy)
- [JSON5](https://github.com/antlr/grammars-v4/blob/master/json5/JSON5.g4) (ANTLR 4): JSON with comments and trailing commas
- [Semantic versions](https://github.com/peggyjs/peggy/blob/main/examples/semver.peggy) (Peggy): version strings such as `1.2.3-beta+build`
- [TOML](https://github.com/toml-lang/toml/blob/main/toml.abnf) (ABNF): the official grammar from the TOML project
- [TOML](https://github.com/antlr/grammars-v4/blob/master/toml/TomlParser.g4) (ANTLR 4)
- [URLs](https://github.com/antlr/grammars-v4/blob/master/url/url.g4) (ANTLR 4)
- [XML](https://github.com/antlr/grammars-v4/blob/master/xml/XMLParser.g4) (ANTLR 4)
- [XML](https://github.com/peggyjs/peggy/blob/main/examples/xml.peggy) (Peggy)

**Schemas and serialisation**

- [Cap'n Proto](https://github.com/antlr/grammars-v4/blob/master/capnproto/CapnProto.g4) (ANTLR 4)
- [FlatBuffers](https://github.com/antlr/grammars-v4/blob/master/flatbuffers/FlatBuffers.g4) (ANTLR 4)
- [Protocol Buffers 3](https://github.com/antlr/grammars-v4/blob/master/protobuf/protobuf3/Protobuf3.g4) (ANTLR 4)
- [Thrift](https://github.com/antlr/grammars-v4/blob/master/thrift/Thrift.g4) (ANTLR 4)

**Diagrams as text**

- [D2](https://github.com/antlr/grammars-v4/blob/master/d2/D2.g4) (ANTLR 4)
- [Graphviz DOT](https://github.com/antlr/grammars-v4/blob/master/dot/DOT.g4) (ANTLR 4)
- [Mermaid](https://github.com/antlr/grammars-v4/blob/master/mermaid/mermaidParser.g4) (ANTLR 4)
- [PlantUML](https://github.com/antlr/grammars-v4/blob/master/plantUML/PlantUMLParser.g4) (ANTLR 4)

**Specialised**

- [BibTeX](https://github.com/antlr/grammars-v4/blob/master/bibtex/BibTeXParser.g4) (ANTLR 4): bibliographies
- [GEDCOM](https://github.com/antlr/grammars-v4/blob/master/gedcom/gedcom.g4) (ANTLR 4): family trees
- [PGN](https://github.com/antlr/grammars-v4/blob/master/pgn/PGN.g4) (ANTLR 4): recorded chess games
- [SMILES](https://github.com/antlr/grammars-v4/blob/master/smiles/smiles.g4) (ANTLR 4): chemical structures written as text
- [WKT](https://github.com/antlr/grammars-v4/blob/master/wkt/wktParser.g4) (ANTLR 4): map geometry

<!-- catalog:end -->

More ANTLR grammars, for hundreds of languages and formats, are in
[antlr/grammars-v4](https://github.com/antlr/grammars-v4). Open a language's folder and use the link to its
parser file.

Grammars printed in standards, such as the ABNF in RFCs or the EBNF in W3C specifications, can't be
fetched by link because they sit inside web pages. Copy the grammar text and paste it into the Import dialog.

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
