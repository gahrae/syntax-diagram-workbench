import { describe, test, expect } from 'vitest';
import { parseGrammar, printGrammar, printExpr, parseExpr } from '../src/grammar/ebnf';
import { Expr, lit, ref, seq, alt, opt, star, plus, Grammar } from '../src/grammar/model';
import * as edit from '../src/grammar/edit';
import { printNotation } from '../src/grammar/notations';
import { createValidator } from '../src/engine/runtime.js';

const e = (src: string): Expr => {
  const r = parseExpr(src);
  if (r.error) throw new Error(r.error);
  return r.expr!;
};
const g = (src: string): Grammar => {
  const r = parseGrammar(src);
  if (r.errors.length) throw new Error(r.errors.map((x) => x.message).join('; '));
  return r.grammar!;
};

describe('EBNF parser', () => {
  test('precedence: choice < sequence < exception < postfix', () => {
    expect(e('a b | c')).toEqual(alt(seq(ref('a'), ref('b')), ref('c')));
    expect(e('a - b c')).toEqual(seq({ k: 'except', e: ref('a'), not: ref('b') }, ref('c')));
    expect(e('a b*')).toEqual(seq(ref('a'), star(ref('b'))));
    expect(e('(a b)+?')).toEqual(opt(plus(seq(ref('a'), ref('b')))));
  });
  test('hyphenated names vs the exception operator', () => {
    expect(e('var-statement')).toEqual(ref('var-statement'));
    expect(e('a - b')).toEqual({ k: 'except', e: ref('a'), not: ref('b') });
  });
  test('terminals, hex characters, classes, empty', () => {
    expect(e('#x41')).toEqual(lit('A'));
    expect(e(`'"'`)).toEqual(lit('"'));
    expect(e('()')).toEqual({ k: 'empty' });
    expect(e('[^a-c\\n\\]]')).toEqual({ k: 'class', neg: true, ranges: [[10, 10], [93, 93], [97, 99]] });
    expect(e('[#x10000-#x10FFFF]')).toEqual({ k: 'class', neg: false, ranges: [[0x10000, 0x10ffff]] });
  });
  test('rules end where the next "name ::=" begins', () => {
    const gr = g('a ::= b c\n d\nb ::= "x"\nc ::= "y" d ::= "z"');
    expect(gr.rules.map((r) => r.name)).toEqual(['a', 'b', 'c', 'd']);
    expect(gr.rules[0].expr).toEqual(seq(ref('b'), ref('c'), ref('d')));
  });
  test('directives and comments', () => {
    const gr = g('/* top */\n\n@start s\n@skip ws\n@lexical t u\n\n/* about s */\ns ::= t\n// about t\nt ::= "x"\nu ::= "y"\nws ::= " "*');
    expect(gr.header).toBe('top');
    expect(gr.start).toBe('s');
    expect(gr.skip).toBe('ws');
    expect(gr.lexical).toEqual(['t', 'u']);
    expect(gr.rules[0].comment).toBe('about s');
    expect(gr.rules[1].comment).toBe('about t');
  });
  test('reports errors with positions', () => {
    const r = parseGrammar('a ::= "x\nb ::= c');
    expect(r.errors[0].message).toMatch(/Unterminated string/);
    const r2 = parseGrammar('a ::= (b\nc ::= d');
    expect(r2.errors[0].message).toMatch(/Expected "\)"/);
    expect(parseGrammar('@frobnicate x\na ::= b').errors[0].message).toMatch(/Unknown directive/);
    expect(parseGrammar('a b ::= c').errors[0].message).toMatch(/Expected "::="/);
  });
  test('lookahead and the new directives round-trip', () => {
    expect(e('!a b')).toEqual(seq({ k: 'look', e: ref('a'), neg: true }, ref('b')));
    expect(e('&(a | b)*')).toEqual({ k: 'look', neg: false, e: star(alt(ref('a'), ref('b'))) });
    expect(printExpr(e('(!a)? &"x"'))).toBe('(!a)? &"x"');
    const gr = g('@noskip nl\n@syntactic sub\ns ::= nl sub\nnl ::= "x"\nsub ::= "y"');
    expect(gr.noskip).toEqual(['nl']);
    expect(gr.syntactic).toEqual(['sub']);
    expect(parseGrammar(printGrammar(gr)).grammar).toEqual(gr);
  });
  test('printing round-trips awkward terminals and classes', () => {
    // a terminal with both quote kinds has to be split into pieces in W3C EBNF
    expect(printExpr(lit(`it's "q"`))).toBe(`"it's " #x22 "q" #x22`);
    const tricky = [lit('\u2028'), lit(' '), { k: 'class', neg: false, ranges: [[45, 45], [92, 94]] } as Expr, { k: 'class', neg: true, ranges: [[0, 31], [0x2028, 0x2029]] } as Expr, lit('#')];
    for (const x of tricky) expect(e(printExpr(x))).toEqual(x);
  });
});

