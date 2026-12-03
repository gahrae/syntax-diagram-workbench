// Export a grammar as an ANTLR 4 combined grammar (.g4).
//
// Lexical rules become lexer rules (UPPER_CASE; the ones only used inside
// other lexical rules become fragments), the @skip rule becomes a "-> skip"
// lexer rule, and everything else becomes parser rules (camelCase).
// A rule with a precedence table is written the way ANTLR expects:
// one alternative per level, tightest first, with <assoc=right> where needed.
// ANTLR has no lookahead or "a - b", so those are left out and listed in the notes.

import { Annotations, PrecedenceTable, alternatives, altKey, elements, findOperator, operatorShape, operatorTexts } from '../grammar/annotations';
import { printExpr } from '../grammar/ebnf';
import { Expr, Grammar, Range, children } from '../grammar/model';
import { ExportResult, Names, camelCase, commentLines, minLen, minLengths, modes, pascalCase, refNames, upperSnake } from './export-common';

const RESERVED = new Set(
  (
    'import fragment lexer parser grammar returns locals throws catch finally mode options tokens channels rule ' +
    'abstract assert boolean break byte case char class const continue default do double else enum extends final float for ' +
    'goto if implements instanceof int interface long native new package private protected public return short static ' +
    'strictfp super switch synchronized this throw throws transient try void volatile while EOF'
  ).split(' '),
);

function antlrChar(cp: number, inSet: boolean): string {
  const ch = String.fromCodePoint(cp);
  if (cp === 10) return '\\n';
  if (cp === 13) return '\\r';
  if (cp === 9) return '\\t';
  if (cp === 12) return '\\f';
  if (cp === 8) return '\\b';
  if (ch === '\\') return '\\\\';
  if (inSet && (ch === ']' || ch === '-')) return '\\' + ch;
  if (!inSet && ch === "'") return "\\'";
  if (cp >= 0x20 && cp < 0x7f) return ch;
  return cp > 0xffff ? `\\u{${cp.toString(16).toUpperCase()}}` : '\\u' + cp.toString(16).toUpperCase().padStart(4, '0');
}

const antlrStr = (s: string) => `'${[...s].map((c) => antlrChar(c.codePointAt(0)!, false)).join('')}'`;

function antlrSet(ranges: Range[], neg: boolean): string {
  if (!ranges.length) return neg ? '.' : "~[\\u0000-\\u{10FFFF}]";
  // a range whose ends are escaped (\\-\]) is misread by some ANTLR versions, so short ones are listed out
  const escaped = (cp: number) => antlrChar(cp, true).startsWith('\\') && cp < 0x80;
  const one = ([a, b]: Range) =>
    a === b ? antlrChar(a, true) : b - a < 4 && (escaped(a) || escaped(b)) ? Array.from({ length: b - a + 1 }, (_, i) => antlrChar(a + i, true)).join('') : `${antlrChar(a, true)}-${antlrChar(b, true)}`;
  const body = ranges.map(one).join('');
  return `${neg ? '~' : ''}[${body}]`;
}

interface Ctx {
  lexer: boolean;
  rule: string;
}

