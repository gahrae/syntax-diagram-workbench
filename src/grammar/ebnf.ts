// Parser and printer for the editable grammar notation.
//
// The notation is W3C-style EBNF (as used in the XML spec) plus three
// directives that the tester and validators need:
//
//   @start program          rule a whole input must match
//   @skip  whitespace       rule skipped between tokens in syntactic rules
//   @lexical name number    token rules (no skipping inside them)
//
//   name      ::= expr
//   "text" / 'text'        terminal string
//   #x41                    single character by code point
//   [a-z_$] / [^"\\]        character class (#xNN and \n \t \r \\ \] escapes allowed)
//   .                       any character
//   ()                      empty
//   a b                     sequence
//   a | b                   choice
//   a? a* a+                optional, zero or more, one or more
//   a - b                   a, but not something that also matches b
//   &a / !a                 followed by a / not followed by a (matches nothing itself)
//   @noskip name            lexical rule used without skipping whitespace first
//   @syntactic name         rule that skips between tokens even inside a lexical rule
//   /* comment */  // comment

import { Expr, Grammar, Range, Rule, normalizeRanges } from './model';

export interface SyntaxError {
  message: string;
  from: number;
  to: number;
}

export interface ParseResult {
  grammar?: Grammar;
  errors: SyntaxError[];
  /** Offsets of each rule's name in the source, used for navigation. */
  ruleOffsets: Record<string, number>;
}

type Tok =
  | { t: 'name'; v: string; from: number; to: number }
  | { t: 'def'; from: number; to: number }
  | { t: 'op'; v: string; from: number; to: number }
  | { t: 'str'; v: string; from: number; to: number }
  | { t: 'class'; ranges: Range[]; neg: boolean; from: number; to: number }
  | { t: 'hex'; v: number; from: number; to: number }
  | { t: 'any'; from: number; to: number }
  | { t: 'pragma'; v: string; from: number; to: number }
  | { t: 'comment'; v: string; from: number; to: number; blankBefore: boolean }
  | { t: 'eof'; from: number; to: number };

class ParseError extends Error {
  constructor(
    message: string,
    public from: number,
    public to: number,
  ) {
    super(message);
  }
}

const isNameStart = (c: string) => /[A-Za-z_]/.test(c);
const isNameChar = (c: string) => /[A-Za-z0-9_]/.test(c);

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let lastNewlines = 2;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') {
      lastNewlines++;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const from = i;
    const blankBefore = lastNewlines >= 2;
    lastNewlines = 0;
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new ParseError('Unterminated comment', from, src.length);
      toks.push({ t: 'comment', v: cleanBlockComment(src.slice(i + 2, end)), from, to: end + 2, blankBefore });
      i = end + 2;
      continue;
    }
    if (src.startsWith('//', i)) {
      let end = src.indexOf('\n', i);
      if (end < 0) end = src.length;
      const text = src.slice(i + 2, end).replace(/^ /, '');
      const prev = toks[toks.length - 1];
      // merge consecutive line comments into one
      if (prev && prev.t === 'comment' && !blankBefore && /^\s*\/\//.test(src.slice(prev.from, prev.to))) {
        prev.v += '\n' + text;
        prev.to = end;
      } else toks.push({ t: 'comment', v: text, from, to: end, blankBefore });
      i = end;
      continue;
    }
    if (c === '@') {
      let end = src.indexOf('\n', i);
      if (end < 0) end = src.length;
      toks.push({ t: 'pragma', v: src.slice(i + 1, end).trim(), from, to: end });
      i = end;
      continue;
    }
    if (src.startsWith('::=', i)) {
      toks.push({ t: 'def', from, to: i + 3 });
      i += 3;
      continue;
    }
    if (isNameStart(c)) {
      let j = i + 1;
      while (j < src.length && (isNameChar(src[j]) || (src[j] === '-' && j + 1 < src.length && isNameChar(src[j + 1])))) j++;
      toks.push({ t: 'name', v: src.slice(i, j), from, to: j });
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j++;
      if (src[j] !== c) throw new ParseError('Unterminated string', from, j);
      toks.push({ t: 'str', v: src.slice(i + 1, j), from, to: j + 1 });
      i = j + 1;
      continue;
    }
    if (c === '#' && src[i + 1] === 'x') {
      const m = /^#x([0-9A-Fa-f]+)/.exec(src.slice(i));
      if (!m) throw new ParseError('Expected hex digits after #x', from, i + 2);
      toks.push({ t: 'hex', v: parseInt(m[1], 16), from, to: i + m[0].length });
      i += m[0].length;
      continue;
    }
    if (c === '[') {
      const { ranges, neg, end } = readClass(src, i);
      toks.push({ t: 'class', ranges, neg, from, to: end });
      i = end;
      continue;
    }
    if (c === '.') {
      toks.push({ t: 'any', from, to: i + 1 });
      i++;
      continue;
    }
    if ('|()?*+-;&!'.includes(c)) {
      toks.push({ t: 'op', v: c, from, to: i + 1 });
      i++;
      continue;
    }
    throw new ParseError(`Unexpected character "${c}"`, from, from + 1);
  }
  toks.push({ t: 'eof', from: src.length, to: src.length });
  return toks;
}

