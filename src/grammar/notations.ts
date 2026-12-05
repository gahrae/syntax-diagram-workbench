// Read-only views of a grammar in other notations.
//
// - BNF: classic Backus-Naur Form. It has no grouping or repetition, so
//   optional parts, repetitions and nested choices become helper rules.
// - ISO EBNF: ISO/IEC 14977, with {repetition} and [option].
// - ABNF: Augmented BNF (RFC 5234, with RFC 7405 %s"" for case-sensitive strings).

import { printGrammar } from './ebnf';
import { Expr, Grammar, Range, Rule, charName, classSize, effectiveRanges, MAX_CP } from './model';

export type Notation = 'ebnf' | 'iso' | 'bnf' | 'abnf';

export const NOTATIONS: { id: Notation; label: string; description: string }[] = [
  { id: 'ebnf', label: 'EBNF (W3C)', description: 'The editable notation, in the style of the XML and W3C specifications.' },
  { id: 'iso', label: 'ISO EBNF', description: 'ISO/IEC 14977 Extended BNF: [ ] option, { } repetition, comma for sequence, semicolon ends a rule.' },
  { id: 'bnf', label: 'BNF', description: 'Plain Backus-Naur Form. Optional and repeated parts become extra helper rules.' },
  { id: 'abnf', label: 'ABNF', description: 'Augmented BNF from RFC 5234, used by many internet standards. Plain "strings" are case-insensitive in ABNF, so case-sensitive ones use %s"...".' },
];

export interface PrintOptions {
  /** Start BNF with the lines explaining its notes and "" (default true). Off when printing rules one at a time. */
  intro?: boolean;
}

export function printNotation(g: Grammar, n: Notation, opts: PrintOptions = {}): string {
  switch (n) {
    case 'ebnf':
      return printGrammar(g);
    case 'iso':
      return printIso(g);
    case 'bnf':
      return printBnf(g, opts.intro ?? true);
    case 'abnf':
      return printAbnf(g);
  }
}

function settingsNote(g: Grammar, prefix: string, suffix = ''): string[] {
  const lines: string[] = [];
  if (g.start) lines.push(`${prefix}start rule: ${g.start}${suffix}`);
  if (g.skip)
    lines.push(`${prefix}"${g.skip}" may appear between the tokens of non-lexical rules${suffix}`);
  if (g.lexical.length) lines.push(`${prefix}lexical (token) rules: ${g.lexical.join(', ')}${suffix}`);
  if (g.noskip?.length) lines.push(`${prefix}used without skipping first: ${g.noskip.join(', ')}${suffix}`);
  if (g.syntactic?.length) lines.push(`${prefix}skip between tokens even inside lexical rules: ${g.syntactic.join(', ')}${suffix}`);
  return lines;
}

function commentLines(text: string | undefined, prefix: string, suffix = ''): string[] {
  if (!text) return [];
  return text.split('\n').map((l) => `${prefix}${l}${suffix}`.replace(/\s+$/, ''));
}

// ---------------------------------------------------------------------------
// ISO 14977

function isoTerminal(v: string): string {
  // ISO terminals cannot contain the quote that delimits them, and have no escapes.
  const parts: string[] = [];
  let buf = '';
  const flush = () => {
    if (!buf) return;
    parts.push(buf.includes("'") ? '"' + buf + '"' : "'" + buf + "'");
    buf = '';
  };
  for (const ch of v) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x20 || cp === 0x7f) {
      flush();
      parts.push(`? ${charName(cp)} ?`);
    } else if (buf.includes("'") && ch === '"') {
      flush();
      buf = ch;
    } else buf += ch;
  }
  flush();
  return parts.join(', ');
}

function rangeText(r: Range): string {
  const show = (cp: number) => (cp < 0x21 || cp === 0x7f || cp > 0xfffe ? 'U+' + cp.toString(16).toUpperCase().padStart(4, '0') : String.fromCodePoint(cp));
  return r[0] === r[1] ? show(r[0]) : `${show(r[0])} to ${show(r[1])}`;
}

function classDescription(e: { ranges: Range[]; neg: boolean }): string {
  const list = e.ranges.map(rangeText).join(', ');
  return e.neg ? `any character except ${list}` : `one of ${list}`;
}

/** Expand a small class into its characters, or return undefined if too large. */
function classChars(e: { ranges: Range[]; neg: boolean }, limit = 64): number[] | undefined {
  if (e.neg || classSize(e.ranges) > limit) return undefined;
  const out: number[] = [];
  for (const [a, b] of e.ranges) for (let c = a; c <= b; c++) out.push(c);
  return out;
}

