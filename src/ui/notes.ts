// The language-notes editor: per rule, syntax-tree node and field names for
// each alternative, and (for operator rules) a precedence table. Notes are
// stored beside the grammar, never in the EBNF text.

import { Annotations, AltNote, Assoc, Fixity, PrecedenceTable, alternatives, altKey, elements, findOperator, operatorShape, operatorTexts } from '../grammar/annotations';
import { maxRefs } from '../grammar/ast';
import { printExpr } from '../grammar/ebnf';
import { Expr, Grammar } from '../grammar/model';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface NotesHost {
  grammar(): Grammar | undefined;
  notes(): Annotations | undefined;
  setNotes(n: Annotations | undefined): void;
  /** Open Help at the section about language notes. */
  showHelp(): void;
}

/** Node names the syntax tree uses when a precedence table groups operators. */
export const OPERATOR_NODES = ['Binary', 'Unary', 'Postfix', 'Conditional'];

/**
 * What an alternative gives in the syntax tree when it has no note, as shown in
 * the Notes dialog. Mirrors the defaults in buildAst (src/grammar/ast.ts).
 */
export function defaultTreeShape(g: Grammar, rule: string, alt: Expr, notes: Annotations | undefined): { node?: string; html: string } {
  const code = (s: string) => `<code>${esc(s)}</code>`;
  const table = notes?.precedence?.find((t) => t.rule === rule);
  const shape = operatorShape(g, rule, alt);
  const els = elements(alt);
  if (shape && table) {
    const ops = shape.fixity === 'ternary' ? ['?'] : (operatorTexts(g, els[shape.op]) ?? []);
    if (ops.some((o) => findOperator(table, shape.fixity, o))) {
      const fields: Record<Fixity, [string, string]> = {
        infix: ['Binary', '{ operator, left, right }'],
        prefix: ['Unary', '{ operator, operand }'],
        postfix: ['Postfix', '{ operand, operator }'],
        ternary: ['Conditional', '{ test, consequent, alternate }'],
      };
      const [node, f] = fields[shape.fixity];
      return { node, html: `${code(node + ' ' + f)}, grouped by the precedence table` };
    }
  }
  const withRefs = els.map((e, i) => (maxRefs(e) > 0 ? i : -1)).filter((i) => i >= 0);
  if (!withRefs.length) return { html: 'its text' };
  if (withRefs.length === 1) {
    const e = els[withRefs[0]];
    return { html: maxRefs(e) === 1 ? `the value of ${code(printExpr(e))}, passed through` : `a list of the values of ${code(printExpr(e))}` };
  }
  if (withRefs.length === 2 && maxRefs(els[withRefs[0]]) === 1 && maxRefs(els[withRefs[1]]) === Infinity)
    return { node: rule, html: `${code(rule + ' { items }')}, or just the item when there is only one` };
  return { node: rule, html: code(rule + ' { children }') };
}

/** Suggestions for the Node box: names already used in this grammar's notes, then the operator defaults. */
export function nodeNames(a: Annotations | undefined): string[] {
  const used = new Set<string>();
  for (const rn of Object.values(a?.tree ?? {})) for (const n of Object.values(rn.alts)) if (n.node) used.add(n.node);
  return [...[...used].sort(), ...OPERATOR_NODES.filter((x) => !used.has(x))];
}

/** Drop empty entries so "no notes" is stored as nothing. */
export function tidyNotes(a: Annotations): Annotations | undefined {
  const tree: Annotations['tree'] = {};
  for (const [rule, rn] of Object.entries(a.tree ?? {})) {
    const alts: Record<string, AltNote> = {};
    for (const [k, n] of Object.entries(rn.alts)) {
      const fields = Object.fromEntries(Object.entries(n.fields ?? {}).filter(([, f]) => f.trim()));
      if (n.node?.trim() || Object.keys(fields).length) alts[k] = { node: n.node?.trim() || undefined, fields };
    }
    if (Object.keys(alts).length) tree[rule] = { alts };
  }
  const precedence = (a.precedence ?? []).filter((t) => t.levels.length);
  const out: Annotations = {};
  if (precedence.length) out.precedence = precedence;
  if (Object.keys(tree).length) out.tree = tree;
  return out.precedence || out.tree ? out : undefined;
}

/** Whether a rule has any notes (for the badge on its card). */
export function ruleHasNotes(a: Annotations | undefined, rule: string): boolean {
  return !!a && (!!a.tree?.[rule] || !!a.precedence?.some((t) => t.rule === rule));
}

