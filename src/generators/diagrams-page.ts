// The "diagrams page" download: one self-contained HTML file with every rule's
// railroad diagram, for reading, sharing and printing outside the workbench.
//
// Rule boxes link to their rule, each rule lists the rules that use it, and a
// contents list (with a filter) sits beside the diagrams. Readers can choose
// what each rule shows: the diagram, the rule in one of the text notations,
// and the language notes. Every option is in the file; the choices only hide
// parts of it.

import { DIAGRAM_COLORS, DiagramColors, diagramCss, renderRule } from '../diagram/railroad';
import { Annotations, alternatives, altKey, elements } from '../grammar/annotations';
import { printExpr } from '../grammar/ebnf';
import { Grammar, Rule, startRule } from '../grammar/model';
import { NOTATIONS, printNotation } from '../grammar/notations';
import { usedBy } from '../grammar/refactor';

export interface DiagramsPageInput {
  name: string;
  grammar: Grammar;
  notes?: Annotations;
  /** The colour scheme the page opens in (an id from SCHEMES). Readers can change it. */
  scheme?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One rule on its own, in a notation, without the grammar-wide settings lines. */
function ruleText(rule: Rule, notation: (typeof NOTATIONS)[number]['id']): string {
  return printNotation({ rules: [{ ...rule, comment: undefined }], lexical: [] }, notation, { intro: false }).trim();
}

function notesHtml(rule: Rule, notes: Annotations | undefined): string {
  const parts: string[] = [];
  const tree = notes?.tree?.[rule.name];
  if (tree) {
    const rows = alternatives(rule)
      .map((alt) => {
        const n = tree.alts[altKey(alt)];
        if (!n) return '';
        const els = elements(alt);
        const fields = Object.entries(n.fields ?? {})
          .filter(([i]) => els[Number(i)])
          .map(([i, f]) => `<code>${esc(f)}</code>: <code>${esc(printExpr(els[Number(i)]))}</code>`)
          .join('<br>');
        return `<tr><td><code>${esc(altKey(alt))}</code></td><td>${n.node ? `<code>${esc(n.node)}</code>` : ''}</td><td>${fields}</td></tr>`;
      })
      .join('');
    if (rows) parts.push(`<h3>Syntax tree</h3><table><thead><tr><th>Alternative</th><th>Node</th><th>Fields</th></tr></thead><tbody>${rows}</tbody></table>`);
  }
  const table = notes?.precedence?.find((t) => t.rule === rule.name && t.levels.length);
  if (table) {
    const rows = table.levels
      .map((l, i) => `<tr><td>${i + 1}</td><td>${l.operators.map((o) => `<code>${esc(o)}</code>`).join(' ')}</td><td>${l.fixity}</td><td>${l.assoc}</td></tr>`)
      .join('');
    parts.push(
      `<h3>Operator precedence</h3><p class="hint">Tightest-binding first.</p><table><thead><tr><th>#</th><th>Operators</th><th>Kind</th><th>Grouping</th></tr></thead><tbody>${rows}</tbody></table>`,
    );
  }
  return parts.length ? `<div class="notes">${parts.join('')}</div>` : '';
}

// Colour schemes for the page. Each sets the same variables, which the page and
// diagramCss(true) use. Downloaded SVGs keep the fixed default colours.
export const SCHEMES: { id: string; label: string; vars: string; printable: boolean }[] = [
  {
    id: 'default',
    label: 'Default',
    printable: true,
    vars: '--bg:#fff;--fg:#222;--muted:#666;--link:#1a56c4;--border:#ddd;--faint:#eee;--side:#fafaf8;--code:#f6f6f4;--code-border:transparent;--target:#fff3c4;--track:#333;--box-stroke:#333;--box:#fff;--terminal:#fff8e1;--rule:#e8f0fe;--chars:#e9f7ef;--box-text:#111;--frame:#999;--look:#8a3ffc',
  },
  {
    id: 'bw',
    label: 'Black and white',
    printable: true,
    vars: '--bg:#fff;--fg:#000;--muted:#000;--link:#000;--border:#000;--faint:#000;--side:#fff;--code:#fff;--code-border:#000;--target:#fff;--track:#000;--box-stroke:#000;--box:#fff;--terminal:#fff;--rule:#fff;--chars:#fff;--box-text:#000;--frame:#000;--look:#000',
  },
  {
    id: 'gray',
    label: 'Grayscale',
    printable: true,
    vars: '--bg:#fff;--fg:#222;--muted:#666;--link:#333;--border:#ccc;--faint:#e6e6e6;--side:#f7f7f7;--code:#f3f3f3;--code-border:transparent;--target:#e2e2e2;--track:#333;--box-stroke:#333;--box:#fff;--terminal:#fff;--rule:#e0e0e0;--chars:#f0f0f0;--box-text:#111;--frame:#888;--look:#555',
  },
  {
    // Pale green boxes and black lines on warm off-white. Printed, the background drops out
    // and the pale fills cost little ink.
    id: 'mint',
    label: 'Mint',
    printable: true,
    vars: '--bg:#f5f2f0;--fg:#111;--muted:#5c5956;--link:#17692a;--border:#cfcac6;--faint:#e2ddd9;--side:#ece8e5;--code:#ebe7e4;--code-border:transparent;--target:#ccffcc;--track:#000;--box-stroke:#000;--box:#fff;--terminal:#ccffcc;--rule:#a8ecaf;--chars:#e6ffe6;--box-text:#000;--frame:#7b7978;--look:#17692a',
  },
  {
    id: 'dark',
    label: 'Dark',
    printable: false,
    vars: '--bg:#17191d;--fg:#e6e6e6;--muted:#a0a4ab;--link:#8ab4ff;--border:#33373e;--faint:#2a2d33;--side:#1e2126;--code:#22252a;--code-border:transparent;--target:#4a3f12;--track:#c8c8c8;--box-stroke:#c8c8c8;--box:#22252a;--terminal:#3b3320;--rule:#1f2f4a;--chars:#1d3a2c;--box-text:#f0f0f0;--frame:#7a7f87;--look:#b48cff;color-scheme:dark',
  },
  {
    id: 'blueprint',
    label: 'Blueprint',
    printable: false,
    vars: '--bg:#0f3460;--fg:#e8f1ff;--muted:#a9c3e6;--link:#fff;--border:#3a6aa8;--faint:#24528c;--side:#0c2b50;--code:#0c2b50;--code-border:transparent;--target:#2a5d9c;--track:#fff;--box-stroke:#fff;--box:#0f3460;--terminal:#0f3460;--rule:#174a85;--chars:#12406f;--box-text:#fff;--frame:#a9c3e6;--look:#ffd166;color-scheme:dark',
  },
];

/** A scheme's diagram colours and page background, for SVG and PNG downloads. Unknown ids give the default. */
export function schemeLook(id: string): { colors: DiagramColors; background: string } {
  const x = SCHEMES.find((s) => s.id === id) ?? SCHEMES[0];
  const vars = new Map(x.vars.split(';').map((v) => v.split(':').map((p) => p.trim()) as [string, string]));
  const colors = { ...DIAGRAM_COLORS };
  for (const k of Object.keys(colors) as (keyof DiagramColors)[]) colors[k] = vars.get(`--${k}`) ?? colors[k];
  return { colors, background: vars.get('--bg') ?? '#fff' };
}

const schemeCss = (screenOnly: boolean) =>
  SCHEMES.filter((x) => x.id !== 'default' && x.printable !== screenOnly)
    .map((x) => `body[data-scheme="${x.id}"]{${x.vars}}`)
    .join('\n');

const PAGE_CSS = `
*{box-sizing:border-box}
body{${SCHEMES[0].vars}}
${schemeCss(false)}
@media screen{
${schemeCss(true)}
}
body{font:15px/1.5 system-ui,sans-serif;margin:0;color:var(--fg);background:var(--bg)}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
a{color:var(--link)}
.page{display:grid;grid-template-columns:var(--side-w,17rem) minmax(0,1fr);min-height:100vh}
.side{position:sticky;top:0;height:100vh;display:flex;flex-direction:column;border-right:1px solid var(--border);background:var(--side);min-width:0}
.side-toggle{position:absolute;top:.5rem;right:.5rem;z-index:2;width:1.75rem;height:1.75rem;padding:0;font:inherit;line-height:1;border:1px solid var(--border);border-radius:4px;background:var(--bg);cursor:pointer;color:var(--fg)}
.side-toggle:hover{background:var(--faint)}
.side-resize{position:absolute;top:0;bottom:0;right:-4px;width:8px;cursor:col-resize;z-index:1}
.side-resize:hover,.side-resize:focus-visible,body.resizing .side-resize{background:var(--link);opacity:.35;outline:none}
body.resizing{cursor:col-resize;user-select:none}
body.side-closed .page{grid-template-columns:2.75rem minmax(0,1fr)}
body.side-closed .side>:not(.side-toggle):not(.side-resize){display:none}
.options{border:0;border-bottom:1px solid var(--border);margin:0;padding:.75rem 1rem;display:grid;gap:.3rem;font-size:14px}
.options legend{float:left;width:100%;padding:0;margin-bottom:.1rem;font-size:.8rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
.options label{display:flex;gap:.4rem;align-items:center}
.options select{font:inherit;font-size:13px}
.options label.off{color:var(--muted);opacity:.75}
.options .hint{margin:0}
.options .gap{margin-top:.35rem}
.contents{flex:1;overflow:auto;padding:.75rem 1rem 1rem}
.contents input{width:100%;padding:.3rem .4rem;font:inherit;margin-bottom:.25rem}
.contents h2{font-size:.8rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:1rem 0 .25rem}
.contents ul{list-style:none;margin:0;padding:0}
.contents li a{display:block;padding:.05rem 0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;text-decoration:none;overflow-wrap:anywhere}
.contents li a:hover{text-decoration:underline}
main{padding:0 1.5rem 3rem;min-width:0}
header.top{padding-top:1.5rem}
header.top h1{margin:0 0 .25rem}
header.top p{max-width:80ch}
section.rule{padding:.5rem 0 1rem;border-bottom:1px solid var(--faint);scroll-margin-top:.5rem}
section.rule:target>h2{background:var(--target)}
body[data-scheme="bw"] section.rule:target>h2{outline:2px solid #000}
section.rule h2{font:600 1.05rem/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;margin:1rem 0 .25rem;padding:0 .2rem;display:inline-block}
section.rule>p{max-width:80ch;margin:.25rem 0}
.diagram{overflow-x:auto;padding:.25rem 0}
.diagram svg{display:block;max-width:none}
pre.text{background:var(--code);border:1px solid var(--code-border);padding:.5rem .75rem;overflow:auto;margin:.5rem 0}
.notes{margin:.5rem 0}
.notes h3{font-size:.9rem;margin:.75rem 0 .25rem}
.notes table{border-collapse:collapse;font-size:14px}
.notes th,.notes td{border:1px solid var(--border);padding:.2rem .5rem;text-align:left;vertical-align:top}
.notes th{background:var(--code)}
.hint{color:var(--muted);font-size:13px;margin:.1rem 0 .3rem}
.used-by{color:var(--muted);font-size:14px}
.used-by a{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
body.hide-diagrams .diagram,body.hide-notes .notes,body.hide-used-by .used-by,body.hide-descriptions .desc,body.hide-intro .intro{display:none}
body.hide-separators section.rule{border-bottom:0}
pre.text{display:none}
body[data-notation="ebnf"] pre.text.ebnf,body[data-notation="iso"] pre.text.iso,body[data-notation="bnf"] pre.text.bnf,body[data-notation="abnf"] pre.text.abnf{display:block}
@media (max-width:800px){
  .page{display:block}
  .side{position:static;height:auto;border-right:0;border-bottom:1px solid var(--border)}
  .side-resize{display:none}
  body.side-closed .side{min-height:2.75rem}
  .contents{max-height:40vh}
  main{padding:0 1rem 2rem}
}
@media print{
  .page{display:block}
  .side{display:none}
  a{color:inherit;text-decoration:none}
  section.rule{break-inside:avoid}
  .diagram{overflow:visible}
  .diagram svg{max-width:100%;height:auto}
}
${diagramCss(true)}
.diagram a:hover rect,.diagram a:focus rect{stroke:var(--link);stroke-width:2.5}
`;

// Small, dependency-free: the view options and the contents filter.
const PAGE_JS = `
(function () {
  var body = document.body;
  // Apply the controls as they are now too: browsers can restore them on reload.
  document.querySelectorAll('.options input[data-hide]').forEach(function (box) {
    var apply = function () { body.classList.toggle(box.dataset.hide, !box.checked); };
    box.addEventListener('change', apply);
    apply();
  });
  document.querySelectorAll('.options select[data-set]').forEach(function (pick) {
    var apply = function () { body.dataset[pick.dataset.set] = pick.value; };
    pick.addEventListener('change', apply);
    apply();
  });
  var filter = document.querySelector('.contents input');
  filter.addEventListener('input', function () {
    var q = filter.value.trim().toLowerCase();
    document.querySelectorAll('.contents li').forEach(function (li) {
      li.hidden = q !== '' && li.textContent.toLowerCase().indexOf(q) < 0;
    });
    document.querySelectorAll('.contents ul').forEach(function (ul) {
      var group = ul.previousElementSibling;
      var any = Array.prototype.some.call(ul.children, function (li) { return !li.hidden; });
      ul.hidden = group.hidden = !any;
    });
  });

  // Sidebar: a button hides and shows it; dragging its edge resizes it, and dragging
  // it almost shut hides it. The width and state are remembered between visits.
  var side = document.querySelector('.side');
  var toggle = document.querySelector('.side-toggle');
  var grip = document.querySelector('.side-resize');
  var KEY = 'syntax-diagrams-sidebar';
  var MIN = 160, MAX = 640, CLOSE_AT = 90;
  var state = { w: 0, closed: false };
  try { state = Object.assign(state, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function show() {
    body.classList.toggle('side-closed', state.closed);
    toggle.textContent = state.closed ? '\u00bb' : '\u00ab';
    toggle.title = state.closed ? 'Show the options and rule list' : 'Hide the sidebar';
    toggle.setAttribute('aria-expanded', String(!state.closed));
    if (state.w) document.documentElement.style.setProperty('--side-w', state.w + 'px');
  }
  toggle.addEventListener('click', function () {
    state.closed = !state.closed;
    if (!state.closed && state.w && state.w < MIN) state.w = MIN;
    show();
    save();
  });
  grip.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    body.classList.add('resizing');
  });
  grip.addEventListener('pointermove', function (e) {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    var x = e.clientX - side.getBoundingClientRect().left;
    state.closed = x < CLOSE_AT;
    if (!state.closed) state.w = Math.round(Math.min(MAX, Math.max(MIN, x)));
    show();
  });
  function endDrag(e) {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    grip.releasePointerCapture(e.pointerId);
    body.classList.remove('resizing');
    save();
  }
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);
  grip.addEventListener('dblclick', function () {
    state.w = 0;
    document.documentElement.style.removeProperty('--side-w');
    save();
  });
  grip.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    var w = state.w || side.getBoundingClientRect().width;
    state.w = Math.min(MAX, Math.max(MIN, w + (e.key === 'ArrowRight' ? 20 : -20)));
    show();
    save();
  });
  show();
})();
`;

export function diagramsPage({ name, grammar: g, notes, scheme: wanted }: DiagramsPageInput): string {
  const scheme = SCHEMES.some((x) => x.id === wanted) ? wanted! : 'default';
  const names = new Set(g.rules.map((r) => r.name));
  const lex = new Set(g.lexical);
  const start = startRule(g);
  const callers = usedBy(g);
  const link = (n: string) => `<a href="#${esc(n)}">${esc(n)}</a>`;

  const sections = g.rules.map((r) => {
    const svg = renderRule(r, { ruleNames: names, lexical: lex.has(r.name), links: true }).replace(
      '<svg ',
      `<svg role="img" aria-label="${esc(`Diagram of ${r.name}: ${printExpr(r.expr)}`)}" `,
    );
    const users = callers.get(r.name) ?? [];
    const usedByHtml = users.length
      ? `<p class="used-by">Used by ${users.map(link).join(', ')}</p>`
      : r.name === start
        ? '<p class="used-by">The start rule: a whole input matches this.</p>'
        : r.name === g.skip
          ? '<p class="used-by">Used between tokens.</p>'
          : '<p class="used-by">Not used by any rule.</p>';
    const texts = NOTATIONS.map((n) => `<pre class="text ${n.id}">${esc(ruleText(r, n.id))}</pre>`).join('');
    return `<section class="rule" id="${esc(r.name)}">
<h2>${esc(r.name)}</h2>
${r.comment ? `<p class="desc">${esc(r.comment)}</p>` : ''}
<div class="diagram">${svg}</div>
${texts}
${notesHtml(r, notes)}
${usedByHtml}
</section>`;
  });

  // Contents: the start rule, then the other rules, then token rules, each in grammar order.
  const list = (rules: Rule[]) => `<ul>${rules.map((r) => `<li>${link(r.name)}</li>`).join('')}</ul>`;
  const startRules = g.rules.filter((r) => r.name === start);
  const others = g.rules.filter((r) => r.name !== start);
  const tokens = others.filter((r) => lex.has(r.name));
  const syntax = others.filter((r) => !lex.has(r.name));
  const groups = [
    startRules.length ? `<h2>Start</h2>${list(startRules)}` : '',
    syntax.length ? `<h2>Rules</h2>${list(syntax)}` : '',
    tokens.length ? `<h2>Tokens</h2>${list(tokens)}` : '',
  ].join('');

  const hasNotes = sections.some((s) => s.includes('class="notes"'));
  // Options for parts a grammar may not have are still listed, greyed out, so the set stays the same.
  const offered = (has: boolean, hide: string, label: string, why: string) =>
    has
      ? `<label><input type="checkbox" data-hide="${hide}" checked> ${label}</label>`
      : `<label class="off" title="${why}"><input type="checkbox" disabled> ${label} <span class="hint">(none)</span></label>`;
  const options = [
    '<legend>Show</legend>',
    offered(!!g.header, 'hide-intro', 'Introduction', 'This grammar has no introduction (a comment at the top of the grammar)'),
    offered(g.rules.some((r) => r.comment), 'hide-descriptions', 'Descriptions', 'No rule in this grammar has a description (a comment before it)'),
    '<label><input type="checkbox" data-hide="hide-diagrams" checked> Diagrams</label>',
    `<label>Notation <select data-set="notation"><option value="none">none</option>${NOTATIONS.map(
      (n) => `<option value="${n.id}"${n.id === 'ebnf' ? ' selected' : ''}>${esc(n.label)}</option>`,
    ).join('')}</select></label>`,
    offered(hasNotes, 'hide-notes', 'Notes', 'This grammar has no language notes (syntax-tree names or operator precedence)'),
    '<label><input type="checkbox" data-hide="hide-used-by" checked> Used by</label>',
    '<label><input type="checkbox" data-hide="hide-separators" checked> Separators</label>',
    `<label class="gap">Colors <select data-set="scheme">${SCHEMES.map((x) => `<option value="${x.id}"${x.id === scheme ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>`,
  ].join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)} syntax diagrams</title>
<style>${PAGE_CSS}</style>
</head>
<body data-notation="ebnf" data-scheme="${scheme}">
<div class="page">
<aside class="side" aria-label="Options and contents">
<button type="button" class="side-toggle" aria-expanded="true" title="Hide the sidebar">«</button>
<div class="side-resize" role="separator" aria-orientation="vertical" aria-label="Resize the sidebar" tabindex="0" title="Drag to resize. Drag to the left edge to hide it."></div>
<fieldset class="options">
${options}
</fieldset>
<nav class="contents" aria-label="Rules">
<input type="search" placeholder="Filter rules" aria-label="Filter rules">
${groups}
</nav>
</aside>
<main>
<header class="top">
<h1>${esc(name)}</h1>
${g.header ? `<p class="intro">${esc(g.header)}</p>` : ''}
</header>
${sections.join('\n')}
</main>
</div>
<script>${PAGE_JS}</script>
</body>
</html>
`;
}