describe('diagram edits', () => {
  const root = e('a b c');
  test('insert before/after in a sequence', () => {
    expect(printExpr(edit.insertNode(root, [1], ref('x'), 'after').expr)).toBe('a b x c');
    expect(printExpr(edit.insertNode(root, [0], ref('x'), 'before').expr)).toBe('x a b c');
    expect(printExpr(edit.insertNode(e('a'), [], ref('x'), 'after').expr)).toBe('a x');
  });
  test('add a choice', () => {
    const r = edit.addAlternative(root, [1], lit('y'));
    expect(printExpr(r.expr)).toBe('a (b | "y") c');
    expect(r.select).toEqual([1, 1]);
    expect(printExpr(edit.addAlternative(e('a | b'), [0], ref('z')).expr)).toBe('a | z | b');
  });
  test('wrap, change and unwrap repetition', () => {
    const w = edit.wrap(root, [1], 'opt').expr;
    expect(printExpr(w)).toBe('a b? c');
    expect(printExpr(edit.wrap(w, [1], 'star').expr)).toBe('a b* c');
    expect(printExpr(edit.wrap(w, [1], 'opt').expr)).toBe('a b c');
  });
  test('delete and move', () => {
    expect(printExpr(edit.deleteNode(root, [1]).expr)).toBe('a c');
    expect(printExpr(edit.deleteNode(e('a b?'), [1, 0]).expr)).toBe('a');
    expect(printExpr(edit.deleteNode(e('x - y'), [1]).expr)).toBe('x');
    expect(printExpr(edit.moveNode(root, [0], 1).expr)).toBe('b a c');
    expect(edit.canMove(root, [2], 1)).toBe(false);
  });
});

