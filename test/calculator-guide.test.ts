// The calculator guide ships finished files (public/guides/calculator/files).
// Keep them in step with the app: the tests in the grammar file pass, the Peggy
// file matches what the exporter makes now, and the evaluator gives the answers
// the guide promises.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parseGrammar } from '../src/grammar/ebnf';
import { staleNotes } from '../src/grammar/annotations';
import { createValidator } from '../src/engine/runtime.js';
import { exportPeggy } from '../src/generators/export-peggy';
import { parseImported } from '../src/ui/store';

const dir = join(__dirname, '../public/guides/calculator/files');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const doc = parseImported('calculator.grammar.json', read('calculator.grammar.json'));
const g = parseGrammar(doc.source).grammar!;

describe('calculator guide files', () => {
  test('the grammar imports, and its saved tests behave as expected', () => {
    expect(doc.name).toBe('Calculator');
    expect(doc.tests.length).toBeGreaterThan(10);
    expect(staleNotes(g, doc.notes)).toEqual([]);
    const v = createValidator(g);
    for (const t of doc.tests) expect(v.validate(t.input).ok ? 'pass' : 'fail', t.input).toBe(t.expect);
  });

  test('calculator.peggy is what the exporter makes from it', () => {
    expect(read('calculator.peggy')).toBe(exportPeggy(g, doc.name, doc.notes).text);
  });

  test('calc.mjs gives the answers in the guide', () => {
    const run = (...args: string[]) => execFileSync(process.execPath, ['calc.mjs', ...args], { cwd: dir, encoding: 'utf8' }).trim();
    expect(run('10 + 1 - 1 * 4 / 2')).toBe('9');
    expect(run('2 ^ 3 ^ 2')).toBe('512');
    expect(run('-2 ^ 2')).toBe('-4');
    expect(run('sqrt(9) + abs(-2) * 3')).toBe('9');
    expect(run('price * quantity', 'price=2.5', 'quantity=4')).toBe('10');
    expect(run('width = 3; height = 4; sqrt(width ^ 2 + height ^ 2)')).toBe('5');
    expect(() => run('tan(1)')).toThrow(/Unknown function: tan/);
  });
});
