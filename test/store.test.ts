import { beforeEach, describe, expect, test } from 'vitest';
import { Store, docFromExample } from '../src/ui/store';
import { EXAMPLES } from '../src/examples';
import { explainChars } from '../src/grammar/model';

const KEY = 'syntax-diagram-workbench:v1';
const mem = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
} as Storage;

function saveDocs(docs: object[]) {
  mem.set(KEY, JSON.stringify({ version: 1, currentId: 'a', docs }));
}

describe('upgrading saved examples', () => {
  beforeEach(() => mem.clear());
  const json = EXAMPLES.find((e) => e.id === 'json')!;

  test('an unedited copy of an older version gets the new version', () => {
    const doc = docFromExample('json');
    doc.id = 'a';
    // an unedited copy of an older version: its text matches the fingerprint it started from
    saveDocs([{ ...doc, source: 'old text', base: { ...doc.base!, source: fp('old text') } }]);
    const s = new Store();
    expect(s.current.source).toBe(json.source);
  });

  test('an edited copy is left alone, now and on later upgrades', () => {
    const doc = docFromExample('json');
    doc.id = 'a';
    saveDocs([{ ...doc, source: 'my edits', base: { ...doc.base!, source: fp('old text') } }]);
    let s = new Store();
    expect(s.current.source).toBe('my edits');
    saveDocs(s.docs);
    s = new Store();
    expect(s.current.source).toBe('my edits');
  });
});

function fp(text: string) {
  let h = 5381;
  for (const c of text) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0;
  return h;
}

test('special characters are explained for tooltips', () => {
  expect(explainChars([[10, 10], [13, 13], [0x2028, 0x2029]])).toBe('#xA line feed, #xD carriage return, #x2028 line separator, #x2029 paragraph separator');
  expect(explainChars([[97, 122]])).toBe('');
  expect(explainChars([[0xc0, 0xd6]])).toBe('#xC0 to #xD6 (À to Ö)');
});

describe('language notes travel with the grammar', async () => {
  const { encodeShare, decodeShare, docToJson, parseImported } = await import('../src/ui/store');
  const notes = { precedence: [{ rule: 'e', levels: [{ operators: ['*'], fixity: 'infix' as const, assoc: 'left' as const }] }], tree: { e: { alts: { 'e "*" e': { node: 'Mul', fields: { 0: 'l', 2: 'r' } } } } } };
  test('share links', async () => {
    const back = await decodeShare(await encodeShare({ name: 'n', source: 'e ::= e "*" e | "x"', tests: [], notes }));
    expect(back.notes).toEqual(notes);
  });
  test('export files', () => {
    const doc = { id: '1', name: 'n', source: 'e ::= "x"', tests: [], notes, updated: 0 };
    expect(parseImported('n.json', docToJson(doc)).notes).toEqual(notes);
  });
  test('copies of the JavaScript example get its notes', () => {
    expect(docFromExample('javascript').notes?.precedence?.[0].rule).toBe('expression');
  });
});

test('unedited notes are upgraded with the grammar, edited ones are kept', async () => {
  const { Store } = await import('../src/ui/store');
  const ex = EXAMPLES.find((e) => e.id === 'javascript')!;
  const old = { ...docFromExample('javascript'), id: 'old' };
  old.source = 'old ::= "x"';
  old.notes = { tree: { old: { alts: { '"x"': { node: 'Old' } } } } };
  old.base = { name: old.name, source: 0, tests: old.base!.tests };
  // fingerprint of the old source, as if it had been the example then
  const fp = (t: string) => { let h = 5381; for (const c of t) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0; return h; };
  old.base.source = fp(old.source);
  const edited = structuredClone(old);
  edited.id = 'edited';
  edited.base!.notes = 123; // notes changed since the copy was made
  localStorage.setItem('syntax-diagram-workbench:v1', JSON.stringify({ version: 1, docs: [old, edited], currentId: 'old' }));
  const s = new Store();
  expect(s.docs[0].notes).toEqual(ex.notes);
  expect(s.docs[1].notes).toEqual(old.notes);
});
