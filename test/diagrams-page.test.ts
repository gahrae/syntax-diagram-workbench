import { describe, expect, test } from 'vitest';
import { parseGrammar } from '../src/grammar/ebnf';
import { EXAMPLES } from '../src/examples';
import { javascriptNotes } from '../src/examples/javascript-notes';
import { SCHEMES, diagramsPage, schemeLook } from '../src/generators/diagrams-page';
import { DIAGRAM_COLORS, DIAGRAM_CSS, standaloneSvg } from '../src/diagram/railroad';

const grammarOf = (src: string) => parseGrammar(src).grammar!;
const js = () => grammarOf(EXAMPLES.find((e) => e.id === 'javascript')!.source);
const count = (s: string, sub: string) => s.split(sub).length - 1;

describe('diagrams page', () => {
  const g = js();
  const html = diagramsPage({ name: 'JavaScript', grammar: g, notes: javascriptNotes });

  test('every link points at a rule on the page', () => {
    const ids = new Set([...html.matchAll(/<section class="rule" id="([^"]+)"/g)].map((m) => m[1]));
    expect(ids.size).toBe(g.rules.length);
    const hrefs = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(g.rules.length);
    for (const h of hrefs) expect(ids.has(h), h).toBe(true);
  });

  test('rule boxes in the diagrams are links', () => {
    const svgLinks = [...html.matchAll(/<a href="#[^"]+"><g class="node leaf nonterminal/g)];
    expect(svgLinks.length).toBeGreaterThan(100);
    expect(html).not.toContain('double-click');
  });

  test('the contents list every rule once, and say who uses each rule', () => {
    const nav = /<nav class="contents"[\s\S]*?<\/nav>/.exec(html)![0];
    for (const r of g.rules) expect(count(nav, `href="#${r.name}"`), r.name).toBe(1);
    expect(nav).toContain('<h2>Tokens</h2>');
    expect(count(html, '<p class="used-by">')).toBe(g.rules.length);
  });

  test('diagram styles appear once, and diagrams keep their size', () => {
    expect(count(html, '.track{')).toBe(1);
    expect(html).not.toMatch(/<svg[^>]*><style>/);
    expect(html).toContain('.diagram svg{display:block;max-width:none}');
  });

  test('each rule has its text in every notation, and the notes', () => {
    for (const n of ['ebnf', 'iso', 'bnf', 'abnf']) expect(count(html, `<pre class="text ${n}">`)).toBe(g.rules.length);
    expect(html).not.toContain('Plain BNF');
    expect(html).not.toContain('stands for the empty string');
    expect(html).toContain('<h3>Operator precedence</h3>');
    expect(html).toContain('<h3>Syntax tree</h3>');
    expect(html).toContain('data-hide="hide-notes"');
  });

  test('view options sit in the sidebar', () => {
    const side = /<aside class="side"[\s\S]*?<\/aside>/.exec(html)![0];
    for (const h of ['hide-intro', 'hide-descriptions', 'hide-diagrams', 'hide-notes', 'hide-used-by', 'hide-separators']) expect(side).toContain(`data-hide="${h}"`);
    expect(side).toContain('<label>Notation <select data-set="notation">');
    expect(side).toContain('<select data-set="scheme">');
    expect(html).toContain('<p class="intro">');
    expect(count(html, 'class="options"')).toBe(1);
    expect(side).toContain('class="side-toggle"');
    expect(side).toContain('class="side-resize"');
    expect(count(html, '<p class="desc">')).toBe(g.rules.filter((r) => r.comment).length);
  });

  test('Notes is shown but disabled without notes, and undefined rules are not links', () => {
    const small = diagramsPage({ name: 'Small', grammar: grammarOf('a ::= "x" b c\nb ::= "y"') });
    expect(small).not.toContain('data-hide="hide-notes"');
    expect(small).toContain('<input type="checkbox" disabled> Notes');
    expect(small).toContain('<input type="checkbox" disabled> Descriptions');
    expect(small).toContain('<input type="checkbox" disabled> Introduction');
    expect(small).toContain('<a href="#b"><g class="node leaf nonterminal"');
    expect(small).not.toContain('href="#c"');
    expect(small).toContain('<h2>Start</h2>');
  });

  test('names and comments are escaped', () => {
    const page = diagramsPage({ name: '<b>&', grammar: grammarOf('/* a <i>rule</i> */\na ::= "<"') });
    expect(page).toContain('<title>&lt;b&gt;&amp; syntax diagrams</title>');
    expect(page).toContain('a &lt;i&gt;rule&lt;/i&gt;');
    expect(page).not.toContain('<i>rule');
  });

  test('every colour scheme sets every variable the default does', () => {
    const names = (vars: string) => vars.split(';').map((v) => v.split(':')[0]).filter((n) => n.startsWith('--')).sort();
    const base = names(SCHEMES[0].vars);
    for (const x of SCHEMES) expect(names(x.vars), x.id).toEqual(base);
    for (const x of SCHEMES) expect(html).toContain(`<option value="${x.id}"`);
    expect(html).toContain('<option value="default" selected>');
    const mint = diagramsPage({ name: 'M', grammar: grammarOf('a ::= "x"'), scheme: 'mint' });
    expect(mint).toContain('data-scheme="mint"');
    expect(mint).toContain('<option value="mint" selected>');
    expect(diagramsPage({ name: 'M', grammar: grammarOf('a ::= "x"'), scheme: 'nope' })).toContain('data-scheme="default"');
  });

  test('SVG downloads can use a scheme, and the default scheme matches the standard colours', () => {
    expect(schemeLook('default').colors).toEqual(DIAGRAM_COLORS);
    expect(schemeLook('nope')).toEqual(schemeLook('default'));
    const rule = grammarOf('a ::= "x" b\nb ::= "y"').rules[0];
    const opts = { ruleNames: new Set(['a', 'b']), lexical: false };
    const plain = standaloneSvg(rule, opts);
    expect(plain).toContain(DIAGRAM_CSS);
    expect(plain).not.toContain('<rect width="100%"');
    const mint = schemeLook('mint');
    expect(mint.colors.terminal).toBe('#ccffcc');
    expect(mint.background).toBe('#f5f2f0');
    const svg = standaloneSvg(rule, opts, mint);
    expect(svg).toContain('.terminal rect{fill:#ccffcc}');
    expect(svg).toContain('<rect width="100%" height="100%" fill="#f5f2f0"/>');
    expect(svg).not.toContain('var(--');
  });
});
