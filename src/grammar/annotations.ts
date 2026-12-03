// Language notes: information a real parser needs that EBNF doesn't say.
//
// They are kept beside the grammar (in the saved document, export files and
// share links), never written into the EBNF, so the grammar text stays plain
// W3C EBNF that any other tool can read.
//
// - Precedence tables say how tightly operators bind, and which way they group,
//   for an operator rule such as  expression ::= expression op expression | ...
// - Tree notes say what syntax-tree (AST) node an alternative of a rule builds,
//   and what each part of it is called.

import { printExpr } from './ebnf';
import { Expr, Grammar } from './model';

export type Fixity = 'infix' | 'prefix' | 'postfix' | 'ternary';
export type Assoc = 'left' | 'right' | 'none';

export interface PrecedenceLevel {
  /** Operator text as it appears in the input, e.g. "+" or "instanceof". For ternary: [open, close], e.g. ["?", ":"]. */
  operators: string[];
  fixity: Fixity;
  assoc: Assoc;
}

export interface PrecedenceTable {
  /** The operator rule, e.g. "expression". */
  rule: string;
  /** Tightest-binding level first. */
  levels: PrecedenceLevel[];
}

export interface AltNote {
  /** Name of the syntax-tree node this alternative builds, e.g. "IfStatement". */
  node?: string;
  /** Field names for the parts of the alternative, by position (0-based), e.g. { 2: "test", 4: "consequent" }. */
  fields?: Record<number, string>;
}

export interface RuleNotes {
  /** Keyed by the alternative's EBNF text, so notes survive reordering. */
  alts: Record<string, AltNote>;
}

export interface Annotations {
  precedence?: PrecedenceTable[];
  tree?: Record<string, RuleNotes>;
}

/** The top-level alternatives of a rule (a rule without "|" has one). */
export function alternatives(rule: { expr: Expr }): Expr[] {
  return rule.expr.k === 'alt' ? rule.expr.items : [rule.expr];
}

/** The parts of an alternative, as numbered by AltNote.fields. */
export function elements(alt: Expr): Expr[] {
  return alt.k === 'seq' ? alt.items : [alt];
}

export function altKey(alt: Expr): string {
  return printExpr(alt);
}

export interface OperatorShape {
  fixity: Fixity;
  /** Index (in elements()) of the operator part; for ternary, the first of the two. */
  op: number;
  /** For ternary: index of the second operator part. */
  op2?: number;
}

/**
 * Recognise the operator alternatives of a rule:
 *   rule X rule        infix
 *   X rule             prefix
 *   rule X             postfix
 *   rule X rule Y rule ternary
 * where X and Y are a terminal, a choice of terminals, or a rule whose
 * alternatives are all terminals.
 */
export function operatorShape(g: Grammar, ruleName: string, alt: Expr): OperatorShape | null {
  const els = elements(alt);
  const self = (e: Expr) => e.k === 'ref' && e.name === ruleName;
  const isOp = (e: Expr) => operatorTexts(g, e) !== null;
  if (els.length === 3 && self(els[0]) && isOp(els[1]) && self(els[2])) return { fixity: 'infix', op: 1 };
  if (els.length === 2 && isOp(els[0]) && self(els[1])) return { fixity: 'prefix', op: 0 };
  if (els.length === 2 && self(els[0]) && isOp(els[1])) return { fixity: 'postfix', op: 1 };
  if (els.length === 5 && self(els[0]) && isOp(els[1]) && self(els[2]) && isOp(els[3]) && self(els[4])) return { fixity: 'ternary', op: 1, op2: 3 };
  return null;
}

/** The operator texts an operator part can be, or null if it isn't made only of terminals. */
export function operatorTexts(g: Grammar, e: Expr, seen = new Set<string>()): string[] | null {
  switch (e.k) {
    case 'lit':
      return [e.v];
    case 'seq': {
      // a terminal with a lookahead guard, such as "+" !"+"
      const lits = e.items.filter((x) => x.k !== 'look');
      return lits.length === 1 && lits[0].k === 'lit' ? [lits[0].v] : null;
    }
    case 'alt': {
      const out: string[] = [];
      for (const x of e.items) {
        const t = operatorTexts(g, x, seen);
        if (!t) return null;
        out.push(...t);
      }
      return out;
    }
    case 'ref': {
      if (seen.has(e.name)) return null;
      const r = g.rules.find((x) => x.name === e.name);
      if (!r) return null;
      seen.add(e.name);
      return operatorTexts(g, r.expr, seen);
    }
    default:
      return null;
  }
}

/** Rules that have operator alternatives, so a precedence table makes sense for them. */
export function operatorRules(g: Grammar): string[] {
  return g.rules.filter((r) => alternatives(r).some((a) => operatorShape(g, r.name, a))).map((r) => r.name);
}

/** Look up an operator: its level (0 = tightest) and the level's details. */
export function findOperator(t: PrecedenceTable, fixity: Fixity, op: string): { level: number; info: PrecedenceLevel } | null {
  for (let i = 0; i < t.levels.length; i++) {
    const l = t.levels[i];
    if (l.fixity === fixity && l.operators.includes(op)) return { level: i, info: l };
  }
  return null;
}

/** Notes that no longer match the grammar (after the grammar was edited), described for the Problems list. */
export function staleNotes(g: Grammar, a: Annotations | undefined): { message: string; kind: 'tree' | 'precedence'; rule: string; key?: string }[] {
  const out: { message: string; kind: 'tree' | 'precedence'; rule: string; key?: string }[] = [];
  if (!a) return out;
  for (const t of a.precedence ?? []) {
    if (!g.rules.some((r) => r.name === t.rule)) out.push({ kind: 'precedence', rule: t.rule, message: `The precedence table is for "${t.rule}", which is no longer a rule.` });
  }
  for (const [rule, notes] of Object.entries(a.tree ?? {})) {
    const r = g.rules.find((x) => x.name === rule);
    const keys = new Set(r ? alternatives(r).map(altKey) : []);
    for (const key of Object.keys(notes.alts)) {
      if (!keys.has(key)) out.push({ kind: 'tree', rule, key, message: `A syntax-tree note for "${rule}" no longer matches any of its alternatives: ${key}` });
    }
  }
  return out;
}

/** Keep notes attached when a rule is renamed: rule keys, precedence tables, and alternative texts that mention it. */
export function renameInAnnotations(a: Annotations | undefined, from: string, to: string, rekey: (altText: string) => string): Annotations | undefined {
  if (!a) return a;
  const tree: Record<string, RuleNotes> = {};
  for (const [rule, notes] of Object.entries(a.tree ?? {})) {
    const alts: Record<string, AltNote> = {};
    for (const [k, v] of Object.entries(notes.alts)) alts[rekey(k)] = v;
    tree[rule === from ? to : rule] = { alts };
  }
  return {
    precedence: a.precedence?.map((t) => (t.rule === from ? { ...t, rule: to } : t)),
    tree: a.tree ? tree : undefined,
  };
}
