// Export a grammar as a Peggy (PEG) grammar that parses the same language
// and builds the same syntax tree as the Test panel (src/grammar/ast.ts).
//
// The workbench's engine and PEG differ, so the export adjusts the grammar:
//
// - PEG takes the first alternative that matches; the engine tries them all.
//   Alternatives are ordered longest-first (by the shortest text each can
//   match), so a longer construct is tried before a shorter one that starts
//   the same way.
// - PEG can't do left recursion. A rule with a precedence table is split
//   into one rule per precedence level; other directly left-recursive rules
//   become "head tail*" loops.
// - Skipping (@skip) becomes an explicit _ before each terminal and token,
//   keyword-like terminals get a !word-character check, and "a - b" checks
//   that b doesn't match exactly the text a matched.

import { Annotations, PrecedenceTable, alternatives, altKey, elements, findOperator, operatorShape, operatorTexts } from '../grammar/annotations';
import { maxRefs } from '../grammar/ast';
import { Expr, Grammar, Range } from '../grammar/model';
import { ExportResult, Modes, Names, commentLines, indirectLeftRecursion, longestFirst, minLen, minLengths, modes, quote, uEscape } from './export-common';
import { safeFileStem } from './names';

const WORD_LIT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const NOT_WORD = '![A-Za-z0-9_$]';

const RUNTIME_GLOBAL = `{{
  // A terminal's position in the input, and a rule's value.
  class Tok { constructor(s, e) { this.s = s; this.e = e; } }
  class Val { constructor(v) { this.v = v; } }
}}`;

const RUNTIME_PER_PARSE = `{
  // Ends of "a - b" matches being checked (see the rules that use them).
  const ends_ = [];

  function tok(loc) { return new Tok(loc.start.offset, loc.end.offset); }

  function collect_(x, out) {
    if (x instanceof Tok || x instanceof Val) out.push(x);
    else if (Array.isArray(x)) for (const y of x) collect_(y, out);
    return out;
  }

  // The value of a part of an alternative. n is how many rule references it
  // can hold: 0 gives its text (first token to last), 1 that rule's value or
  // null, more (or Infinity, for a repetition) a list of their values.
  function part(x, n) {
    const found = collect_(x, []);
    if (n === 0) {
      const t = found.filter((f) => f instanceof Tok);
      return t.length ? input.slice(t[0].s, t[t.length - 1].e) || null : null;
    }
    const vals = found.filter((f) => f instanceof Val).map((f) => f.v);
    if (n === 1) return vals.length ? vals[0] : null;
    return vals;
  }

  // The "x (sep x)*" pattern: one item passes through, several make a list.
  function list_(type, first, rest) {
    return rest.length ? { type, items: [first, ...rest] } : first;
  }

  // An operator node: named by a syntax-tree note if there is one, otherwise a default shape.
  function operator_(notes, kind, op, parts) {
    const note = notes[op];
    if (note) {
      const out = { type: note.type };
      for (const k in note.fields) out[note.fields[k]] = parts[k] === undefined ? null : parts[k];
      return out;
    }
    switch (kind) {
      case 'infix': return { type: 'Binary', operator: op, left: parts[0], right: parts[2] };
      case 'prefix': return { type: 'Unary', operator: op, operand: parts[1] };
      case 'postfix': return { type: 'Postfix', operator: op, operand: parts[0] };
      default: return { type: 'Conditional', test: parts[0], consequent: parts[2], alternate: parts[4] };
    }
  }
}`;

interface Ctx {
  skip: boolean;
  actions: boolean;
  /** Counter for labels inside the rule being written. */
  label: { n: number };
}

const jsStr = (s: string) => quote(s, '"');
const num = (n: number) => (n === Infinity ? 'Infinity' : String(n));

function classChar(cp: number): string {
  if (cp >= 0x20 && cp < 0x7f && !'\\]^-['.includes(String.fromCodePoint(cp))) return String.fromCodePoint(cp);
  if (cp === 10) return '\\n';
  if (cp === 13) return '\\r';
  if (cp === 9) return '\\t';
  return cp > 0xffff ? `\\u{${cp.toString(16).toUpperCase()}}` : uEscape(cp);
}

