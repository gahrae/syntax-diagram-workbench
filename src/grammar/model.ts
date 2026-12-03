// The grammar model shared by the text editor, the diagram editor, the
// notation printers, the in-browser tester and the code generators.

export type Range = [number, number]; // inclusive code point range

export type Expr =
  | { k: 'lit'; v: string } // terminal string
  | { k: 'ref'; name: string } // nonterminal (rule reference)
  | { k: 'class'; ranges: Range[]; neg: boolean } // character class [a-z] / [^"]
  | { k: 'any' } // any single character
  | { k: 'seq'; items: Expr[] }
  | { k: 'alt'; items: Expr[] }
  | { k: 'opt'; e: Expr } // x?
  | { k: 'star'; e: Expr } // x*
  | { k: 'plus'; e: Expr } // x+
  | { k: 'except'; e: Expr; not: Expr } // x - y
  | { k: 'look'; e: Expr; neg: boolean } // &x (followed by x) or !x (not followed by x); matches nothing
  | { k: 'empty' };

export interface Rule {
  name: string;
  expr: Expr;
  comment?: string;
}

export interface Grammar {
  rules: Rule[];
  /** Rule that a whole input must match. Defaults to the first rule. */
  start?: string;
  /** Rule matched (and ignored) between tokens in syntactic rules, e.g. whitespace. */
  skip?: string;
  /** Lexical (token) rules: no skipping happens inside them. */
  lexical: string[];
  /** Lexical rules used without skipping first, so they can see whitespace (e.g. line breaks). */
  noskip?: string[];
  /** Rules that switch back to syntactic mode (skipping between tokens) even inside a lexical rule. */
  syntactic?: string[];
  /** Comment at the top of the file. */
  header?: string;
}

export type Path = number[];

export const lit = (v: string): Expr => ({ k: 'lit', v });
export const ref = (name: string): Expr => ({ k: 'ref', name });
export const seq = (...items: Expr[]): Expr => ({ k: 'seq', items });
export const alt = (...items: Expr[]): Expr => ({ k: 'alt', items });
export const opt = (e: Expr): Expr => ({ k: 'opt', e });
export const star = (e: Expr): Expr => ({ k: 'star', e });
export const plus = (e: Expr): Expr => ({ k: 'plus', e });
export const empty = (): Expr => ({ k: 'empty' });

export function startRule(g: Grammar): string | undefined {
  if (g.start && g.rules.some((r) => r.name === g.start)) return g.start;
  return g.rules[0]?.name;
}

export function children(e: Expr): Expr[] {
  switch (e.k) {
    case 'seq':
    case 'alt':
      return e.items;
    case 'opt':
    case 'star':
    case 'plus':
    case 'look':
      return [e.e];
    case 'except':
      return [e.e, e.not];
    default:
      return [];
  }
}

export function withChildren(e: Expr, kids: Expr[]): Expr {
  switch (e.k) {
    case 'seq':
    case 'alt':
      return { ...e, items: kids };
    case 'opt':
    case 'star':
    case 'plus':
    case 'look':
      return { ...e, e: kids[0] ?? empty() };
    case 'except':
      return { ...e, e: kids[0] ?? empty(), not: kids[1] ?? empty() };
    default:
      return e;
  }
}

export function getAt(e: Expr, path: Path): Expr | undefined {
  let cur: Expr | undefined = e;
  for (const i of path) {
    if (!cur) return undefined;
    cur = children(cur)[i];
  }
  return cur;
}

export function replaceAt(e: Expr, path: Path, repl: Expr): Expr {
  if (path.length === 0) return repl;
  const kids = children(e).slice();
  const [i, ...rest] = path;
  kids[i] = replaceAt(kids[i], rest, repl);
  return withChildren(e, kids);
}

export function walk(e: Expr, fn: (e: Expr) => void): void {
  fn(e);
  for (const c of children(e)) walk(c, fn);
}

export function refsIn(e: Expr): Set<string> {
  const out = new Set<string>();
  walk(e, (x) => {
    if (x.k === 'ref') out.add(x.name);
  });
  return out;
}

export function renameRefs(e: Expr, from: string, to: string): Expr {
  if (e.k === 'ref') return e.name === from ? { k: 'ref', name: to } : e;
  const kids = children(e);
  if (!kids.length) return e;
  return withChildren(
    e,
    kids.map((c) => renameRefs(c, from, to)),
  );
}

export function exprEquals(a: Expr, b: Expr): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Flatten nested sequences/choices and drop trivial wrappers. */
export function normalize(e: Expr): Expr {
  switch (e.k) {
    case 'seq': {
      const items: Expr[] = [];
      for (const c of e.items.map(normalize)) {
        if (c.k === 'seq') items.push(...c.items);
        else if (c.k !== 'empty') items.push(c);
      }
      if (items.length === 0) return empty();
      if (items.length === 1) return items[0];
      return { k: 'seq', items };
    }
    case 'alt': {
      const items: Expr[] = [];
      for (const c of e.items.map(normalize)) {
        if (c.k === 'alt') items.push(...c.items);
        else items.push(c);
      }
      if (items.length === 0) return empty();
      if (items.length === 1) return items[0];
      return { k: 'alt', items };
    }
    case 'opt':
    case 'star':
    case 'plus': {
      const inner = normalize(e.e);
      if (inner.k === 'empty') return inner;
      return { ...e, e: inner };
    }
    case 'except':
      return { k: 'except', e: normalize(e.e), not: normalize(e.not) };
    case 'look':
      return { ...e, e: normalize(e.e) };
    default:
      return e;
  }
}

