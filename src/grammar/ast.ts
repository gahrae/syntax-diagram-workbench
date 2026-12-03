// Builds a syntax tree (AST) from a traced parse tree, using the language
// notes: tree notes name nodes and fields, and a precedence table re-groups
// operator expressions. Without notes, sensible defaults apply:
//
// - a lexical rule gives its text
// - an alternative with no rule references gives its text ("+", "true")
// - an alternative with one part that holds rule references passes that value through
// - the list pattern  x (sep x)*  gives { type: rule, items: [...] }, or just x when there is one
// - otherwise { type: rule, children: [...] }
//
// The Peggy exporter builds the same shapes, so a generated parser agrees
// with what the Test panel shows.

import type { TreeNode } from '../engine/runtime.js';
import { AltNote, Annotations, Fixity, PrecedenceTable, altKey, elements, findOperator, operatorShape } from './annotations';
import { Expr, Grammar } from './model';

export type AstValue = string | null | AstValue[] | AstNode;
export interface AstNode {
  type: string;
  [field: string]: AstValue;
}

/** How many rule references an expression can match: 0, 1, a few, or Infinity (repetition). */
export function maxRefs(e: Expr): number {
  switch (e.k) {
    case 'ref':
      return 1;
    case 'seq':
      return e.items.reduce((n, x) => n + maxRefs(x), 0);
    case 'alt':
      return Math.max(0, ...e.items.map(maxRefs));
    case 'opt':
      return maxRefs(e.e);
    case 'star':
    case 'plus':
      return maxRefs(e.e) > 0 ? Infinity : 0;
    case 'except':
      return maxRefs(e.e);
    default:
      return 0; // terminals, classes, empty, lookahead
  }
}

interface AltMatch {
  alt: Expr;
  index: number;
  /** Path of the alternative inside the rule ("" when the rule has no top-level choice). */
  prefix: string;
}

type Item =
  | { kind: 'atom'; value: AstValue }
  | { kind: 'op'; fixity: Fixity | 'suffix'; level: number; assoc: string; text: string; node: TreeNode; match: AltMatch; middle?: AstValue };

