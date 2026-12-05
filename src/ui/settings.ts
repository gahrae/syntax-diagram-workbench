// The Settings dialog. For now it holds the colour scheme, which is applied as
// data-scheme on <html>; style.css defines each scheme's colours.

import { esc } from './dom';

export type AppScheme = 'auto' | 'light' | 'bw' | 'gray' | 'mint' | 'dark' | 'blueprint';

export const APP_SCHEMES: { id: AppScheme; label: string; note?: string }[] = [
  { id: 'auto', label: 'Automatic', note: "Light or Dark, following your system's setting" },
  { id: 'light', label: 'Light' },
  { id: 'bw', label: 'Black and white', note: 'Errors, test results and selections keep their colors' },
  { id: 'gray', label: 'Grayscale' },
  { id: 'mint', label: 'Mint' },
  { id: 'dark', label: 'Dark' },
  { id: 'blueprint', label: 'Blueprint' },
];

const KEY = 'sdw:scheme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

export function savedScheme(): AppScheme {
  const s = localStorage.getItem(KEY);
  return APP_SCHEMES.some((x) => x.id === s) ? (s as AppScheme) : 'auto';
}

/** The scheme actually shown: Automatic becomes Light or Dark. */
export function shownScheme(s = savedScheme()): Exclude<AppScheme, 'auto'> {
  return s === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : s;
}

/** The matching colour scheme on the downloaded diagrams page. */
export function pageScheme(s = savedScheme()): string {
  const shown = shownScheme(s);
  return shown === 'light' ? 'default' : shown;
}

function apply() {
  document.documentElement.dataset.scheme = shownScheme();
}

export function setScheme(s: AppScheme) {
  localStorage.setItem(KEY, s);
  apply();
}

/** Apply the saved scheme, and follow the system's light or dark setting while on Automatic. */
export function initScheme() {
  apply();
  darkQuery.addEventListener('change', apply);
}

export function openSettings() {
  const d = document.getElementById('settings-dialog') as HTMLDialogElement;
  const current = savedScheme();
  const choices = APP_SCHEMES.map(
    (x) => `<label class="scheme-choice">
      <input type="radio" name="scheme" value="${x.id}"${x.id === current ? ' checked' : ''} />
      <span class="scheme-swatch" data-scheme="${x.id === 'auto' ? shownScheme('auto') : x.id}" aria-hidden="true">
        <span class="lg terminal">"if"</span><span class="lg nonterminal">rule</span><span class="lg class">[0-9]</span>
      </span>
      <span class="scheme-name">${esc(x.label)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</span>
    </label>`,
  ).join('');
  document.getElementById('settings-content')!.innerHTML = `<h2>Settings</h2>
    <fieldset class="scheme-list"><legend>Colors</legend>${choices}</fieldset>
    <p class="muted settings-note">Diagram pages you download (Generate, Diagrams) open in these colors, and readers can switch them there.
    The SVG and PNG downloads for single diagrams keep the standard colors.</p>`;
  d.querySelectorAll<HTMLInputElement>('input[name="scheme"]').forEach((r) => r.addEventListener('change', () => setScheme(r.value as AppScheme)));
  if (!d.open) d.showModal();
}
