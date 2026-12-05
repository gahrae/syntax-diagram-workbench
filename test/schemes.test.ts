import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';

// The app's colour schemes live in style.css as [data-scheme='...'] blocks (src/ui/settings.ts lists them).
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/ui/settings.ts', import.meta.url), 'utf8');

function schemeVars(id: string): string[] {
  const m = new RegExp(`\\[data-scheme='${id}'\\] \\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`no CSS for scheme ${id}`);
  return [...m[1].matchAll(/(--[\w-]+):/g)].map((x) => x[1]).sort();
}

describe('app colour schemes', () => {
  const ids = [...settings.matchAll(/\{ id: '(\w+)', label:/g)].map((m) => m[1]).filter((id) => id !== 'auto');

  test('every scheme in Settings has CSS that sets the same colours as Light', () => {
    expect(ids).toEqual(['light', 'bw', 'gray', 'mint', 'dark', 'blueprint']);
    const light = schemeVars('light');
    expect(light.length).toBeGreaterThan(25);
    for (const id of ids) expect(schemeVars(id), id).toEqual(light);
  });

  test('the page follows the scheme, not the system setting directly', () => {
    expect(css).not.toContain('prefers-color-scheme');
  });
});
