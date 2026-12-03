// The rule map: one rule in the middle, the rules that use it on the left
// and the rules it uses on the right. Clicking a neighbour moves the focus.

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const ROW = 30;
const BOX_H = 22;
const CHAR_W = 7.6;
const COL_GAP = 120;

export interface MapInput {
  focus: string;
  callers: string[];
  callees: string[];
  /** Rules that are undefined (drawn dashed). */
  undefinedNames: Set<string>;
  start?: string;
}

export function renderRuleMap(m: MapInput): string {
  const width = (names: string[]) => Math.max(80, ...names.map((n) => n.length * CHAR_W + 20));
  const lw = width(m.callers);
  const cw = width([m.focus]);
  const rw = width(m.callees);
  const rows = Math.max(m.callers.length, m.callees.length, 1);
  const h = rows * ROW + 40;
  const cx = 20 + lw + COL_GAP;
  const rx = cx + cw + COL_GAP;
  const w = rx + rw + 20;
  const midY = h / 2;
  const colY = (i: number, n: number) => midY + (i - (n - 1) / 2) * ROW;
  const out: string[] = [];
  const box = (name: string, x: number, y: number, bw: number, cls: string, label: string) => {
    const undef = m.undefinedNames.has(name) ? ' undefined' : '';
    const start = name === m.start ? ' start' : '';
    out.push(
      `<g class="map-node ${cls}${undef}${start}" data-rule="${esc(name)}" tabindex="0" role="button" aria-label="${esc(label)}">` +
        `<title>${esc(label)}</title>` +
        `<rect x="${x}" y="${y - BOX_H / 2}" width="${bw}" height="${BOX_H}" rx="4"/>` +
        `<text x="${x + bw / 2}" y="${y + 4.5}">${esc(name)}</text></g>`,
    );
  };
  const edge = (x1: number, y1: number, x2: number, y2: number) => {
    const mx = (x1 + x2) / 2;
    out.push(`<path class="map-edge" d="M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2 - 6} ${y2}"/><path class="map-arrow" d="M${x2 - 6} ${y2 - 4}l6 4l-6 4z"/>`);
  };
  m.callers.forEach((_, i) => edge(20 + lw, colY(i, m.callers.length), cx, midY));
  m.callees.forEach((_, i) => edge(cx + cw, midY, rx, colY(i, m.callees.length)));
  m.callers.forEach((n, i) => box(n, 20 + lw - width([n]), colY(i, m.callers.length), width([n]), 'caller', `${n} uses ${m.focus}. Click to centre the map on ${n}.`));
  box(m.focus, cx, midY, cw, 'focus', `${m.focus}. Click to show its diagram.`);
  m.callees.forEach((n, i) => box(n, rx, colY(i, m.callees.length), width([n]), 'callee', `${m.focus} uses ${n}. Click to centre the map on ${n}.`));
  out.push(`<text class="map-head" x="${20 + lw}" y="16" text-anchor="end">${m.callers.length ? 'used by' : 'not used by any rule'}</text>`);
  out.push(`<text class="map-head" x="${rx}" y="16">${m.callees.length ? 'uses' : 'uses no other rules'}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="rule-map" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${out.join('')}</svg>`;
}
