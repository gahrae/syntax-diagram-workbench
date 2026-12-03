import { describe, expect, test } from 'vitest';
import peggy from 'peggy';
import { parseGrammar } from '../src/grammar/ebnf';
import { Grammar } from '../src/grammar/model';
import { buildAst } from '../src/grammar/ast';
import { createValidator } from '../src/engine/runtime.js';
import { EXAMPLES, Example } from '../src/examples';
import { javascriptNotes } from '../src/examples/javascript-notes';
import { EXPORTERS, exportAntlr, exportPeggy, exportTreeSitter } from '../src/generators/exporters';

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!;
const grammarOf = (ex: Example): Grammar => parseGrammar(ex.source).grammar!;
const notesOf = (ex: Example) => (ex.id === 'javascript' ? javascriptNotes : undefined);

const parsers = new Map<string, peggy.Parser>();
function peggyParser(id: string): peggy.Parser {
  if (!parsers.has(id)) {
    const ex = example(id);
    parsers.set(id, peggy.generate(exportPeggy(grammarOf(ex), ex.name, notesOf(ex)).text));
  }
  return parsers.get(id)!;
}
const parses = (p: peggy.Parser, input: string) => {
  try {
    p.parse(input);
    return true;
  } catch {
    return false;
  }
};

describe('EXPORTERS', () => {
  test('lists the three exporters, each giving a file name and text', () => {
    expect(EXPORTERS.map((e) => e.id)).toEqual(['peggy', 'antlr', 'tree-sitter']);
    const ex = example('json');
    for (const e of EXPORTERS) {
      const r = e.run(grammarOf(ex), ex.name);
      expect(r.text.length).toBeGreaterThan(100);
      expect(r.fileName).toMatch(/\.(peggy|g4|js)$/);
      expect(e.blurb.length).toBeGreaterThan(20);
    }
  });
});