/** A first precedence table: one level per operator alternative, in grammar order. */
export function draftPrecedence(g: Grammar, rule: string): PrecedenceTable {
  const r = g.rules.find((x) => x.name === rule)!;
  const levels: PrecedenceTable['levels'] = [];
  const order: Fixity[] = ['postfix', 'prefix', 'infix', 'ternary'];
  for (const fixity of order) {
    for (const alt of alternatives(r)) {
      const s = operatorShape(g, rule, alt);
      if (!s || s.fixity !== fixity) continue;
      const els = elements(alt);
      const ops = fixity === 'ternary' ? [...(operatorTexts(g, els[s.op]) ?? []).slice(0, 1), ...(operatorTexts(g, els[s.op2!]) ?? []).slice(0, 1)] : (operatorTexts(g, els[s.op]) ?? []);
      levels.push({ fixity, assoc: fixity === 'prefix' || fixity === 'ternary' ? 'right' : 'left', operators: ops });
    }
  }
  return { rule, levels };
}

export class NotesEditor {
  private rule = '';
  constructor(private host: NotesHost) {
    const body = document.getElementById('notes-body')!;
    body.addEventListener('input', (e) => this.onInput(e.target as HTMLElement));
    body.addEventListener('change', (e) => this.onInput(e.target as HTMLElement));
    body.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-p]');
      if (b?.dataset.p === 'help') this.host.showHelp();
      else if (b) this.onPrecedenceButton(b);
    });
  }

  open(rule: string) {
    this.rule = rule;
    this.render();
    const d = document.getElementById('notes-dialog') as HTMLDialogElement;
    if (!d.open) d.showModal();
  }

  private current(): Annotations {
    return structuredClone(this.host.notes() ?? {});
  }

  private save(a: Annotations, rerender = false) {
    this.host.setNotes(tidyNotes(a));
    if (rerender) this.render();
  }

  private table(a: Annotations): PrecedenceTable | undefined {
    return a.precedence?.find((t) => t.rule === this.rule);
  }

  render() {
    const g = this.host.grammar();
    const body = document.getElementById('notes-body')!;
    const r = g?.rules.find((x) => x.name === this.rule);
    if (!g || !r) {
      body.innerHTML = '<p class="muted">Fix the grammar first.</p>';
      return;
    }
    const a = this.host.notes() ?? {};
    const lexical = g.lexical.includes(r.name) || !!g.noskip?.includes(r.name);
    const alts = alternatives(r);
    const altRows = alts
      .map((alt, ai) => {
        const key = altKey(alt);
        const n = a.tree?.[r.name]?.alts[key] ?? {};
        const shape = operatorShape(g, r.name, alt);
        const parts = elements(alt)
          .map(
            (el, k) => `<tr><td><code>${esc(printExpr(el))}</code></td><td><input data-alt="${ai}" data-field="${k}" value="${esc(n.fields?.[k] ?? '')}" placeholder="(not kept)" spellcheck="false" aria-label="Field name for ${esc(printExpr(el))}" /></td></tr>`,
          )
          .join('');
        const def = defaultTreeShape(g, r.name, alt, a);
        return `<fieldset class="alt-note">
          <legend><code>${esc(key)}</code>${shape ? ` <span class="badge">${shape.fixity} operator</span>` : ''}</legend>
          <p class="alt-default">With no note: ${def.html}</p>
          <label>Node <input data-alt="${ai}" data-node value="${esc(n.node ?? '')}" placeholder="${esc(def.node ?? 'none')}" list="node-names" spellcheck="false" autocomplete="off" /></label>
          <table class="fields"><thead><tr><th>Part</th><th>Field</th></tr></thead><tbody>${parts}</tbody></table>
        </fieldset>`;
      })
      .join('');
    const t = this.table(a);
    const isOpRule = alts.some((alt) => operatorShape(g, r.name, alt));
    const fix = (v: string, cur: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${v}</option>`;
    const precedence = !isOpRule
      ? ''
      : `<h3>Operator precedence</h3>
        <p class="muted small">Tightest-binding level first. ${esc(r.name)} has operator alternatives (<code>${esc(r.name)} op ${esc(r.name)}</code> and similar), so a table here tells exporters and the syntax tree how to group <code>a + b * c</code>. Alternatives such as calls and member access (<code>${esc(r.name)} something</code>) bind tighter than every level.</p>
        ${
          t
            ? `<table class="prec"><thead><tr><th>#</th><th>Operators (space-separated)</th><th>Kind</th><th>Grouping</th><th></th></tr></thead><tbody>${t.levels
                .map(
                  (l, i) => `<tr>
              <td>${i + 1}</td>
              <td><input data-level="${i}" data-ops value="${esc(l.operators.join(' '))}" spellcheck="false" aria-label="Operators at level ${i + 1}" /></td>
              <td><select data-level="${i}" data-fixity aria-label="Kind">${(['infix', 'prefix', 'postfix', 'ternary'] as Fixity[]).map((f) => fix(f, l.fixity)).join('')}</select></td>
              <td><select data-level="${i}" data-assoc aria-label="Grouping">${(['left', 'right', 'none'] as Assoc[]).map((x) => fix(x, l.assoc)).join('')}</select></td>
              <td class="nowrap"><button data-p="up" data-level="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Bind tighter">↑</button><button data-p="down" data-level="${i}" ${i === t.levels.length - 1 ? 'disabled' : ''} aria-label="Bind looser">↓</button><button data-p="del" data-level="${i}" aria-label="Remove level">✕</button></td>
            </tr>`,
                )
                .join('')}</tbody></table>
            <p><button data-p="add">Add level</button> <button data-p="remove" class="danger">Remove table</button></p>`
            : `<p><button data-p="draft">Start a table from the grammar</button></p>`
        }`;
    body.innerHTML = `<h2>Language notes: ${esc(r.name)}</h2>
      <p class="muted small">Notes are kept with the grammar (saved, exported and shared with it) but never added to the EBNF text. They shape the syntax tree in the Test panel and the Peggy, ANTLR and tree-sitter exports.</p>
      ${precedence}
      <h3>Syntax tree</h3>
      ${
        lexical
          ? `<p class="muted small">${esc(r.name)} is a token rule, so in the syntax tree it is just its text.</p>`
          : `<p class="muted small"><strong>Node</strong> is the type name your own code will check, such as <code>Call</code>
            or <code>IfStatement</code>. Any name works. Give a <strong>Field</strong> name to each part worth keeping: once an
            alternative has a note, parts without a field name are dropped. An alternative with no note keeps the default shown
            under its heading. <button type="button" class="link" data-p="help">How syntax trees work</button></p>${altRows}
            <datalist id="node-names">${nodeNames(a).map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist>`
      }`;
  }

  private onInput(el: HTMLElement) {
    const g = this.host.grammar();
    const r = g?.rules.find((x) => x.name === this.rule);
    if (!g || !r) return;
    const a = this.current();
    if (el.dataset.alt !== undefined) {
      const alt = alternatives(r)[Number(el.dataset.alt)];
      const key = altKey(alt);
      a.tree ??= {};
      a.tree[r.name] ??= { alts: {} };
      const n = (a.tree[r.name].alts[key] ??= {});
      const v = (el as HTMLInputElement).value.trim();
      if (el.dataset.node !== undefined) n.node = v || undefined;
      else {
        n.fields ??= {};
        if (v) n.fields[Number(el.dataset.field)] = v;
        else delete n.fields[Number(el.dataset.field)];
      }
      this.save(a);
      return;
    }
    const t = this.table(a);
    if (!t || el.dataset.level === undefined) return;
    const l = t.levels[Number(el.dataset.level)];
    const v = (el as HTMLInputElement).value;
    if (el.dataset.ops !== undefined) l.operators = v.split(/\s+/).filter(Boolean);
    if (el.dataset.fixity !== undefined) l.fixity = v as Fixity;
    if (el.dataset.assoc !== undefined) l.assoc = v as Assoc;
    this.save(a);
  }

  private onPrecedenceButton(b: HTMLButtonElement) {
    const g = this.host.grammar();
    if (!g) return;
    const a = this.current();
    a.precedence ??= [];
    const t = this.table(a);
    const i = Number(b.dataset.level);
    switch (b.dataset.p) {
      case 'draft':
        a.precedence.push(draftPrecedence(g, this.rule));
        break;
      case 'remove':
        a.precedence = a.precedence.filter((x) => x.rule !== this.rule);
        break;
      case 'add':
        t?.levels.push({ operators: [], fixity: 'infix', assoc: 'left' });
        break;
      case 'del':
        t?.levels.splice(i, 1);
        break;
      case 'up':
      case 'down': {
        const j = b.dataset.p === 'up' ? i - 1 : i + 1;
        if (t) [t.levels[i], t.levels[j]] = [t.levels[j], t.levels[i]];
        break;
      }
    }
    // an added level is empty, so keep it while editing rather than tidying it away
    this.host.setNotes(b.dataset.p === 'add' ? a : tidyNotes(a));
    this.render();
  }
}
