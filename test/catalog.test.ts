import { describe, expect, test } from 'vitest';
import { readFileSync, writeFileSync } from 'fs';
import { CATALOG, catalogMarkdown } from '../src/grammar/catalog';
import { fetchGithubGrammar, parseGithubUrl } from '../src/grammar/github';
import { detectFormat, importGrammar } from '../src/grammar/import';

const README = new URL('../README.md', import.meta.url);
const START = /<!-- catalog:start[^\n]*-->\n/;
const END = '<!-- catalog:end -->';

const entries = CATALOG.flatMap((g) => g.entries);

describe('catalogue', () => {
  test('every entry is a GitHub file link whose format the importer detects', () => {
    for (const e of entries) {
      const p = parseGithubUrl(e.url);
      expect('error' in p ? p.error : '', e.name).toBe('');
      if (!('error' in p)) expect(detectFormat(p.fileName, ''), e.url).toBe(e.format);
    }
  });

  test('no entry is listed twice', () => {
    const urls = entries.map((e) => e.url);
    expect(urls.length).toBe(new Set(urls).size);
  });

  test('README.md lists the same grammars (npm run catalog:readme to update it)', () => {
    const text = readFileSync(README, 'utf8');
    const m = START.exec(text);
    const end = text.indexOf(END);
    expect(m && end > m.index, 'README.md is missing the catalog:start / catalog:end markers').toBe(true);
    const from = m!.index + m![0].length;
    const want = catalogMarkdown();
    if (process.env.UPDATE_README) writeFileSync(README, text.slice(0, from) + want + text.slice(end));
    else expect(text.slice(from, end)).toBe(want);
  });
});

// npm run catalog:check
describe.runIf(process.env.CHECK_ONLINE)('catalogue online', () => {
  test.each(entries.map((e) => [`${e.name} (${e.format})`, e] as const))('%s fetches and imports', async (_, e) => {
    const f = await fetchGithubGrammar(e.url);
    if ('error' in f) throw new Error(f.error);
    const r = importGrammar(f.text, e.format);
    expect(r.errors, e.url).toEqual([]);
    expect(r.grammar?.rules.length).toBeGreaterThan(0);
  }, 60_000);
});
