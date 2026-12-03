// Whole-grammar edits: rename, inline and extract rules, plus who-uses-what.

import { Expr, Grammar, Path, children, cloneGrammar, getAt, normalize, refsIn, renameRefs, replaceAt, startRule, walk, withChildren } from './model';

export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*$/;

export interface RefactorResult {
  grammar?: Grammar;
  error?: string;
  note?: string;
}

function checkNewName(g: Grammar, name: string): string | undefined {
  if (!NAME_RE.test(name)) return 'Rule names start with a letter or _, then letters, digits, _ or single hyphens.';
  if (g.rules.some((r) => r.name === name)) return `There is already a rule called ${name}.`;
  return undefined;
}

const renameIn = (list: string[] | undefined, from: string, to: string) => list?.map((x) => (x === from ? to : x));

/** Rename a rule and every reference to it, including directives. */
export function renameRule(g0: Grammar, from: string, to: string): RefactorResult {
  const err = checkNewName(g0, to);
  if (err) return { error: err };
  const g = cloneGrammar(g0);
  for (const r of g.rules) {
    if (r.name === from) r.name = to;
    r.expr = renameRefs(r.expr, from, to);
  }
  if (g.start === from) g.start = to;
  if (g.skip === from) g.skip = to;
  g.lexical = renameIn(g.lexical, from, to)!;
  g.noskip = renameIn(g.noskip, from, to);
  g.syntactic = renameIn(g.syntactic, from, to);
  return { grammar: g };
}

function substitute(e: Expr, name: string, body: Expr): Expr {
  if (e.k === 'ref') return e.name === name ? body : e;
  const kids = children(e);
  if (!kids.length) return e;
  return withChildren(e, kids.map((c) => substitute(c, name, body)));
}

/** Replace every use of a rule with its definition, then remove the rule. */
export function inlineRule(g0: Grammar, name: string): RefactorResult {
  const rule = g0.rules.find((r) => r.name === name);
  if (!rule) return { error: `There is no rule called ${name}.` };
  if (refsIn(rule.expr).has(name)) return { error: `${name} refers to itself, so it can't be inlined.` };
  if (name === startRule(g0)) return { error: `${name} is the start rule. Make another rule the start rule first.` };
  if (name === g0.skip) return { error: `${name} is the @skip rule, so it can't be inlined.` };
  if (g0.noskip?.includes(name) || g0.syntactic?.includes(name)) return { error: `${name} is named in a @noskip or @syntactic directive, so it can't be inlined.` };
  const users = g0.rules.filter((r) => r.name !== name && refsIn(r.expr).has(name));
  const lexical = new Set(g0.lexical);
  if (lexical.has(name) && users.some((u) => !lexical.has(u.name))) {
    return { error: `${name} is a lexical rule used from ordinary rules. Inlining it there would let whitespace appear inside it.` };
  }
  const g = cloneGrammar(g0);
  g.rules = g.rules.filter((r) => r.name !== name);
  for (const r of g.rules) r.expr = normalize(substitute(r.expr, name, rule.expr));
  g.lexical = g.lexical.filter((x) => x !== name);
  return { grammar: g, note: users.length ? `Inlined ${name} into ${users.map((u) => u.name).join(', ')}.` : `${name} was not used anywhere, so it was removed.` };
}

/** Move part of a rule into a new rule of its own, and refer to it in its place. */
export function extractRule(g0: Grammar, ruleIndex: number, path: Path, newName: string): RefactorResult {
  const err = checkNewName(g0, newName);
  if (err) return { error: err };
  const rule = g0.rules[ruleIndex];
  const node = rule && getAt(rule.expr, path);
  if (!node) return { error: 'Select part of a diagram first.' };
  const g = cloneGrammar(g0);
  g.rules[ruleIndex].expr = replaceAt(g.rules[ruleIndex].expr, path, { k: 'ref', name: newName });
  g.rules.splice(ruleIndex + 1, 0, { name: newName, expr: node });
  // keep the matching the same: inside a lexical rule nothing is skipped, so the new rule is lexical too
  if (g.lexical.includes(rule.name)) g.lexical = [...g.lexical, newName];
  return { grammar: g };
}

/** For each rule, the rules whose definitions refer to it. */
export function usedBy(g: Grammar): Map<string, string[]> {
  const out = new Map<string, string[]>(g.rules.map((r) => [r.name, []]));
  for (const r of g.rules) {
    for (const n of refsIn(r.expr)) out.get(n)?.push(r.name);
  }
  return out;
}

/** For each rule, the rules it refers to, in order of first appearance. */
export function uses(g: Grammar): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of g.rules) {
    const seen: string[] = [];
    walk(r.expr, (e) => {
      if (e.k === 'ref' && !seen.includes(e.name)) seen.push(e.name);
    });
    out.set(r.name, seen);
  }
  return out;
}
