import { describe, test, expect } from 'vitest';
import { parseGrammar, printGrammar } from '../src/grammar/ebnf';
import { checkGrammar } from '../src/grammar/model';
import { createValidator } from '../src/engine/runtime.js';
import { EXAMPLES } from '../src/examples';

for (const ex of EXAMPLES) {
  describe(ex.name, () => {
    const parsed = parseGrammar(ex.source);
    test('parses without errors or problems', () => {
      expect(parsed.errors).toEqual([]);
      expect(checkGrammar(parsed.grammar!).filter((p) => p.severity === 'error')).toEqual([]);
    });
    test('prints and re-parses to the same grammar', () => {
      const again = parseGrammar(printGrammar(parsed.grammar!));
      expect(again.errors).toEqual([]);
      expect(again.grammar).toEqual(parsed.grammar);
    });
    for (const t of ex.tests) {
      test(`${t.expect}: ${t.name}`, () => {
        const r = createValidator(parsed.grammar!).validate(t.input, t.start);
        if (t.expect === 'pass') expect(r.error?.message ?? 'ok').toBe('ok');
        else expect(r.ok).toBe(false);
      });
    }
  });
}