function cleanBlockComment(body: string): string {
  const lines = body.split('\n').map((l) => l.replace(/^\s*\* ?/, '').replace(/\s+$/, ''));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.map((l, i) => (i === 0 ? l.trim() : l)).join('\n');
}

function readClass(src: string, start: number): { ranges: Range[]; neg: boolean; end: number } {
  let i = start + 1;
  let neg = false;
  if (src[i] === '^') {
    neg = true;
    i++;
  }
  const ranges: Range[] = [];
  const readChar = (): number => {
    const c = src[i];
    if (c === undefined || c === '\n') throw new ParseError('Unterminated character class', start, i);
    if (c === '#' && src[i + 1] === 'x') {
      const m = /^#x([0-9A-Fa-f]+)/.exec(src.slice(i));
      if (m) {
        i += m[0].length;
        return parseInt(m[1], 16);
      }
    }
    if (c === '\\') {
      const n = src[i + 1];
      const simple: Record<string, number> = { n: 10, t: 9, r: 13, f: 12, v: 11, '0': 0 };
      if (n in simple) {
        i += 2;
        return simple[n];
      }
      if (n === 'u') {
        const m = /^\\u\{([0-9A-Fa-f]+)\}|^\\u([0-9A-Fa-f]{4})/.exec(src.slice(i));
        if (m) {
          i += m[0].length;
          return parseInt(m[1] ?? m[2], 16);
        }
      }
      if (n === undefined) throw new ParseError('Unterminated character class', start, i);
      i += 2;
      return n.codePointAt(0)!;
    }
    const cp = src.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    return cp;
  };
  let first = true;
  while (true) {
    if (src[i] === ']' && !first) break;
    if (src[i] === ']' && first) {
      // "[]" is an empty class; "[]]" style is not supported, use \]
      break;
    }
    first = false;
    const a = readChar();
    if (src[i] === '-' && src[i + 1] !== ']' && src[i + 1] !== undefined) {
      i++;
      const b = readChar();
      if (b < a) throw new ParseError('Character range is out of order', start, i);
      ranges.push([a, b]);
    } else ranges.push([a, a]);
  }
  return { ranges: normalizeRanges(ranges), neg, end: i + 1 };
}

class Parser {
  i = 0;
  constructor(public toks: Tok[]) {}
  peek(n = 0): Tok {
    // skip comments inside expressions
    let j = this.i;
    let seen = -1;
    while (j < this.toks.length) {
      if (this.toks[j].t !== 'comment') {
        seen++;
        if (seen === n) return this.toks[j];
      }
      j++;
    }
    return this.toks[this.toks.length - 1];
  }
  next(): Tok {
    while (this.toks[this.i].t === 'comment') this.i++;
    return this.toks[this.i++];
  }
  isOp(v: string, n = 0) {
    const t = this.peek(n);
    return t.t === 'op' && t.v === v;
  }
  atRuleStart(): boolean {
    return this.peek().t === 'name' && this.peek(1).t === 'def';
  }

