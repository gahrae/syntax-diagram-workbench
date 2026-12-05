// Railroad (syntax) diagram layout and SVG rendering.
//
// Every model node is drawn inside a <g data-path="..."> so the editor can
// tell which part of the expression was clicked. Paths are child indexes from
// the rule's root expression, joined with dots ("" is the root).

import { printClass } from '../grammar/ebnf';
import { Expr, Rule, explainChars } from '../grammar/model';

const R = 10; // arc radius
const LEAF_H = 26;
const PAD_X = 10;
const GAP = 14; // horizontal gap between items in a sequence
const VGAP = 10; // vertical gap between stacked branches
const MARGIN = 16;
const FONT = '13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

let ctx2d: CanvasRenderingContext2D | null | undefined;
function textWidth(s: string): number {
  if (ctx2d === undefined) {
    ctx2d = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    if (ctx2d) ctx2d.font = FONT;
  }
  return ctx2d ? ctx2d.measureText(s).width : s.length * 7.8;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function terminalLabel(v: string): string {
  if (v === ' ') return '␣';
  let out = '';
  for (const ch of v) {
    const cp = ch.codePointAt(0)!;
    if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\r') out += '\\r';
    else if (cp < 0x20 || cp === 0x7f || cp === 0x2028 || cp === 0x2029) out += '\\u' + cp.toString(16).toUpperCase().padStart(4, '0');
    else out += ch;
  }
  return out;
}

interface Box {
  w: number;
  up: number;
  down: number;
  render(x: number, y: number, out: string[]): void;
}

export interface RenderOptions {
  selected?: string; // path key of the selected node
  ruleNames: Set<string>;
  lexical: boolean;
  /** For pages outside the app: rule boxes become links to #rule-name. */
  links?: boolean;
}

function pathKey(path: number[]): string {
  return path.join('.');
}

function line(x1: number, y1: number, x2: number, y2: number, out: string[]) {
  if (x1 !== x2 || y1 !== y2) out.push(`<path class="track" d="M${x1} ${y1}H${x2}"/>`);
}

function hitRect(box: { w: number; up: number; down: number }, x: number, y: number, key: string, opts: RenderOptions, out: string[]) {
  const sel = opts.selected === key ? ' selected' : '';
  out.push(`<rect class="hit${sel}" x="${x - 3}" y="${y - box.up - 3}" width="${box.w + 6}" height="${box.up + box.down + 6}" rx="6"/>`);
}

function leaf(label: string, kind: string, key: string, opts: RenderOptions, title: string): Box {
  const w = Math.max(LEAF_H, Math.ceil(textWidth(label)) + PAD_X * 2);
  const h = LEAF_H / 2;
  return {
    w,
    up: h,
    down: h,
    render(x, y, out) {
      const sel = opts.selected === key ? ' selected' : '';
      const rx = kind === 'terminal' ? h : kind === 'class' || kind === 'any' ? 4 : 0;
      out.push(
        `<g class="node leaf ${kind}${sel}" data-path="${key}"><title>${esc(title)}</title>` +
          `<rect x="${x}" y="${y - h}" width="${w}" height="${LEAF_H}" rx="${rx}"/>` +
          `<text x="${x + w / 2}" y="${y + 4.5}">${esc(label)}</text></g>`,
      );
    },
  };
}

function layout(e: Expr, path: number[], opts: RenderOptions): Box {
  const key = pathKey(path);
  switch (e.k) {
    case 'lit':
    {
      const cps = [...e.v].map((c) => c.codePointAt(0)!);
      const notes = explainChars(cps.map((c) => [c, c] as [number, number]));
      return leaf(terminalLabel(e.v), 'terminal', key, opts, `terminal ${JSON.stringify(e.v)}` + (notes ? `\n${notes}` : ''));
    }
    case 'ref': {
      const known = opts.ruleNames.has(e.name);
      if (!known) return leaf(e.name, 'nonterminal undefined', key, opts, `undefined rule ${e.name}`);
      if (!opts.links) return leaf(e.name, 'nonterminal', key, opts, `rule ${e.name} (double-click to open)`);
      const box = leaf(e.name, 'nonterminal', key, opts, `rule ${e.name} (click to go to it)`);
      return {
        ...box,
        render(x, y, out) {
          out.push(`<a href="#${esc(e.name)}">`);
          box.render(x, y, out);
          out.push('</a>');
        },
      };
    }
    case 'class':
    {
      const notes = explainChars(e.ranges);
      const what = e.neg ? 'any character not in this set' : 'one character from this set';
      return leaf(printClass(e.ranges, e.neg), 'class', key, opts, what + (notes ? `\nincluding ${notes}` : ''));
    }
    case 'any':
      return leaf('any character', 'any', key, opts, 'any single character');
    case 'empty': {
      const box = { w: 24, up: 6, down: 6 };
      return {
        ...box,
        render(x, y, out) {
          out.push(`<g class="node empty" data-path="${key}"><title>nothing (empty)</title>`);
          hitRect(box, x, y, key, opts, out);
          line(x, y, x + box.w, y, out);
          out.push('</g>');
        },
      };
    }
    case 'seq': {
      const items = e.items.map((c, i) => layout(c, [...path, i], opts));
      const w = items.reduce((s, b) => s + b.w, 0) + GAP * (items.length - 1);
      const box = { w, up: Math.max(...items.map((b) => b.up)), down: Math.max(...items.map((b) => b.down)) };
      return {
        ...box,
        render(x, y, out) {
          out.push(`<g class="node seq" data-path="${key}">`);
          hitRect(box, x, y, key, opts, out);
          let cx = x;
          items.forEach((b, i) => {
            if (i > 0) {
              line(cx, y, cx + GAP, y, out);
              cx += GAP;
            }
            b.render(cx, y, out);
            cx += b.w;
          });
          out.push('</g>');
        },
      };
    }
    case 'alt': {
      const items = e.items.map((c, i) => layout(c, [...path, i], opts));
      const inner = Math.max(...items.map((b) => b.w));
      const offs: number[] = [0];
      for (let i = 1; i < items.length; i++) {
        const o = offs[i - 1] + items[i - 1].down + VGAP + items[i].up;
        offs.push(i === 1 ? Math.max(2 * R, o) : Math.max(offs[i - 1] + 2 * R, o));
      }
      const box = { w: inner + 4 * R, up: items[0].up, down: offs[offs.length - 1] + items[items.length - 1].down };
      return {
        ...box,
        render(x, y, out) {
          out.push(`<g class="node alt" data-path="${key}">`);
          hitRect(box, x, y, key, opts, out);
          const right = x + box.w;
          items.forEach((b, i) => {
            const by = y + offs[i];
            const bx = x + 2 * R + (inner - b.w) / 2;
            if (i === 0) {
              line(x, y, bx, y, out);
              line(bx + b.w, y, right, y, out);
            } else {
              out.push(
                `<path class="track" d="M${x} ${y}a${R} ${R} 0 0 1 ${R} ${R}V${by - R}a${R} ${R} 0 0 0 ${R} ${R}H${bx}` +
                  `M${bx + b.w} ${by}H${right - 2 * R}a${R} ${R} 0 0 0 ${R} ${-R}V${y + R}a${R} ${R} 0 0 1 ${R} ${-R}"/>`,
              );
            }
            b.render(bx, by, out);
          });
          out.push('</g>');
        },
      };
    }
    case 'opt':
    case 'star':
    case 'plus': {
      const inner = layout(e.e, [...path, 0], opts);
      const hasSkip = e.k !== 'plus';
      const hasLoop = e.k !== 'opt';
      const upOff = hasSkip ? Math.max(2 * R, inner.up + VGAP) : 0;
      const downOff = hasLoop ? Math.max(2 * R, inner.down + VGAP) : 0;
      const box = { w: inner.w + 4 * R, up: hasSkip ? upOff + 2 : inner.up, down: hasLoop ? downOff + 4 : inner.down };
      return {
        ...box,
        render(x, y, out) {
          out.push(`<g class="node ${e.k}" data-path="${key}">`);
          hitRect(box, x, y, key, opts, out);
          const right = x + box.w;
          line(x, y, x + 2 * R, y, out);
          line(x + 2 * R + inner.w, y, right, y, out);
          if (hasSkip) {
            const ty = y - upOff;
            out.push(
              `<path class="track" d="M${x} ${y}a${R} ${R} 0 0 0 ${R} ${-R}V${ty + R}a${R} ${R} 0 0 1 ${R} ${-R}H${right - 2 * R}` +
                `a${R} ${R} 0 0 1 ${R} ${R}V${y - R}a${R} ${R} 0 0 0 ${R} ${R}"/>`,
            );
          }
          if (hasLoop) {
            const by = y + downOff;
            out.push(
              `<path class="track" d="M${right - 2 * R} ${y}a${R} ${R} 0 0 1 ${R} ${R}V${by - R}a${R} ${R} 0 0 1 ${-R} ${R}` +
                `H${x + 2 * R}a${R} ${R} 0 0 1 ${-R} ${-R}V${y + R}a${R} ${R} 0 0 1 ${R} ${-R}"/>`,
            );
            const mx = x + box.w / 2;
            out.push(`<path class="arrow" d="M${mx - 4} ${by}l7 -4v8z"/>`);
          }
          inner.render(x + 2 * R, y, out);
          out.push('</g>');
        },
      };
    }
    case 'look': {
      // drawn as a dashed box on the track: it checks what comes next and consumes nothing
      const inner = layout(e.e, [...path, 0], opts);
      const label = e.neg ? 'not followed by' : 'followed by';
      const lw = textWidth(label) * 0.85;
      const w = Math.max(inner.w + PAD_X * 2, lw + PAD_X * 2);
      const box = { w, up: inner.up + 18, down: inner.down + 6 };
      return {
        ...box,
        render(x, y, out) {
          out.push(`<g class="node look${e.neg ? ' neg' : ''}" data-path="${key}"><title>${label} (matches nothing itself)</title>`);
          hitRect(box, x, y, key, opts, out);
          out.push(`<rect class="look-frame" x="${x}" y="${y - box.up}" width="${w}" height="${box.up + box.down}" rx="8"/>`);
          out.push(`<text class="except-label" x="${x + PAD_X}" y="${y - box.up + 12}">${label}</text>`);
          const ix = x + (w - inner.w) / 2;
          line(x, y, ix, y, out);
          inner.render(ix, y, out);
          line(ix + inner.w, y, x + w, y, out);
          out.push('</g>');
        },
      };
    }
    case 'except': {
      const base = layout(e.e, [...path, 0], opts);
      const not = layout(e.not, [...path, 1], opts);
      const label = 'except';
      const lw = textWidth(label) * 0.9;
      const w = Math.max(base.w, lw + GAP + not.w) + PAD_X * 2;
      const notY = base.down + VGAP + not.up;
      const box = { w, up: base.up + 6, down: notY + not.down + 6 };
      return {
        ...box,
        render(x, y, out) {
          out.push(`<g class="node except" data-path="${key}">`);
          hitRect(box, x, y, key, opts, out);
          out.push(`<rect class="except-frame" x="${x}" y="${y - box.up}" width="${w}" height="${box.up + box.down}" rx="8"/>`);
          line(x, y, x + PAD_X, y, out);
          base.render(x + PAD_X, y, out);
          line(x + PAD_X + base.w, y, x + w, y, out);
          out.push(`<text class="except-label" x="${x + PAD_X}" y="${y + notY + 4}">${label}</text>`);
          not.render(x + PAD_X + lw + GAP, y + notY, out);
          out.push('</g>');
        },
      };
    }
  }
}

/** Render one rule as an SVG string. */
export function renderRule(rule: Rule, opts: RenderOptions): string {
  const body = layout(rule.expr, [], opts);
  const lead = 18;
  const w = MARGIN * 2 + lead * 2 + body.w;
  const h = MARGIN * 2 + body.up + body.down;
  const y = MARGIN + body.up;
  const x0 = MARGIN;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" class="railroad${opts.lexical ? ' lexical' : ''}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
  );
  // start and end markers
  out.push(`<path class="track marker" d="M${x0} ${y - 8}v16M${x0 + 5} ${y - 8}v16"/>`);
  line(x0 + 5, y, x0 + lead, y, out);
  body.render(x0 + lead, y, out);
  const ex = x0 + lead + body.w;
  line(ex, y, ex + lead - 5, y, out);
  out.push(`<path class="track marker" d="M${ex + lead - 5} ${y - 8}v16M${ex + lead} ${y - 8}v16"/>`);
  out.push('</svg>');
  return out.join('');
}