function pegClass(ranges: Range[], neg: boolean): string {
  const body = ranges.map(([a, b]) => (a === b ? classChar(a) : `${classChar(a)}-${classChar(b)}`)).join('');
  const astral = ranges.some(([, b]) => b > 0xffff);
  return `[${neg ? '^' : ''}${body}]${astral ? 'u' : ''}`;
}

class PeggyWriter {
  readonly m: Modes;
  readonly lens: Map<string, number>;
  readonly notes: string[] = [];
  private names: Names;
  private variantNames = new Map<string, string>(); // `${rule}|${skip}` -> Peggy name
  private queue: { rule: string; skip: boolean }[] = [];
  private tables: Map<string, PrecedenceTable>;
  private noteConsts: string[] = [];
  private noted = new Set<string>();

  constructor(
    readonly g: Grammar,
    readonly ann: Annotations | undefined,
  ) {
    this.m = modes(g);
    this.lens = minLengths(g);
    this.names = new Names(['_', 'start_', 'Tok', 'Val']);
    this.tables = new Map((ann?.precedence ?? []).filter((t) => this.m.rules.has(t.rule)).map((t) => [t.rule, t]));
  }

  note(msg: string) {
    if (!this.noted.has(msg)) {
      this.noted.add(msg);
      this.notes.push(msg);
    }
  }

  /** The skip mode a rule naturally runs in, which keeps its plain name. */
  private naturalSkip(rule: string) {
    return this.m.hasSkip && !this.m.isLex(rule);
  }

  /** The Peggy name of a rule matched with or without skipping, queuing it to be written. */
  variant(rule: string, skip: boolean): string {
    const key = `${rule}|${skip}`;
    let n = this.variantNames.get(key);
    if (!n) {
      const base = rule.replace(/-/g, '_');
      n = this.names.take(skip === this.naturalSkip(rule) ? base : `${base}_${skip ? 'syn' : 'lex'}`);
      this.variantNames.set(key, n);
      this.queue.push({ rule, skip });
    }
    return n;
  }

  // ---- expressions

  private terminal(core: string, ctx: Ctx): string {
    const inner = ctx.actions ? `@(${core} { return tok(location()); })` : `(${core})`;
    if (ctx.skip) return `(_ ${inner})`;
    return ctx.actions ? `(${core} { return tok(location()); })` : core.includes(' ') ? `(${core})` : core;
  }

  expr(e: Expr, ctx: Ctx): string {
    switch (e.k) {
      case 'lit': {
        if (e.v === '') return '""';
        const word = ctx.skip && WORD_LIT.test(e.v);
        return this.terminal(word ? `${jsStr(e.v)} ${NOT_WORD}` : jsStr(e.v), ctx);
      }
      case 'class':
        return this.terminal(pegClass(e.ranges, e.neg), ctx);
      case 'any':
        return this.terminal('.', ctx);
      case 'empty':
        return '""';
      case 'ref':
        return this.ref(e.name, ctx);
      case 'seq':
        return `(${e.items.map((x) => this.expr(x, ctx)).join(' ')})`;
      case 'alt':
        return `(${longestFirst(e.items, (x) => minLen(x, this.lens))
          .map((x) => this.expr(x, ctx))
          .join(' / ')})`;
      case 'opt':
        return `${this.expr(e.e, ctx)}?`;
      case 'star':
      case 'plus':
        if (minLen(e.e, this.lens) === 0) this.note(`A repetition of something that can match nothing (${altKey(e)}) is rejected by Peggy as a possible infinite loop.`);
        return `${this.expr(e.e, ctx)}${e.k === 'star' ? '*' : '+'}`;
      case 'look':
        return `${e.neg ? '!' : '&'}${this.expr(e.e, ctx)}`;
      case 'except': {
        // a - b: match a, unless b matches exactly the same text.
        const a = this.expr(e.e, ctx);
        const b = this.expr(e.not, { ...ctx, actions: false });
        return (
          `(&(${a} { ends_.push(location().end.offset); }) ` +
          `(!(${b} &{ return location().start.offset === ends_[ends_.length - 1]; }) { ends_.pop(); } / &{ ends_.pop(); return false; }) ` +
          `@${a})`
        );
      }
    }
  }