function iso(e: Expr, ctx = 0): string {
  const wrap = (s: string, own: number) => (own < ctx ? '( ' + s + ' )' : s);
  switch (e.k) {
    case 'lit': {
      const t = isoTerminal(e.v);
      return t.includes(', ') ? wrap(t, 1) : t;
    }
    case 'ref':
      return e.name;
    case 'any':
      return '? any character ?';
    case 'class': {
      const chars = classChars(e, 20);
      if (chars) return wrap(chars.map((c) => isoTerminal(String.fromCodePoint(c))).join(' | '), 0);
      return `? ${classDescription(e)} ?`;
    }
    case 'empty':
      return '';
    case 'seq':
      return wrap(e.items.map((x) => iso(x, 2)).join(', '), 1);
    case 'alt':
      return wrap(e.items.map((x) => iso(x, 1)).join(' | '), 0);
    case 'opt':
      return '[ ' + iso(e.e) + ' ]';
    case 'star':
      return '{ ' + iso(e.e) + ' }';
    case 'plus': {
      const inner = iso(e.e, 2);
      return wrap(inner + ', { ' + iso(e.e) + ' }', 1);
    }
    case 'except':
      return wrap(iso(e.e, 3) + ' - ' + iso(e.not, 3), 2);
    case 'look':
      // ISO EBNF has no lookahead; a special sequence describes it
      return `? ${e.neg ? 'not followed by' : 'followed by'} ${iso(e.e).replace(/\?/g, '')} ?`;
  }
}

