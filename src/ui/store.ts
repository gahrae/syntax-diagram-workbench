// Saved grammars live in localStorage. Share links carry a grammar in the
// URL fragment, compressed, so nothing is sent to a server.

import { EXAMPLES, TestCase } from '../examples';
import type { Annotations } from '../grammar/annotations';

export interface Doc {
  id: string;
  name: string;
  source: string;
  tests: TestCase[];
  exampleId?: string;
  /** Language notes (precedence, syntax-tree names), kept outside the EBNF. */
  notes?: Annotations;
  /** Fingerprints of the example version this doc was copied from, so later versions can replace unedited parts. */
  base?: ExampleFingerprint;
  updated: number;
}

interface Saved {
  version: 1;
  docs: Doc[];
  currentId: string;
}

const KEY = 'syntax-diagram-workbench:v1';

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

interface ExampleFingerprint {
  name: string;
  source: number;
  tests: string;
  /** Fingerprint of the language notes; missing in copies made before notes existed. */
  notes?: number;
}

const notesKey = (n: Annotations | undefined) => fingerprint(JSON.stringify(n ?? null));

function fingerprint(text: string): number {
  let h = 5381;
  for (const c of text) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0;
  return h;
}

const testsKey = (tests: TestCase[]) => fingerprint(JSON.stringify(tests.map((t) => [t.name, t.expect, t.input])));

export function exampleFingerprint(ex: { name: string; source: string; tests: TestCase[]; notes?: Annotations }): ExampleFingerprint {
  return { name: ex.name, source: fingerprint(ex.source), tests: String(testsKey(ex.tests)), notes: notesKey(ex.notes) };
}

export function docFromExample(id: string): Doc {
  const ex = EXAMPLES.find((e) => e.id === id)!;
  return {
    id: newId(),
    name: ex.name,
    source: ex.source,
    tests: ex.tests.map((t) => ({ ...t })),
    notes: ex.notes ? structuredClone(ex.notes) : undefined,
    exampleId: ex.id,
    base: exampleFingerprint(ex),
    updated: Date.now(),
  };
}

// Saved copies of an example are upgraded when the example changes, but only
// the parts (name, grammar, tests) the user never edited. Copies made since
// this was added remember what they started from (Doc.base). Older copies of
// the JavaScript example are recognised from this list.
const OLD_JS_VERSIONS = [
  {
    name: 'JavaScript (The Good Parts)',
    source: 0x5a558b92,
    tests: 'var with function|object literal and refinements|loops and conditionals|try, switch and labels|regexp literal|== is not a good part|++ is not a good part|reserved word as a name|if without braces|unterminated string',
  },
  {
    name: 'JavaScript (strict subset)',
    source: 0xcd59a515,
    tests: 'var with function|object literal and refinements|loops and conditionals|try, switch and labels|regexp literal|== is left out (use ===)|++ is left out (use += 1)|reserved word as a name|if without braces|unterminated string',
  },
  {
    name: 'JavaScript',
    source: 0x4eff0043,
    tests: 'var with function|object literal and refinements|loops and conditionals|try, switch and labels|regexp literal|==, ++, continue and the comma operator|bitwise operators and with|statements without braces|let, const, destructuring and spread|arrow functions and template literals|classes|async, await and generators|modules|no semicolons|numbers, operators and optional chaining|reserved word as a name|unterminated string|two statements on one line|object literal as a statement|function statement without a name|unclosed template',
  },
  {
    name: 'JavaScript (subset)',
    source: 0x2360fae7,
    tests: 'var with function|object literal and refinements|loops and conditionals|try, switch and labels|regexp literal|==, ++, continue and the comma operator|bitwise operators and with|missing semicolon|reserved word as a name|if without braces|unterminated string',
  },
];

function upgradeExampleDoc(doc: Doc) {
  const ex = EXAMPLES.find((e) => e.id === doc.exampleId);
  if (!ex) return;
  if (doc.base) {
    if (doc.name === doc.base.name) doc.name = ex.name;
    // notes go with the grammar text they were written for: upgrade them when they were never edited
    const notesUnedited = doc.base.notes === undefined ? fingerprint(doc.source) === doc.base.source : notesKey(doc.notes) === doc.base.notes;
    if (notesUnedited && fingerprint(doc.source) === doc.base.source) doc.notes = ex.notes ? structuredClone(ex.notes) : undefined;
    if (fingerprint(doc.source) === doc.base.source) doc.source = ex.source;
    if (String(testsKey(doc.tests)) === doc.base.tests) doc.tests = ex.tests.map((t) => ({ ...t }));
  } else if (ex.id === 'javascript') {
    for (const old of OLD_JS_VERSIONS) {
      if (doc.name === old.name) doc.name = ex.name;
      if (fingerprint(doc.source) === old.source) doc.source = ex.source;
      if (doc.tests.map((t) => t.name).join('|') === old.tests) doc.tests = ex.tests.map((t) => ({ ...t }));
    }
  }
  // examples that gained language notes: add them to unedited copies
  if (!doc.notes && ex.notes && doc.source === ex.source) doc.notes = structuredClone(ex.notes);
  // From now on, compare against the current version. Parts the user has
  // edited stay edited, so they will never match and never be replaced.
  doc.base = {
    name: doc.name === ex.name ? ex.name : '\0edited',
    source: fingerprint(doc.source) === fingerprint(ex.source) ? fingerprint(ex.source) : -1,
    tests: String(testsKey(doc.tests)) === String(testsKey(ex.tests)) ? String(testsKey(ex.tests)) : 'edited',
    notes: notesKey(doc.notes) === notesKey(ex.notes) ? notesKey(ex.notes) : -1,
  };
}

