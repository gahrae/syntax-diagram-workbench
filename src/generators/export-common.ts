// Shared helpers for the grammar exporters (Peggy, ANTLR, tree-sitter).

import { Expr, Grammar, Rule, children, startRule } from '../grammar/model';

export interface ExportResult {
  text: string;
  fileName: string;
  /** What the export had to approximate or leave out, for the user to read. */
  notes: string[];
}

/** How each rule is matched, mirroring src/engine/runtime.js. */
export interface Modes {
  rules: Map<string, Rule>;
  start: string | undefined;
  hasSkip: boolean;
  /** Lexical rules: @lexical, @noskip and the @skip rule (minus @syntactic ones). Their value is their text. */
  isLex: (name: string) => boolean;
  isNoSkip: (name: string) => boolean;
  isSyn: (name: string) => boolean;
}

export function modes(g: Grammar): Modes {
  const rules = new Map<string, Rule>();
  for (const r of g.rules) if (!rules.has(r.name)) rules.set(r.name, r);
  const syn = new Set(g.syntactic ?? []);
  const noskip = new Set((g.noskip ?? []).filter((n) => !syn.has(n)));
  const lex = new Set([...g.lexical, ...noskip, ...(g.skip && rules.has(g.skip) ? [g.skip] : [])].filter((n) => !syn.has(n)));
  return {
    rules,
    start: startRule(g),
    hasSkip: !!g.skip && rules.has(g.skip),
    isLex: (n) => lex.has(n),
    isNoSkip: (n) => noskip.has(n),
    isSyn: (n) => syn.has(n),
  };
}

/** Shortest number of characters each rule can match (Infinity if it can never finish). */
export function minLengths(g: Grammar): Map<string, number> {
  const out = new Map<string, number>(g.rules.map((r) => [r.name, Infinity]));
  for (let round = 0; round < 100; round++) {
    let changed = false;
    for (const r of g.rules) {
      const n = minLen(r.expr, out);
      if (n < out.get(r.name)!) {
        out.set(r.name, n);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}

export function minLen(e: Expr, lens: Map<string, number>): number {
  switch (e.k) {
    case 'lit':
      return e.v.length;
    case 'class':
    case 'any':
      return 1;
    case 'ref':
      return lens.get(e.name) ?? Infinity;
    case 'seq':
      return e.items.reduce((n, x) => n + minLen(x, lens), 0);
    case 'alt':
      return Math.min(...e.items.map((x) => minLen(x, lens)));
    case 'plus':
      return minLen(e.e, lens);
    case 'except':
      return minLen(e.e, lens);
    default:
      return 0; // opt, star, look, empty
  }
}

/** Order alternatives longest-first (by the shortest text each can match), keeping the original order for ties. */
export function longestFirst<T>(items: T[], len: (x: T) => number): T[] {
  return items
    .map((x, i) => ({ x, i, n: len(x) }))
    .sort((a, b) => (b.n === a.n ? a.i - b.i : b.n > a.n ? 1 : -1))
    .map((y) => y.x);
}

/** Rules that can start with themselves through other rules (not counting direct self-reference). */
export function indirectLeftRecursion(g: Grammar, lens: Map<string, number>): string[] {
  const first = new Map<string, Set<string>>();
  const leading = (e: Expr, out: Set<string>): boolean => {
    // adds the rules e can start with; returns whether e can match nothing
    switch (e.k) {
      case 'ref':
        out.add(e.name);
        return (lens.get(e.name) ?? 1) === 0;
      case 'seq':
        for (const x of e.items) if (!leading(x, out)) return false;
        return true;
      case 'alt': {
        let n = false;
        for (const x of e.items) n = leading(x, out) || n;
        return n;
      }
      case 'opt':
      case 'star':
        leading(e.e, out);
        return true;
      case 'plus':
        return leading(e.e, out);
      case 'except':
        return leading(e.e, out);
      case 'look':
      case 'empty':
        return true;
      default:
        return minLen(e, lens) === 0;
    }
  };
  for (const r of g.rules) {
    const s = new Set<string>();
    leading(r.expr, s);
    first.set(r.name, s);
  }
  const out: string[] = [];
  for (const r of g.rules) {
    const seen = new Set<string>();
    const stack = [...(first.get(r.name) ?? [])].filter((n) => n !== r.name);
    while (stack.length) {
      const n = stack.pop()!;
      if (n === r.name) {
        out.push(r.name);
        break;
      }
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(first.get(n) ?? []));
    }
  }
  return out;
}

export function nullable(e: Expr, lens: Map<string, number>): boolean {
  return minLen(e, lens) === 0;
}

/** Every rule referenced from e. */
export function refNames(e: Expr, out = new Set<string>()): Set<string> {
  if (e.k === 'ref') out.add(e.name);
  for (const c of children(e)) refNames(c, out);
  return out;
}

export function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

export const pascalCase = (name: string) => words(name).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
export const camelCase = (name: string) => {
  const p = pascalCase(name);
  return p ? p[0].toLowerCase() + p.slice(1) : p;
};
export const snakeCase = (name: string) => words(name).map((w) => w.toLowerCase()).join('_');
export const upperSnake = (name: string) => words(name).map((w) => w.toUpperCase()).join('_');

/** Hands out unique identifiers. */
export class Names {
  private used = new Set<string>();
  constructor(reserved: Iterable<string> = []) {
    for (const r of reserved) this.used.add(r);
  }
  take(want: string): string {
    let n = want;
    for (let i = 2; this.used.has(n); i++) n = `${want}_${i}`;
    this.used.add(n);
    return n;
  }
}

/** A \uXXXX escape (or a surrogate pair for characters above #xFFFF). */
export function uEscape(cp: number): string {
  const hex = (n: number) => '\\u' + n.toString(16).toUpperCase().padStart(4, '0');
  if (cp <= 0xffff) return hex(cp);
  const v = cp - 0x10000;
  return hex(0xd800 + (v >> 10)) + hex(0xdc00 + (v & 0x3ff));
}

/** A double- or single-quoted string literal with escapes understood by JavaScript, Peggy and ANTLR. */
export function quote(s: string, q: '"' | "'"): string {
  let out = q;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (ch === q || ch === '\\') out += '\\' + ch;
    else if (cp === 10) out += '\\n';
    else if (cp === 13) out += '\\r';
    else if (cp === 9) out += '\\t';
    else if (cp >= 0x20 && cp < 0x7f) out += ch;
    else out += uEscape(cp);
  }
  return out + q;
}

export function commentLines(text: string | undefined, prefix: string): string {
  if (!text) return '';
  return (
    text
      .split('\n')
      .map((l) => (prefix + ' ' + l).trimEnd())
      .join('\n') + '\n'
  );
}
