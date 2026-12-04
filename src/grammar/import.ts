// Importers for grammars written in other notations: ABNF (RFC 5234 and
// RFC 7405), ISO 14977 EBNF, ANTLR 4 and Peggy (PEG.js). Each turns its source
// into the shared Grammar model. Things the model cannot express (actions,
// semantic predicates, lexer modes and so on) are dropped, and the result's
// notes say what was dropped or approximated, in plain language.

import { Expr, Grammar, Range, Rule, alt, charName, children, empty, lit, normalize, normalizeRanges, opt, plus, ref, seq, star, withChildren } from './model';

export type ImportFormat = 'abnf' | 'iso' | 'antlr' | 'peggy';

export interface ImportResult {
  grammar: Grammar | null;
  errors: { line: number; column: number; message: string }[];
  notes: string[];
}

export const IMPORT_FORMATS: { id: ImportFormat; label: string; extensions: string[] }[] = [
  { id: 'abnf', label: 'ABNF (RFC 5234)', extensions: ['.abnf'] },
  { id: 'iso', label: 'ISO EBNF (ISO/IEC 14977)', extensions: ['.iso.ebnf', '.iso'] },
  { id: 'antlr', label: 'ANTLR 4', extensions: ['.g4'] },
  { id: 'peggy', label: 'Peggy / PEG.js', extensions: ['.peggy', '.pegjs'] },
];

type Notes = Set<string>;

class ImportError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Shared scanner

interface CommentStyle {
  line: string[];
  block: [open: string, close: string, nested: boolean][];
}

class Scan {
  pos = 0;
  private comments: string[] = [];
  constructor(
    readonly src: string,
    private style: CommentStyle,
  ) {}