  private ref(name: string, ctx: Ctx): string {
    if (!this.m.rules.has(name)) {
      this.note(`The rule ${name} is used but not defined, so that part never matches.`);
      return '!""';
    }
    const m = this.m;
    const targetSkip = m.hasSkip && (m.isSyn(name) || (ctx.skip && !m.isLex(name)));
    const target = this.variant(name, targetSkip);
    const pre = ctx.skip && m.isLex(name) && !m.isNoSkip(name) ? '_ ' : '';
    if (!ctx.actions) return pre ? `(${pre}${target})` : target;
    const l = `r${ctx.label.n++}`;
    const call = m.isLex(name) ? `$${target}` : target;
    return pre ? `(${pre}@(${l}:${call} { return new Val(${l}); }))` : `(${l}:${call} { return new Val(${l}); })`;
  }

  // ---- values (the same rules as buildAst in src/grammar/ast.ts)

  /** JavaScript for the value of an alternative; vals(k) gives the JS value of part k. */
  altValue(rule: string, alt: Expr, vals: (k: number) => string): string {
    const els = elements(alt);
    const note = this.ann?.tree?.[rule]?.alts[altKey(alt)];
    if (note && (note.node || (note.fields && Object.keys(note.fields).length))) {
      const fields = Object.entries(note.fields ?? {}).map(([k, f]) => `${jsStr(f)}: ${Number(k) < els.length ? vals(Number(k)) : 'null'}`);
      return `{ ${[`type: ${jsStr(note.node || rule)}`, ...fields].join(', ')} }`;
    }
    const withRefs = els.map((e, i) => (maxRefs(e) > 0 ? i : -1)).filter((i) => i >= 0);
    if (!withRefs.length) return `part([${els.map((_, k) => `e${k}`).join(', ')}], 0)`;
    if (withRefs.length === 1) return vals(withRefs[0]);
    if (withRefs.length === 2 && maxRefs(els[withRefs[0]]) === 1 && maxRefs(els[withRefs[1]]) === Infinity) {
      return `list_(${jsStr(rule)}, ${vals(withRefs[0])}, ${vals(withRefs[1])})`;
    }
    return `{ type: ${jsStr(rule)}, children: [${withRefs.map(vals).join(', ')}] }`;
  }

  private partOf(alt: Expr) {
    const els = elements(alt);
    return (k: number) => `part(e${k}, ${num(maxRefs(els[k]))})`;
  }

  /** An alternative as a labelled sequence with an action that builds its value. */
  private altCode(rule: string, alt: Expr, ctx: Ctx, from = 0, value?: string, parse: Expr = alt): string {
    const els = elements(parse);
    const parts = els.slice(from).map((e, i) => `e${i + from}:${this.expr(e, ctx)}`);
    if (!ctx.actions) return els.slice(from).map((e) => this.expr(e, ctx)).join(' ') || '""';
    return `${parts.join(' ') || '""'} { return ${value ?? this.altValue(rule, alt, this.partOf(alt))}; }`;
  }

  // ---- rules

  private ruleBody(rule: string, skip: boolean, selfName: string): { body: string; extra: string[] } {
    const r = this.m.rules.get(rule)!;
    const ctx: Ctx = { skip, actions: !this.m.isLex(rule), label: { n: 0 } };
    const alts = alternatives(r);
    const table = this.tables.get(rule);
    if (table && ctx.actions) return this.precedenceRules(rule, table, ctx, selfName);
    const isSelf = (e: Expr) => e.k === 'ref' && e.name === rule;
    const recursive = alts.filter((a) => elements(a).length > 1 && isSelf(elements(a)[0]));
    const sorted = (xs: Expr[]) => longestFirst(xs, (x) => minLen(x, this.lens));
    if (!recursive.length) {
      if (!ctx.actions) return { body: this.expr(r.expr, ctx), extra: [] };
      const code = sorted(alts).map((a) => this.altCode(rule, a, ctx));
      return { body: code.length > 1 ? code.map((c) => `(${c})`).join('\n  / ') : code[0], extra: [] };
    }
    // direct left recursion: head (tail)*, each tail extending what came before
    const base = alts.filter((a) => !recursive.includes(a) && !isSelf(a));
    if (!base.length) this.note(`${rule} only refers to itself at the start, so it can never match.`);
    if (!ctx.actions) {
      const head = base.length ? `(${sorted(base).map((a) => this.expr(a, ctx)).join(' / ')})` : '!""';
      const tails = sorted(recursive).map((a) => `(${elements(a).slice(1).map((x) => this.expr(x, ctx)).join(' ')})`);
      return { body: `${head} (${tails.join(' / ')})*`, extra: [] };
    }
    const head = base.length ? sorted(base).map((a) => `(${this.altCode(rule, a, ctx)})`).join(' / ') : '!""';
    const tails = sorted(recursive).map((a) => {
      const p = this.partOf(a);
      return `(${this.altCode(rule, a, ctx, 1, `(acc) => (${this.altValue(rule, a, (k) => (k === 0 ? 'acc' : p(k)))})`)})`;
    });
    return { body: `head:(${head})\n  tail:(${tails.join('\n  / ')})*\n  { return tail.reduce((acc, f) => f(acc), head); }`, extra: [] };
  }