describe('Peggy export', () => {
  for (const id of ['json', 'wikipedia']) {
    test(`${id}: every saved test behaves as expected`, () => {
      const p = peggyParser(id);
      for (const t of example(id).tests) expect(parses(p, t.input), t.name).toBe(t.expect === 'pass');
    });
  }

  test('javascript: pass tests parse and fail tests fail', () => {
    const p = peggyParser('javascript');
    const tests = example('javascript').tests;
    const pass = tests.filter((t) => t.expect === 'pass');
    const passed = pass.filter((t) => parses(p, t.input));
    console.log(`Peggy export parses ${passed.length} of ${pass.length} JavaScript pass tests`);
    expect(passed.map((t) => t.name)).toEqual(pass.map((t) => t.name));
    for (const t of tests.filter((t) => t.expect === 'fail')) expect(parses(p, t.input), t.name).toBe(false);
  });

  test('builds syntax trees with precedence and associativity from the notes', () => {
    const p = peggyParser('javascript');
    const expr = (src: string) => (p.parse(src) as { body: { expression: unknown }[] }).body[0].expression;
    expect(expr('a + b * c;')).toEqual({
      type: 'BinaryExpression',
      left: 'a',
      operator: '+',
      right: { type: 'BinaryExpression', left: 'b', operator: '*', right: 'c' },
    });
    expect(expr('a = b = c')).toEqual({
      type: 'AssignmentExpression',
      left: 'a',
      operator: '=',
      right: { type: 'AssignmentExpression', left: 'b', operator: '=', right: 'c' },
    });
    expect(expr('x ? y : z')).toEqual({ type: 'ConditionalExpression', test: 'x', consequent: 'y', alternate: 'z' });
    expect(expr('f(a).b')).toEqual({
      type: 'MemberExpression',
      object: { type: 'CallExpression', callee: 'f', arguments: ['a'] },
      property: 'b',
    });
    expect(expr('a - b - c')).toMatchObject({ left: { type: 'BinaryExpression', left: 'a', right: 'b' }, right: 'c' });
    expect(expr('-a ** 2')).toMatchObject({ operator: '**', left: { type: 'UnaryExpression', operator: '-', argument: 'a' } });
    expect(expr('!x++')).toEqual({ type: 'UnaryExpression', operator: '!', argument: { type: 'UpdateExpression', argument: 'x', operator: '++' } });
  });

  test('builds the default tree shapes for a grammar without notes', () => {
    expect(peggyParser('json').parse('{"a": [1, true]}')).toEqual([{ type: 'member', children: ['"a"', ['1', 'true']] }]);
    expect(peggyParser('wikipedia').parse('(x+42)*y')).toEqual({
      type: 'term',
      children: [{ type: 'expression', children: ['x', ['4', '2']] }, 'y'],
    });
  });

  test('gives the same trees as the Test panel', () => {
    const inputs: Record<string, string[]> = {
      json: example('json').tests.filter((t) => t.expect === 'pass').map((t) => t.input),
      wikipedia: ['1+x', '(x+42)*y+(z*7)'],
      javascript: ['a + b * c;', 'a = b = c', 'x ? y : z', 'f(a).b', 'a.b + c.d(e)', 'new Foo(1).bar', 'if (a) b(); else c();', 'typeof a === "b"', '++count', 'x => x * 2', 'a = x => y => x + y', 'a - -b'],
    };
    for (const [id, list] of Object.entries(inputs)) {
      const ex = example(id);
      const g = grammarOf(ex);
      const v = createValidator(g);
      for (const input of list) {
        const r = v.validate(input, undefined, { trace: true });
        expect(peggyParser(id).parse(input), `${id}: ${input}`).toEqual(buildAst(r.tree!, g, notesOf(ex), input));
      }
    }
  });

  test('handles "a - b", lookahead, keywords and left recursion without a table', () => {
    const g = parseGrammar(`@start list
@skip ws
@lexical name
list ::= list "," item | item
item ::= "let" name | name
name ::= [a-z]+ - ("let" | "in")
ws ::= " "*`).grammar!;
    const p = peggy.generate(exportPeggy(g, 'Test').text);
    expect(p.parse('a, let b, c')).toEqual({ type: 'list', children: [{ type: 'list', children: ['a', 'b'] }, 'c'] });
    expect(parses(p, 'letter')).toBe(true); // "let" must be a whole word, and "letter" is a name
    expect(parses(p, 'in')).toBe(false);
    expect(parses(p, 'let in')).toBe(false);
  });

  test('says which file it makes and what it approximated', () => {
    const ex = example('javascript');
    const r = exportPeggy(grammarOf(ex), ex.name, javascriptNotes);
    expect(r.fileName).toBe('javascript.peggy');
    expect(r.notes.join('\n')).toMatch(/longest first/);
  });
});

