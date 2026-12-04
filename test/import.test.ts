import { describe, expect, test } from 'vitest';
import { detectFormat, importGrammar, ImportFormat } from '../src/grammar/import';
import { parseGrammar, printGrammar } from '../src/grammar/ebnf';
import { checkGrammar, Grammar } from '../src/grammar/model';
import { createValidator } from '../src/engine/runtime.js';

function load(format: ImportFormat, src: string) {
  const r = importGrammar(src, format);
  expect(r.errors).toEqual([]);
  const g = r.grammar!;
  // the result survives printing and re-reading unchanged
  const text = printGrammar(g);
  const again = parseGrammar(text);
  expect(again.errors).toEqual([]);
  expect(printGrammar(again.grammar!)).toBe(text);
  expect(checkGrammar(g).filter((p) => p.severity === 'error')).toEqual([]);
  const v = createValidator(g);
  return { g, notes: r.notes, text, ok: (input: string, start?: string) => v.validate(input, start).ok };
}

const ruleNames = (g: Grammar) => g.rules.map((r) => r.name);

describe('ABNF', () => {
  const src = `; An ISO 8601 date, after RFC 3339
date-time   = full-date "T" full-time
full-date   = date-fullyear "-" date-month "-" date-mday
date-fullyear = 4DIGIT
date-month  = 2DIGIT  ; 01-12
date-mday   = 2DIGIT
full-time   = time-hour ":" time-minute [":" time-second] time-offset
time-hour   = 2digit
time-minute = 2DIGIT
time-second = 2DIGIT ["." 1*DIGIT]
time-offset = "Z" / time-numoffset
time-numoffset = ("+" / "-") time-hour ":" time-minute
time-offset =/ %s"local" / %x3C.3D / %d33-35 / %b1000000
`;
  test('imports a date grammar with core rules, repetition and =/', () => {
    const { g, ok, notes } = load('abnf', src);
    expect(g.start).toBe('date-time');
    expect(ruleNames(g)).toContain('DIGIT');
    expect(ruleNames(g)).not.toContain('ALPHA');
    expect(g.rules[0].comment).toBe('An ISO 8601 date, after RFC 3339');
    expect(ok('2024-02-29T13:05:09.25Z')).toBe(true);
    expect(ok('2024-02-29t13:05z')).toBe(true); // quoted strings ignore case
    expect(ok('2024-02-29T13:05+01:00')).toBe(true);
    expect(ok('2024-02-29T13:05local')).toBe(true);
    expect(ok('2024-02-29T13:05LOCAL')).toBe(false); // %s is case-sensitive
    expect(ok('2024-02-29T13:05<=')).toBe(true);
    expect(ok('24-02-29T13:05Z')).toBe(false);
    expect(notes.some((n) => /ignore case/.test(n))).toBe(true);
  });
  test('bounded repetition and prose', () => {
    const { ok, notes } = load('abnf', 'code = 2*3ALPHA <anything else>\n');
    expect(ok('ab')).toBe(true);
    expect(ok('abc')).toBe(true);
    expect(ok('abcd')).toBe(false);
    expect(notes.some((n) => /Prose/.test(n))).toBe(true);
  });
  test('works when every rule is indented', () => {
    const { ok } = load('abnf', '   greeting = "hi" name\n   name = 1*ALPHA\n      / "you"\n');
    expect(ok('hiBob')).toBe(true);
  });
  test('reports a syntax error with its position', () => {
    const r = importGrammar('a = "x"\nb = ( "y"\n', 'abnf');
    expect(r.grammar).toBeNull();
    expect(r.errors[0]).toMatchObject({ line: 3, column: 1 });
    expect(importGrammar('a = "x"\na = "y"\n', 'abnf').errors[0].message).toMatch(/defined twice/);
  });
});