  expr(): Expr {
    const items = [this.sequence()];
    while (this.isOp('|')) {
      this.next();
      items.push(this.sequence());
    }
    return items.length === 1 ? items[0] : { k: 'alt', items };
  }

  sequence(): Expr {
    const items: Expr[] = [];
    while (true) {
      const t = this.peek();
      if (t.t === 'eof' || t.t === 'pragma') break;
      if (t.t === 'op' && (t.v === '|' || t.v === ')' || t.v === ';')) break;
      if (this.atRuleStart()) break;
      if (t.t === 'def') throw new ParseError('Unexpected "::=" (is the rule name missing?)', t.from, t.to);
      items.push(this.difference());
    }
    if (items.length === 0) return { k: 'empty' };
    return items.length === 1 ? items[0] : { k: 'seq', items };
  }

  difference(): Expr {
    const e = this.prefixed();
    if (this.isOp('-')) {
      this.next();
      const not = this.prefixed();
      return { k: 'except', e, not };
    }
    return e;
  }

  prefixed(): Expr {
    if (this.isOp('&') || this.isOp('!')) {
      const op = (this.next() as { v: string }).v;
      return { k: 'look', e: this.prefixed(), neg: op === '!' };
    }
    return this.postfix();
  }

  postfix(): Expr {
    let e = this.primary();
    while (this.isOp('?') || this.isOp('*') || this.isOp('+')) {
      const op = (this.next() as { v: string }).v;
      e = op === '?' ? { k: 'opt', e } : op === '*' ? { k: 'star', e } : { k: 'plus', e };
    }
    return e;
  }

  primary(): Expr {
    const t = this.next();
    switch (t.t) {
      case 'name':
        return { k: 'ref', name: t.v };
      case 'str':
        if (t.v === '') return { k: 'empty' };
        return { k: 'lit', v: t.v };
      case 'hex':
        return { k: 'lit', v: String.fromCodePoint(t.v) };
      case 'class':
        return { k: 'class', ranges: t.ranges, neg: t.neg };
      case 'any':
        return { k: 'any' };
      case 'op':
        if (t.v === '(') {
          if (this.isOp(')')) {
            this.next();
            return { k: 'empty' };
          }
          const e = this.expr();
          const close = this.next();
          if (close.t !== 'op' || close.v !== ')') throw new ParseError('Expected ")"', close.from, close.to);
          return e;
        }
        throw new ParseError(`Unexpected "${t.v}"`, t.from, t.to);
      case 'eof':
        throw new ParseError('Unexpected end of grammar', t.from, t.to);
      default:
        throw new ParseError('Unexpected token', t.from, t.to);
    }
  }
}

