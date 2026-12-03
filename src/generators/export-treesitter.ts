// Export a grammar as a tree-sitter grammar.js.
//
// Lexical rules become token(...) rules, with the lexical rules they use
// written inline (tree-sitter tokens can't refer to other rules). The @skip
// rule becomes `extras`. A precedence table becomes prec.left / prec.right
// levels, and syntax-tree notes become field(...) names and alias(...) node
// names. tree-sitter has no lookahead or "a - b": those are left out and
// listed in the notes, and keyword-style exclusions use the `word` setting.

import { Annotations, PrecedenceTable, alternatives, altKey, elements, findOperator, operatorShape, operatorTexts } from '../grammar/annotations';
import { Expr, Grammar, Range } from '../grammar/model';
import { ExportResult, Names, commentLines, modes, quote, refNames, snakeCase } from './export-common';

function reChar(cp: number, inSet: boolean): string {
  const ch = String.fromCodePoint(cp);
  if (cp === 10) return '\\n';
  if (cp === 13) return '\\r';
  if (cp === 9) return '\\t';
  if (cp >= 0x20 && cp < 0x7f) {
    if (inSet ? '\\]^-[/'.includes(ch) : '\\^$.|?*+()[]{}/'.includes(ch)) return '\\' + ch;
    return ch;
  }
  return cp > 0xffff ? `\\u{${cp.toString(16).toUpperCase()}}` : '\\u' + cp.toString(16).toUpperCase().padStart(4, '0');
}

function reClass(ranges: Range[], neg: boolean): string {
  if (!ranges.length) return neg ? '/[\\s\\S]/' : '/[^\\s\\S]/';
  const body = ranges.map(([a, b]) => (a === b ? reChar(a, true) : `${reChar(a, true)}-${reChar(b, true)}`)).join('');
  return `/[${neg ? '^' : ''}${body}]/${ranges.some(([, b]) => b > 0xffff) ? 'u' : ''}`;
}

const str = (s: string) => quote(s, "'");