describe('ISO 14977 EBNF', () => {
  const src = `(* A tiny programming language *)
program = 'PROGRAM', white space, identifier, white space, 'BEGIN', white space,
          { assignment, ";", white space }, 'END.' ;
(* names start with a letter *)
identifier = alphabetic character, { alphabetic character | digit } ;
number = [ "-" ], digit, { digit } ;
assignment = identifier, ":=", ( number | identifier ) ;
alphabetic character = "A" | "B" | "C" | "D" | "E" | "X" | "Y" | "Z" ;
digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" ;
white space = ? space ?, { ? space ? | ? line feed ? } ;
pair = 2 * digit .
word = { alphabetic character }- ;
not zero = digit - "0" ;
odd = ? any odd digit ? ;
`;
  test('imports with spaces in names, repetition, specials and except', () => {
    const { g, ok, notes, text } = load('iso', src);
    expect(ruleNames(g)).toContain('alphabetic-character');
    expect(g.rules[1].comment).toBe('names start with a letter');
    expect(ok('PROGRAM DEX BEGIN A:=12; B:=A; END.')).toBe(true);
    expect(ok('PROGRAM DEX BEGIN A:=1 END.')).toBe(false);
    expect(ok('42', 'pair')).toBe(true);
    expect(ok('4', 'pair')).toBe(false);
    expect(ok('', 'word')).toBe(false);
    expect(ok('XYZ', 'word')).toBe(true);
    expect(ok('0', 'not-zero')).toBe(false);
    expect(ok('7', 'not-zero')).toBe(true);
    expect(text).toContain('#xA');
    expect(notes.some((n) => /Special sequences/.test(n))).toBe(true);
  });
  test('reports a missing semicolon', () => {
    const r = importGrammar("a = 'x'\nb = 'y';", 'iso');
    expect(r.grammar).toBeNull();
    expect(r.errors[0].line).toBe(2);
  });
});

describe('ANTLR 4', () => {
  const src = `/** JSON, after the grammars-v4 repository. */
grammar JSON;

options { language = Java; }
@header { package demo; }

json : value EOF ;

obj : '{' pair (',' pair)* '}' # AnObject
    | '{' '}'                  # EmptyObject
    ;

pair : key=STRING ':' value ;

arr : '[' vals+=value (',' vals+=value)* ']' | '[' ']' ;

value : STRING | NUMBER | obj | arr | 'true' | 'false' | 'null' ;

STRING : '"' (ESC | SAFECODEPOINT)* '"' ;
fragment ESC : '\\\\' (["\\\\/bfnrt] | UNICODE) ;
fragment UNICODE : 'u' HEX HEX HEX HEX ;
fragment HEX : [0-9a-fA-F] ;
fragment SAFECODEPOINT : ~ ["\\\\\\u0000-\\u001F] ;
NUMBER : '-'? INT ('.' [0-9]+)? EXP? ;
fragment INT : '0' | [1-9] [0-9]* ;
fragment EXP : [Ee] [+\\-]? [0-9]+ ;
WS : [ \\t\\n\\r]+ -> skip ;
LINE_COMMENT : '//' ~[\\r\\n]* -> channel(HIDDEN) ;
`;
  test('imports JSON with fragments, labels and skipped tokens', () => {
    const { g, ok, notes } = load('antlr', src);
    expect(g.start).toBe('json');
    expect(g.skip).toBe('skip');
    expect(g.lexical).toContain('STRING');
    expect(g.lexical).toContain('HEX');
    expect(g.lexical).not.toContain('obj');
    expect(ok('{ "a": [1, -2.5e3, true, null], "b": {} } // done')).toBe(true);
    expect(ok('{ "a": "\\u00e9\\n" }')).toBe(true);
    expect(ok('{ "a": 01 }')).toBe(false);
    expect(ok('{ "a" }')).toBe(false);
    expect(ok('[1] [2]')).toBe(false); // EOF
    expect(notes.some((n) => /longest match/.test(n))).toBe(true);
  });
  test('character ranges, negated sets, actions and predicates', () => {
    const { ok, notes } = load('antlr', "lexer grammar L;\nID : ('a'..'z' | '_')+ {setText(getText());} ;\nNOTQ : ~('\"' | '\\'') ;\nP : {isOk()}? 'p' ;");
    expect(ok('ab_c')).toBe(true);
    expect(ok('aB')).toBe(false);
    expect(ok('x', 'NOTQ')).toBe(true);
    expect(ok('"', 'NOTQ')).toBe(false);
    expect(notes.some((n) => /Actions/.test(n))).toBe(true);
    expect(notes.some((n) => /predicates/.test(n))).toBe(true);
  });
  test('whitespace handed to lexer code is skipped when no parser rule uses it', () => {
    const src = "grammar G;\nprog : (ID NL)+ ;\nID : [a-z]+ ;\nNL : '\\n' { this.onNewline(); } ;\nWS : [ \\t]+ { this.onSpace(); } ;\nfragment SP : ' ' ;\nGAP : SP+ { this.gap(); } ;\nPLAIN : '\\r' ;\nTYPED : '\\f' { this.x(); } -> type(NL) ;";
    const { g, ok, notes } = load('antlr', src);
    expect(ok('a b\nc\n')).toBe(false); // two IDs with no NL between them
    expect(ok('a\n  b\t\n')).toBe(true);
    expect(ok('ab\nc')).toBe(false); // NL is used by prog, so it is not skipped
    expect(g.rules.find((r) => r.name === g.skip)?.expr).toEqual({ k: 'star', e: { k: 'alt', items: [{ k: 'ref', name: 'WS' }, { k: 'ref', name: 'GAP' }] } });
    expect(notes.some((n) => /WS, GAP match only whitespace/.test(n))).toBe(true);
  });
  test('groups that start with options or a bare colon', () => {
    const { ok, notes } = load('antlr', "grammar G;\ns : 'if' (: 'else' 'x')? (options { greedy = false; } : 'y')* ;\noptionsList : 'o' ;");
    expect(ok('if')).toBe(true);
    expect(ok('ifelsexyy')).toBe(true);
    expect(ok('o', 'optionsList')).toBe(true);
    expect(notes.some((n) => /Options on a group/.test(n))).toBe(true);
  });
  test('~ on token names in a parser rule', () => {
    const { ok, notes } = load('antlr', "grammar G;\nhchar : ~(NL | GT) ;\nNL : '\\n' ;\nGT : '>' ;");
    expect(ok('a')).toBe(true);
    expect(ok('>')).toBe(false);
    expect(ok('\n')).toBe(false);
    expect(notes.some((n) => /any one token except/.test(n))).toBe(true);
  });
  test('reports a missing semicolon', () => {
    const r = importGrammar('grammar G;\na : b\nb : C ;', 'antlr');
    expect(r.grammar).toBeNull();
    expect(r.errors[0].line).toBe(3);
  });
});

