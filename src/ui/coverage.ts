// Which parts of the diagrams the saved "should pass" tests actually use.

import type { TreeNode, Validator } from '../engine/runtime.js';
import type { TestCase } from '../examples';
import { Expr, Grammar, startRule } from '../grammar/model';
import { uses } from '../grammar/refactor';

export interface Coverage {
  /** Paths used per rule. */
  used: Map<string, Set<string>>;
  /** Parts that can be covered, per rule (leaves of the diagram). */
  parts: Map<string, string[]>;
  covered: number;
  total: number;
  /** Rules tests can't record, with the reason: only used between tokens, or only to exclude or look ahead. */
  untracked: Map<string, string>;
  /** Number of passing tests the figures come from. */
  tests: number;
}

/** Diagram boxes that a test can use: terminals, rule references, character sets and lookaheads. */
function leafPaths(e: Expr, path: string, out: string[]) {
  const sub = (x: Expr, i: number) => leafPaths(x, path === '' ? String(i) : `${path}.${i}`, out);
  switch (e.k) {
    case 'seq':
    case 'alt':
      e.items.forEach(sub);
      break;
    case 'opt':
    case 'star':
    case 'plus':
      sub(e.e, 0);
      break;
    case 'except':
      sub(e.e, 0); // the excluded part never matches in a valid input
      break;
    case 'empty':
      break;
    default:
      out.push(path); // lit, ref, class, any, look
  }
}

/** Rule references a match can record: not the excluded part of a - b, not inside a lookahead. */
function recordedCalls(g: Grammar): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const visit = (e: Expr, acc: Set<string>) => {
    switch (e.k) {
      case 'ref':
        acc.add(e.name);
        break;
      case 'seq':
      case 'alt':
        e.items.forEach((x) => visit(x, acc));
        break;
      case 'opt':
      case 'star':
      case 'plus':
        visit(e.e, acc);
        break;
      case 'except':
        visit(e.e, acc);
        break;
    }
  };
  for (const r of g.rules) {
    const acc = new Set<string>();
    visit(r.expr, acc);
    out.set(r.name, [...acc]);
  }
  return out;
}

/** Rules reachable from the start rule without going through the @skip rule. */
function reachable(g: Grammar): Set<string> {
  const calls = recordedCalls(g);
  const seen = new Set<string>();
  const stack = [startRule(g)].filter((x): x is string => !!x);
  while (stack.length) {
    const r = stack.pop()!;
    if (seen.has(r) || r === g.skip) continue;
    seen.add(r);
    stack.push(...(calls.get(r) ?? []));
  }
  return seen;
}

export function computeCoverage(g: Grammar, v: Validator, tests: TestCase[]): Coverage {
  const used = new Map<string, Set<string>>(g.rules.map((r) => [r.name, new Set()]));
  const visit = (n: TreeNode) => {
    if (n.rule && n.used) {
      const set = used.get(n.rule);
      if (set) for (const p of n.used) set.add(p);
    }
    n.children?.forEach(visit);
  };
  let count = 0;
  for (const t of tests) {
    if (t.expect !== 'pass') continue;
    try {
      const r = v.validate(t.input, t.start, { trace: true });
      if (r.ok && r.tree) {
        visit(r.tree);
        count++;
      }
    } catch {
      // a test that cannot be run adds nothing
    }
  }
  const reach = reachable(g);
  const fromSkip = reachableFromSkip(g);
  const parts = new Map<string, string[]>();
  const untracked = new Map<string, string>();
  const anyUse = reachableVia(g, uses(g), [startRule(g)!].filter(Boolean));
  let covered = 0;
  let total = 0;
  for (const r of g.rules) {
    if (!reach.has(r.name)) {
      // whitespace and comments: matched between tokens, never recorded in a parse tree
      if (fromSkip.has(r.name)) untracked.set(r.name, 'Matched between tokens (whitespace and comments), so tests do not record it.');
      else if (anyUse.has(r.name)) untracked.set(r.name, 'Only used to exclude text (a - b) or to look ahead (&a, !a), so tests never use it directly.');
      continue;
    }
    const list: string[] = [];
    leafPaths(r.expr, '', list);
    parts.set(r.name, list);
    total += list.length;
    const u = used.get(r.name)!;
    covered += list.filter((p) => u.has(p)).length;
  }
  return { used, parts, covered, total, untracked, tests: count };
}

function reachableFromSkip(g: Grammar): Set<string> {
  return reachableVia(g, uses(g), g.skip ? [g.skip] : []);
}

function reachableVia(g: Grammar, calls: Map<string, string[]>, from: string[]): Set<string> {
  void g;
  const seen = new Set<string>();
  const stack = [...from];
  while (stack.length) {
    const r = stack.pop()!;
    if (seen.has(r)) continue;
    seen.add(r);
    stack.push(...(calls.get(r) ?? []));
  }
  return seen;
}