export function exportTreeSitter(g: Grammar, title: string, ann?: Annotations): ExportResult {
  const m = modes(g);
  const notes: string[] = [];
  const note = (s: string) => {
    if (!notes.includes(s)) notes.push(s);
  };
  const start = m.start;
  if (!start || !m.rules.has(start)) throw new Error('The grammar has no start rule.');

  const names = new Names();
  const tsName = new Map<string, string>();
  const nameOf = (n: string) => {
    if (!tsName.has(n)) {
      let s = snakeCase(n) || 'rule';
      if (!/^[a-z_]/.test(s)) s = 'r_' + s;
      tsName.set(n, names.take(s));
    }
    return tsName.get(n)!;
  };

  // Rules written as rules: everything reached from the start rule outside lexical rules,
  // plus lexical rules used from there (as tokens).
  const needed = new Set<string>();
  const visit = (n: string) => {
    if (needed.has(n) || !m.rules.has(n)) return;
    needed.add(n);
    const lexical = m.isLex(n);
    for (const x of refNames(m.rules.get(n)!.expr)) {
      // inside a lexical rule, only the parts that reach a @syntactic rule are rules of their own; the rest is written inline
      if (!lexical || m.isSyn(x) || refsSyntactic(x, new Set())) visit(x);
    }
  };
  // a lexical rule that reaches a @syntactic rule can't be a single token
  const refsSyntactic = (n: string, seen: Set<string>): boolean => {
    if (seen.has(n)) return false;
    seen.add(n);
    for (const x of refNames(m.rules.get(n)?.expr ?? { k: 'empty' })) {
      if (m.isSyn(x)) return true;
      if (m.rules.has(x) && refsSyntactic(x, seen)) return true;
    }
    return false;
  };
  visit(start);
  for (const n of needed) nameOf(n);

  // `word`: a token rule defined as "something - keywords" (name ::= identifier-name - reserved-word)
  let word: string | undefined;
  for (const n of needed) {
    const e = m.rules.get(n)!.expr;
    if (m.isLex(n) && e.k === 'except') {
      word = n;
      break;
    }
  }

  const inlining: string[] = [];
  /** An expression inside token(...): only strings, patterns and combinators. */
  const tok = (e: Expr, rule: string): string => {
    switch (e.k) {
      case 'lit':
        return str(e.v);
      case 'class':
        return reClass(e.ranges, e.neg);
      case 'any':
        return '/[\\s\\S]/';
      case 'empty':
        return 'blank()';
      case 'ref': {
        const r = m.rules.get(e.name);
        if (!r) {
          note(`The rule ${e.name} is used but not defined.`);
          return 'blank()';
        }
        if (inlining.includes(e.name)) {
          note(`${e.name} refers to itself inside a token, which tree-sitter can't express; that part was left out.`);
          return 'blank()';
        }
        inlining.push(e.name);
        const s = tok(r.expr, rule);
        inlining.pop();
        return s;
      }
      case 'seq':
        return `seq(${e.items.map((x) => tok(x, rule)).join(', ')})`;
      case 'alt':
        return `choice(${e.items.map((x) => tok(x, rule)).join(', ')})`;
      case 'opt':
        return `optional(${tok(e.e, rule)})`;
      case 'star':
        return `repeat(${tok(e.e, rule)})`;
      case 'plus':
        return `repeat1(${tok(e.e, rule)})`;
      case 'look':
        note(`Lookahead (&x, !x) has no tree-sitter equivalent and was left out (${rule}). An external scanner can do it.`);
        return 'blank()';
      case 'except':
        if (rule !== word) note(`"a - b" (in ${rule}) was exported as just a.`);
        return tok(e.e, rule);
    }
  };

  /** A lexical rule that contains a @syntactic rule: tokens up to and between the @syntactic parts. */
  const reachesSyntactic = (e: Expr) => [...refNames(e)].some((x) => m.isSyn(x) || refsSyntactic(x, new Set()));
  const lexEx = (e: Expr, rule: string, first: boolean): string => {
    if (!reachesSyntactic(e)) return `${first ? 'token' : 'token.immediate'}(${tok(e, rule)})`;
    switch (e.k) {
      case 'ref':
        return m.isSyn(e.name) ? `$.${nameOf(e.name)}` : lexEx(m.rules.get(e.name)!.expr, rule, first);
      case 'seq':
        return `seq(${e.items.map((x, i) => lexEx(x, rule, first && i === 0)).join(', ')})`;
      case 'alt':
        return `choice(${e.items.map((x) => lexEx(x, rule, first)).join(', ')})`;
      case 'opt':
        return `optional(${lexEx(e.e, rule, first)})`;
      case 'star':
        return `repeat(${lexEx(e.e, rule, first)})`;
      case 'plus':
        return `repeat1(${lexEx(e.e, rule, first)})`;
      case 'except':
        return lexEx(e.e, rule, first);
      default:
        return 'blank()';
    }
  };

  /** An expression in an ordinary rule. */
  const ex = (e: Expr, rule: string): string => {
    switch (e.k) {
      case 'lit':
        return str(e.v);
      case 'class':
        return reClass(e.ranges, e.neg);
      case 'any':
        return '/[\\s\\S]/';
      case 'empty':
        return 'blank()';
      case 'ref':
        if (!m.rules.has(e.name)) {
          note(`The rule ${e.name} is used but not defined.`);
          return 'blank()';
        }
        if (m.isNoSkip(e.name)) {
          note(`${e.name} (@noskip) sees whitespace that tree-sitter treats as extras, so it was left out. An external scanner can do it (tree-sitter-javascript handles automatic semicolons that way).`);
          return 'blank()';
        }
        return canBeEmpty.has(e.name) && e.name !== start ? `optional($.${nameOf(e.name)})` : `$.${nameOf(e.name)}`;
      case 'seq':
        return `seq(${e.items.map((x) => ex(x, rule)).join(', ')})`;
      case 'alt':
        return `choice(${e.items.map((x) => ex(x, rule)).join(', ')})`;
      case 'opt':
        return `optional(${ex(e.e, rule)})`;
      case 'star':
        return `repeat(${ex(e.e, rule)})`;
      case 'plus':
        return `repeat1(${ex(e.e, rule)})`;
      case 'look':
        note(`Lookahead (&x, !x) has no tree-sitter equivalent and was left out (${rule}). An external scanner can do it.`);
        return 'blank()';
      case 'except':
        note(`"a - b" (in ${rule}) was exported as just a.`);
        return ex(e.e, rule);
    }
  };

  // tree-sitter rejects rules that can match nothing (once lookahead and @noskip parts are left out, more can).
  // Such a rule is written without its empty case, and optional(...) where it is used.
  const isToken = (n: string) => m.isLex(n) && !m.isNoSkip(n) && !refsSyntactic(n, new Set());
  const canBeEmpty = new Set<string>();
  const empty = (e: Expr): boolean => {
    switch (e.k) {
      case 'lit':
        return e.v === '';
      case 'class':
      case 'any':
        return false;
      case 'ref':
        return !m.rules.has(e.name) || m.isNoSkip(e.name) || (!isToken(e.name) && canBeEmpty.has(e.name));
      case 'seq':
        return e.items.every(empty);
      case 'alt':
        return e.items.some(empty);
      case 'plus':
      case 'except':
        return empty(e.e);
      default:
        return true; // opt, star, look, empty
    }
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const r of g.rules) {
      if (!isToken(r.name) && !canBeEmpty.has(r.name) && empty(r.expr)) {
        canBeEmpty.add(r.name);
        changed = true;
      }
    }
  }
  /** e without the empty match (null if empty is all it matches). */
  const nonEmpty = (e: Expr, rule: string): string | null => {
    if (!empty(e)) return ex(e, rule);
    const choice = (xs: (string | null)[]) => {
      const ys = xs.filter((x): x is string => x !== null);
      return ys.length === 0 ? null : ys.length === 1 ? ys[0] : `choice(${ys.join(', ')})`;
    };
    switch (e.k) {
      case 'ref':
        return m.rules.has(e.name) && !m.isNoSkip(e.name) ? `$.${nameOf(e.name)}` : null;
      case 'seq': {
        // the first part not empty and the rest as they are, or the first part empty and the rest not
        const [first, ...rest] = e.items;
        if (!rest.length) return nonEmpty(first, rule);
        const f = nonEmpty(first, rule);
        const restSeq: Expr = rest.length === 1 ? rest[0] : { k: 'seq', items: rest };
        return choice([f && `seq(${[f, ...rest.map((x) => ex(x, rule))].join(', ')})`, nonEmpty(restSeq, rule)]);
      }
      case 'alt':
        return choice(e.items.map((x) => nonEmpty(x, rule)));
      case 'opt':
        return nonEmpty(e.e, rule);
      case 'star':
      case 'plus': {
        const x = nonEmpty(e.e, rule);
        return x && `repeat1(${x})`;
      }
      case 'except':
        return nonEmpty(e.e, rule);
      case 'look':
        ex(e, rule); // for the note
        return null;
      default:
        return null;
    }
  };

  /** An alternative, with field(...) names and an alias(...) node name from its syntax-tree note. */
  const altCode = (rule: string, alt: Expr, override?: (k: number) => string | undefined): string => {
    const n = ann?.tree?.[rule]?.alts[altKey(alt)];
    const els = elements(alt);
    const parts = els.map((el, k) => {
      const code = override?.(k) ?? ex(el, rule);
      const f = n?.fields?.[k];
      return f ? `field(${str(snakeCase(f) || f)}, ${code})` : code;
    });
    const body = parts.length === 1 ? parts[0] : `seq(${parts.join(', ')})`;
    return n?.node ? `alias(${body}, $.${snakeCase(n.node)})` : body;
  };

  const precedenceRule = (rule: string, table: PrecedenceTable): string[] => {
    const r = m.rules.get(rule)!;
    const L = table.levels.length;
    const out: string[] = [];
    const isSelf = (e: Expr) => e.k === 'ref' && e.name === rule;
    for (const alt of alternatives(r)) {
      const shape = operatorShape(g, rule, alt);
      const els = elements(alt);
      if (shape) {
        const texts = operatorTexts(g, els[shape.op]) ?? [];
        const close = shape.op2 !== undefined ? (operatorTexts(g, els[shape.op2]) ?? [])[0] : undefined;
        const byLevel = new Map<number, string[]>();
        const missing: string[] = [];
        for (const t of texts) {
          const i = shape.fixity === 'ternary' ? table.levels.findIndex((l) => l.fixity === 'ternary' && l.operators[0] === t && l.operators[1] === close) : findOperator(table, shape.fixity, t)?.level ?? -1;
          if (i < 0) missing.push(t);
          else byLevel.set(i, [...(byLevel.get(i) ?? []), t]);
        }
        for (const [i, ts] of [...byLevel].sort((a, b) => a[0] - b[0])) {
          const l = table.levels[i];
          const ops = ts.length === 1 ? str(ts[0]) : `choice(${ts.map(str).join(', ')})`;
          const code = altCode(rule, alt, (k) => (k === shape.op ? ops : undefined));
          const fn = l.assoc === 'left' ? 'prec.left' : l.assoc === 'right' ? 'prec.right' : 'prec';
          out.push(`${fn}(${L - i}, ${code})`);
        }
        if (missing.length) {
          note(`${rule}: ${missing.join(' ')} ${missing.length > 1 ? 'are' : 'is'} not in the precedence table, so ${missing.length > 1 ? 'they get' : 'it gets'} no precedence.`);
          out.push(altCode(rule, alt, (k) => (k === shape.op ? (missing.length === 1 ? str(missing[0]) : `choice(${missing.map(str).join(', ')})`) : undefined)));
        }
        continue;
      }
      // suffixes such as calls and member access bind tighter than any operator
      if (els.length > 1 && isSelf(els[0])) out.push(`prec.left(${L + 1}, ${altCode(rule, alt)})`);
      else out.push(altCode(rule, alt));
    }
    return out;
  };

  const tables = new Map((ann?.precedence ?? []).map((t) => [t.rule, t]));
  const ruleDefs: string[] = [];
  const order = [start, ...g.rules.map((r) => r.name).filter((n) => n !== start && needed.has(n) && n !== g.skip)];
  for (const n of [...new Set(order)]) {
    const r = m.rules.get(n)!;
    let body: string;
    const wordExpr = word ? m.rules.get(word)!.expr : undefined;
    if (wordExpr?.k === 'except' && wordExpr.e.k === 'ref' && wordExpr.e.name === n) {
      // the same text as the word token: written as "that token, or one of the keywords it excludes"
      const kws = operatorTexts(g, wordExpr.not) ?? [];
      body = kws.length ? `choice($.${nameOf(word!)}, ${kws.map(str).join(', ')})` : `$.${nameOf(word!)}`;
    } else if (m.isLex(n) && !refsSyntactic(n, new Set())) {
      body = `token(${tok(r.expr, n)})`;
    } else {
      const t = tables.get(n);
      if (m.isLex(n)) {
        note(`${n} contains a @syntactic rule, so it is written as tokens around it (token.immediate keeps whitespace out). An external scanner would be more exact.`);
        body = lexEx(r.expr, n, true);
      } else if (canBeEmpty.has(n) && n !== start) {
        body = nonEmpty(r.expr, n) ?? 'blank()';
        if (body === 'blank()') note(`${n} only ever matches nothing here, which tree-sitter rejects.`);
        else note(`${n} can match nothing, which tree-sitter only allows for the start rule. It is written without the empty case, and optional(...) where it is used.`);
      } else {
        const alts = t ? precedenceRule(n, t) : alternatives(r).map((a) => altCode(n, a));
        body = alts.length === 1 ? alts[0] : `choice(\n      ${alts.join(',\n      ')}\n    )`;
      }
    }
    ruleDefs.push(`${commentLines(r.comment, '    //')}    ${nameOf(n)}: $ => ${body},`);
  }

  // extras: what @skip skips, one entry per alternative
  let extras: string[] = [];
  if (m.hasSkip) {
    const skip = m.rules.get(g.skip!)!.expr;
    const inner = skip.k === 'star' || skip.k === 'plus' ? skip.e : skip;
    const items = inner.k === 'alt' ? inner.items : [inner];
    extras = items.map((x) => {
      if (x.k === 'ref' && m.rules.has(x.name) && !refsSyntactic(x.name, new Set())) {
        const name = nameOf(x.name);
        if (!ruleDefs.some((d) => d.includes(`    ${name}: $ =>`))) {
          ruleDefs.push(`${commentLines(m.rules.get(x.name)!.comment, '    //')}    ${name}: $ => token(${tok(m.rules.get(x.name)!.expr, x.name)}),`);
        }
        return `$.${name}`;
      }
      return `token(${tok(x, g.skip!)})`;
    });
  } else {
    note('The grammar has no @skip rule, so extras is empty: nothing is skipped between tokens.');
  }

  const langName = snakeCase(title) || 'grammar';
  const lines = [
    `// ${title}: a tree-sitter grammar exported from the Syntax Diagram Workbench.`,
    `// Build it with:  tree-sitter generate  (in a folder with this grammar.js)`,
    `// tree-sitter may report conflicts the workbench doesn't have; list them in conflicts: $ => [...].`,
    ``,
    `module.exports = grammar({`,
    `  name: ${str(langName.replace(/[^a-z0-9_]/g, '_'))},`,
    ``,
    `  extras: $ => [${extras.join(', ')}],`,
    ...(word ? [``, `  // Keywords are recognised as whole words of this token (${word} excludes them).`, `  word: $ => $.${nameOf(word)},`] : []),
    ``,
    `  rules: {`,
    ruleDefs.join('\n\n'),
    `  },`,
    `});`,
  ];
  if (word) note(`${word} excludes keywords with "-"; tree-sitter does this with its word setting, so it was set to ${nameOf(word)}.`);
  if (tables.size) notes.unshift('Operator precedence comes from the precedence table (prec.left / prec.right, higher binds tighter).');
  notes.unshift('Syntax-tree notes become field(...) names and alias(...) node names.');
  return { text: lines.filter((l, i) => !(l === '' && lines[i - 1] === '')).join('\n') + '\n', fileName: 'grammar.js', notes };
}