  get eof() {
    return this.pos >= this.src.length;
  }
  peek(o = 0) {
    return this.src[this.pos + o] ?? '';
  }
  at(s: string) {
    return this.src.startsWith(s, this.pos);
  }
  eat(s: string) {
    if (!this.at(s)) return false;
    this.pos += s.length;
    return true;
  }
  /** Match a sticky regular expression at the current position. */
  re(r: RegExp): string | null {
    r.lastIndex = this.pos;
    const m = r.exec(this.src);
    if (!m) return null;
    this.pos += m[0].length;
    return m[0];
  }
  expect(s: string, what = JSON.stringify(s)) {
    if (!this.eat(s)) this.fail(`Expected ${what}`);
  }
  fail(msg: string, at = this.pos): never {
    const found = at >= this.src.length ? 'end of input' : JSON.stringify(String.fromCodePoint(this.src.codePointAt(at)!));
    throw new ImportError(`${msg} but found ${found}`, at);
  }
  col(at = this.pos) {
    return at - (this.src.lastIndexOf('\n', at - 1) + 1);
  }
  /** Only whitespace between the start of the line and `at`. */
  ownLine(at = this.pos) {
    return /^[ \t]*$/.test(this.src.slice(this.src.lastIndexOf('\n', at - 1) + 1, at));
  }
  /** Skip whitespace and comments. Comments on lines of their own are kept for takeComment(). */
  skip() {
    for (;;) {
      if (/\s/.test(this.peek())) {
        this.pos++;
        continue;
      }
      const start = this.pos;
      const own = this.ownLine(start);
      const lc = this.style.line.find((l) => this.at(l));
      if (lc) {
        const nl = this.src.indexOf('\n', this.pos);
        const end = nl < 0 ? this.src.length : nl;
        if (own) this.comments.push(this.src.slice(start + lc.length, end));
        this.pos = end;
        continue;
      }
      const bc = this.style.block.find(([o]) => this.at(o));
      if (bc) {
        const [open, close, nested] = bc;
        let depth = 0;
        let i = start;
        do {
          if (this.src.startsWith(open, i) && (nested || depth === 0)) {
            depth++;
            i += open.length;
          } else if (this.src.startsWith(close, i)) {
            depth--;
            i += close.length;
          } else if (i >= this.src.length) throw new ImportError('Unterminated comment', start);
          else i++;
        } while (depth > 0);
        if (own) this.comments.push(this.src.slice(start + open.length, i - close.length));
        this.pos = i;
        continue;
      }
      return;
    }
  }
  /** Comments collected since the last call, tidied for use as a rule comment. */
  takeComment(): string | undefined {
    const text = this.comments
      .map((c) =>
        c
          .split('\n')
          .map((l) => l.replace(/^\s*\*+ ?/, '').trimEnd())
          .join('\n')
          .trim(),
      )
      .filter(Boolean)
      .join('\n')
      .replace(/\*\//g, '* /');
    this.comments = [];
    return text || undefined;
  }
  /** Skip a balanced { ... } block (an action), allowing for strings and nested braces. */
  braces() {
    const start = this.pos;
    this.expect('{');
    let depth = 1;
    while (depth > 0) {
      const c = this.peek();
      if (!c) throw new ImportError('Unterminated { ... } block', start);
      if (c === '"' || c === "'" || c === '`') {
        this.pos++;
        while (!this.eof && this.peek() !== c) this.pos += this.peek() === '\\' ? 2 : 1;
      } else if (this.at('//')) {
        const nl = this.src.indexOf('\n', this.pos);
        this.pos = nl < 0 ? this.src.length - 1 : nl;
      } else if (this.at('/*')) {
        const end = this.src.indexOf('*/', this.pos + 2);
        this.pos = end < 0 ? this.src.length - 1 : end + 1;
      } else if (c === '{') depth++;
      else if (c === '}') depth--;
      this.pos++;
    }
  }
  /** Skip a balanced [ ... ] block (ANTLR arguments and return values). */
  brackets() {
    const start = this.pos;
    let depth = 0;
    do {
      const c = this.peek();
      if (!c) throw new ImportError('Unterminated [ ... ]', start);
      if (c === '[') depth++;
      else if (c === ']') depth--;
      this.pos++;
    } while (depth > 0);
  }
}

// ---------------------------------------------------------------------------
// Shared helpers

const str = (s: string): Expr => (s ? lit(s) : empty());
const cls = (ranges: Range[], neg = false): Expr => ({ k: 'class', ranges: normalizeRanges(ranges), neg });
const one = (cp: number): Range => [cp, cp];

/** Text matched without regard to case: letters become [Aa] sets. */
function caseless(s: string): Expr {
  const items: Expr[] = [];
  let buf = '';
  for (const ch of s) {
    const lo = ch.toLowerCase();
    const up = ch.toUpperCase();
    if (lo !== up && [...lo].length === 1 && [...up].length === 1) {
      if (buf) items.push(lit(buf));
      buf = '';
      items.push(cls([one(up.codePointAt(0)!), one(lo.codePointAt(0)!)]));
    } else buf += ch;
  }
  if (buf) items.push(lit(buf));
  return items.length ? seq(...items) : empty();
}

/** Add the other case of every ASCII letter in a set. */
function caselessRanges(ranges: Range[]): Range[] {
  const out = ranges.slice();
  for (const [a, b] of ranges) {
    for (const [lo, hi, shift] of [[65, 90, 32], [97, 122, -32]] as const) {
      const x = Math.max(a, lo);
      const y = Math.min(b, hi);
      if (x <= y) out.push([x + shift, y + shift]);
    }
  }
  return out;
}

const MAX_SPREAD = 10;

/** e repeated min to max times (max null: no limit). */
function repeat(e: Expr, min: number, max: number | null, notes: Notes): Expr {
  if (max !== null && max - min > MAX_SPREAD) {
    notes.add(`Repetitions that allow more than ${MAX_SPREAD} extra copies (such as 1*255) were made unlimited, so longer input is accepted.`);
    max = null;
  }
  if (min > 50) {
    notes.add('Repetitions of more than 50 copies were shortened to 50.');
    min = 50;
  }
  const items: Expr[] = [];
  if (max === null) {
    if (min === 0) return star(e);
    for (let i = 0; i < min - 1; i++) items.push(e);
    items.push(plus(e));
    return seq(...items);
  }
  if (max < min) max = min;
  for (let i = 0; i < min; i++) items.push(e);
  let tail: Expr | null = null;
  for (let i = 0; i < max - min; i++) tail = opt(tail ? seq(e, tail) : e);
  if (tail) items.push(tail);
  return items.length ? seq(...items) : empty();
}

/** Read a backslash escape (the backslash already consumed). */
function escape(sc: Scan): string {
  const c = sc.peek();
  if (!c) sc.fail('Expected an escaped character');
  sc.pos++;
  const hex = (r: RegExp) => {
    const h = sc.re(r);
    return h ? String.fromCodePoint(parseInt(h, 16)) : null;
  };
  switch (c) {
    case 'n':
      return '\n';
    case 'r':
      return '\r';
    case 't':
      return '\t';
    case 'b':
      return '\b';
    case 'f':
      return '\f';
    case 'v':
      return '\v';
    case '0':
      return '\0';
    case 'x':
      return hex(/[0-9A-Fa-f]{2}/y) ?? 'x';
    case 'u':
      if (sc.eat('{')) {
        const h = sc.re(/[0-9A-Fa-f]{1,6}/y) ?? sc.fail('Expected hex digits');
        sc.expect('}');
        return String.fromCodePoint(parseInt(h, 16));
      }
      return hex(/[0-9A-Fa-f]{4}/y) ?? 'u';
    default:
      return c;
  }
}

/** A quoted string starting at the current position. */
function quoted(sc: Scan, escapes: boolean): string {
  const start = sc.pos;
  const q = sc.peek();
  sc.pos++;
  let out = '';
  for (;;) {
    const c = sc.peek();
    if (!c || c === '\n') throw new ImportError('Unterminated string', start);
    sc.pos++;
    if (c === q) return out;
    if (c === '\\' && escapes) out += escape(sc);
    else out += c;
  }
}

/** The inside of a [...] set, after the "[". Returns null ranges for an empty set. */
function setBody(sc: Scan, caret: boolean, notes: Notes): { ranges: Range[]; neg: boolean } {
  const start = sc.pos - 1;
  const neg = caret && sc.eat('^');
  const ranges: Range[] = [];
  const char = (): number | null => {
    if (sc.eat('\\')) {
      if (/[pP]/.test(sc.peek()) && sc.peek(1) === '{') {
        sc.re(/[pP]\{[^}]*\}/y);
        notes.add('Unicode property classes such as \\p{L} were left out of character sets.');
        return null;
      }
      return escape(sc).codePointAt(0)!;
    }
    const cp = sc.src.codePointAt(sc.pos)!;
    sc.pos += cp > 0xffff ? 2 : 1;
    return cp;
  };
  while (!sc.eat(']')) {
    if (sc.eof || sc.peek() === '\n') throw new ImportError('Unterminated character set', start);
    const a = char();
    if (sc.peek() === '-' && sc.peek(1) !== ']' && sc.peek(1) !== '') {
      sc.pos++;
      const b = char();
      if (a !== null && b !== null) ranges.push([a, b]);
    } else if (a !== null) ranges.push(one(a));
  }
  return { ranges, neg };
}

