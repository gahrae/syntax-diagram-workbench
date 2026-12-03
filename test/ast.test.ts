import { describe, expect, test } from 'vitest';
import { parseExpr, parseGrammar, printExpr } from '../src/grammar/ebnf';
import { renameRefs } from '../src/grammar/model';
import { createValidator } from '../src/engine/runtime.js';
import { buildAst, AstValue } from '../src/grammar/ast';
import { renameInAnnotations, staleNotes, operatorRules } from '../src/grammar/annotations';
import { draftPrecedence, tidyNotes } from '../src/ui/notes';
import { EXAMPLES } from '../src/examples';
import { javascriptNotes } from '../src/examples/javascript-notes';

const ex = (id: string) => parseGrammar(EXAMPLES.find((e) => e.id === id)!.source).grammar!;

function ast(id: string, text: string, notes = EXAMPLES.find((e) => e.id === id)!.notes): AstValue {
  const g = ex(id);
  const r = createValidator(g).validate(text, undefined, { trace: true });
  if (!r.ok) throw new Error(r.error!.message);
  return buildAst(r.tree!, g, notes, text);
}

/** The expression of a one-statement JavaScript program. */
const jsExpr = (text: string) => ((ast('javascript', text) as any).body[0] as any).expression;

describe('syntax tree', () => {
  test('precedence and grouping', () => {
    expect(jsExpr('a + b * c;')).toEqual({
      type: 'BinaryExpression',
      left: 'a',
      operator: '+',
      right: { type: 'BinaryExpression', left: 'b', operator: '*', right: 'c' },
    });
    expect(jsExpr('a - b - c').left).toMatchObject({ type: 'BinaryExpression', left: 'a', right: 'b' });
    expect(jsExpr('a = b = c').right).toMatchObject({ type: 'AssignmentExpression', left: 'b', right: 'c' });
    expect(jsExpr('x ? y : z')).toEqual({ type: 'ConditionalExpression', test: 'x', consequent: 'y', alternate: 'z' });
    expect(jsExpr('!x++')).toEqual({ type: 'UnaryExpression', operator: '!', argument: { type: 'UpdateExpression', argument: 'x', operator: '++' } });
  });

  test('++ is one operator, and an arrow function body runs as far as it can', () => {
    expect(jsExpr('++count')).toEqual({ type: 'UnaryExpression', operator: '++', argument: 'count' });
    expect(jsExpr('x => x * 2')).toMatchObject({ type: 'ArrowFunction', params: 'x', body: { type: 'BinaryExpression', operator: '*' } });
    expect(jsExpr('a - -b')).toMatchObject({ type: 'BinaryExpression', operator: '-', right: { type: 'UnaryExpression', operator: '-' } });
    const g = ex('javascript');
    const v = createValidator(g);
    for (const text of ['++count', 'x => x * 2', 'a = x => x + 1', 'var f = x => x\n(a)', 'x => {}\n++a']) {
      expect(v.validate(text, undefined, { ambiguity: true }).ambiguity, text).toBeNull();
    }
    // the same rules as JavaScript: a { } body can't be followed by more on the same line
    expect(v.validate('x => {}(a)').ok).toBe(false);
    expect(v.validate('a--b').ok).toBe(false);
  });

  test('calls and member access bind tightest', () => {
    expect(jsExpr('f(a).b')).toEqual({ type: 'MemberExpression', object: { type: 'CallExpression', callee: 'f', arguments: ['a'] }, property: 'b' });
    expect(jsExpr('a.b + c')).toMatchObject({ type: 'BinaryExpression', left: { type: 'MemberExpression' } });
  });

  test('statement notes', () => {
    const p = ast('javascript', 'if (a) b(); else c();') as any;
    expect(p.body[0].type).toBe('IfStatement');
    expect(p.body[0].test).toBe('a');
    expect(p.body[0].alternate.type).toBe('ExpressionStatement');
    const q = ast('javascript', 'if (a) b();') as any;
    expect(q.body[0].alternate).toBeNull();
  });

  test('default rules without notes', () => {
    // JSON: lists and single values pass through
    expect(ast('json', '{"a": [1, true]}')).toEqual([{ type: 'member', children: ['"a"', ['1', 'true']] }]);
    expect(ast('json', '"x"')).toBe('"x"');
    // Wikipedia arithmetic: no precedence table, so the grammar's own nesting is kept
    expect(ast('wikipedia', '(x+42)*y')).toMatchObject({ type: 'term' });
  });

  test('a precedence table without tree notes uses default node names', () => {
    const g = parseGrammar('e ::= e "+" e | e "*" e | "-" e | [a-z]').grammar!;
    const notes = { precedence: [draftPrecedence(g, 'e')] };
    expect(notes.precedence[0].levels.map((l) => l.operators.join())).toEqual(['-', '+', '*']);
    // put * above +
    notes.precedence[0].levels = [notes.precedence[0].levels[0], notes.precedence[0].levels[2], notes.precedence[0].levels[1]];
    const r = createValidator(g).validate('-a+b*c', undefined, { trace: true });
    expect(buildAst(r.tree!, g, notes, '-a+b*c')).toEqual({
      type: 'Binary',
      operator: '+',
      left: { type: 'Unary', operator: '-', operand: 'a' },
      right: { type: 'Binary', operator: '*', left: 'b', right: 'c' },
    });
  });
});

describe('language notes', () => {
  test('the JavaScript notes match its grammar', () => {
    const g = ex('javascript');
    expect(staleNotes(g, javascriptNotes)).toEqual([]);
    expect(operatorRules(g)).toEqual(['expression']);
  });

  test('stale notes are reported', () => {
    const g = parseGrammar('a ::= "x" b\nb ::= "y"').grammar!;
    const notes = { tree: { a: { alts: { '"z" b': { node: 'A' } } } }, precedence: [{ rule: 'gone', levels: [] }] };
    expect(staleNotes(g, notes).map((n) => n.kind)).toEqual(['precedence', 'tree']);
  });

  test('notes follow a renamed rule', () => {
    const rekey = (k: string) => printExpr(renameRefs(parseExpr(k).expr!, 'b', 'bee'));
    const notes = { tree: { b: { alts: { '"y"': { node: 'B' } } }, a: { alts: { '"x" b': { node: 'A', fields: { 1: 'kid' } } } } } };
    expect(renameInAnnotations(notes, 'b', 'bee', rekey)!.tree).toEqual({
      bee: { alts: { '"y"': { node: 'B' } } },
      a: { alts: { '"x" bee': { node: 'A', fields: { 1: 'kid' } } } },
    });
  });

  test('empty notes are tidied away', () => {
    expect(tidyNotes({ tree: { a: { alts: { x: { node: ' ', fields: { 0: '' } } } } }, precedence: [] })).toBeUndefined();
  });
});