export function parseGrammar(src: string): ParseResult {
  const ruleOffsets: Record<string, number> = {};
  let toks: Tok[];
  try {
    toks = tokenize(src);
  } catch (e) {
    if (e instanceof ParseError) return { errors: [{ message: e.message, from: e.from, to: e.to }], ruleOffsets };
    throw e;
  }
  const g: Grammar = { rules: [], lexical: [] };
  const errors: SyntaxError[] = [];
  const p = new Parser(toks);
  let pendingComment: string | undefined;
  let sawRuleOrPragma = false;

  while (p.i < toks.length) {
    const t = toks[p.i];
    if (t.t === 'eof') break;
    if (t.t === 'comment') {
      if (!sawRuleOrPragma && pendingComment === undefined && toks[p.i + 1]?.t !== 'name') {
        // first comment in the file, not directly attached to a rule
        g.header = g.header ? g.header + '\n\n' + t.v : t.v;
      } else if (pendingComment !== undefined && !t.blankBefore) pendingComment += '\n' + t.v;
      else pendingComment = t.v;
      p.i++;
      continue;
    }
    if (t.t === 'pragma') {
      sawRuleOrPragma = true;
      if (pendingComment !== undefined) {
        g.header = g.header ? g.header + '\n\n' + pendingComment : pendingComment;
        pendingComment = undefined;
      }
      const [kw, ...args] = t.v.split(/\s+/);
      if (kw === 'start' && args.length === 1) g.start = args[0];
      else if (kw === 'skip' && args.length <= 1) g.skip = args[0];
      else if (kw === 'lexical') g.lexical.push(...args.filter(Boolean));
      else if (kw === 'noskip') (g.noskip ??= []).push(...args.filter(Boolean));
      else if (kw === 'syntactic') (g.syntactic ??= []).push(...args.filter(Boolean));
      else errors.push({ message: `Unknown directive "@${t.v}". Use @start, @skip, @lexical, @noskip or @syntactic.`, from: t.from, to: t.to });
      p.i++;
      continue;
    }
    if (t.t === 'op' && t.v === ';') {
      p.i++;
      continue;
    }
    if (t.t === 'name' && p.peek(1).t === 'def') {
      sawRuleOrPragma = true;
      p.next();
      p.next();
      try {
        const expr = p.expr();
        const rule: Rule = { name: t.v, expr };
        if (pendingComment !== undefined) rule.comment = pendingComment;
        pendingComment = undefined;
        if (ruleOffsets[t.v] === undefined) ruleOffsets[t.v] = t.from;
        g.rules.push(rule);
        const after = p.peek();
        if (after.t === 'op' && after.v === ')') throw new ParseError('Unmatched ")"', after.from, after.to);
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        errors.push({ message: e.message, from: e.from, to: e.to });
        // recover: skip to the next rule start
        while (p.peek().t !== 'eof' && !p.atRuleStart() && p.peek().t !== 'pragma') p.next();
        pendingComment = undefined;
      }
      continue;
    }
    const bad = p.peek();
    errors.push({
      message: bad.t === 'name' ? `Expected "::=" after "${bad.v}"` : 'Expected a rule ("name ::= ...")',
      from: bad.from,
      to: bad.to,
    });
    p.next();
    while (p.peek().t !== 'eof' && !p.atRuleStart() && p.peek().t !== 'pragma') p.next();
  }
  return { grammar: errors.length ? undefined : g, errors, ruleOffsets };
}

// ---------------------------------------------------------------------------
// Printer

function hex(cp: number) {
  return '#x' + cp.toString(16).toUpperCase();
}

/** Visible characters; control, format and separator characters are written as #x... */
function isPrintable(cp: number) {
  return cp > 0x20 && !/[\p{C}\p{Z}]/u.test(String.fromCodePoint(cp));
}

function printClassChar(cp: number): string {
  const named: Record<number, string> = { 10: '\\n', 9: '\\t', 13: '\\r' };
  if (named[cp]) return named[cp];
  if (cp === 0x20) return ' ';
  if (!isPrintable(cp)) return hex(cp);
  const c = String.fromCodePoint(cp);
  if ('\\]^-'.includes(c)) return '\\' + c;
  if (c === '#') return '\\#';
  return c;
}

export function printClass(ranges: Range[], neg: boolean): string {
  let s = '[' + (neg ? '^' : '');
  for (const [a, b] of ranges) {
    if (a === b) s += printClassChar(a);
    else if (b === a + 1) s += printClassChar(a) + printClassChar(b);
    else s += printClassChar(a) + '-' + printClassChar(b);
  }
  return s + ']';
}