export function exportAntlr(g: Grammar, title: string, ann?: Annotations): ExportResult {
  const m = modes(g);
  const lens = minLengths(g);
  const notes: string[] = [];
  const note = (s: string) => {
    if (!notes.includes(s)) notes.push(s);
  };
  const start = m.start;
  if (!start || !m.rules.has(start)) throw new Error('The grammar has no start rule.');

  // Which rules are tokens. Without @skip, rules built from character sets (and other such rules) become tokens too.
  const lexRules = new Set(g.rules.filter((r) => m.isLex(r.name)).map((r) => r.name));
  if (!m.hasSkip) {
    const hasChars = (e: Expr): boolean => e.k === 'class' || e.k === 'any' || children(e).some(hasChars);
    for (let changed = true; changed; ) {
      changed = false;
      for (const r of g.rules) {
        if (lexRules.has(r.name) || r.name === start) continue;
        const refs = [...refNames(r.expr)];
        if (refs.every((n) => lexRules.has(n)) && !refs.includes(r.name) && (hasChars(r.expr) || refs.length)) {
          lexRules.add(r.name);
          changed = true;
        }
      }
    }
  }

  // A token defined as "x - keywords" (name ::= identifier-name - reserved-word) matches the same text as x,
  // and ANTLR's lexer would always pick the one defined first. So x, where the parser uses it, becomes a
  // parser rule instead: the other token, or one of the keywords.
  const keywordSplit = new Map<string, { via: string; words: string[] | null }>();
  for (const r of g.rules) {
    const e = r.expr;
    if (lexRules.has(r.name) && e.k === 'except' && e.e.k === 'ref' && lexRules.has(e.e.name) && !keywordSplit.has(e.e.name)) {
      keywordSplit.set(e.e.name, { via: r.name, words: operatorTexts(g, e.not) });
    }
  }

  // Walk from the start rule: which rules are needed as parser rules, and which as lexer rules.
  const parserNeeded = new Set<string>();
  const lexerNeeded = new Set<string>();
  const tokensFromParser = new Set<string>();
  const visit = (name: string, lexer: boolean) => {
    const r = m.rules.get(name);
    if (!r) return;
    const set = lexer ? lexerNeeded : parserNeeded;
    if (set.has(name)) return;
    set.add(name);
    for (const n of refNames(r.expr)) {
      if (lexer) {
        if (m.isSyn(n)) continue; // needs lexer modes; left out (see notes)
        visit(n, true);
      } else if (keywordSplit.has(n)) {
        parserNeeded.add(n);
        tokensFromParser.add(keywordSplit.get(n)!.via);
        visit(keywordSplit.get(n)!.via, true);
      } else if (m.isNoSkip(n)) {
        continue; // left out (see notes)
      } else if (lexRules.has(n)) {
        tokensFromParser.add(n);
        visit(n, true);
      } else visit(n, false);
    }
  };
  if (lexRules.has(start)) {
    tokensFromParser.add(start);
    visit(start, true);
  } else visit(start, false);
  if (m.hasSkip) visit(g.skip!, true);

  const names = new Names(['parse', 'EOF']);
  const parserName = new Map<string, string>();
  const lexerName = new Map<string, string>();
  const pName = (n: string) => {
    if (!parserName.has(n)) {
      let c = camelCase(n) || 'rule';
      if (!/^[a-z]/.test(c)) c = 'r' + c;
      if (RESERVED.has(c)) c += '_';
      parserName.set(n, names.take(c));
    }
    return parserName.get(n)!;
  };
  const lName = (n: string) => {
    if (!lexerName.has(n)) {
      let c = upperSnake(n) || 'TOKEN';
      if (!/^[A-Z]/.test(c)) c = 'T' + c;
      if (RESERVED.has(c)) c += '_';
      lexerName.set(n, names.take(c));
    }
    return lexerName.get(n)!;
  };
  for (const r of g.rules) {
    if (parserNeeded.has(r.name)) pName(r.name);
    if (lexerNeeded.has(r.name)) lName(r.name);
  }

  const charTokens: { name: string; body: string }[] = [];
  const charToken = (body: string) => {
    const found = charTokens.find((t) => t.body === body);
    if (found) return found.name;
    const name = names.take(`CHAR_${charTokens.length + 1}`);
    charTokens.push({ name, body });
    note('Character sets used outside lexical rules became tokens of their own (CHAR_1, ...).');
    return name;
  };

  const ex = (e: Expr, ctx: Ctx, top = false): string => {
    switch (e.k) {
      case 'lit':
        return e.v === '' ? '' : antlrStr(e.v);
      case 'class': {
        const s = antlrSet(e.ranges, e.neg);
        return ctx.lexer ? s : charToken(s);
      }
      case 'any':
        return ctx.lexer ? '.' : charToken('.');
      case 'empty':
        return '';
      case 'ref': {
        if (!m.rules.has(e.name)) {
          note(`The rule ${e.name} is used but not defined.`);
          return `/* ${e.name}: not defined */`;
        }
        if (ctx.lexer) {
          if (m.isSyn(e.name)) {
            note(`${e.name} switches back to skipping inside a lexical rule. ANTLR needs lexer modes for that, so it was left out of ${ctx.rule}.`);
            return `/* ${e.name} */`;
          }
          return lName(e.name);
        }
        if (m.isNoSkip(e.name)) {
          note(`${e.name} (@noskip) sees whitespace that ANTLR's lexer has already skipped, so it was left out. Where it was required, the export accepts more than the grammar does.`);
          return `/* ${e.name} */`;
        }
        return keywordSplit.has(e.name) || !lexRules.has(e.name) ? pName(e.name) : lName(e.name);
      }
      case 'seq': {
        const s = e.items.map((x) => ex(x, ctx)).filter(Boolean).join(' ');
        return top ? s : `(${s})`;
      }
      case 'alt': {
        const s = e.items.map((x) => ex(x, ctx)).join(' | ');
        return `(${s})`;
      }
      case 'opt':
      case 'star':
      case 'plus': {
        const inner = group(e.e, ctx);
        if (onlyComments(inner)) return inner; // something left out: repeating nothing would only draw a warning
        return `${inner}${e.k === 'opt' ? '?' : e.k === 'star' ? '*' : '+'}`;
      }
      case 'look':
        note(`Lookahead (&x, !x) has no ANTLR equivalent and was left out, so the export accepts a little more than the grammar (${ctx.rule}).`);
        return `/* ${stripComment(printExpr(e))} */`;
      case 'except':
        note(
          ctx.lexer
            ? `"a - b" (in ${ctx.rule}) was exported as just a. ANTLR gives keywords written as literals priority over a token of the same length, which covers the usual "name - reserved-word" case.`
            : `"a - b" (in ${ctx.rule}) was exported as just a.`,
        );
        return `${group(e.e, ctx)} /* - ${stripComment(printExpr(e.not))} */`;
    }
  };
  const onlyComments = (s: string) => s.replace(/\/\*.*?\*\//g, '').replace(/[()\s]/g, '') === '';
  const stripComment = (s: string) => s.replace(/\/\*|\*\//g, '');
  const group = (e: Expr, ctx: Ctx) => {
    const s = ex(e, ctx);
    if (!s) return '()';
    return e.k === 'seq' || e.k === 'alt' || /^\w+$/.test(s) || /^'([^'\\]|\\.)*'$/.test(s) || /^~?\[.*\]$/.test(s) || s === '.' ? s : `(${s})`;
  };

  // Labels for the parts named by syntax-tree notes, kept only when ANTLR would accept them.
  const labelTypes = new Map<string, string>(); // `${rule}.${label}` -> type
  const ruleNamesUsed = new Set([...parserName.values(), ...lexerName.values()]);
  const labelled = (rule: string, label: string | undefined, code: string, ctx: Ctx): string => {
    if (!label || ctx.lexer) return code;
    let lab = camelCase(label);
    if (!lab || RESERVED.has(lab) || ruleNamesUsed.has(lab)) lab += '_';
    const type = isTokenSet(code) || /^'([^'\\]|\\.)*'$/.test(code) || /^[A-Z][A-Z0-9_]*$/.test(code) ? 'token' : /^[a-z]\w*$/.test(code) ? `rule:${code}` : '';
    if (!type) return code;
    const key = `${rule}.${lab}`;
    const prev = labelTypes.get(key);
    if (prev && prev !== type) return code;
    labelTypes.set(key, type);
    return `${lab}=${code}`;
  };
  const isTokenSet = (code: string) => /^\('[^']*'( \| '[^']*')*\)$/.test(code);

  const altLine = (rule: string, alt: Expr, ctx: Ctx, override?: (k: number, el: Expr) => string | undefined): string => {
    const note = ann?.tree?.[rule]?.alts[altKey(alt)];
    const els = elements(alt);
    const parts = els.map((el, k) => {
      const code = override?.(k, el) ?? (els.length === 1 ? ex(el, ctx, true) : ex(el, ctx));
      return labelled(rule, note?.fields?.[k], code, ctx);
    });
    const s = parts.filter(Boolean).join(' ');
    return (s || '/* empty */') + (note?.node ? ` // ${note.node}` : '');
  };

  const ruleLines = (lines: string[]) => lines.map((l, i) => `${i ? '    | ' : '    : '}${l}`).join('\n') + '\n    ;';

  const precedenceRule = (rule: string, table: PrecedenceTable): string => {
    const r = m.rules.get(rule)!;
    const ctx: Ctx = { lexer: false, rule };
    const self = pName(rule);
    const isSelf = (e: Expr) => e.k === 'ref' && e.name === rule;
    const levels: { alt: Expr; texts: string[]; close?: string }[][] = table.levels.map(() => []);
    const suffixes: string[] = [];
    const atoms: string[] = [];
    for (const alt of alternatives(r)) {
      const shape = operatorShape(g, rule, alt);
      const els = elements(alt);
      let covered = false;
      if (shape) {
        const texts = operatorTexts(g, els[shape.op]) ?? [];
        const close = shape.op2 !== undefined ? (operatorTexts(g, els[shape.op2]) ?? [])[0] : undefined;
        const missing: string[] = [];
        for (const t of texts) {
          const i = shape.fixity === 'ternary' ? table.levels.findIndex((l) => l.fixity === 'ternary' && l.operators[0] === t && l.operators[1] === close) : findOperator(table, shape.fixity, t)?.level ?? -1;
          if (i < 0) {
            missing.push(t);
            continue;
          }
          const slot = levels[i].find((x) => x.alt === alt);
          if (slot) slot.texts.push(t);
          else levels[i].push({ alt, texts: [t], close });
          covered = true;
        }
        if (missing.length) {
          note(`${rule}: ${missing.join(' ')} ${missing.length > 1 ? 'are' : 'is'} not in the precedence table, so ${missing.length > 1 ? 'they keep' : 'it keeps'} the grammar's own form.`);
          const line = altLine(rule, alt, ctx, (k) => (k === shape.op ? (missing.length === 1 ? antlrStr(missing[0]) : `(${missing.map(antlrStr).join(' | ')})`) : undefined));
          (isSelf(els[0]) ? suffixes : atoms).push(line);
        }
        if (covered || missing.length) continue;
      }
      if (els.length > 1 && isSelf(els[0])) suffixes.push(altLine(rule, alt, ctx));
      else atoms.push(altLine(rule, alt, ctx));
    }
    const lines: string[] = [...suffixes];
    table.levels.forEach((l, i) => {
      for (const { alt, texts, close } of levels[i]) {
        const shape = operatorShape(g, rule, alt)!;
        const ops = texts.length === 1 ? antlrStr(texts[0]) : `(${texts.map(antlrStr).join(' | ')})`;
        const line = altLine(rule, alt, ctx, (k) => (k === shape.op ? ops : k === shape.op2 && close ? antlrStr(close) : undefined));
        const assoc = l.assoc === 'right' && l.fixity !== 'prefix' ? '<assoc=right> ' : '';
        lines.push(`${assoc}${line}`);
      }
    });
    lines.push(...atoms);
    if (table.levels.some((l) => l.assoc === 'none')) note(`ANTLR has no non-associative operators; ${rule}'s "none" levels were exported as left-associative.`);
    return `${self}\n${ruleLines(lines)}`;
  };

  const out: string[] = [];
  const grammarName = (() => {
    let n = pascalCase(title) || 'Grammar';
    if (!/^[A-Za-z]/.test(n)) n = 'G' + n;
    return n;
  })();
  out.push(`// ${title}: an ANTLR 4 grammar exported from the Syntax Diagram Workbench.`);
  out.push(`// Generate a parser with:  antlr4 -Dlanguage=JavaScript ${grammarName}.g4  (or your target language)`);
  out.push(`// Start rule: parse`);
  out.push('');
  out.push(`grammar ${grammarName};`);
  out.push('');
  out.push(`parse\n    : ${lexRules.has(start) ? lName(start) : pName(start)} EOF\n    ;`);

  const tables = new Map((ann?.precedence ?? []).map((t) => [t.rule, t]));
  // parser rules in grammar order
  for (const r of g.rules) {
    if (!parserNeeded.has(r.name)) continue;
    const comment = commentLines(r.comment, '//');
    const split = keywordSplit.get(r.name);
    if (split) {
      const lines = [lName(split.via), ...(split.words ?? []).map(antlrStr)];
      if (!split.words) note(`${r.name} was exported as just ${lName(split.via)}: the words ${split.via} excludes aren't all plain terminals.`);
      out.push('', comment + `// ${r.name}: ${lName(split.via)} or a word it excludes (one token can't match both ways in ANTLR)
${pName(r.name)}
${ruleLines(lines)}`);
      continue;
    }
    const t = tables.get(r.name);
    if (t) {
      out.push('', comment + precedenceRule(r.name, t));
      continue;
    }
    const ctx: Ctx = { lexer: false, rule: r.name };
    const lines = alternatives(r).map((a) => altLine(r.name, a, ctx));
    const isSelf = (e: Expr) => e.k === 'ref' && e.name === r.name;
    if (alternatives(r).some((a) => elements(a).length > 1 && isSelf(elements(a)[0]))) {
      note(`${r.name} is left-recursive. ANTLR handles that, but without a precedence table it groups operators by the order of the alternatives.`);
    }
    out.push('', comment + `${pName(r.name)}\n${ruleLines(lines)}`);
  }

  // lexer rules: tokens used by the parser first, then fragments, then what is skipped
  const lexerRule = (name: string, fragment: boolean, suffix = '') => {
    const r = m.rules.get(name)!;
    const ctx: Ctx = { lexer: true, rule: name };
    let expr = r.expr;
    if (name === g.skip && expr.k === 'star') expr = { k: 'plus', e: expr.e };
    if (minLen(expr, lens) === 0) note(`The lexer rule ${lName(name)} can match nothing, which ANTLR rejects. Make it match at least one character.`);
    const lines = alternatives({ expr }).map((a) => {
      const els = elements(a);
      return els.map((el) => (els.length === 1 ? ex(el, ctx, true) : ex(el, ctx))).filter(Boolean).join(' ') || '/* empty */';
    });
    return commentLines(r.comment, '//') + `${fragment ? 'fragment ' : ''}${lName(name)}\n${ruleLines(lines)}`.replace(/\n {4};$/, `${suffix}\n    ;`);
  };
  const order = g.rules.map((r) => r.name).filter((n) => lexerNeeded.has(n) && n !== g.skip);
  for (const n of order.filter((n) => tokensFromParser.has(n))) out.push('', lexerRule(n, false));
  for (const t of charTokens) out.push('', `${t.name}\n    : ${t.body}\n    ;`);
  if (m.hasSkip) out.push('', lexerRule(g.skip!, false, ' -> skip'));
  for (const n of order.filter((n) => !tokensFromParser.has(n))) out.push('', lexerRule(n, true));

  if (!m.hasSkip) note('The grammar has no @skip rule, so the ANTLR lexer skips nothing: spaces must be written in the grammar, as they are now.');
  const tableNote = [...tables.keys()].filter((t) => parserNeeded.has(t));
  if (tableNote.length) notes.unshift(`Operator precedence for ${tableNote.join(', ')} comes from the precedence table: one alternative per level, tightest first.`);
  notes.unshift('Syntax-tree node names are written as comments after each alternative, and field names as ANTLR labels (left=expression).');
  return { text: out.join('\n') + '\n', fileName: `${grammarName}.g4`, notes };
}