describe('ANTLR export', () => {
  const js = exportAntlr(grammarOf(example('javascript')), 'JavaScript', javascriptNotes);

  test('writes a combined grammar with a start rule that reaches the end of input', () => {
    expect(js.fileName).toBe('JavaScript.g4');
    expect(js.text).toMatch(/^grammar JavaScript;$/m);
    expect(js.text).toMatch(/^parse\n {4}: program EOF\n {4};/m);
  });

  test('writes operator precedence as ordered alternatives, tightest first', () => {
    const rule = js.text.slice(js.text.indexOf('\nexpression\n'), js.text.indexOf(';', js.text.indexOf('\nexpression\n')));
    const at = (s: string) => rule.indexOf(s);
    expect(at("<assoc=right> left=expression operator='**' right=expression")).toBeGreaterThan(0);
    expect(at("operator=('*' | '/' | '%')")).toBeGreaterThan(at("'**'"));
    expect(at("operator=('+' | '-') right")).toBeGreaterThan(at("('*' | '/' | '%')"));
    expect(at("<assoc=right> test=expression '?' consequent=expression ':' alternate=expression")).toBeGreaterThan(at("'||'"));
    expect(at('object=expression property_=refinement // MemberExpression')).toBeGreaterThan(0);
    expect(at('primaryExpression')).toBeGreaterThan(at("'??='"));
  });

  test('makes tokens, fragments and a skipped whitespace rule', () => {
    expect(js.text).toMatch(/^NAME\n {4}: IDENTIFIER_NAME \/\* - reserved-word \*\/\n/m);
    expect(js.text).toMatch(/^fragment IDENTIFIER_START$/m);
    expect(js.text).toMatch(/^WHITESPACE\n {4}: \(SPACE_CHAR \| LINE_END \| COMMENT\)\+ -> skip\n/m);
    // identifier-name matches the same text as name, so where the parser uses it, it is name or a keyword
    expect(js.text).toMatch(/^identifierName\n {4}: NAME\n {4}\| 'break'/m);
    expect(js.notes.join('\n')).toMatch(/@noskip/);
  });

  test('keeps the JSON and Wikipedia grammars faithful', () => {
    const json = exportAntlr(grammarOf(example('json')), 'JSON');
    expect(json.text).toMatch(/^STRING\n/m);
    expect(json.text).toMatch(/^WS\n {4}: \[\\t\\n\\r ]\+ -> skip\n/m);
    expect(json.text).toContain('fragment CHARACTER\n    : ~[\\u0000-\\u001F"\\\\]\n');
    const wiki = exportAntlr(grammarOf(example('wikipedia')), 'Arithmetic (Wikipedia)');
    expect(wiki.fileName).toBe('ArithmeticWikipedia.g4');
    expect(wiki.text).not.toMatch(/-> skip/);
    expect(wiki.text).toMatch(/^expression\n {4}: term\n {4}\| term '\+' expression\n {4};/m);
  });

  test('brackets and quotes balance on every line', () => {
    for (const ex of EXAMPLES) {
      for (const line of exportAntlr(grammarOf(ex), ex.name, notesOf(ex)).text.split('\n')) {
        const code = line
          .replace(/'(\\.|[^'\\])*'/g, '')
          .replace(/\/\/.*$/, '')
          .replace(/\/\*.*?\*\//g, '')
          .replace(/\[(\\.|[^\]\\])*\]/g, '');
        expect(code.split('(').length, line).toBe(code.split(')').length);
        expect(code, line).not.toMatch(/['[\]]/);
      }
    }
  });
});

// A stand-in for tree-sitter's grammar DSL that records what grammar.js builds.
type Node = { type: string; args?: Node[]; name?: string; value?: unknown; prec?: unknown; assoc?: string };
function evalTreeSitter(text: string) {
  const mk =
    (type: string) =>
    (...args: unknown[]): Node => ({ type, args: args.map(wrap) });
  const wrap = (x: unknown): Node => (typeof x === 'string' ? { type: 'STRING', value: x } : x instanceof RegExp ? { type: 'PATTERN', value: x.source } : (x as Node));
  const prec = Object.assign((n: number, r: unknown): Node => ({ type: 'PREC', prec: n, args: [wrap(r)] }), {
    left: (n: number, r: unknown): Node => ({ type: 'PREC', assoc: 'left', prec: n, args: [wrap(r)] }),
    right: (n: number, r: unknown): Node => ({ type: 'PREC', assoc: 'right', prec: n, args: [wrap(r)] }),
    dynamic: (n: number, r: unknown): Node => ({ type: 'PREC', prec: n, args: [wrap(r)] }),
  });
  const token = Object.assign(mk('TOKEN'), { immediate: mk('IMMEDIATE_TOKEN') });
  const $ = new Proxy({}, { get: (_t, name: string): Node => ({ type: 'SYMBOL', name }) }) as Record<string, Node>;
  let def: { name: string; rules: Record<string, ($: unknown) => Node>; extras?: ($: unknown) => Node[]; word?: ($: unknown) => Node } | undefined;
  const module = { exports: undefined as unknown };
  new Function('module', 'grammar', 'seq', 'choice', 'optional', 'repeat', 'repeat1', 'token', 'prec', 'field', 'alias', 'blank', text)(
    module,
    (d: typeof def) => (def = d),
    mk('SEQ'),
    mk('CHOICE'),
    mk('OPTIONAL'),
    mk('REPEAT'),
    mk('REPEAT1'),
    token,
    prec,
    (name: string, r: unknown): Node => ({ type: 'FIELD', name, args: [wrap(r)] }),
    (r: unknown, to: Node): Node => ({ type: 'ALIAS', name: to.name, args: [wrap(r)] }),
    (): Node => ({ type: 'BLANK' }),
  );
  const rules = Object.fromEntries(Object.entries(def!.rules).map(([k, f]) => [k, wrap(f($))]));
  return { name: def!.name, rules, extras: def!.extras?.($) ?? [], word: def!.word?.($) };
}

function walkNodes(n: Node, fn: (n: Node) => void) {
  fn(n);
  for (const a of n.args ?? []) walkNodes(a, fn);
}

describe('tree-sitter export', () => {
  for (const ex of EXAMPLES) {
    test(`${ex.id}: grammar.js evaluates, and every rule it refers to exists`, () => {
      const r = exportTreeSitter(grammarOf(ex), ex.name, notesOf(ex));
      expect(r.fileName).toBe('grammar.js');
      const ts = evalTreeSitter(r.text);
      const names = Object.keys(ts.rules);
      expect(names[0]).toBe(grammarOf(ex).start ?? grammarOf(ex).rules[0].name);
      for (const n of [...Object.values(ts.rules), ...ts.extras, ...(ts.word ? [ts.word] : [])]) {
        walkNodes(n, (x) => {
          if (x.type === 'SYMBOL') expect(names, `$.${x.name}`).toContain(x.name);
          if (x.type === 'TOKEN' || x.type === 'IMMEDIATE_TOKEN') walkNodes(x, (y) => expect(y.type, 'no rules inside a token').not.toBe('SYMBOL'));
        });
      }
      // tree-sitter rejects rules (other than the start rule) that can match nothing
      const empty = new Set<string>();
      const canBeEmpty = (n: Node): boolean => {
        switch (n.type) {
          case 'STRING':
            return n.value === '';
          case 'PATTERN':
            return false;
          case 'SYMBOL':
            return empty.has(n.name!);
          case 'SEQ':
            return n.args!.every(canBeEmpty);
          case 'CHOICE':
            return n.args!.some(canBeEmpty);
          case 'OPTIONAL':
          case 'REPEAT':
          case 'BLANK':
            return true;
          default:
            if (!n.args) throw new Error(`unexpected node ${JSON.stringify(n)}`);
            return n.args.every(canBeEmpty);
        }
      };
      for (let changed = true; changed; ) {
        changed = false;
        for (const [k, v] of Object.entries(ts.rules)) {
          if (!empty.has(k) && canBeEmpty(v)) {
            empty.add(k);
            changed = true;
          }
        }
      }
      expect([...empty].filter((n) => n !== names[0])).toEqual([]);
    });
  }

  test('javascript: precedence levels, fields, node names, extras and word', () => {
    const r = exportTreeSitter(grammarOf(example('javascript')), 'JavaScript', javascriptNotes);
    const ts = evalTreeSitter(r.text);
    expect(ts.name).toBe('java_script');
    expect(ts.word).toEqual({ type: 'SYMBOL', name: 'name' });
    expect(ts.extras.map((e) => e.name)).toEqual(['space_char', 'line_end', 'comment']);
    const precs: { prec: unknown; assoc?: string; ops: string[]; alias?: string }[] = [];
    walkNodes(ts.rules.expression, (n) => {
      if (n.type !== 'PREC') return;
      const ops: string[] = [];
      let alias: string | undefined;
      walkNodes(n, (x) => {
        if (x.type === 'FIELD' && x.name === 'operator') walkNodes(x, (y) => y.type === 'STRING' && ops.push(y.value as string));
        if (x.type === 'ALIAS') alias = x.name;
      });
      precs.push({ prec: n.prec, assoc: n.assoc, ops, alias });
    });
    const find = (op: string) => precs.find((p) => p.ops.includes(op) && p.alias !== 'unary_expression')!;
    expect(find('**')).toMatchObject({ assoc: 'right', alias: 'binary_expression' });
    expect(find('*').prec).toBeLessThan(find('**').prec as number);
    expect(find('+').prec).toBeLessThan(find('*').prec as number);
    expect(find('=')).toMatchObject({ assoc: 'right', alias: 'assignment_expression' });
    expect(find('=').prec).toBeLessThan(find('||').prec as number);
    expect(r.text).toContain("field('test', $.comma_expression)");
    expect(r.text).toMatch(/identifier_name: \$ => choice\(\$\.name, 'break'/);
    expect(r.notes.join('\n')).toMatch(/@noskip/);
  });

  test('wikipedia: nothing is skipped', () => {
    const ts = evalTreeSitter(exportTreeSitter(grammarOf(example('wikipedia')), 'Arithmetic').text);
    expect(ts.extras).toEqual([]);
  });
});