  /** A rule with a precedence table, split into one Peggy rule per level. */
  private precedenceRules(rule: string, table: PrecedenceTable, ctx: Ctx, selfName: string): { body: string; extra: string[] } {
    const r = this.m.rules.get(rule)!;
    const g = this.g;
    const isSelf = (e: Expr) => e.k === 'ref' && e.name === rule;
    type Op = { text: string; close?: string; alt: Expr };
    const levels: Op[][] = table.levels.map(() => []);
    const atoms: { alt: Expr; parse: Expr }[] = [];
    const suffixes: { alt: Expr; parse: Expr }[] = [];
    const missing: string[] = [];
    for (const alt of alternatives(r)) {
      const els = elements(alt);
      const shape = operatorShape(g, rule, alt);
      if (shape) {
        const texts = operatorTexts(g, els[shape.op]) ?? [];
        const closes = shape.op2 !== undefined ? operatorTexts(g, els[shape.op2]) ?? [] : [undefined];
        const uncovered: string[] = [];
        for (const text of texts) {
          for (const close of closes) {
            const i = table.levels.findIndex((l) => l.fixity === shape.fixity && l.operators[0] === text && (shape.fixity !== 'ternary' || l.operators[1] === close));
            const level = shape.fixity === 'ternary' ? (i >= 0 ? { level: i } : null) : findOperator(table, shape.fixity, text);
            if (level) levels[level.level].push({ text, close, alt });
            else if (!uncovered.includes(text)) uncovered.push(text);
          }
        }
        if (uncovered.length) {
          // operators the table doesn't list stay as they are written, as in the Test panel's syntax tree
          missing.push(...uncovered);
          const parse = uncovered.length === texts.length ? alt : { k: 'seq' as const, items: els.map((e, k) => (k === shape.op ? { k: 'alt' as const, items: uncovered.map((v) => ({ k: 'lit' as const, v })) } : e)) };
          (isSelf(els[0]) ? suffixes : atoms).push({ alt, parse });
        }
      } else if (els.length > 1 && isSelf(els[0])) suffixes.push({ alt, parse: alt });
      else if (isSelf(alt)) this.note(`${rule} has an alternative that is only itself; it adds nothing and was left out.`);
      else atoms.push({ alt, parse: alt });
    }
    if (missing.length) this.note(`${rule}: ${missing.join(' ')} ${missing.length > 1 ? 'are' : 'is'} not in the precedence table, so ${missing.length > 1 ? 'they are' : 'it is'} parsed as written, without precedence.`);
    const levelDefs = table.levels.map((l, i) => ({ fixity: l.fixity, assoc: l.assoc, ops: levels[i], label: `level ${i + 1}: ${l.operators.join(' ')}` }));
    const used = levelDefs.filter((l) => l.ops.length);

    const out: string[] = [];
    const sub = (suffix: string) => this.names.take(`${selfName}_${suffix}`);
    const lists: string[] = [];
    const opChoice = (texts: string[]) => {
      const uniq = [...new Set(texts)].sort((a, b) => b.length - a.length);
      const lits = uniq.map((t) => (ctx.skip && WORD_LIT.test(t) ? `${jsStr(t)} ${NOT_WORD}` : jsStr(t)));
      return ctx.skip ? `(_ @$(${lits.join(' / ')}))` : `$(${lits.join(' / ')})`;
    };
    const notesConst = (ops: Op[]) => {
      const entries: string[] = [];
      for (const o of ops) {
        const n = this.ann?.tree?.[rule]?.alts[altKey(o.alt)];
        if (n && (n.node || n.fields)) entries.push(`${jsStr(o.text)}: { type: ${jsStr(n.node || rule)}, fields: ${JSON.stringify(n.fields ?? {})} }`);
      }
      const name = `notes_${selfName}_${this.noteConsts.length + lists.length}`;
      lists.push(`  const ${name} = { ${entries.join(', ')} };`);
      return name;
    };

    // atoms, then suffixes such as calls and member access, then each level from tightest to loosest
    const atomName = sub('atom');
    const sortedAtoms = longestFirst(atoms, (x) => minLen(x.parse, this.lens));
    out.push(`${atomName}\n  = ${sortedAtoms.map((a) => `(${this.altCode(rule, a.alt, ctx, 0, undefined, a.parse)})`).join('\n  / ') || '!""'}`);
    let below = atomName;
    if (suffixes.length) {
      const name = used.length ? sub('suffix') : selfName;
      const tails = longestFirst(suffixes, (x) => minLen(x.parse, this.lens)).map(({ alt: a, parse }) => {
        const p = this.partOf(a);
        const note = this.ann?.tree?.[rule]?.alts[altKey(a)];
        let value: string;
        if (note && (note.node || note.fields)) value = `(${this.altValue(rule, a, (k) => (k === 0 ? 'acc' : p(k)))})`;
        else {
          const rest = elements(a)
            .map((e, k) => (k > 0 && maxRefs(e) > 0 ? p(k) : ''))
            .filter(Boolean);
          value = `({ type: ${jsStr(rule)}, children: [acc${rest.map((x) => ', ' + x).join('')}] })`;
        }
        return `(${this.altCode(rule, a, ctx, 1, `(acc) => ${value}`, parse)})`;
      });
      const body = `head:${below}\n  tail:(${tails.join('\n  / ')})*\n  { return tail.reduce((acc, f) => f(acc), head); }`;
      if (name === selfName) return { body, extra: out };
      out.push(`${name}\n  = ${body}`);
      below = name;
    }
    used.forEach((l, i) => {
      const last = i === used.length - 1;
      const name = last ? selfName : sub(`p${i + 1}`);
      const notes = notesConst(l.ops);
      const kind = jsStr(l.fixity);
      let body: string;
      if (l.fixity === 'infix') {
        const op = opChoice(l.ops.map((o) => o.text));
        const mk = (a: string, o: string, b: string) => `operator_(${notes}, ${kind}, ${o}, { 0: ${a}, 1: ${o}, 2: ${b} })`;
        if (l.assoc === 'left') body = `head:${below} tail:(${op} ${below})*\n  { return tail.reduce((l, [o, r]) => ${mk('l', 'o', 'r')}, head); }`;
        else body = `head:${below} tail:(${op} ${l.assoc === 'right' ? name : below})?\n  { return tail ? ${mk('head', 'tail[0]', 'tail[1]')} : head; }`;
      } else if (l.fixity === 'prefix') {
        const op = opChoice(l.ops.map((o) => o.text));
        body = `o:${op} a:${name} { return operator_(${notes}, ${kind}, o, { 0: o, 1: a }); }\n  / ${below}`;
      } else if (l.fixity === 'postfix') {
        const op = opChoice(l.ops.map((o) => o.text));
        body = `head:${below} tail:${op}*\n  { return tail.reduce((a, o) => operator_(${notes}, ${kind}, o, { 0: a, 1: o }), head); }`;
      } else {
        const open = opChoice([l.ops[0].text]);
        const close = opChoice([l.ops[0].close ?? ':']);
        const parts = (a: string, t: string) => `{ 0: ${a}, 1: ${t}[0], 2: ${t}[1], 3: ${t}[2], 4: ${t}[3] }`;
        if (l.assoc === 'right') body = `head:${below} tail:(${open} ${selfName} ${close} ${name})?\n  { return tail ? operator_(${notes}, ${kind}, tail[0], ${parts('head', 'tail')}) : head; }`;
        else body = `head:${below} tail:(${open} ${selfName} ${close} ${below})${l.assoc === 'left' ? '*' : '?'}\n  { return [].concat(tail ?? []).reduce((a, t) => operator_(${notes}, ${kind}, t[0], ${parts('a', 't')}), head); }`;
        if (l.assoc !== 'right' && l.assoc !== 'left') body = body.replace('[].concat(tail ?? [])', '(tail ? [tail] : [])');
      }
      if (last) out.push(`__SELF__\n  = ${body}`);
      else out.push(`// ${l.label}\n${name}\n  = ${body}`);
      below = name;
    });
    this.noteConsts.push(...lists);
    if (!used.length && !suffixes.length) return { body: atomName, extra: out };
    const selfDef = out.find((d) => d.startsWith('__SELF__'));
    const rest = out.filter((d) => d !== selfDef);
    return { body: selfDef!.replace(/^__SELF__\n {2}= /, ''), extra: rest };
  }

