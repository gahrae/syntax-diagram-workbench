// Structural edits on a rule's expression, used by the diagram editor.
// Each function returns the new expression and where the selection should go.

import { Expr, Path, children, empty, getAt, normalize, replaceAt } from './model';

export interface EditResult {
  expr: Expr;
  select?: Path;
}

const parentOf = (path: Path) => path.slice(0, -1);
const last = (path: Path) => path[path.length - 1];

function done(expr: Expr, select?: Path): EditResult {
  const n = normalize(expr);
  if (select && !getAt(n, select)) select = undefined;
  return { expr: n, select };
}

export function replaceNode(root: Expr, path: Path, repl: Expr): EditResult {
  return done(replaceAt(root, path, repl), path);
}

export function insertNode(root: Expr, path: Path, node: Expr, where: 'before' | 'after'): EditResult {
  if (path.length) {
    const parent = getAt(root, parentOf(path))!;
    if (parent.k === 'seq') {
      const i = last(path) + (where === 'after' ? 1 : 0);
      const items = parent.items.slice();
      items.splice(i, 0, node);
      const sel = node.k === 'seq' ? parentOf(path) : [...parentOf(path), i];
      return done(replaceAt(root, parentOf(path), { k: 'seq', items }), sel);
    }
  }
  const cur = getAt(root, path)!;
  if (cur.k === 'empty') return done(replaceAt(root, path, node), path);
  const items = where === 'after' ? [cur, node] : [node, cur];
  return done(replaceAt(root, path, { k: 'seq', items }), node.k === 'seq' ? path : [...path, where === 'after' ? 1 : 0]);
}

export function addAlternative(root: Expr, path: Path, node: Expr): EditResult {
  if (path.length) {
    const parent = getAt(root, parentOf(path))!;
    if (parent.k === 'alt') {
      const items = parent.items.slice();
      const i = last(path) + 1;
      items.splice(i, 0, node);
      return done(replaceAt(root, parentOf(path), { k: 'alt', items }), [...parentOf(path), i]);
    }
  }
  const cur = getAt(root, path)!;
  return done(replaceAt(root, path, { k: 'alt', items: [cur, node] }), [...path, 1]);
}

export function wrap(root: Expr, path: Path, kind: 'opt' | 'star' | 'plus'): EditResult {
  const cur = getAt(root, path)!;
  if (cur.k === kind) return unwrap(root, path);
  // changing one repetition kind into another
  if (cur.k === 'opt' || cur.k === 'star' || cur.k === 'plus') return done(replaceAt(root, path, { k: kind, e: cur.e }), path);
  return done(replaceAt(root, path, { k: kind, e: cur }), path);
}

export function canUnwrap(root: Expr, path: Path): boolean {
  const cur = getAt(root, path);
  return !!cur && (cur.k === 'opt' || cur.k === 'star' || cur.k === 'plus' || cur.k === 'except' || cur.k === 'look');
}

export function unwrap(root: Expr, path: Path): EditResult {
  const cur = getAt(root, path)!;
  if (cur.k === 'opt' || cur.k === 'star' || cur.k === 'plus' || cur.k === 'except' || cur.k === 'look') return done(replaceAt(root, path, cur.e), path);
  return { expr: root, select: path };
}

export function deleteNode(root: Expr, path: Path): EditResult {
  if (!path.length) return done(empty(), []);
  const pp = parentOf(path);
  const parent = getAt(root, pp)!;
  const i = last(path);
  switch (parent.k) {
    case 'seq':
    case 'alt': {
      const items = parent.items.filter((_, j) => j !== i);
      const sel = items.length > 1 ? [...pp, Math.min(i, items.length - 1)] : pp;
      return done(replaceAt(root, pp, { ...parent, items }), sel);
    }
    case 'opt':
    case 'star':
    case 'plus':
    case 'look':
      return deleteNode(root, pp);
    case 'except':
      // removing the excluded part leaves the base; removing the base removes both
      return i === 1 ? done(replaceAt(root, pp, parent.e), pp) : deleteNode(root, pp);
    default:
      return done(root);
  }
}

export function canMove(root: Expr, path: Path, dir: -1 | 1): boolean {
  if (!path.length) return false;
  const parent = getAt(root, parentOf(path));
  if (!parent || (parent.k !== 'seq' && parent.k !== 'alt')) return false;
  const j = last(path) + dir;
  return j >= 0 && j < parent.items.length;
}

export function moveNode(root: Expr, path: Path, dir: -1 | 1): EditResult {
  if (!canMove(root, path, dir)) return { expr: root, select: path };
  const pp = parentOf(path);
  const parent = getAt(root, pp) as Extract<Expr, { k: 'seq' | 'alt' }>;
  const i = last(path);
  const items = parent.items.slice();
  [items[i], items[i + dir]] = [items[i + dir], items[i]];
  return done(replaceAt(root, pp, { ...parent, items }), [...pp, i + dir]);
}

/** Human-readable description of a node, for the inspector. */
export function describe(e: Expr): string {
  switch (e.k) {
    case 'lit':
      return 'terminal';
    case 'ref':
      return 'rule reference';
    case 'class':
      return e.neg ? 'character class (negated)' : 'character class';
    case 'any':
      return 'any character';
    case 'empty':
      return 'nothing (empty)';
    case 'seq':
      return `sequence of ${e.items.length}`;
    case 'alt':
      return `choice of ${e.items.length}`;
    case 'opt':
      return 'optional';
    case 'star':
      return 'zero or more';
    case 'plus':
      return 'one or more';
    case 'except':
      return 'exception (a, but not b)';
    case 'look':
      return e.neg ? 'lookahead: not followed by' : 'lookahead: followed by';
  }
}

export { children };