function mapRefs(e: Expr, fn: (name: string) => string): Expr {
  if (e.k === 'ref') return ref(fn(e.name));
  const kids = children(e);
  return kids.length ? withChildren(e, kids.map((k) => mapRefs(k, fn))) : e;
}

/** Make names valid for the EBNF notation and build the grammar. */
function finish(rules: Rule[], opts: { start?: string; skip?: string; lexical?: string[]; header: string }): Grammar {
  if (!rules.length) throw new ImportError('No rules found', 0);
  const map = new Map<string, string>();
  const taken = new Set<string>();
  const clean = (n: string) => {
    let s = map.get(n);
    if (s) return s;
    s = n
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!/^[A-Za-z_]/.test(s)) s = '_' + s;
    let u = s;
    for (let i = 2; taken.has(u); i++) u = `${s}-${i}`;
    taken.add(u);
    map.set(n, u);
    return u;
  };
  for (const r of rules) clean(r.name);
  const out = rules.map((r) => ({ name: clean(r.name), expr: normalize(mapRefs(r.expr, clean)), ...(r.comment ? { comment: r.comment } : {}) }));
  const g: Grammar = { rules: out, lexical: [...new Set((opts.lexical ?? []).map(clean))], header: opts.header };
  if (opts.start) g.start = clean(opts.start);
  if (opts.skip) g.skip = clean(opts.skip);
  return g;
}

// ---------------------------------------------------------------------------
// ABNF (RFC 5234, with RFC 7405 %s and %i)

const CORE_ABNF = `
ALPHA = %x41-5A / %x61-7A
BIT = "0" / "1"
CHAR = %x01-7F
CR = %x0D
CRLF = CR LF
CTL = %x00-1F / %x7F
DIGIT = %x30-39
DQUOTE = %x22
HEXDIG = DIGIT / "A" / "B" / "C" / "D" / "E" / "F"
HTAB = %x09
LF = %x0A
LWSP = *(WSP / CRLF WSP)
OCTET = %x00-FF
SP = %x20
VCHAR = %x21-7E
WSP = SP / HTAB
`;

