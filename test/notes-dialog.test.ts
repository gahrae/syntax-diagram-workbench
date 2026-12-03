// The Notes dialog describes what each alternative gives in the syntax tree
// with no note. Check those descriptions against what buildAst really does.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGrammar } from '../src/grammar/ebnf';
import { alternatives } from '../src/grammar/annotations';
import { buildAst } from '../src/grammar/ast';
import { createValidator } from '../src/engine/runtime.js';
import { parseImported } from '../src/ui/store';
import { defaultTreeShape, nodeNames } from '../src/ui/notes';
import { EXAMPLES } from '../src/examples';

const calc = parseImported('c.json', readFileSync(join(__dirname, '../public/guides/calculator/files/calculator.grammar.json'), 'utf8'));
const g = parseGrammar(calc.source).grammar!;
const tree = (text: string, notes = calc.notes) => {
  const r = createValidator(g).validate(text, undefined, { trace: true });
  if (!r.ok) throw new Error(r.error!.message);
  return buildAst(r.tree!, g, notes, text);
};
const shapes = (rule: string, notes = calc.notes) =>
  alternatives(g.rules.find((r) => r.name === rule)!).map((alt) => {
    const s = defaultTreeShape(g, rule, alt, notes);
    return [s.node ?? '', s.html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"')];
  });

describe('Notes dialog defaults', () => {
  test('describes each alternative of the calculator', () => {
    expect(shapes('expression')).toEqual([
      ['Binary', 'Binary { operator, left, right }, grouped by the precedence table'],
      ['Binary', 'Binary { operator, left, right }, grouped by the precedence table'],
      ['Binary', 'Binary { operator, left, right }, grouped by the precedence table'],
      ['Unary', 'Unary { operator, operand }, grouped by the precedence table'],
      ['', 'the value of expression, passed through'],
      ['expression', 'expression { children }'],
      ['', 'the value of number, passed through'],
      ['', 'the value of name, passed through'],
    ]);
    expect(shapes('program')).toEqual([['program', 'program { items }, or just the item when there is only one']]);
    expect(shapes('add-operator')).toEqual([['', 'its text'], ['', 'its text']]);
  });

  test('operators without a precedence table fall back to the rule name', () => {
    expect(shapes('expression', { tree: calc.notes!.tree })[0]).toEqual(['expression', 'expression { children }']);
  });

  test('the descriptions match the trees built with no notes', () => {
    const noTree = { precedence: calc.notes!.precedence };
    expect(tree('sqrt(16)', noTree)).toEqual({ type: 'expression', children: ['sqrt', '16'] });
    expect(tree('1 + 2', noTree)).toEqual({ type: 'Binary', operator: '+', left: '1', right: '2' });
    expect(tree('-x', noTree)).toEqual({ type: 'Unary', operator: '-', operand: 'x' });
    expect(tree('(7)', noTree)).toBe('7');
    expect(tree('a = 1; b', noTree)).toMatchObject({ type: 'program', items: [{ type: 'statement' }, 'b'] });
  });

  test('a note with only a node name keeps no parts', () => {
    const notes = { ...calc.notes, tree: { expression: { alts: { 'name "(" expression ")"': { node: 'Call', fields: {} } } } } };
    expect(tree('sqrt(16)', notes)).toEqual({ type: 'Call' });
  });

  test('suggestions: names in use first, then the operator defaults', () => {
    expect(nodeNames(calc.notes)).toEqual(['Assign', 'Call', 'Variable', 'Binary', 'Unary', 'Postfix', 'Conditional']);
    expect(nodeNames(undefined)).toEqual(['Binary', 'Unary', 'Postfix', 'Conditional']);
  });

  test('JavaScript: postfix and ? : get their defaults, and every rule can be described', () => {
    const js = EXAMPLES.find((e) => e.id === 'javascript')!;
    const jg = parseGrammar(js.source).grammar!;
    const nodes = new Set<string>();
    for (const r of jg.rules) for (const alt of alternatives(r)) nodes.add(defaultTreeShape(jg, r.name, alt, js.notes).node ?? '');
    for (const n of ['Binary', 'Unary', 'Postfix', 'Conditional']) expect(nodes).toContain(n);
  });
});