export function buildAst(tree: TreeNode, g: Grammar, notes: Annotations | undefined, text: string): AstValue {
  const rules = new Map(g.rules.map((r) => [r.name, r]));
  const textRules = new Set([...g.lexical, ...(g.noskip ?? [])]);
  const tables = new Map<string, PrecedenceTable>((notes?.precedence ?? []).map((t) => [t.rule, t]));

  const altOf = (node: TreeNode): AltMatch => {
    const r = rules.get(node.rule!)!;
    if (r.expr.k !== 'alt') return { alt: r.expr, index: 0, prefix: '' };
    const used = node.used?.find((p) => /^\d+$/.test(p));
    const index = used !== undefined ? Number(used) : Number((node.children?.find((c) => c.at)?.at ?? '0').split('.')[0]);
    return { alt: r.expr.items[index], index, prefix: String(index) };
  };
  const noteFor = (node: TreeNode, m: AltMatch): AltNote | undefined => notes?.tree?.[node.rule!]?.alts[altKey(m.alt)];

  const elementPath = (m: AltMatch, k: number) => (m.alt.k === 'seq' ? (m.prefix === '' ? String(k) : `${m.prefix}.${k}`) : m.prefix);
  const elementOf = (m: AltMatch, at: string): number => {
    if (m.alt.k !== 'seq') return 0;
    const rel = m.prefix === '' ? at : at.slice(m.prefix.length + 1);
    return Number(rel.split('.')[0]);
  };
  const childrenIn = (node: TreeNode, m: AltMatch, k: number) => (node.children ?? []).filter((c) => c.at !== undefined && elementOf(m, c.at) === k);

  /** Text of a part of a match: from its first token to its last, or its span when there are no tokens (lexical matching). */
  const textOf = (node: TreeNode, path: string, kids: TreeNode[]): string | null => {
    const toks = kids.filter((c) => c.token !== undefined || c.rule);
    if (toks.length) return text.slice(toks[0].start, toks[toks.length - 1].end) || null;
    const span = node.spans?.[path]?.[0];
    if (!span) return null;
    return text.slice(span[0], span[1]).trim() || null;
  };

  const elementValue = (node: TreeNode, m: AltMatch, k: number): AstValue => {
    const el = elements(m.alt)[k];
    if (!el) return null;
    const kids = childrenIn(node, m, k);
    const n = maxRefs(el);
    if (n === 0) return textOf(node, elementPath(m, k), kids);
    const refs = kids.filter((c) => c.rule);
    if (n === 1) return refs.length ? valueOf(refs[0]) : null;
    return refs.map(valueOf);
  };

  const fromNote = (node: TreeNode, m: AltMatch, note: AltNote, override: Record<number, AstValue> = {}): AstNode => {
    const out: AstNode = { type: note.node || node.rule! };
    for (const [k, f] of Object.entries(note.fields ?? {})) out[f] = Number(k) in override ? override[Number(k)] : elementValue(node, m, Number(k));
    return out;
  };

  const plainValue = (node: TreeNode): AstValue => {
    const m = altOf(node);
    const note = noteFor(node, m);
    if (note && (note.node || (note.fields && Object.keys(note.fields).length))) return fromNote(node, m, note);
    const els = elements(m.alt);
    const withRefs = els.map((e, i) => (maxRefs(e) > 0 ? i : -1)).filter((i) => i >= 0);
    if (!withRefs.length) return textOf(node, m.prefix, node.children ?? []);
    if (withRefs.length === 1) return elementValue(node, m, withRefs[0]);
    // the list pattern  x (sep x)*  : a single item passes through, several make a list
    if (withRefs.length === 2 && maxRefs(els[withRefs[0]]) === 1 && maxRefs(els[withRefs[1]]) === Infinity) {
      const first = elementValue(node, m, withRefs[0]);
      const rest = elementValue(node, m, withRefs[1]) as AstValue[];
      return rest.length ? { type: node.rule!, items: [first, ...rest] } : first;
    }
    return { type: node.rule!, children: withRefs.map((k) => elementValue(node, m, k)) };
  };

  // ---- operators: flatten nested operator matches, then re-group by precedence

  const operand = (node: TreeNode, m: AltMatch, k: number) => childrenIn(node, m, k).find((c) => c.rule === node.rule);

  const flatten = (node: TreeNode, t: PrecedenceTable, out: Item[]) => {
    const m = altOf(node);
    const shape = operatorShape(g, node.rule!, m.alt);
    const els = elements(m.alt);
    const opText = (k: number) => textOf(node, elementPath(m, k), childrenIn(node, m, k)) ?? '';
    const op = (fixity: Fixity, k: number) => {
      const f = findOperator(t, fixity, opText(k));
      return f ? { kind: 'op' as const, fixity, level: f.level, assoc: f.info.assoc, text: opText(k), node, match: m } : null;
    };
    if (shape) {
      const o = op(shape.fixity, shape.op);
      if (o) {
        const a = operand(node, m, 0);
        if (shape.fixity === 'infix' && a) {
          const b = operand(node, m, 2);
          if (b) {
            flatten(a, t, out);
            out.push(o);
            flatten(b, t, out);
            return;
          }
        }
        if (shape.fixity === 'prefix') {
          const b = operand(node, m, 1);
          if (b) {
            out.push(o);
            flatten(b, t, out);
            return;
          }
        }
        if (shape.fixity === 'postfix' && a) {
          flatten(a, t, out);
          out.push(o);
          return;
        }
        if (shape.fixity === 'ternary' && a) {
          const mid = operand(node, m, 2);
          const c = operand(node, m, 4);
          if (mid && c) {
            flatten(a, t, out);
            out.push({ ...o, middle: valueOf(mid) });
            flatten(c, t, out);
            return;
          }
        }
      }
    } else if (els.length === 2 && els[0].k === 'ref' && els[0].name === node.rule && maxRefs(els[1]) > 0) {
      // a suffix such as a call or member access: binds tighter than any operator
      const a = operand(node, m, 0);
      if (a) {
        flatten(a, t, out);
        out.push({ kind: 'op', fixity: 'suffix', level: -1, assoc: 'left', text: '', node, match: m });
        return;
      }
    }
    out.push({ kind: 'atom', value: plainValue(node) });
  };

  const regroup = (items: Item[], t: PrecedenceTable): AstValue => {
    let i = 0;
    const bp = (it: Item) => (it.kind === 'op' ? t.levels.length - it.level : 0); // tighter = higher
    const make = (it: Extract<Item, { kind: 'op' }>, operands: AstValue[]): AstValue => {
      const note = noteFor(it.node, it.match);
      const byIndex: Record<number, AstValue> = {};
      switch (it.fixity) {
        case 'infix':
          Object.assign(byIndex, { 0: operands[0], 1: it.text, 2: operands[1] });
          if (!note?.node && !note?.fields) return { type: 'Binary', operator: it.text, left: operands[0], right: operands[1] };
          break;
        case 'prefix':
          Object.assign(byIndex, { 0: it.text, 1: operands[0] });
          if (!note?.node && !note?.fields) return { type: 'Unary', operator: it.text, operand: operands[0] };
          break;
        case 'postfix':
          Object.assign(byIndex, { 0: operands[0], 1: it.text });
          if (!note?.node && !note?.fields) return { type: 'Postfix', operator: it.text, operand: operands[0] };
          break;
        case 'ternary':
          Object.assign(byIndex, { 0: operands[0], 2: it.middle ?? null, 4: operands[1] });
          if (!note?.node && !note?.fields) return { type: 'Conditional', test: operands[0], consequent: it.middle ?? null, alternate: operands[1] };
          break;
        case 'suffix': {
          byIndex[0] = operands[0];
          if (!note?.node && !note?.fields) {
            const els = elements(it.match.alt);
            const rest = els.map((e, k) => (k > 0 && maxRefs(e) > 0 ? k : -1)).filter((k) => k > 0);
            return { type: it.node.rule!, children: [operands[0], ...rest.map((k) => elementValue(it.node, it.match, k))] };
          }
          break;
        }
      }
      return fromNote(it.node, it.match, note!, byIndex);
    };
    const parse = (minBp: number): AstValue => {
      let left: AstValue;
      const first = items[i++];
      if (!first) return null;
      if (first.kind === 'op' && first.fixity === 'prefix') left = make(first, [parse(bp(first))]);
      else if (first.kind === 'atom') left = first.value;
      else left = null;
      for (;;) {
        const it = items[i];
        if (!it || it.kind !== 'op') break;
        if (it.fixity === 'suffix' || it.fixity === 'postfix') {
          if (it.fixity === 'postfix' && bp(it) < minBp) break;
          i++;
          left = make(it, [left]);
          continue;
        }
        if (it.fixity === 'prefix') break;
        const p = bp(it);
        if (p < minBp) break;
        i++;
        const right = parse(it.assoc === 'right' ? p : p + 1);
        left = make(it, [left, right]);
      }
      return left;
    };
    return parse(0);
  };

  const valueOf = (node: TreeNode): AstValue => {
    if (node.token !== undefined) return node.token;
    if (textRules.has(node.rule!)) return text.slice(node.start, node.end);
    const t = tables.get(node.rule!);
    if (t) {
      const items: Item[] = [];
      flatten(node, t, items);
      if (items.length > 1) return regroup(items, t);
    }
    return plainValue(node);
  };

  return valueOf(tree);
}