/** Default diagram colours outside the app. The diagrams page and Settings offer other schemes. */
export const DIAGRAM_COLORS = {
  track: '#333',
  'box-stroke': '#333',
  box: '#fff',
  terminal: '#fff8e1',
  rule: '#e8f0fe',
  chars: '#e9f7ef',
  'box-text': '#111',
  frame: '#999',
  look: '#8a3ffc',
  muted: '#666',
};

export type DiagramColors = typeof DIAGRAM_COLORS;

/**
 * Styles for diagrams shown outside the app, in the given colours. With useVars,
 * colours come from CSS variables named like DIAGRAM_COLORS' keys instead.
 */
export function diagramCss(useVars = false, colors: DiagramColors = DIAGRAM_COLORS): string {
  const c = (k: keyof DiagramColors) => (useVars ? `var(--${k})` : colors[k]);
  return `.track{fill:none;stroke:${c('track')};stroke-width:2}
.arrow{fill:${c('track')}}
.leaf rect{stroke:${c('box-stroke')};stroke-width:1.5;fill:${c('box')}}
.terminal rect{fill:${c('terminal')}}
.nonterminal rect{fill:${c('rule')}}
.class rect,.any rect{fill:${c('chars')}}
.leaf text{font:${FONT};text-anchor:middle;fill:${c('box-text')}}
.hit{fill:none;stroke:none}
.except-frame{fill:none;stroke:${c('frame')};stroke-dasharray:4 3}
.look-frame{fill:none;stroke:${c('look')};stroke-dasharray:2 3}
.except-label{font:italic 11px sans-serif;fill:${c('muted')}}`;
}

export const DIAGRAM_CSS = diagramCss();

/**
 * Standalone SVG (with embedded styles) for downloading. Colours default to the
 * standard ones; a background fills the image (otherwise it is transparent).
 */
export function standaloneSvg(rule: Rule, opts: RenderOptions, look: { colors?: DiagramColors; background?: string } = {}): string {
  const svg = renderRule(rule, { ...opts, selected: undefined });
  const css = look.colors ? diagramCss(false, look.colors) : DIAGRAM_CSS;
  const bg = look.background ? `<rect width="100%" height="100%" fill="${esc(look.background)}"/>` : '';
  return svg.replace(/^<svg([^>]*)>/, `<svg$1><style>\n${css}\n</style>${bg}`);
}
