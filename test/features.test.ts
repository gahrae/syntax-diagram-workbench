import { describe, expect, test } from 'vitest';
import { parseGrammar, printGrammar } from '../src/grammar/ebnf';
import { createValidator } from '../src/engine/runtime.js';
import { extractRule, inlineRule, renameRule, usedBy, uses } from '../src/grammar/refactor';
import { computeCoverage } from '../src/ui/coverage';
import { EXAMPLES } from '../src/examples';

const g = (src: string) => {
  const r = parseGrammar(src);
  if (!r.grammar) throw new Error(r.errors.map((e) => e.message).join('; '));
  return r.grammar;
};

const EXPR = '@skip ws\n@lexical id\ne ::= e op e | id | "(" e ")"\nop ::= "+" | "*"\nid ::= [a-z]+\nws ::= " "*';

describe('tracing', () => {
  test('tree nodes list the diagram paths they used', () => {
    const v = createValidator(g('s ::= ("a" | "b") "c"?'));
    const r = v.validate('b', undefined, { trace: true });
    expect(r.ok).toBe(true);
    // root, the choice and its second item; the optional "c" is passed over
    expect(r.tree!.used).toEqual(expect.arrayContaining(['', '0', '0.1']));
    expect(r.tree!.used).not.toContain('0.0');
    expect(r.tree!.used).not.toContain('1.0');
  });
  test('trace marks do not leak into the tree without the option', () => {
    const r = createValidator(g('s ::= "a"')).validate('a');
    expect(r.tree!.used).toBeUndefined();
    expect(JSON.stringify(r.tree)).not.toContain('mark');
  });
  test('a failure says which diagram parts were expected', () => {
    const r = createValidator(g('s ::= "a" ("b" | "c")')).validate('ax');
    expect(r.error!.sites).toEqual(
      expect.arrayContaining([
        { rule: 's', path: '1.0' },
        { rule: 's', path: '1.1' },
      ]),
    );
  });
});

describe('ambiguity', () => {
  const v = createValidator(g(EXPR));
  test('finds the smallest ambiguous part', () => {
    const a = v.validate('(a + b * c)', undefined, { ambiguity: true }).ambiguity;
    expect(a).toMatchObject({ rule: 'e', text: 'a + b * c' });
  });
  test('reports nothing for an unambiguous input', () => {
    expect(v.validate('a + (b * c)', undefined, { ambiguity: true }).ambiguity).toBeNull();
  });
  test('whitespace and token insides do not count', () => {
    const w = createValidator(g('@skip ws\n@lexical num\ns ::= num+\nnum ::= [0-9]+ | [0-9]+ "." [0-9]*\nws ::= (" " | "  ")*'));
    expect(w.validate('12    3.', undefined, { ambiguity: true }).ambiguity).toBeNull();
  });
  test('the JavaScript example flags the dangling else', () => {
    const js = createValidator(g(EXAMPLES[0].source));
    expect(js.validate('if (a) if (b) x(); else y();', undefined, { ambiguity: true }).ambiguity?.rule).toBe('if-statement');
    expect(js.validate('if (a) { if (b) x(); } else y();', undefined, { ambiguity: true }).ambiguity).toBeNull();
  });
});

describe('refactoring', () => {
  const src = '@start s\n@skip ws\n@lexical word\n@noskip nl\ns ::= greeting word nl?\ngreeting ::= "hi" | "hello"\nword ::= letter+\nletter ::= [a-z]\nnl ::= #xA\nws ::= " "*';
  test('rename updates references and every directive', () => {
    const r = renameRule(g(src), 'nl', 'newline').grammar!;
    expect(r.noskip).toEqual(['newline']);
    expect(printGrammar(r)).toContain('s ::= greeting word newline?');
    expect(renameRule(g(src), 'nl', 'word').error).toMatch(/already/);
    expect(renameRule(g(src), 'nl', '2x').error).toMatch(/start with a letter/);
  });
  test('inline replaces uses and removes the rule', () => {
    const r = inlineRule(g(src), 'greeting');
    expect(r.grammar!.rules.map((x) => x.name)).not.toContain('greeting');
    expect(printGrammar(r.grammar!)).toContain('s ::= ("hi" | "hello") word nl?');
  });
  test('inline refuses when matching would change', () => {
    expect(inlineRule(g(src), 's').error).toMatch(/start rule/);
    expect(inlineRule(g(src), 'ws').error).toMatch(/@skip/);
    expect(inlineRule(g(src), 'word').error).toMatch(/lexical/);
    expect(inlineRule(g('a ::= "x" a?'), 'a').error).toMatch(/itself/);
    // a lexical rule used only by lexical rules can be inlined
    expect(inlineRule(g(src), 'letter').grammar).toBeDefined();
  });
  test('extract moves a part into a new rule, lexical when its parent is', () => {
    const r = extractRule(g(src), 2, [], 'letters').grammar!;
    expect(r.rules[2].expr).toEqual({ k: 'ref', name: 'letters' });
    expect(r.rules[3]).toMatchObject({ name: 'letters' });
    expect(r.lexical).toContain('letters');
    const r2 = extractRule(g(src), 0, [0], 'hello').grammar!;
    expect(r2.lexical).not.toContain('hello');
  });
  test('used by and uses', () => {
    const gr = g(src);
    expect(usedBy(gr).get('word')).toEqual(['s']);
    expect(uses(gr).get('s')).toEqual(['greeting', 'word', 'nl']);
  });
});

describe('coverage', () => {
  test('counts the parts that passing tests use', () => {
    const gr = g('@skip ws\ns ::= "a" ("b" | "c") d?\nd ::= "d"\nws ::= " "*');
    const c = computeCoverage(gr, createValidator(gr), [
      { name: 't', input: 'a b', expect: 'pass' },
      { name: 'f', input: 'a c', expect: 'fail' },
    ]);
    expect(c.tests).toBe(1);
    expect(c.used.get('s')).toContain('1.0');
    expect(c.used.get('s')).not.toContain('1.1');
    expect(c.parts.get('d')).toEqual(['']);
    expect(c.covered).toBe(2);
    expect(c.total).toBe(5); // "a", "b", "c", d, and d's "d"
    expect(c.untracked.has('ws')).toBe(true);
  });
  test('the JavaScript example: exclusion-only rules are not counted', () => {
    const ex = EXAMPLES[0];
    const gr = g(ex.source);
    const c = computeCoverage(gr, createValidator(gr), ex.tests);
    expect(c.untracked.has('reserved-word')).toBe(true);
    expect(c.untracked.has('comment')).toBe(true);
    expect(c.covered / c.total).toBeGreaterThan(0.5);
  });
});