  write(title: string): string {
    const m = this.m;
    const start = m.start;
    if (!start || !m.rules.has(start)) throw new Error('The grammar has no start rule.');
    for (const r of indirectLeftRecursion(this.g, this.lens)) {
      this.note(`${r} is left-recursive through other rules. Peggy can't handle that; rewrite it so the recursion is direct.`);
    }
    const startSkip = m.hasSkip && !m.isLex(start);
    const startName = this.variant(start, startSkip);
    const defs: string[] = [];
    defs.push(`start_\n  = ${m.isLex(start) ? `v:$${startName}` : `v:${startName}`}${startSkip ? ' _' : ''} { return v; }`);
    if (m.hasSkip) {
      const skipName = this.variant(this.g.skip!, false);
      const once = minLen(m.rules.get(this.g.skip!)!.expr, this.lens) === 0;
      defs.push(`// What is skipped before each token (the @skip rule).\n_\n  = ${skipName}${once ? '' : '*'}`);
    }
    for (let i = 0; i < this.queue.length; i++) {
      const { rule, skip } = this.queue[i];
      const name = this.variantNames.get(`${rule}|${skip}`)!;
      const r = m.rules.get(rule)!;
      const { body, extra } = this.ruleBody(rule, skip, name);
      const how = m.isLex(rule) ? ' (lexical: its value is its text)' : skip !== this.naturalSkip(rule) ? (skip ? ' (skipping between tokens)' : ' (no skipping, as used inside a lexical rule)') : '';
      const comment = commentLines(r.comment, '//') + (how ? `// ${rule}${how}\n` : '');
      defs.push(`${comment}${name}\n  = ${body}`);
      defs.push(...extra);
    }
    const header =
      `// ${title}: a Peggy grammar exported from the Syntax Diagram Workbench.\n` +
      `//\n` +
      `// Generate a parser with:  npx peggy ${safeFileStem(title)}.peggy\n` +
      `// parse() returns the same syntax tree as the Test panel.\n` +
      (this.notes.length ? `//\n// Approximations:\n${this.notes.map((n) => `// - ${n}`).join('\n')}\n` : '');
    const perParse = this.noteConsts.length ? RUNTIME_PER_PARSE.replace(/\n}$/, `\n\n  // Syntax-tree notes for operators\n${this.noteConsts.join('\n')}\n}`) : RUNTIME_PER_PARSE;
    return `${header}\n${RUNTIME_GLOBAL}\n\n${perParse}\n\n${defs.join('\n\n')}\n`;
  }
}

export function exportPeggy(g: Grammar, title: string, notes?: Annotations): ExportResult {
  const w = new PeggyWriter(g, notes);
  const text = w.write(title);
  const general = [
    'PEG takes the first alternative that matches, so alternatives are tried longest first. A few inputs the workbench accepts may still be rejected.',
  ];
  if (w.m.hasSkip) general.push('Tokens take the first match PEG finds rather than the longest, which is usually the same.');
  return { text, fileName: `${safeFileStem(title)}.peggy`, notes: [...general, ...w.notes] };
}