export function cloneGrammar(g: Grammar): Grammar {
  return JSON.parse(JSON.stringify(g));
}

// ---------------------------------------------------------------------------
// Static checks

export interface Problem {
  severity: 'error' | 'warning';
  message: string;
  rule?: string;
}

export function checkGrammar(g: Grammar): Problem[] {
  const problems: Problem[] = [];
  const names = new Set<string>();
  for (const r of g.rules) {
    if (names.has(r.name)) problems.push({ severity: 'error', rule: r.name, message: `Rule "${r.name}" is defined more than once.` });
    names.add(r.name);
  }
  const used = new Set<string>();
  for (const r of g.rules) {
    for (const n of refsIn(r.expr)) {
      used.add(n);
      if (!names.has(n)) problems.push({ severity: 'error', rule: r.name, message: `"${r.name}" refers to undefined rule "${n}".` });
    }
  }
  if (g.start && !names.has(g.start)) problems.push({ severity: 'error', message: `@start rule "${g.start}" is not defined.` });
  if (g.skip && !names.has(g.skip)) problems.push({ severity: 'error', message: `@skip rule "${g.skip}" is not defined.` });
  for (const [dir, list] of [['lexical', g.lexical], ['noskip', g.noskip ?? []], ['syntactic', g.syntactic ?? []]] as const) {
    for (const l of list) if (!names.has(l)) problems.push({ severity: 'warning', message: `@${dir} rule "${l}" is not defined.` });
  }
  const start = startRule(g);
  for (const r of g.rules) {
    if (r.name !== start && r.name !== g.skip && !used.has(r.name)) {
      problems.push({ severity: 'warning', rule: r.name, message: `Rule "${r.name}" is never used.` });
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Character helpers shared by printers

const CHAR_NAMES: Record<number, string> = {
  0: 'null',
  9: 'tab',
  10: 'line feed',
  11: 'vertical tab',
  12: 'form feed',
  13: 'carriage return',
  32: 'space',
  0x7f: 'delete',
  0xa0: 'no-break space',
  0xad: 'soft hyphen',
  0x1680: 'Ogham space mark',
  0x200b: 'zero-width space',
  0x200c: 'zero-width non-joiner',
  0x200d: 'zero-width joiner',
  0x2028: 'line separator',
  0x2029: 'paragraph separator',
  0x202f: 'narrow no-break space',
  0x205f: 'medium mathematical space',
  0x3000: 'ideographic space',
  0xfeff: 'byte order mark',
};

/** True for characters that are invisible or hard to recognise when printed. */
export function isSpecialChar(cp: number): boolean {
  return cp in CHAR_NAMES || /[\p{C}\p{Z}]/u.test(String.fromCodePoint(cp));
}

export function charName(cp: number): string {
  if (CHAR_NAMES[cp]) return CHAR_NAMES[cp];
  if (cp >= 0x2000 && cp <= 0x200a) return 'Unicode space';
  if (isSpecialChar(cp)) return 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
  return String.fromCodePoint(cp);
}

const hexName = (cp: number) => '#x' + cp.toString(16).toUpperCase();

/**
 * Plain-language notes on the special characters in a set or string, for
 * tooltips: "#x2028 line separator, #x2029 paragraph separator". Empty when
 * every character is ordinary and visible.
 */
export function explainChars(ranges: Range[], max = 12): string {
  const notes: string[] = [];
  // short runs such as #x2028-#x2029 read better one by one
  const split = normalizeRanges(ranges).flatMap(([a, b]): Range[] => (b - a < 3 ? Array.from({ length: b - a + 1 }, (_, i) => [a + i, a + i]) : [[a, b]]));
  for (const [a, b] of split) {
    if (a === b) {
      if (isSpecialChar(a)) notes.push(`${hexName(a)} ${charName(a)}`);
    } else if (a > 0x7e || b > 0x7e || isSpecialChar(a) || isSpecialChar(b)) {
      const show = (cp: number) => (isSpecialChar(cp) ? charName(cp) : String.fromCodePoint(cp));
      const what = charName(a) === charName(b) ? `${charName(a)}s` : `${show(a)} to ${show(b)}`;
      notes.push(`${hexName(a)} to ${hexName(b)} (${what})`);
    }
  }
  if (notes.length > max) return notes.slice(0, max).join(', ') + `, and ${notes.length - max} more`;
  return notes.join(', ');
}

export function classSize(ranges: Range[]): number {
  return ranges.reduce((n, [a, b]) => n + (b - a + 1), 0);
}

export const MAX_CP = 0x10ffff;

export function normalizeRanges(ranges: Range[]): Range[] {
  const sorted = ranges.map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as Range).sort((x, y) => x[0] - y[0]);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

export function complementRanges(ranges: Range[]): Range[] {
  const out: Range[] = [];
  let next = 0;
  for (const [a, b] of normalizeRanges(ranges)) {
    if (a > next) out.push([next, a - 1]);
    next = b + 1;
  }
  if (next <= MAX_CP) out.push([next, MAX_CP]);
  return out;
}

/** Positive ranges a class actually matches. */
export function effectiveRanges(e: { ranges: Range[]; neg: boolean }): Range[] {
  return e.neg ? complementRanges(e.ranges) : normalizeRanges(e.ranges);
}
