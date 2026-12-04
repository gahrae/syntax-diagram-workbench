// Ready-made grammars on GitHub that are known to import. The Import dialog lists them, and the
// "Grammars to start from" section of README.md is generated from this list:
//   npm run catalog:readme   rewrites that section after a change here
//   npm run catalog:check    fetches and imports every entry (needs the network)
// Links point at the repositories' main branches, so they pick up fixes but can break if a file moves.

export type CatalogFormat = 'antlr' | 'peggy' | 'abnf';

export interface CatalogEntry {
  name: string;
  url: string;
  format: CatalogFormat;
  /** a few words shown under the picker and in the README */
  note?: string;
}

export interface CatalogGroup {
  section: 'Languages' | 'Data formats';
  title: string;
  entries: CatalogEntry[];
}

export const FORMAT_LABELS: Record<CatalogFormat, string> = { antlr: 'ANTLR 4', peggy: 'Peggy', abnf: 'ABNF' };

const v4 = (path: string) => 'https://github.com/antlr/grammars-v4/blob/master/' + path;
const peggy = (file: string) => 'https://github.com/peggyjs/peggy/blob/main/examples/' + file;

export const CATALOG: CatalogGroup[] = [
  {
    section: 'Languages',
    title: 'General purpose',
    entries: [
      { name: 'Ada 2012', url: v4('ada/ada2012/AdaParser.g4'), format: 'antlr' },
      { name: 'C', url: v4('c/CParser.g4'), format: 'antlr', note: 'C11' },
      { name: 'C#', url: v4('csharp/v8-spec/CSharpParser.g4'), format: 'antlr', note: 'C# 8, written from the language spec' },
      { name: 'C++', url: v4('cpp/CPP23Parser.g4'), format: 'antlr', note: 'C++23. The C++14 and C++20 grammars are in the same folder' },
      { name: 'COBOL 85', url: v4('cobol85/Cobol85.g4'), format: 'antlr', note: 'over 1,100 rules' },
      { name: 'Dart', url: v4('dart2/Dart2Parser.g4'), format: 'antlr' },
      { name: 'Elixir', url: v4('elixir/ElixirParser.g4'), format: 'antlr' },
      { name: 'Erlang', url: v4('erlang/Erlang.g4'), format: 'antlr' },
      { name: 'Fortran 90', url: v4('fortran/fortran90/Fortran90Parser.g4'), format: 'antlr' },
      { name: 'Go', url: v4('golang/GoParser.g4'), format: 'antlr' },
      { name: 'Haskell', url: v4('haskell/HaskellParser.g4'), format: 'antlr', note: 'the indentation (layout) rule comes from code in the original lexer, so end each declaration with a semicolon' },
      { name: 'Java', url: v4('java/java/JavaParser.g4'), format: 'antlr' },
      { name: 'JavaScript', url: v4('javascript/javascript/JavaScriptParser.g4'), format: 'antlr' },
      { name: 'JavaScript', url: peggy('javascript.pegjs'), format: 'peggy', note: 'ES5 in a single file' },
      { name: 'Kotlin', url: v4('kotlin/kotlin/KotlinParser.g4'), format: 'antlr', note: 'brings in the lexer and its Unicode classes' },
      { name: 'MATLAB', url: v4('matlab/matlab.g4'), format: 'antlr' },
      { name: 'Objective-C', url: v4('objc/ObjectiveCParser.g4'), format: 'antlr' },
      { name: 'Pascal', url: v4('pascal/pascal.g4'), format: 'antlr' },
      { name: 'PHP', url: v4('php/PhpParser.g4'), format: 'antlr' },
      { name: 'Python 3', url: v4('python/python3/Python3Parser.g4'), format: 'antlr', note: 'INDENT and DEDENT come from code in the original lexer, so they show as undefined' },
      { name: 'R', url: v4('r/R.g4'), format: 'antlr' },
      { name: 'Ruby', url: v4('ruby/RubyParser.g4'), format: 'antlr' },
      { name: 'Rust', url: v4('rust/RustParser.g4'), format: 'antlr' },
      { name: 'Solidity', url: v4('solidity/SolidityParser.g4'), format: 'antlr', note: 'Ethereum smart contracts' },
      { name: 'Swift 5', url: v4('swift/swift5/Swift5Parser.g4'), format: 'antlr' },
      { name: 'TypeScript', url: v4('javascript/typescript/TypeScriptParser.g4'), format: 'antlr' },
      { name: 'Zig', url: v4('zig/ZigParser.g4'), format: 'antlr' },
    ],
  },
  {
    section: 'Languages',
    title: 'BASIC',
    entries: [
      { name: 'Full BASIC', url: v4('basic/fullbasic/FullBASICParser.g4'), format: 'antlr', note: 'ANSI X3.113, about 700 rules' },
      { name: 'jvmBasic', url: v4('basic/jvmBasic/jvmBasic.g4'), format: 'antlr', note: 'a classic line-numbered BASIC' },
      { name: 'Minimal BASIC', url: v4('basic/minimalbasic/MinimalBasicParser.g4'), format: 'antlr', note: 'the ECMA-55 standard' },
      { name: 'Tiny BASIC', url: v4('tinybasic/tinybasic.g4'), format: 'antlr', note: '17 rules, small enough to see all at once' },
      { name: 'VBA 7.1', url: v4('vba/vba7_1/vbaParser.g4'), format: 'antlr' },
      { name: 'Visual Basic 6', url: v4('vb6/VisualBasic6Parser.g4'), format: 'antlr' },
    ],
  },
  {
    section: 'Languages',
    title: 'Small enough to read through',
    entries: [
      { name: 'Arithmetic', url: peggy('arithmetics.pegjs'), format: 'peggy', note: 'a tiny expression grammar' },
      { name: 'Clojure', url: v4('clojure/Clojure.g4'), format: 'antlr' },
      { name: 'Lisp', url: v4('lisp/lisp.g4'), format: 'antlr', note: '9 rules' },
      { name: 'Logo', url: v4('logo/logo/logo.g4'), format: 'antlr' },
      { name: 'Lua', url: v4('lua/LuaParser.g4'), format: 'antlr', note: 'a good first try with a real language' },
      { name: 'Prolog', url: v4('prolog/prolog.g4'), format: 'antlr' },
      { name: 'S-expressions', url: v4('sexpression/sexpression.g4'), format: 'antlr' },
      { name: 'Smalltalk', url: v4('smalltalk/Smalltalk.g4'), format: 'antlr' },
      { name: 'Tcl', url: v4('tcl/TclParser.g4'), format: 'antlr' },
    ],
  },
  {
    section: 'Languages',
    title: 'Queries, databases and build tools',
    entries: [
      { name: 'awk', url: v4('awk/awkParser.g4'), format: 'antlr' },
      { name: 'CMake', url: v4('cmake/CMake.g4'), format: 'antlr' },
      { name: 'Cypher', url: v4('cypher/CypherParser.g4'), format: 'antlr', note: 'the Neo4j graph query language' },
      { name: 'GraphQL', url: v4('graphql/GraphQL.g4'), format: 'antlr' },
      { name: 'Makefile', url: v4('makefile/makefile.g4'), format: 'antlr' },
      { name: 'MySQL', url: v4('sql/mysql/Positive-Technologies/MySqlParser.g4'), format: 'antlr', note: 'very large' },
      { name: 'PL/SQL', url: v4('sql/plsql/PlSqlParser.g4'), format: 'antlr', note: 'Oracle. The largest here, at over 3,700 rules' },
      { name: 'PostgreSQL', url: v4('sql/postgresql/PostgreSQLParser.g4'), format: 'antlr', note: 'very large' },
      { name: 'PromQL', url: v4('promql/PromQLParser.g4'), format: 'antlr', note: 'Prometheus queries' },
      { name: 'SPARQL', url: v4('sparql/SparqlParser.g4'), format: 'antlr', note: 'RDF queries' },
      { name: 'SQLite', url: v4('sql/sqlite/SQLiteParser.g4'), format: 'antlr' },
      { name: 'T-SQL', url: v4('sql/tsql/TSqlParser.g4'), format: 'antlr', note: 'Microsoft SQL Server. Very large' },
      { name: 'Terraform', url: v4('terraform/terraform.g4'), format: 'antlr' },
      { name: 'XPath 3.1', url: v4('xpath/xpath31/XPath31Parser.g4'), format: 'antlr' },
    ],
  },
  {
    section: 'Languages',
    title: 'Low-level and hardware',
    entries: [
      { name: 'LLVM IR', url: v4('llvm-ir/LLVMIR.g4'), format: 'antlr' },
      { name: 'Verilog', url: v4('verilog/verilog/VerilogParser.g4'), format: 'antlr' },
      { name: 'WebAssembly text', url: v4('wat/WatParser.g4'), format: 'antlr', note: 'the .wat format' },
    ],
  },
  {
    section: 'Data formats',
    title: 'Everyday files',
    entries: [
      { name: 'CSV', url: v4('csv/CSV.g4'), format: 'antlr' },
      { name: 'HTTP messages', url: v4('http/http.g4'), format: 'antlr' },
      { name: 'iCalendar', url: v4('icalendar/ICalendar.g4'), format: 'antlr', note: 'calendar invites (.ics)' },
      { name: 'ISO 8601 dates and times', url: v4('iso8601/iso8601.g4'), format: 'antlr' },
      { name: 'Java .properties', url: v4('properties/PropertiesParser.g4'), format: 'antlr' },
      { name: 'JSON', url: v4('json/JSON.g4'), format: 'antlr' },
      { name: 'JSON', url: peggy('json.pegjs'), format: 'peggy' },
      { name: 'JSON5', url: v4('json5/JSON5.g4'), format: 'antlr', note: 'JSON with comments and trailing commas' },
      { name: 'Semantic versions', url: peggy('semver.peggy'), format: 'peggy', note: 'version strings such as `1.2.3-beta+build`' },
      { name: 'TOML', url: 'https://github.com/toml-lang/toml/blob/main/toml.abnf', format: 'abnf', note: 'the official grammar from the TOML project' },
      { name: 'TOML', url: v4('toml/TomlParser.g4'), format: 'antlr' },
      { name: 'URLs', url: v4('url/url.g4'), format: 'antlr' },
      { name: 'XML', url: v4('xml/XMLParser.g4'), format: 'antlr' },
      { name: 'XML', url: peggy('xml.peggy'), format: 'peggy' },
    ],
  },
  {
    section: 'Data formats',
    title: 'Schemas and serialisation',
    entries: [
      { name: "Cap'n Proto", url: v4('capnproto/CapnProto.g4'), format: 'antlr' },
      { name: 'FlatBuffers', url: v4('flatbuffers/FlatBuffers.g4'), format: 'antlr' },
      { name: 'Protocol Buffers 3', url: v4('protobuf/protobuf3/Protobuf3.g4'), format: 'antlr' },
      { name: 'Thrift', url: v4('thrift/Thrift.g4'), format: 'antlr' },
    ],
  },
  {
    section: 'Data formats',
    title: 'Diagrams as text',
    entries: [
      { name: 'D2', url: v4('d2/D2.g4'), format: 'antlr' },
      { name: 'Graphviz DOT', url: v4('dot/DOT.g4'), format: 'antlr' },
      { name: 'Mermaid', url: v4('mermaid/mermaidParser.g4'), format: 'antlr' },
      { name: 'PlantUML', url: v4('plantUML/PlantUMLParser.g4'), format: 'antlr' },
    ],
  },
  {
    section: 'Data formats',
    title: 'Specialised',
    entries: [
      { name: 'BibTeX', url: v4('bibtex/BibTeXParser.g4'), format: 'antlr', note: 'bibliographies' },
      { name: 'GEDCOM', url: v4('gedcom/gedcom.g4'), format: 'antlr', note: 'family trees' },
      { name: 'PGN', url: v4('pgn/PGN.g4'), format: 'antlr', note: 'recorded chess games' },
      { name: 'SMILES', url: v4('smiles/smiles.g4'), format: 'antlr', note: 'chemical structures written as text' },
      { name: 'WKT', url: v4('wkt/wktParser.g4'), format: 'antlr', note: 'map geometry' },
    ],
  },
];

/** The catalogue as Markdown lists, for README.md */
export function catalogMarkdown(groups: CatalogGroup[] = CATALOG): string {
  let md = '';
  let section = '';
  for (const g of groups) {
    if (g.section !== section) {
      section = g.section;
      md += `### ${section}\n\n`;
    }
    md += `**${g.title}**\n\n`;
    for (const e of g.entries) md += `- [${e.name}](${e.url}) (${FORMAT_LABELS[e.format]})${e.note ? ': ' + e.note : ''}\n`;
    md += '\n';
  }
  return md;
}