function abnfRules(src: string, notes: Notes): Rule[] {
  const sc: Scan = new Scan(src, { line: [';'], block: [] });
  const rules: Rule[] = [];
  const byKey = new Map<string, Rule>();
  let base = -1;
  const boundary = () => sc.eof || (sc.ownLine() && sc.col() <= base);

  const alternation = (): Expr => {
    const items = [concatenation()];
    while (!boundary() && sc.eat('/')) {
      sc.skip();
      items.push(concatenation());
    }
    return alt(...items);
  };
  const concatenation = (): Expr => {
    const items: Expr[] = [];
    while (!boundary() && /[A-Za-z0-9*("%<[]/.test(sc.peek())) items.push(repetition());
    if (!items.length) sc.fail('Expected an element');
    return seq(...items);
  };
  const repetition = (): Expr => {
    const r = sc.re(/\d*\*\d*|\d+/y);
    const e = element();
    if (r === null) return e;
    const [a, b] = r.includes('*') ? r.split('*') : [r, r];
    return repeat(e, a ? +a : 0, b ? +b : null, notes);
  };
  const numeric = (): Expr => {
    const base = { x: 16, d: 10, b: 2 }[sc.peek().toLowerCase() as 'x' | 'd' | 'b'];
    if (!base) sc.fail('Expected %x, %d, %b, %s or %i');
    sc.pos++;
    const digits = base === 16 ? /[0-9A-Fa-f]+/y : base === 10 ? /[0-9]+/y : /[01]+/y;
    const num = () => parseInt(sc.re(digits) ?? sc.fail('Expected digits'), base);
    const first = num();
    if (sc.eat('-')) return cls([[first, num()]]);
    let s = String.fromCodePoint(first);
    while (sc.eat('.')) s += String.fromCodePoint(num());
    return lit(s);
  };
  const element = (): Expr => {
    let e: Expr;
    const name = sc.re(/[A-Za-z][A-Za-z0-9-]*/y);
    if (name) e = ref(name);
    else if (sc.eat('(')) {
      sc.skip();
      e = alternation();
      sc.expect(')');
    } else if (sc.eat('[')) {
      sc.skip();
      e = opt(alternation());
      sc.expect(']');
    } else if (sc.peek() === '"') e = abnfString(false);
    else if (sc.eat('%')) {
      const flag = sc.peek().toLowerCase();
      if ((flag === 's' || flag === 'i') && sc.peek(1) === '"') {
        sc.pos++;
        e = abnfString(flag === 's');
      } else e = numeric();
    } else if (sc.peek() === '<') {
      const start = sc.pos;
      const end = src.indexOf('>', start);
      if (end < 0) throw new ImportError('Unterminated <prose>', start);
      sc.pos = end + 1;
      notes.add('Prose descriptions in <angle brackets> cannot be checked, so they became "nothing" (empty).');
      e = empty();
    } else sc.fail('Expected an element');
    sc.skip();
    return e;
  };
  const abnfString = (sensitive: boolean): Expr => {
    const s = quoted(sc, false);
    if (sensitive) return str(s);
    if (/[A-Za-z]/.test(s)) notes.add('Quoted strings in ABNF ignore case, so their letters became sets such as [Gg]. Write %s"..." in the ABNF for case-sensitive text.');
    return caseless(s);
  };

  sc.skip();
  while (!sc.eof) {
    const comment = sc.takeComment();
    const at = sc.pos;
    if (base < 0) base = sc.col();
    const name = sc.re(/[A-Za-z][A-Za-z0-9-]*/y) ?? sc.fail('Expected a rule name');
    sc.skip();
    const incremental = sc.eat('=/');
    if (!incremental) sc.expect('=', '"=" or "=/"');
    sc.skip();
    const expr = alternation();
    if (!sc.eof && !boundary()) sc.fail('Expected the next rule');
    const key = name.toLowerCase();
    const prev = byKey.get(key);
    if (prev && !incremental) throw new ImportError(`Rule ${name} is defined twice (use =/ to add alternatives)`, at);
    if (prev) prev.expr = alt(prev.expr, expr);
    else {
      const r: Rule = { name, expr, ...(comment ? { comment } : {}) };
      rules.push(r);
      byKey.set(key, r);
    }
  }
  return rules;
}

function importAbnf(src: string, notes: Notes): Grammar {
  const rules = abnfRules(src, notes);
  const core = new Map(abnfRules(CORE_ABNF, new Set()).map((r) => [r.name.toLowerCase(), r]));
  const defined = new Map(rules.map((r) => [r.name.toLowerCase(), r.name]));
  // rule names are case-insensitive: use each rule's own spelling everywhere,
  // and add the RFC 5234 core rules that are used but not defined
  const queue = rules.slice();
  for (let i = 0; i < queue.length; i++) {
    const r = queue[i];
    r.expr = mapRefs(r.expr, (n) => {
      const k = n.toLowerCase();
      if (defined.has(k)) return defined.get(k)!;
      const c = core.get(k);
      if (!c) return n;
      defined.set(k, c.name);
      const added = { ...c, comment: 'Core rule from RFC 5234.' };
      rules.push(added);
      queue.push(added);
      return c.name;
    });
  }
  return finish(rules, { start: rules[0]?.name, header: 'Imported from ABNF (RFC 5234).' });
}

// ---------------------------------------------------------------------------
// ISO 14977 EBNF

let specialChars: Map<string, number> | undefined;
function specialChar(text: string): number | undefined {
  if (!specialChars) {
    specialChars = new Map();
    const cps = [...Array(0x21).keys(), 0x7f, 0xa0, 0xad, 0x1680, 0x200b, 0x200c, 0x200d, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];
    for (const cp of cps) {
      const n = charName(cp);
      if (n.length > 1 && !n.startsWith('U+')) specialChars.set(n.toLowerCase(), cp);
    }
  }
  const t = text.trim().toLowerCase();
  const u = /^u\+([0-9a-f]{4,6})$/.exec(t);
  return u ? parseInt(u[1], 16) : specialChars.get(t);
}

function importIso(src: string, notes: Notes): Grammar {
  const sc: Scan = new Scan(src, { line: [], block: [['(*', '*)', true]] });
  const rules: Rule[] = [];
  const ENDS = [';', '.', '|', '!', ')', ']', '}', '/)', ':)', ','];
  const atEnd = () => sc.eof || ENDS.some((e) => sc.at(e)) || (sc.at('/') && !sc.at('/)'));
  const metaId = () => {
    const m = sc.re(/[A-Za-z][A-Za-z0-9 \t]*/y);
    return m ? m.trim().replace(/\s+/g, '-') : null;
  };
  const tok = (s: string) => {
    if (!sc.eat(s)) return false;
    sc.skip();
    return true;
  };

  const definitions = (): Expr => {
    const items = [single()];
    while (tok('|') || tok('!') || (!sc.at('/)') && tok('/'))) items.push(single());
    return alt(...items);
  };
  const single = (): Expr => {
    if (atEnd()) return empty();
    const items = [term()];
    while (tok(',')) items.push(term());
    return seq(...items);
  };
  const term = (): Expr => {
    const f = factor();
    if (!tok('-')) return f;
    const ex = atEnd() ? empty() : factor();
    return ex.k === 'empty' ? f : { k: 'except', e: f, not: ex };
  };
  const factor = (): Expr => {
    const n = sc.re(/\d+/y);
    if (n === null) return primary();
    sc.skip();
    if (!tok('*')) sc.fail('Expected "*" after a repetition count');
    return repeat(primary(), +n, +n, notes);
  };
  const close = (a: string, b: string) => {
    if (!tok(a) && !tok(b)) sc.fail(`Expected "${a}"`);
  };
  const primary = (): Expr => {
    if (tok('[') || tok('(/')) {
      const e = definitions();
      close(']', '/)');
      return opt(e);
    }
    if (tok('{') || tok('(:')) {
      const e = definitions();
      close('}', ':)');
      // {...}- is a common extension meaning "one or more"
      const save = sc.pos;
      if (tok('-')) {
        if (atEnd()) return plus(e);
        sc.pos = save;
      }
      return star(e);
    }
    if (tok('(')) {
      const e = definitions();
      if (!tok(')')) sc.fail('Expected ")"');
      return e;
    }
    if (sc.peek() === '?') {
      const start = sc.pos;
      const end = src.indexOf('?', start + 1);
      if (end < 0) throw new ImportError('Unterminated ? special sequence ?', start);
      sc.pos = end + 1;
      sc.skip();
      const cp = specialChar(src.slice(start + 1, end));
      if (cp !== undefined) return lit(String.fromCodePoint(cp));
      notes.add('Special sequences (? ... ?) are free text that cannot be checked, so they became "nothing" (empty).');
      return empty();
    }
    if (sc.peek() === '"' || sc.peek() === "'") {
      const s = quoted(sc, false);
      sc.skip();
      return str(s);
    }
    const name = metaId();
    if (name) {
      sc.skip();
      return ref(name);
    }
    if (atEnd()) return empty();
    return sc.fail('Expected a term');
  };

  sc.skip();
  while (!sc.eof) {
    const comment = sc.takeComment();
    const name = metaId() ?? sc.fail('Expected a rule name');
    sc.skip();
    if (!tok('=')) sc.fail('Expected "="');
    const expr = definitions();
    if (!sc.eat(';') && !sc.eat('.')) sc.fail('Expected ";" at the end of the rule');
    sc.takeComment();
    sc.skip();
    rules.push({ name, expr, ...(comment ? { comment } : {}) });
  }
  return finish(rules, { start: rules[0]?.name, header: 'Imported from ISO 14977 EBNF.' });
}

// ---------------------------------------------------------------------------
// ANTLR 4

function importAntlr(src: string, notes: Notes): Grammar {
  const sc: Scan = new Scan(src, { line: ['//'], block: [['/*', '*/', false]] });
  const ident = () => sc.re(/[A-Za-z_][A-Za-z0-9_]*/y);
  const tok = (s: string) => {
    if (!sc.eat(s)) return false;
    sc.skip();
    return true;
  };
  const need = (s: string) => {
    if (!tok(s)) sc.fail(`Expected "${s}"`);
  };
  const action = () => {
    sc.braces();
    sc.skip();
  };

  let skipped = false;
  /** the rule being read runs code ({...}), or has lexer commands (-> ...) */
  let acts = false;
  let commanded = false;
  /** token rules that run code and have no lexer commands */
  const coded = new Set<string>();
  const alternatives = (): Expr => {
    const items = [alternative()];
    while (tok('|')) items.push(alternative());
    return alt(...items);
  };
  const alternative = (): Expr => {
    const items: Expr[] = [];
    while (!sc.eof && !['|', ';', ')', '->', '#'].some((s) => sc.at(s))) {
      const e = element();
      if (e === undefined) sc.fail('Expected an element');
      if (e) items.push(e);
    }
    for (;;) {
      if (tok('#')) {
        ident() ?? sc.fail('Expected a label');
        sc.skip();
      } else if (tok('->')) commands();
      else break;
    }
    return items.length ? seq(...items) : empty();
  };
  const commands = () => {
    do {
      commanded = true;
      const c = ident() ?? sc.fail('Expected a lexer command');
      sc.skip();
      if (sc.at('(')) {
        const end = src.indexOf(')', sc.pos);
        if (end < 0) sc.fail('Expected ")"');
        sc.pos = end + 1;
        sc.skip();
      }
      if (c === 'skip' || c === 'channel') skipped = true;
      else notes.add('Lexer commands other than skip and channel (such as more, type, mode, pushMode) were ignored.');
    } while (tok(','));
  };
  /** One element. null: something dropped (an action); undefined: no element here. */
  const element = (): Expr | null | undefined => {
    const save = sc.pos;
    if (ident()) {
      sc.skip();
      if (sc.at('+=') || (sc.at('=') && !sc.at('=>'))) tok(sc.at('+=') ? '+=' : '=');
      else sc.pos = save;
    }
    let e = atom();
    if (e === null || e === undefined) return e;
    const k = sc.eat('?') ? 'opt' : sc.eat('*') ? 'star' : sc.eat('+') ? 'plus' : null;
    if (k) {
      if (sc.eat('?')) notes.add('Non-greedy loops (*? +? ??) were treated as ordinary loops; this tool accepts every possible match anyway.');
      e = { k, e };
      sc.skip();
    }
    return e;
  };
  const atom = (): Expr | null | undefined => {
    if (sc.at('{')) {
      action();
      if (tok('?')) notes.add('Semantic predicates {...}? were dropped, so those checks are not made.');
      else {
        acts = true;
        notes.add('Actions {...} were dropped. They do not change what text matches.');
      }
      return null;
    }
    if (sc.at('<')) {
      const end = src.indexOf('>', sc.pos);
      if (end < 0) sc.fail('Expected ">"');
      sc.pos = end + 1;
      sc.skip();
      return null;
    }
    if (tok('(')) {
      // a group may start with its own options, as in ( options { greedy = false; } : ... ) or just ( : ... )
      const back = sc.pos;
      let hasOptions = false;
      if (sc.at('options')) {
        sc.pos += 'options'.length;
        sc.skip();
        if (sc.at('{')) {
          action();
          hasOptions = tok(':');
        }
        if (hasOptions) notes.add('Options on a group, as in ( options { ... } : ... ), were ignored.');
        else sc.pos = back;
      }
      if (!hasOptions) tok(':');
      const e = alternatives();
      need(')');
      return e;
    }
    if (tok('~')) {
      const inner = atom();
      if (!inner) sc.fail('Expected something to negate after "~"');
      return negate(inner);
    }
    if (sc.peek() === "'") {
      const a = quoted(sc, true);
      sc.skip();
      if (tok('..')) {
        if (sc.peek() !== "'") sc.fail('Expected a quoted character');
        const b = quoted(sc, true);
        sc.skip();
        return cls([[a.codePointAt(0)!, b.codePointAt(0)!]]);
      }
      return str(a);
    }
    if (sc.eat('[')) {
      const { ranges } = setBody(sc, false, notes);
      sc.skip();
      return cls(ranges);
    }
    if (sc.at('.') && !sc.at('..')) {
      tok('.');
      return { k: 'any' };
    }
    const name = ident();
    if (name) {
      sc.skip();
      return name === 'EOF' ? { k: 'look', e: { k: 'any' }, neg: true } : ref(name);
    }
    return undefined;
  };
  const negate = (raw: Expr): Expr => {
    const e = normalize(raw);
    const single = (x: Expr): Range[] | null => {
      if (x.k === 'lit' && [...x.v].length === 1) return [one(x.v.codePointAt(0)!)];
      if (x.k === 'class' && !x.neg) return x.ranges;
      return null;
    };
    if (e.k === 'class') return { ...e, neg: !e.neg };
    const parts = (e.k === 'alt' ? e.items : [e]).map(single);
    if (parts.every((p) => p)) return cls(parts.flat() as Range[], true);
    // "any token except these", as in a parser rule's ~(A | B). There are no tokens here, only characters.
    notes.add('"~" on token names (such as ~(A | B) in a parser rule) means "any one token except these" in ANTLR. Here it became "one character that doesn\'t start any of them", because this tool reads characters rather than tokens.');
    return seq({ k: 'look', e, neg: true }, { k: 'any' });
  };

  const rules: Rule[] = [];
  const lexical: string[] = [];
  const fragments = new Set<string>();
  const skipRules: string[] = [];
  let start: string | undefined;
  sc.skip();
  while (!sc.eof) {
    const comment = sc.takeComment();
    if (sc.eat('@')) {
      ident();
      if (sc.eat('::')) ident();
      sc.skip();
      action();
      continue;
    }
    let word = ident() ?? sc.fail('Expected a rule');
    sc.skip();
    if ((word === 'lexer' || word === 'parser') && sc.at('grammar')) {
      word = ident()!;
      sc.skip();
    }
    if (word === 'grammar') {
      ident() ?? sc.fail('Expected the grammar name');
      sc.skip();
      need(';');
      continue;
    }
    if ((word === 'options' || word === 'tokens' || word === 'channels') && sc.at('{')) {
      if (word === 'tokens') notes.add('Token names declared in tokens { ... } have no rules of their own, so they show as undefined.');
      action();
      continue;
    }
    if (word === 'import') {
      notes.add('Imported grammars (import ...) are not included. Import those files separately.');
      while (!sc.eof && !sc.at(';')) sc.pos++;
      need(';');
      continue;
    }
    if (word === 'mode' && !sc.at(':')) {
      notes.add('Lexer modes were flattened: rules from every mode are used everywhere.');
      ident();
      sc.skip();
      need(';');
      continue;
    }
    let fragment = false;
    if (word === 'fragment') {
      fragment = true;
      word = ident() ?? sc.fail('Expected a rule name');
      sc.skip();
    }
    const name = word;
    // parser rule extras before the colon: [args], returns [..], locals [..], options {..}, @init {..}
    while (!sc.at(':')) {
      if (sc.at('[')) sc.brackets();
      else if (sc.at('{')) sc.braces();
      else if (sc.eat('@')) ident();
      else if (!ident() && !sc.eat(',')) sc.fail('Expected ":"');
      sc.skip();
    }
    need(':');
    skipped = false;
    acts = false;
    commanded = false;
    const expr = alternatives();
    need(';');
    while (sc.re(/(catch|finally)\b/y)) {
      sc.skip();
      if (sc.at('[')) sc.brackets();
      sc.skip();
      action();
    }
    sc.takeComment();
    sc.skip();
    rules.push({ name, expr, ...(comment ? { comment } : {}) });
    if (fragment) fragments.add(name);
    if (fragment || /^[A-Z]/.test(name)) lexical.push(name);
    else start ??= name;
    if (skipped) skipRules.push(name);
    if (acts && !commanded) coded.add(name);
  }
  // Some lexers hand whitespace to code (WS : ' '+ { this.processWS(); } ;) instead of skipping it, often
  // to work out indentation. A token rule that runs code, has no lexer commands, matches only whitespace
  // and isn't used by any parser rule is dropped between tokens here too, or no input with a space in it
  // would match. Rules with commands are left alone: -> type(NEWLINE) makes one a token the parser uses.
  const byName = new Map(rules.map((r) => [r.name, r]));
  const used = new Set<string>();
  const collect = (e: Expr) => {
    if (e.k === 'ref') used.add(e.name);
    children(e).forEach(collect);
  };
  for (const r of rules) if (!lexical.includes(r.name)) collect(r.expr);
  const isSpace = (cp: number) => /^\s$/u.test(String.fromCodePoint(cp));
  const onlySpace = (e: Expr, seen: Set<string>): boolean => {
    switch (e.k) {
      case 'lit':
        return e.v.length > 0 && [...e.v].every((c) => isSpace(c.codePointAt(0)!));
      case 'class':
        return !e.neg && e.ranges.every(([a, b]) => b - a < 64 && Array.from({ length: b - a + 1 }, (_, i) => a + i).every(isSpace));
      case 'ref': {
        const r = byName.get(e.name);
        if (!r || seen.has(e.name)) return false;
        return onlySpace(r.expr, new Set([...seen, e.name]));
      }
      case 'seq':
      case 'alt':
      case 'opt':
      case 'star':
      case 'plus':
        return children(e).every((c) => onlySpace(c, seen));
      default:
        return false;
    }
  };
  const handedToCode = rules.filter(
    (r) => coded.has(r.name) && /^[A-Z]/.test(r.name) && !fragments.has(r.name) && !skipRules.includes(r.name) && !used.has(r.name) && onlySpace(r.expr, new Set([r.name])),
  );
  if (handedToCode.length) {
    skipRules.push(...handedToCode.map((r) => r.name));
    const names = handedToCode.map((r) => r.name).join(', ');
    notes.add(
      `${names} ${handedToCode.length > 1 ? 'match' : 'matches'} only whitespace and no parser rule uses ${handedToCode.length > 1 ? 'them' : 'it'}, so ${handedToCode.length > 1 ? 'they are' : 'it is'} dropped between tokens. In ANTLR the lexer's own code handles ${handedToCode.length > 1 ? 'them' : 'it'}, which can mean indentation matters in this language, and that isn't checked here.`,
    );
  }
  let skip: string | undefined;
  if (skipRules.length) {
    skip = 'skip';
    for (let i = 2; rules.some((r) => r.name === skip); i++) skip = `skip${i}`;
    rules.push({ name: skip, expr: star(alt(...skipRules.map(ref))), comment: 'Text the lexer drops between tokens (rules marked -> skip or -> channel(...), and whitespace no parser rule uses).' });
  }
  if (start && lexical.length)
    notes.add("ANTLR's lexer picks one token for each piece of text (the longest match, then the earliest rule). Here a token rule such as an identifier also matches keywords, so a few inputs ANTLR rejects are accepted.");
  return finish(rules, { start: start ?? rules[0]?.name, skip, lexical, header: 'Imported from ANTLR 4.' });
}

// ---------------------------------------------------------------------------
// Peggy / PEG.js

function importPeggy(src: string, notes: Notes): Grammar {
  const sc: Scan = new Scan(src, { line: ['//'], block: [['/*', '*/', false]] });
  const ident = () => sc.re(/[A-Za-z_$][A-Za-z0-9_$]*/y);
  const tok = (s: string) => {
    if (!sc.eat(s)) return false;
    sc.skip();
    return true;
  };
  const atRuleStart = () => {
    const save = sc.pos;
    let yes = false;
    if (ident()) {
      sc.skip();
      if (sc.peek() === '"' || sc.peek() === "'") {
        try {
          quoted(sc, true);
        } catch {
          /* not a display name */
        }
        sc.skip();
      }
      yes = sc.at('=') && !sc.at('==');
    }
    sc.pos = save;
    return yes;
  };

  let inDelimiter = false;
  const choice = (): Expr => {
    const items = [sequence()];
    while (tok('/')) items.push(sequence());
    return alt(...items);
  };
  const sequence = (): Expr => {
    const items: Expr[] = [];
    while (!sc.eof && /[A-Za-z_$"'[.(&!@{]/.test(sc.peek()) && !atRuleStart()) {
      if (sc.at('{')) {
        sc.braces();
        sc.skip();
        notes.add('Actions {...} were dropped. They do not change what text matches.');
        continue;
      }
      items.push(labeled());
    }
    return items.length ? seq(...items) : empty();
  };
  const labeled = (): Expr => {
    tok('@');
    const save = sc.pos;
    if (ident()) {
      sc.skip();
      if (!(sc.at(':') && !sc.at('::'))) sc.pos = save;
      else tok(':');
    }
    return prefixed();
  };
  const prefixed = (): Expr => {
    if (tok('$')) return prefixed();
    const look = sc.peek() === '&' || sc.peek() === '!' ? sc.peek() : null;
    if (look) {
      tok(look);
      if (sc.at('{')) {
        sc.braces();
        sc.skip();
        notes.add('Semantic predicates &{...} and !{...} were dropped, so those checks are not made.');
        return empty();
      }
      return { k: 'look', e: suffixed(), neg: look === '!' };
    }
    return suffixed();
  };
  const bound = (): number | null | undefined => {
    const n = sc.re(/\d+/y);
    if (n !== null) {
      sc.skip();
      return +n;
    }
    if (ident() || (sc.at('{') && (sc.braces(), true))) {
      sc.skip();
      notes.add('Repetition counts that depend on code or labels were treated as "any number".');
      return null;
    }
    return undefined;
  };
  const suffixed = (): Expr => {
    const e = primary();
    if (tok('?')) return opt(e);
    if (tok('*')) return star(e);
    if (tok('+')) return plus(e);
    if (!inDelimiter && tok('|')) {
      let min = bound();
      let max: number | null | undefined;
      if (tok('..')) max = bound() ?? null;
      else max = min === undefined ? sc.fail('Expected a repetition count') : min;
      min = min ?? 0;
      inDelimiter = tok(',');
      const sep = inDelimiter ? choice() : null;
      inDelimiter = false;
      if (!tok('|')) sc.fail('Expected "|"');
      if (!sep) return repeat(e, min, max, notes);
      if (max === 0) return empty();
      const body = seq(e, repeat(seq(sep, e), Math.max(min - 1, 0), max === null ? null : max - 1, notes));
      return min === 0 ? opt(body) : body;
    }
    return e;
  };
  const flagI = () => sc.peek() === 'i' && !/[A-Za-z0-9_$]/.test(sc.peek(1)) && (sc.pos++, true);
  const primary = (): Expr => {
    let e: Expr;
    if (sc.peek() === '"' || sc.peek() === "'") {
      const s = quoted(sc, true);
      e = flagI() ? caseless(s) : str(s);
    } else if (sc.eat('[')) {
      const { ranges, neg } = setBody(sc, true, notes);
      const r = flagI() ? caselessRanges(ranges) : ranges;
      if (!r.length && !neg) sc.fail('An empty set [] matches nothing');
      e = r.length ? cls(r, neg) : { k: 'any' };
    } else if (sc.eat('.')) e = { k: 'any' };
    else if (sc.eat('(')) {
      sc.skip();
      e = choice();
      if (!sc.eat(')')) sc.fail('Expected ")"');
    } else {
      const name = ident();
      if (!name) sc.fail('Expected an expression');
      e = ref(name);
    }
    sc.skip();
    return e;
  };

  sc.skip();
  while (sc.at('{')) {
    sc.braces();
    sc.skip();
  }
  const rules: Rule[] = [];
  while (!sc.eof) {
    const comment = sc.takeComment();
    const name = ident() ?? sc.fail('Expected a rule name');
    sc.skip();
    let display: string | undefined;
    if (sc.peek() === '"' || sc.peek() === "'") {
      display = quoted(sc, true);
      sc.skip();
    }
    if (!tok('=')) sc.fail('Expected "="');
    const expr = choice();
    if (!sc.eof && !tok(';') && !atRuleStart()) sc.fail('Expected the next rule');
    sc.takeComment();
    sc.skip();
    const c = [display, comment].filter(Boolean).join('\n');
    rules.push({ name, expr, ...(c ? { comment: c } : {}) });
  }
  notes.add('PEG choices are ordered (the first alternative that matches wins), while this tool accepts every alternative, so a few inputs can be treated differently.');
  return finish(rules, { start: rules[0]?.name, header: 'Imported from Peggy (PEG.js).' });
}

// ---------------------------------------------------------------------------

const IMPORTERS: Record<ImportFormat, (src: string, notes: Notes) => Grammar> = {
  abnf: importAbnf,
  iso: importIso,
  antlr: importAntlr,
  peggy: importPeggy,
};

export function importGrammar(text: string, format: ImportFormat): ImportResult {
  const notes: Notes = new Set();
  try {
    return { grammar: IMPORTERS[format](text, notes), errors: [], notes: [...notes] };
  } catch (e) {
    if (!(e instanceof ImportError)) throw e;
    const before = text.slice(0, e.at);
    const line = before.split('\n').length;
    const column = e.at - (before.lastIndexOf('\n') + 1) + 1;
    return { grammar: null, errors: [{ line, column, message: e.message }], notes: [...notes] };
  }
}

/** Guess from file extension first (.abnf, .iso/.iso.ebnf, .g4, .peggy/.pegjs, .ebnf -> 'ebnf'), then from content. */
export function detectFormat(fileName: string, text: string): ImportFormat | 'ebnf' {
  const f = fileName.toLowerCase();
  for (const fmt of IMPORT_FORMATS) if (fmt.extensions.some((x) => f.endsWith(x))) return fmt.id;
  if (f.endsWith('.ebnf') || f.endsWith('.json')) return 'ebnf';
  if (/::=/.test(text)) return 'ebnf';
  const score: Record<ImportFormat, number> = { abnf: 0, iso: 0, antlr: 0, peggy: 0 };
  const has = (r: RegExp) => r.test(text);
  if (has(/^\s*(lexer\s+|parser\s+)?grammar\s+\w+\s*;/m)) score.antlr += 5;
  if (has(/^\s*(fragment\s+)?[A-Za-z_]\w*\s*:(?!:)/m)) score.antlr += 2;
  if (has(/->\s*(skip|channel)/)) score.antlr += 3;
  if (has(/%[xdb][0-9A-Fa-f]/i)) score.abnf += 3;
  if (has(/=\//)) score.abnf += 3;
  if (has(/^\s*;/m)) score.abnf += 2;
  if (has(/(^|\s)\d*\*\d*[A-Za-z("]/)) score.abnf += 2;
  if (has(/^[A-Za-z][\w-]*\s*=\s/m)) score.abnf += 1;
  if (has(/\(\*/)) score.iso += 3;
  if (has(/,\s*["'{[(A-Za-z]/) && has(/;\s*$/m)) score.iso += 2;
  if (has(/\{[^}]*\}\s*-/)) score.iso += 1;
  if (has(/\{\s*return\b/)) score.peggy += 3;
  if (has(/\b\w+:[A-Za-z_"'([]/)) score.peggy += 2;
  if (has(/\]\s*[*+?]/) || has(/["']\s*i\b/)) score.peggy += 2;
  if (has(/^\s*\w+\s*("[^"]*"\s*)?=\s/m) && has(/\s\/\s/)) score.peggy += 1;
  const best = (Object.keys(score) as ImportFormat[]).reduce((a, b) => (score[b] > score[a] ? b : a));
  return score[best] > 0 ? best : 'ebnf';
}