/** A terminal string as one or more W3C-EBNF pieces. */
export function litPieces(v: string): string[] {
  const pieces: string[] = [];
  let buf = '';
  const flush = () => {
    if (!buf) return;
    if (!buf.includes('"')) pieces.push('"' + buf + '"');
    else if (!buf.includes("'")) pieces.push("'" + buf + "'");
    else {
      // contains both quote kinds: split on double quotes
      buf.split('"').forEach((part, i) => {
        if (i > 0) pieces.push('#x22');
        if (part) pieces.push('"' + part + '"');
      });
    }
    buf = '';
  };
  for (const ch of v) {
    const cp = ch.codePointAt(0)!;
    if (cp !== 0x20 && !isPrintable(cp)) {
      flush();
      pieces.push(hex(cp));
    } else buf += ch;
  }
  flush();
  return pieces;
}

const PREC = { alt: 0, seq: 1, except: 2, prefix: 3, postfix: 4, primary: 5 };

export function printExpr(e: Expr, ctx = 0): string {
  const wrap = (s: string, own: number) => (own < ctx ? '(' + s + ')' : s);
  switch (e.k) {
    case 'lit': {
      const p = litPieces(e.v);
      return p.length === 1 ? p[0] : wrap(p.join(' '), PREC.seq);
    }
    case 'ref':
      return e.name;
    case 'class':
      return printClass(e.ranges, e.neg);
    case 'any':
      return '.';
    case 'empty':
      return '()';
    case 'seq':
      return wrap(e.items.map((x) => printExpr(x, PREC.except)).join(' '), PREC.seq);
    case 'alt':
      return wrap(e.items.map((x) => printExpr(x, PREC.seq)).join(' | '), PREC.alt);
    case 'opt':
      return wrap(printExpr(e.e, PREC.primary) + '?', PREC.postfix);
    case 'star':
      return wrap(printExpr(e.e, PREC.primary) + '*', PREC.postfix);
    case 'plus':
      return wrap(printExpr(e.e, PREC.primary) + '+', PREC.postfix);
    case 'except':
      return wrap(printExpr(e.e, PREC.prefix) + ' - ' + printExpr(e.not, PREC.prefix), PREC.except);
    case 'look':
      return wrap((e.neg ? '!' : '&') + printExpr(e.e, PREC.prefix), PREC.prefix);
  }
}

function printComment(text: string): string {
  if (!text.includes('\n')) return `/* ${text} */`;
  return '/*\n' + text.split('\n').map((l) => (l ? ' * ' + l : ' *')).join('\n') + '\n */';
}

export function printRule(r: Rule): string {
  const head = `${r.name} ::= `;
  let body: string;
  if (r.expr.k === 'alt') {
    const parts = r.expr.items.map((x) => printExpr(x, PREC.seq));
    const oneLine = parts.join(' | ');
    if (head.length + oneLine.length <= 76 && parts.length <= 4) body = oneLine;
    else body = parts.join('\n' + ' '.repeat(head.length - 2) + '| ');
  } else body = printExpr(r.expr);
  return (r.comment !== undefined ? printComment(r.comment) + '\n' : '') + head + body;
}

export function printGrammar(g: Grammar): string {
  const out: string[] = [];
  if (g.header) out.push(printComment(g.header), '');
  const pragmas: string[] = [];
  if (g.start) pragmas.push('@start ' + g.start);
  if (g.skip) pragmas.push('@skip ' + g.skip);
  if (g.lexical.length) pragmas.push('@lexical ' + g.lexical.join(' '));
  if (g.noskip?.length) pragmas.push('@noskip ' + g.noskip.join(' '));
  if (g.syntactic?.length) pragmas.push('@syntactic ' + g.syntactic.join(' '));
  if (pragmas.length) out.push(...pragmas, '');
  out.push(g.rules.map(printRule).join('\n\n'));
  return out.join('\n').replace(/\n+$/, '') + '\n';
}

/** Parse a single expression (used by the diagram editor's input boxes). */
export function parseExpr(src: string): { expr?: Expr; error?: string } {
  const r = parseGrammar('x ::= ' + src);
  if (r.errors.length) return { error: r.errors[0].message };
  if (!r.grammar || r.grammar.rules.length !== 1) return { error: 'Enter a single expression' };
  return { expr: r.grammar.rules[0].expr };
}