describe('Peggy', () => {
  const src = `{{
  function total(head, tail) { return tail.reduce((a, [, op, , b]) => op === "+" ? a + b : a - b, head); }
}}

// Simple arithmetic
Expression "expression"
  = head:Term tail:(_ ("+" / "-") _ Term)* { return total(head, tail); }

Term
  = head:Factor tail:(_ ("*" / "/") _ Factor)* { return head; }

Factor
  = "(" _ @Expression _ ")"
  / Integer

Integer "integer"
  = _ $[0-9]+ { return parseInt(text(), 10); }

Keyword = "let"i ![a-z]i
List = items:Integer|1.., _ "," _| { return items; }
Pair = Integer|2|
Hex = [^g-z\\]]
_ "whitespace"
  = [ \\t\\n\\r]*
`;
  test('imports arithmetic with labels, plucks, actions and repetition', () => {
    const { g, ok, notes } = load('peggy', src);
    expect(g.start).toBe('Expression');
    expect(g.rules[0].comment).toBe('expression\nSimple arithmetic');
    expect(ok('2 * (3 + 4) - 5')).toBe(true);
    expect(ok('2 * (3 + 4')).toBe(false);
    expect(ok('LET', 'Keyword')).toBe(true);
    expect(ok('lets', 'Keyword')).toBe(false);
    expect(ok('1, 2 ,3', 'List')).toBe(true);
    expect(ok('1,', 'List')).toBe(false);
    expect(ok('12', 'Pair')).toBe(true); // Peggy's greedy [0-9]+ would reject this; here it splits as 1 and 2
    expect(ok('1 2', 'Pair')).toBe(true);
    expect(ok('a', 'Hex')).toBe(true);
    expect(ok(']', 'Hex')).toBe(false);
    expect(notes.some((n) => /ordered/.test(n))).toBe(true);
  });
  test('reports an unclosed group', () => {
    const r = importGrammar('start = ("a" / "b"\n', 'peggy');
    expect(r.grammar).toBeNull();
    expect(r.errors[0].message).toMatch(/Expected "\)"/);
  });
});

test('names that are not valid in EBNF are cleaned up', () => {
  const { g } = load('peggy', 'start = foo$bar\nfoo$bar = "x"\n');
  expect(ruleNames(g)).toEqual(['start', 'foo-bar']);
});

describe('detectFormat', () => {
  test('by extension', () => {
    expect(detectFormat('uri.abnf', '')).toBe('abnf');
    expect(detectFormat('pascal.iso.ebnf', '')).toBe('iso');
    expect(detectFormat('my.ebnf', '')).toBe('ebnf');
    expect(detectFormat('JSON.g4', '')).toBe('antlr');
    expect(detectFormat('calc.pegjs', '')).toBe('peggy');
    expect(detectFormat('calc.peggy', '')).toBe('peggy');
  });
  test('by content', () => {
    expect(detectFormat('x.txt', 'a ::= "b"')).toBe('ebnf');
    expect(detectFormat('x.txt', 'grammar X;\na : B ;')).toBe('antlr');
    expect(detectFormat('x.txt', 'rule = %x41 / "b"\n; comment')).toBe('abnf');
    expect(detectFormat('x.txt', "(* c *)\na = 'x', b ;\n")).toBe('iso');
    expect(detectFormat('x.txt', 'start = head:a tail:b* { return 1; }')).toBe('peggy');
  });
});