describe('notations', () => {
  const gr = g('@skip ws\nlist ::= "[" (item ("," item)*)? "]"\nitem ::= [0-9]+ | name - "nil"\nname ::= [a-z]+\nws ::= " "*');
  test('ISO EBNF', () => {
    const s = printNotation(gr, 'iso');
    expect(s).toContain(`list = '[', [ item, { ',', item } ], ']' ;`);
    expect(s).toContain(`item = ( '0' | '1' |`);
    expect(s).toContain(`name - 'nil'`);
  });
  test('BNF uses helper rules', () => {
    const s = printNotation(gr, 'bnf');
    expect(s).toMatch(/<list> ::= "\[" <list-opt> "\]"/);
    expect(s).toMatch(/<list-opt> ::= ""\n\s+\| <item> <list-repeat>/);
    expect(s).toMatch(/<list-repeat> ::= ""\n\s+\| "," <item> <list-repeat>/);
    expect(s).toMatch(/<item-repeat> ::= <item-char>\n\s+\| <item-char> <item-repeat>/);
  });
  test('ABNF', () => {
    const s = printNotation(gr, 'abnf');
    expect(s).toContain('list = "[" [ item *( "," item ) ] "]"');
    expect(s).toContain('item = 1*%x30-39 / name');
    expect(s).toContain('name = 1*%x61-7A');
    expect(s).toMatch(/; \(name must not match %s"nil"/);
  });
  test('EBNF is the editable text', () => {
    expect(printNotation(gr, 'ebnf')).toBe(printGrammar(gr));
  });
});

describe('engine', () => {
  const ok = (src: string, input: string, start?: string) => createValidator(g(src)).validate(input, start).ok;
  test('indirect left recursion', () => {
    const src = 'a ::= b "x" | "y"\nb ::= a';
    expect(ok(src, 'yxxx')).toBe(true);
    expect(ok(src, 'xy')).toBe(false);
  });
  test('ambiguous choice is not order-dependent (unlike a PEG)', () => {
    expect(ok('s ::= ("a" | "ab") "c"', 'abc')).toBe(true);
    expect(ok('s ::= "a"* "a"', 'aaa')).toBe(true);
  });
  test('characters outside the Basic Multilingual Plane', () => {
    expect(ok('s ::= [#x1F600-#x1F64F]+', '😀😃')).toBe(true);
    expect(ok('s ::= .', '😀')).toBe(true);
  });
  test('skip rule, tokens and keywords', () => {
    const src = '@skip ws\n@lexical id\ns ::= "let" id "=" id\nid ::= [a-z]+\nws ::= [ \\n]*';
    expect(ok(src, '  let  x =\n y ')).toBe(true);
    expect(ok(src, 'letx = y')).toBe(false);
    expect(ok(src, 'let x = y z')).toBe(false);
  });
  test('lookahead: &x and !x consume nothing', () => {
    const src = 's ::= word+\nword ::= [a-z]+ (" " | !.)\n';
    expect(ok(src, 'ab cd')).toBe(true);
    expect(ok('s ::= "a" &"b" "b"', 'ab')).toBe(true);
    expect(ok('s ::= "a" &"c" "b"', 'ab')).toBe(false);
    expect(ok('s ::= !"x" [a-z]', 'y')).toBe(true);
    expect(ok('s ::= !"x" [a-z]', 'x')).toBe(false);
  });
  test('@noskip sees the whitespace a skip rule would have removed', () => {
    const src = '@skip ws\n@lexical id\n@noskip nl\ns ::= (id (";" | nl | !.))*\nid ::= [a-z]+\nnl ::= " "* #xA\nws ::= [ #xA]*';
    expect(ok(src, 'a;b\nc')).toBe(true);
    expect(ok(src, 'a b')).toBe(false);
  });
  test('@syntactic switches back to skipping inside a lexical rule', () => {
    const src = '@skip ws\n@lexical str\n@syntactic sub\ns ::= str\nstr ::= "<" ([a-z ] | sub)* ">"\nsub ::= "{" [0-9] "+" [0-9] "}"\nws ::= " "*';
    expect(ok(src, '<a b{ 1 + 2 }c>')).toBe(true);
    expect(ok(src, '<a b{ 1 - 2 }c>')).toBe(false);
  });
  test('many alternatives from one syntactic rule are reported by its name', () => {
    const g2 = g('@skip ws\ns ::= "x" op "y"\nop ::= "+" | "-" | "*" | "/" | "%"\nws ::= " "*');
    expect(createValidator(g2).validate('x ? y').error!.message).toMatch(/expected op but found/);
  });
  test('reports an unknown start rule', () => {
    const r = createValidator(g('s ::= "x"')).validate('x', 'nope');
    expect(r.ok).toBe(false);
    expect(r.error!.message).toMatch(/Unknown start rule/);
  });
  test('gives up instead of hanging', () => {
    const r = createValidator(g('e ::= e e | "a"'), { maxSteps: 10000 }).validate('a'.repeat(200) + 'b');
    expect(r.ok).toBe(false);
    expect(r.error!.message).toMatch(/Gave up/);
  });
});
