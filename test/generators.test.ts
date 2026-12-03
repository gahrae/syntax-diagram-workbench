import { describe, test, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseGrammar } from '../src/grammar/ebnf';
import { generateJavaScript } from '../src/generators/generate';
import { EXAMPLES } from '../src/examples';

const dir = mkdtempSync(join(tmpdir(), 'sdw-gen-'));

describe('JavaScript validator', () => {
  for (const ex of EXAMPLES) {
    test(ex.name, () => {
      const g = parseGrammar(ex.source).grammar!;
      const file = join(dir, `${ex.id}-validator.js`);
      writeFileSync(file, generateJavaScript(g, ex.name));
      for (const t of ex.tests) {
        const r = spawnSync('node', [file, ...(t.start ? ['--start', t.start] : [])], { input: t.input, encoding: 'utf8' });
        expect({ name: t.name, status: r.status, out: r.stdout + r.stderr }).toMatchObject({ name: t.name, status: t.expect === 'pass' ? 0 : 1 });
      }
      // --tree prints a parse tree
      const passing = ex.tests.find((t) => t.expect === 'pass')!;
      const r = spawnSync('node', [file, '--tree'], { input: passing.input, encoding: 'utf8' });
      expect(r.stdout.split('\n')[1].split(' ')[0]).toBe(g.start ?? g.rules[0].name);
    });
  }
});

test('JavaScript validator reports a missing file without a stack trace', () => {
  const ex = EXAMPLES[0];
  const file = join(dir, `${ex.id}-missing-check.js`);
  writeFileSync(file, generateJavaScript(parseGrammar(ex.source).grammar!, ex.name));
  const r = spawnSync('node', [file, join(dir, 'no-such-file.txt')], { encoding: 'utf8' });
  expect(r.status).toBe(2);
  expect(r.stderr.trim()).toMatch(/^Cannot read ".*no-such-file\.txt": no such file$/);
});