function printIso(g: Grammar): string {
  const out: string[] = [];
  out.push(...commentLines(g.header, '(* ', ' *)'));
  out.push(...settingsNote(g, '(* ', ' *)'));
  if (out.length) out.push('');
  for (const r of g.rules) {
    out.push(...commentLines(r.comment, '(* ', ' *)'));
    if (r.expr.k === 'alt' && r.expr.items.length > 3) {
      const pad = ' '.repeat(r.name.length + 1);
      out.push(`${r.name} = ` + r.expr.items.map((x) => iso(x, 1)).join(`\n${pad}| `) + ' ;');
    } else out.push(`${r.name} = ${iso(r.expr)} ;`);
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// BNF

function bnfTerminal(v: string): string {
  if (!v.includes('"')) return '"' + v.replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r') + '"';
  return "'" + v + "'";
}

function printBnf(g: Grammar, intro: boolean): string {
  const out: string[] = [];
  const notes: string[] = [];
  const existing = new Set(g.rules.map((r) => r.name));
  const helpers: { name: string; body: string[] }[] = [];
  const helperCount = new Map<string, number>();
  const specials = new Map<string, string>();

  const newName = (base: string, kind: string) => {
    const key = `${base}-${kind}`;
    const n = (helperCount.get(key) ?? 0) + 1;
    helperCount.set(key, n);
    let name = n === 1 ? key : `${key}-${n}`;
    while (existing.has(name)) name += "'";
    existing.add(name);
    return name;
  };

  // returns a list of alternatives, each a list of symbols
  const alts = (e: Expr, owner: string): string[] => {
    if (e.k === 'alt') return e.items.map((x) => symbols(x, owner).join(' ') || '""');
    if (e.k === 'class') {
      const chars = classChars(e);
      if (chars) return chars.map((c) => bnfTerminal(String.fromCodePoint(c)));
    }
    return [symbols(e, owner).join(' ') || '""'];
  };

  const helper = (owner: string, kind: string, body: string[]) => {
    const name = newName(owner, kind);
    helpers.push({ name, body });
    return `<${name}>`;
  };

  const symbols = (e: Expr, owner: string): string[] => {
    switch (e.k) {
      case 'lit':
        return [bnfTerminal(e.v)];
      case 'ref':
        return [`<${e.name}>`];
      case 'empty':
        return [];
      case 'seq':
        return e.items.flatMap((x) => symbols(x, owner));
      case 'alt':
        return [helper(owner, 'choice', alts(e, owner))];
      case 'class': {
        const chars = classChars(e);
        if (chars && chars.length === 1) return [bnfTerminal(String.fromCodePoint(chars[0]))];
        if (chars) return [helper(owner, 'char', alts(e, owner))];
        const desc = classDescription(e);
        let name = specials.get(desc);
        if (!name) {
          name = newName(owner, 'char');
          specials.set(desc, name);
          notes.push(`<${name}> is ${desc}`);
        }
        return [`<${name}>`];
      }
      case 'any': {
        let name = specials.get('any');
        if (!name) {
          name = existing.has('any-character') ? newName('any', 'character') : 'any-character';
          existing.add(name);
          specials.set('any', name);
          notes.push(`<${name}> is any single character`);
        }
        return [`<${name}>`];
      }
      case 'opt': {
        const inner = alts(e.e, owner);
        return [helper(owner, 'opt', ['""', ...inner])];
      }
      case 'star':
      case 'plus': {
        const inner = symbols(e.e, owner).join(' ') || '""';
        const name = newName(owner, 'repeat');
        helpers.push({ name, body: [e.k === 'star' ? '""' : inner, `${inner} <${name}>`] });
        return [`<${name}>`];
      }
      case 'look': {
        const name = newName(owner, 'check');
        notes.push(`<${name}> matches nothing, and only where the text ahead ${e.neg ? 'does not match' : 'matches'} ${symbols(e.e, owner).join(' ') || '""'}`);
        helpers.push({ name, body: ['""'] });
        return [`<${name}>`];
      }
      case 'except': {
        const base = symbols(e.e, owner);
        const desc = `${base.join(' ')} excluding anything that matches ${symbols(e.not, owner).join(' ')}`;
        const name = newName(owner, 'except');
        notes.push(`<${name}> is ${desc}`);
        helpers.push({ name, body: [base.join(' ')] });
        return [`<${name}>`];
      }
    }
  };

  const lines: string[] = [];
  const emit = (name: string, body: string[], comment?: string) => {
    lines.push(...commentLines(comment, '; '));
    const head = `<${name}> ::= `;
    lines.push(head + body.join(`\n${' '.repeat(head.length - 2)}| `));
  };
  for (const r of g.rules) {
    const body = alts(r.expr, r.name);
    emit(r.name, body, r.comment);
    for (const h of helpers.splice(0)) emit(h.name, h.body);
  }

  if (intro) {
    out.push('; Plain BNF. Lines starting with ";" are notes, not part of the grammar.');
    out.push('; "" stands for the empty string.');
  }
  out.push(...commentLines(g.header, '; '));
  out.push(...settingsNote(g, '; '));
  out.push(...notes.map((n) => '; ' + n));
  if (out.length) out.push('');
  out.push(...lines);
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// ABNF

function abnfName(n: string): string {
  let s = n.replace(/_/g, '-');
  if (!/^[A-Za-z]/.test(s)) s = 'r-' + s;
  return s;
}

function hexByte(cp: number) {
  return cp.toString(16).toUpperCase().padStart(2, '0');
}

function abnfTerminal(v: string): string {
  // Quoted strings may contain %x20-21 and %x23-7E only.
  const parts: string[] = [];
  let buf = '';
  const flush = () => {
    if (!buf) return;
    parts.push((/[A-Za-z]/.test(buf) ? '%s"' : '"') + buf + '"');
    buf = '';
  };
  for (const ch of v) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x20 && cp <= 0x7e && cp !== 0x22) buf += ch;
    else {
      flush();
      parts.push('%x' + hexByte(cp));
    }
  }
  flush();
  return parts.join(' ');
}

function abnfRanges(ranges: Range[]): string {
  const parts = ranges.map(([a, b]) => (a === b ? '%x' + hexByte(a) : `%x${hexByte(a)}-${hexByte(b)}`));
  return parts.length === 1 ? parts[0] : '( ' + parts.join(' / ') + ' )';
}

function abnf(e: Expr, ctx = 0): string {
  const wrap = (s: string, own: number) => (own < ctx ? '( ' + s + ' )' : s);
  switch (e.k) {
    case 'lit': {
      const s = abnfTerminal(e.v);
      return s.includes(' ') ? wrap(s, 1) : s;
    }
    case 'ref':
      return abnfName(e.name);
    case 'any':
      return `%x00-${hexByte(MAX_CP)}`;
    case 'class': {
      const s = abnfRanges(effectiveRanges(e));
      return s;
    }
    case 'empty':
      return '""';
    case 'seq':
      return wrap(e.items.map((x) => abnf(x, 2)).join(' '), 1);
    case 'alt':
      return wrap(e.items.map((x) => abnf(x, 1)).join(' / '), 0);
    case 'opt':
      return '[ ' + abnf(e.e) + ' ]';
    case 'star':
      return '*' + abnf(e.e, 3);
    case 'plus':
      return '1*' + abnf(e.e, 3);
    case 'except':
      // ABNF has no exception operator; the note above the rule explains it.
      return abnf(e.e, ctx);
    case 'look':
      // nor lookahead: it matches nothing, and the note above the rule explains the condition
      return '""';
  }
}

function exceptNotes(e: Expr, out: string[]) {
  if (e.k === 'except') out.push(`; (${printExceptText(e)})`);
  if (e.k === 'look') out.push(`; ("" here only matches when the text ahead ${e.neg ? 'does not match' : 'matches'} ${abnf(e.e)}; ABNF has no lookahead)`);
  const kids = e.k === 'seq' || e.k === 'alt' ? e.items : e.k === 'opt' || e.k === 'star' || e.k === 'plus' ? [e.e] : e.k === 'except' ? [e.e] : [];
  kids.forEach((k) => exceptNotes(k, out));
}

function printExceptText(e: Extract<Expr, { k: 'except' }>) {
  return `${abnf(e.e)} must not match ${abnf(e.not)}, which ABNF cannot express`;
}

function printAbnf(g: Grammar): string {
  const out: string[] = [];
  out.push(...commentLines(g.header, '; '));
  out.push(...settingsNote(g, '; '));
  if (out.length) out.push('');
  const width = Math.min(24, Math.max(...g.rules.map((r) => abnfName(r.name).length), 0));
  for (const r of g.rules as Rule[]) {
    out.push(...commentLines(r.comment, '; '));
    exceptNotes(r.expr, out);
    const name = abnfName(r.name).padEnd(width);
    if (r.expr.k === 'alt' && r.expr.items.length > 3) {
      out.push(`${name} = ` + r.expr.items.map((x) => abnf(x, 1)).join(`\n${' '.repeat(width + 1)}/ `));
    } else out.push(`${name} = ${abnf(r.expr)}`);
  }
  return out.join('\n') + '\n';
}