export class Store {
  docs: Doc[] = [];
  currentId = '';
  private timer: number | undefined;

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Saved;
        this.docs = saved.docs;
        this.currentId = saved.currentId;
      }
    } catch {
      // corrupt or unavailable storage: start fresh
    }
    this.docs.forEach(upgradeExampleDoc);
    if (!this.docs.length) this.docs = EXAMPLES.map((e) => docFromExample(e.id));
    if (!this.docs.some((d) => d.id === this.currentId)) this.currentId = this.docs[0].id;
  }

  get current(): Doc {
    return this.docs.find((d) => d.id === this.currentId)!;
  }

  update(patch: Partial<Doc>) {
    Object.assign(this.current, patch, { updated: Date.now() });
    this.saveSoon();
  }

  add(doc: Doc) {
    this.docs.push(doc);
    this.currentId = doc.id;
    this.save();
  }

  remove(id: string) {
    this.docs = this.docs.filter((d) => d.id !== id);
    if (!this.docs.length) this.docs = [docFromExample(EXAMPLES[0].id)];
    if (!this.docs.some((d) => d.id === this.currentId)) this.currentId = this.docs[0].id;
    this.save();
  }

  saveSoon() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.save(), 300);
  }

  save() {
    clearTimeout(this.timer);
    try {
      const data: Saved = { version: 1, docs: this.docs, currentId: this.currentId };
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      // storage full or blocked; the session still works
    }
  }
}

// ---------------------------------------------------------------------------
// Share links

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export interface Shared {
  name: string;
  source: string;
  tests: TestCase[];
  notes?: Annotations;
}

export async function encodeShare(doc: Shared): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify({ n: doc.name, s: doc.source, t: doc.tests, a: doc.notes }));
  return toBase64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeShare(code: string): Promise<Shared> {
  const bytes = await pipe(fromBase64Url(code), new DecompressionStream('deflate-raw'));
  const o = JSON.parse(new TextDecoder().decode(bytes));
  return { name: String(o.n ?? 'Shared grammar'), source: String(o.s ?? ''), tests: Array.isArray(o.t) ? o.t : [], notes: readNotes(o.a) };
}

// ---------------------------------------------------------------------------
// Files

export function download(filename: string, content: string | Blob, type = 'text/plain') {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type }) : content);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function docToJson(doc: Doc): string {
  return JSON.stringify({ format: 'syntax-diagram-workbench', version: 1, name: doc.name, source: doc.source, tests: doc.tests, notes: doc.notes }, null, 2) + '\n';
}

/** Language notes from a file or link: keep only the expected shape. */
function readNotes(o: unknown): Annotations | undefined {
  if (!o || typeof o !== 'object') return undefined;
  const a = o as Annotations;
  const out: Annotations = {};
  if (Array.isArray(a.precedence)) {
    out.precedence = a.precedence
      .filter((t) => t && typeof t.rule === 'string' && Array.isArray(t.levels))
      .map((t) => ({
        rule: t.rule,
        levels: t.levels
          .filter((l) => l && Array.isArray(l.operators))
          .map((l) => ({
            operators: l.operators.map(String),
            fixity: (['infix', 'prefix', 'postfix', 'ternary'] as const).includes(l.fixity) ? l.fixity : 'infix',
            assoc: (['left', 'right', 'none'] as const).includes(l.assoc) ? l.assoc : 'left',
          })),
      }));
  }
  if (a.tree && typeof a.tree === 'object') {
    out.tree = {};
    for (const [rule, n] of Object.entries(a.tree)) {
      if (!n || typeof n.alts !== 'object') continue;
      const alts: Record<string, { node?: string; fields?: Record<number, string> }> = {};
      for (const [k, v] of Object.entries(n.alts)) {
        if (!v || typeof v !== 'object') continue;
        const fields: Record<number, string> = {};
        for (const [i, f] of Object.entries(v.fields ?? {})) if (/^\d+$/.test(i) && typeof f === 'string' && f) fields[Number(i)] = f;
        alts[k] = { node: typeof v.node === 'string' && v.node ? v.node : undefined, fields };
      }
      out.tree[rule] = { alts };
    }
  }
  return out.precedence?.length || (out.tree && Object.keys(out.tree).length) ? out : undefined;
}

export function parseImported(filename: string, text: string): Shared {
  if (/\.json$/i.test(filename) || text.trimStart().startsWith('{')) {
    try {
      const o = JSON.parse(text);
      if (typeof o.source === 'string') return { name: String(o.name ?? filename), source: o.source, tests: Array.isArray(o.tests) ? o.tests : [], notes: readNotes(o.notes) };
    } catch {
      // fall through: treat as grammar text
    }
  }
  return { name: filename.replace(/\.[^.]+$/, ''), source: text, tests: [] };
}
