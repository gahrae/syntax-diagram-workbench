import './style.css';
import { parseGrammar, printGrammar, printExpr, parseExpr, ParseResult } from './grammar/ebnf';
import { Grammar, Path, Problem, Rule, checkGrammar, cloneGrammar, getAt, startRule, empty, renameRefs } from './grammar/model';
import { NOTATIONS, Notation, printNotation } from './grammar/notations';
import * as edit from './grammar/edit';
import { NAME_RE, extractRule, inlineRule, renameRule, usedBy, uses } from './grammar/refactor';
import { renameInAnnotations, staleNotes } from './grammar/annotations';
import { NotesEditor, ruleHasNotes, tidyNotes } from './ui/notes';
import type { ImportFormat } from './grammar/import';
import { renderRule, standaloneSvg } from './diagram/railroad';
import { svgToPng } from './diagram/png';
import { diagramsPage, schemeLook } from './generators/diagrams-page';
import { initScheme, openSettings, pageScheme } from './ui/settings';
import { renderRuleMap } from './diagram/rulemap';
import { createValidator } from './engine/runtime.js';
import { Coverage, computeCoverage } from './ui/coverage';
import { safeFileStem } from './generators/names';

// Loaded when first needed, to keep the first page load small.
type ExportersModule = typeof import('./generators/exporters');
type ImportModule = typeof import('./grammar/import');
type GenerateModule = typeof import('./generators/generate');
let exportersModule: Promise<ExportersModule> | undefined;
let importModule: Promise<ImportModule> | undefined;
let generateModule: Promise<GenerateModule> | undefined;
const loadExporters = () => (exportersModule ??= import('./generators/exporters'));
const loadImporters = () => (importModule ??= import('./grammar/import'));
const loadGenerator = () => (generateModule ??= import('./generators/generate'));
import { Store, Doc, docFromExample, newId, encodeShare, decodeShare, download, docToJson, parseImported, exampleFingerprint } from './ui/store';
import { EXAMPLES } from './examples';
import { createEditor, TextEditor } from './ui/editors';
import { Tester, TraceInfo } from './ui/tester';
import { HELP_HTML } from './ui/help';
import { $, esc, toast } from './ui/dom';
import { makeSplitter } from './ui/splitters';

type View = 'grammar' | 'generate';
type GenSection = 'validator' | 'parser' | 'diagrams';
const GEN_SECTIONS: GenSection[] = ['validator', 'parser', 'diagrams'];
const GEN_NOTES: Record<GenSection, string> = {
  validator: 'A JavaScript file that checks text against this grammar, for scripts, builds and CI.',
  parser: 'A starting point for a real parser: this grammar for Peggy, ANTLR or tree-sitter.',
  diagrams: 'Every diagram on one HTML page, to read, print or share. Also in the diagrams pane: Download page.',
};
interface Selection {
  rule: number; // index of the rule
  path: Path;
}

const NEW_GRAMMAR = `/* A new grammar. Edit the text or the diagrams. */

@start greeting
@skip spaces
@lexical name

greeting ::= ("hello" | "hi") name ("!" | ".")?

name ::= [A-Za-z]+

spaces ::= " "*
`;

class App {
  store = new Store();
  editor: TextEditor;
  tester: Tester;
  notesEditor: NotesEditor;
  parsed: ParseResult = { errors: [], ruleOffsets: {} };
  grammar: Grammar | undefined;
  selected: Selection | null = null;
  /** Where Open (or a double-click) came from, most recent last, so B can go back. Kept by name, as indexes shift. */
  trail: { name: string; path: Path }[] = [];
  /**
   * The last diagram part clicked, when and where, to spot a double-click. The browser can't: the first
   * click redraws the diagram, and opens the editing panel above it, which moves the diagram down, so the
   * second click lands on something else.
   */
  private lastClick: { sel: Selection; time: number; x: number; y: number } | null = null;
  view: View = 'grammar';
  /** Which part of the Generate tab is showing. */
  genSection: GenSection = GEN_SECTIONS.includes(localStorage.getItem('sdw:gen-section') as GenSection) ? (localStorage.getItem('sdw:gen-section') as GenSection) : 'validator';
  notation: Notation = 'ebnf';
  /** Notation shown next to the editor, or null when the comparison is hidden. */
  compare: Notation | null = (localStorage.getItem('sdw:compare') as Notation | null) || null;
  compareChoice: Notation = (localStorage.getItem('sdw:compare-choice') as Notation | null) || 'iso';
  coverageOn = false;
  coverage: Coverage | undefined;
  trace: TraceInfo | null = null;
  traceFocus: { rule: string; paths: string[] } | null = null;
  mapFocus = '';
  mapHistory: string[] = [];
  zoom = 1;
  renaming: number | null = null;
  private parseTimer?: number;
  private inputs = new Map<string, string>();

  constructor() {
    this.editor = createEditor($('#ebnf-editor'), {
      text: this.store.current.source,
      ebnf: true,
      label: 'Grammar in EBNF',
      onHistory: (canUndo, canRedo) => {
        ($('#btn-undo') as HTMLButtonElement).disabled = !canUndo;
        ($('#btn-redo') as HTMLButtonElement).disabled = !canRedo;
      },
      onChange: (text) => {
        this.store.update({ source: text });
        clearTimeout(this.parseTimer);
        this.parseTimer = window.setTimeout(() => this.reparse(), 250);
      },
    });
    this.editor.view.dom.addEventListener('keyup', () => this.syncCardToCursor());
    this.editor.view.dom.addEventListener('click', () => this.syncCardToCursor());

    this.tester = new Tester({
      grammar: () => this.grammar,
      tests: () => this.store.current.tests,
      setTests: (tests) => {
        this.store.update({ tests });
        this.coverage = undefined;
        if (this.coverageOn) this.applyMarks();
      },
      input: () => this.inputs.get(this.store.currentId) ?? this.defaultInput(),
      setInput: (text) => this.inputs.set(this.store.currentId, text),
      showRule: (name) => this.showRule(name),
      setTrace: (t) => {
        this.trace = t;
        this.applyMarks();
      },
      focusTrace: (f) => {
        this.traceFocus = f;
        this.applyMarks();
      },
      notes: () => this.store.current.notes,
    });
    this.notesEditor = new NotesEditor({
      grammar: () => this.grammar,
      notes: () => this.store.current.notes,
      setNotes: (notes) => this.setNotes(notes),
      showHelp: () => this.showHelp('help-notes'),
    });

    this.bindTopbar();
    this.bindTabs();
    this.bindDiagrams();
    this.bindSplitter();
    this.bindMobile();
    $('#help-content').innerHTML = HELP_HTML;

    this.openDoc(this.store.currentId, true);
    this.handleShareLink();
  }

  private defaultInput(): string {
    const t = this.store.current.tests.find((x) => x.expect === 'pass');
    return t ? t.input : '';
  }

  // ---------------------------------------------------------------------------
  // Documents

  openDoc(id: string, first = false) {
    this.store.currentId = id;
    this.store.save();
    const doc = this.store.current;
    this.selected = null;
    this.trail = [];
    this.renaming = null;
    this.editor.setText(doc.source);
    this.reparse();
    this.tester.reset();
    this.tester.grammarChanged();
    this.renderDocPicker();
    if (!first) $('#diagrams').scrollTop = 0;
  }

  renderDocPicker() {
    const sel = $<HTMLSelectElement>('#doc-select');
    const docs = this.store.docs;
    const missing = EXAMPLES.filter((e) => !docs.some((d) => d.exampleId === e.id));
    sel.innerHTML =
      `<optgroup label="Your grammars">${docs.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</optgroup>` +
      (missing.length ? `<optgroup label="Add an example">${missing.map((e) => `<option value="example:${e.id}">${esc(e.name)}</option>`).join('')}</optgroup>` : '');
    sel.value = this.store.currentId;
    $<HTMLInputElement>('#doc-name').value = this.store.current.name;
    $('#btn-reset').hidden = !this.store.current.exampleId;
  }

  addDoc(doc: Doc) {
    this.store.add(doc);
    this.openDoc(doc.id);
  }

  bindTopbar() {
    $('#doc-select').addEventListener('change', (e) => {
      const v = (e.target as HTMLSelectElement).value;
      if (v.startsWith('example:')) this.addDoc(docFromExample(v.slice(8)));
      else this.openDoc(v);
    });
    $('#doc-name').addEventListener('input', (e) => {
      this.store.update({ name: (e.target as HTMLInputElement).value || 'Untitled' });
      const opt = $<HTMLSelectElement>('#doc-select').selectedOptions[0];
      if (opt) opt.textContent = this.store.current.name;
      if (this.view === 'generate') this.renderTab();
    });
    $('#btn-new').addEventListener('click', () => this.addDoc({ id: newId(), name: 'Untitled grammar', source: NEW_GRAMMAR, tests: [], updated: Date.now() }));
    $('#btn-duplicate').addEventListener('click', () => {
      const d = this.store.current;
      this.addDoc({ id: newId(), name: d.name + ' copy', source: d.source, tests: d.tests.map((t) => ({ ...t })), notes: d.notes ? structuredClone(d.notes) : undefined, updated: Date.now() });
    });
    $('#btn-reset').addEventListener('click', () => {
      const ex = EXAMPLES.find((e) => e.id === this.store.current.exampleId);
      if (!ex) return;
      this.store.update({ source: ex.source, tests: ex.tests.map((t) => ({ ...t })), notes: ex.notes ? structuredClone(ex.notes) : undefined, name: ex.name, base: exampleFingerprint(ex) });
      this.editor.setText(ex.source, { keepHistory: true });
      this.reparse();
      this.tester.runAll();
      this.renderDocPicker();
      toast('Example restored. Undo brings your changes back.');
    });
    $('#btn-delete').addEventListener('click', () => {
      const d = this.store.current;
      const backup = { ...d };
      this.store.remove(d.id);
      this.openDoc(this.store.currentId);
      toast(`Deleted "${esc(d.name)}". <button id="undo-delete">Undo</button>`, 8000);
      document.getElementById('undo-delete')?.addEventListener('click', () => {
        this.addDoc(backup);
        $('#toast').hidden = true;
      });
    });
    $('#btn-undo').addEventListener('click', () => this.editor.undo());
    $('#btn-redo').addEventListener('click', () => this.editor.redo());
    $('#btn-import').addEventListener('click', () => this.openImport());
    $('#file-input').addEventListener('change', async (e) => {
      const input = e.target as HTMLInputElement;
      const file = input.files?.[0];
      input.value = '';
      if (file) await this.importFile(file);
    });
    $('#btn-export').addEventListener('click', () => {
      const d = this.store.current;
      download(`${safeFileStem(d.name)}.grammar.json`, docToJson(d), 'application/json');
    });
    $('#btn-share').addEventListener('click', async () => {
      const d = this.store.current;
      const code = await encodeShare(d);
      const url = `${location.origin}${location.pathname}#share=${code}`;
      try {
        await navigator.clipboard.writeText(url);
        toast(`Link copied (${url.length.toLocaleString()} characters). Anyone who opens it gets a copy of this grammar and its tests.`);
      } catch {
        toast(`Copy this link: <input class="share-url" value="${esc(url)}" readonly onfocus="this.select()" />`, 15000);
      }
    });
    $('#btn-help').addEventListener('click', () => this.showHelp());
    $('#btn-settings').addEventListener('click', () => openSettings());
  }

  async handleShareLink() {
    const m = /^#share=(.+)$/.exec(location.hash);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const shared = await decodeShare(m[1]);
      if (this.store.docs.some((d) => d.name === shared.name)) shared.name += ' (shared)';
      this.addDoc({ id: newId(), ...shared, updated: Date.now() });
      toast(`Opened the shared grammar "${esc(shared.name)}". It is saved in this browser.`);
    } catch {
      toast('That share link could not be read. It may have been cut short.');
    }
  }

  // ---------------------------------------------------------------------------
  // Parsing and syncing text with the model

  reparse() {
    clearTimeout(this.parseTimer);
    const text = this.editor.getText();
    this.parsed = parseGrammar(text);
    if (this.parsed.grammar) {
      this.grammar = this.parsed.grammar;
      if (this.selected && (!this.grammar.rules[this.selected.rule] || !getAt(this.grammar.rules[this.selected.rule].expr, this.selected.path))) this.selected = null;
    }
    this.editor.setDiagnostics(this.parsed.errors.map((e) => ({ from: e.from, to: Math.max(e.to, e.from), severity: 'error' as const, message: e.message })));
    this.coverage = undefined;
    this.renderAll();
    this.tester.grammarChanged();
  }

  /** Apply a model change made in the diagrams: print it, put it in the editor, re-parse. */
  /** Save language notes and refresh what depends on them. */
  setNotes(notes: Doc['notes']) {
    this.store.update({ notes });
    this.renderProblems();
    const g = this.grammar;
    if (g) {
      for (const card of document.querySelectorAll<HTMLElement>('#diagrams .rule-card')) {
        card.querySelector('[data-action="notes"]')?.setAttribute('aria-pressed', String(ruleHasNotes(notes, card.dataset.rule ?? '')));
      }
    }
    this.tester.run();
    if (this.view === 'generate') this.renderTab();
  }

  commit(g: Grammar, select: Selection | null = this.selected) {
    const text = printGrammar(g);
    this.editor.setText(text, { keepHistory: true });
    this.store.update({ source: text });
    this.selected = select;
    this.reparse();
  }

  editRule(index: number, fn: (rule: Rule) => edit.EditResult) {
    if (!this.grammar) return;
    const g = cloneGrammar(this.grammar);
    const r = fn(g.rules[index]);
    g.rules[index].expr = r.expr;
    this.commit(g, r.select ? { rule: index, path: r.select } : null);
  }

  // ---------------------------------------------------------------------------
  // Rendering

  renderAll() {
    this.renderTab();
    this.renderProblems();
    this.renderDiagrams();
    this.renderInspector();
    this.renderRuleJump();
  }

  bindTabs() {
    $('#main-tabs').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-view]');
      if (b) this.setView(b.dataset.view as View);
    });
    const editable = NOTATIONS.filter((n) => n.id === 'ebnf');
    const readonly = NOTATIONS.filter((n) => n.id !== 'ebnf');
    const btn = (n: (typeof NOTATIONS)[number], ro: boolean) =>
      `<button role="radio" data-notation="${n.id}" title="${ro ? 'Read-only: generated from the EBNF' : 'The notation you edit'}">${n.label}</button>`;
    $('#notation-picker').innerHTML =
      `<span class="seg-label">editable</span>${editable.map((n) => btn(n, false)).join('')}` +
      `<span class="seg-label">read-only</span>${readonly.map((n) => btn(n, true)).join('')}`;
    $('#gen-picker').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-section]');
      if (!b) return;
      this.genSection = b.dataset.section as GenSection;
      localStorage.setItem('sdw:gen-section', this.genSection);
      this.renderTab();
    });
    $('#btn-diagrams-page').addEventListener('click', () => this.downloadDiagramsPage());
    $('#notation-picker').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-notation]');
      if (!b) return;
      this.notation = b.dataset.notation as Notation;
      this.renderTab();
    });
    $<HTMLSelectElement>('#compare-notation').innerHTML = readonly.map((n) => `<option value="${n.id}">${n.label}</option>`).join('');
    $<HTMLSelectElement>('#compare-notation').value = this.compareChoice;
    $('#compare-notation').addEventListener('change', (e) => {
      this.compareChoice = (e.target as HTMLSelectElement).value as Notation;
      this.setCompare(this.compareChoice);
    });
    $('#btn-compare').addEventListener('click', () => this.setCompare(this.compare ? null : this.compareChoice));
    $('#btn-close-compare').addEventListener('click', () => this.setCompare(null));
    $('#btn-copy-notation').addEventListener('click', async () => {
      await navigator.clipboard.writeText($('#notation-text').textContent ?? '');
      toast('Copied');
    });
    $('#btn-download-notation').addEventListener('click', () => {
      const ext: Record<string, string> = { iso: 'iso.ebnf', bnf: 'bnf', abnf: 'abnf' };
      download(`${safeFileStem(this.store.current.name)}.${ext[this.notation] ?? 'txt'}`, $('#notation-text').textContent ?? '');
    });
    $('#generate-view').addEventListener('click', (e) => this.onGenerateClick(e));
    $('#generate-view').addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement;
      if (t.id !== 'export-format') return;
      this.exportFormat = t.value;
      localStorage.setItem('sdw:export', t.value);
      this.renderTab();
      void loadExporters().then(() => setTimeout(() => document.querySelector<HTMLSelectElement>('#export-format')?.focus()));
    });
  }

  setView(v: View) {
    this.view = v;
    this.renderTab();
  }

  setCompare(n: Notation | null) {
    // two texts side by side need room: widen the text pane while comparing
    const ws = $('#workspace');
    const cur = parseFloat(ws.style.getPropertyValue('--left') || '40');
    if (n && !this.compare && cur < 58) {
      ws.dataset.leftBefore = String(cur);
      ws.style.setProperty('--left', '58%');
    } else if (!n && this.compare && ws.dataset.leftBefore) {
      ws.style.setProperty('--left', ws.dataset.leftBefore + '%');
      delete ws.dataset.leftBefore;
    }
    this.compare = n;
    localStorage.setItem('sdw:compare', n ?? '');
    if (n) {
      this.compareChoice = n;
      localStorage.setItem('sdw:compare-choice', n);
    }
    this.renderTab();
    if (n) this.syncCompareToCursor();
  }

  renderTab() {
    const gen = this.view === 'generate';
    const ebnf = this.notation === 'ebnf';
    const comparing = !gen && ebnf && !!this.compare;
    document.querySelectorAll<HTMLElement>('#main-tabs [data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === this.view)));
    document.querySelectorAll<HTMLElement>('#notation-picker [data-notation]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.notation === this.notation)));
    $('#notation-bar').hidden = gen;
    $('#gen-bar').hidden = !gen;
    document.querySelectorAll<HTMLElement>('#gen-picker [data-section]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.section === this.genSection)));
    $('#btn-compare').hidden = !ebnf;
    $('#btn-compare').setAttribute('aria-pressed', String(comparing));
    $('#ebnf-editor').hidden = gen || !ebnf;
    $('#notation-view').hidden = gen || ebnf;
    $('#compare-view').hidden = !comparing;
    $('#tab-body').classList.toggle('split', comparing);
    $('#generate-view').hidden = !gen;
    const note = $('#tab-note');
    const info = NOTATIONS.find((n) => n.id === this.notation);
    note.textContent = gen ? GEN_NOTES[this.genSection] : info?.description ?? '';
    if (!gen && ebnf && !comparing) return;
    const stale = this.parsed.errors.length ? '<p class="stale-note">The text has errors, so this shows the last version that worked.</p>' : '';
    if (!this.grammar) {
      $('#notation-text').textContent = 'Fix the errors in the EBNF first.';
      $('#compare-text').textContent = 'Fix the errors in the EBNF first.';
      $('#generate-view').innerHTML = '<p class="muted">Fix the errors in the EBNF first.</p>';
      return;
    }
    if (comparing) {
      $('#compare-text').textContent = printNotation(this.grammar, this.compare!);
      $<HTMLSelectElement>('#compare-notation').value = this.compare!;
      return;
    }
    if (gen) {
      const name = this.store.current.name;
      const stem = safeFileStem(name);
      const problems = checkGrammar(this.grammar).filter((p) => p.severity === 'error');
      $('#generate-view').innerHTML =
        stale +
        (problems.length ? `<p class="stale-note">Fix these first: ${problems.map((p) => esc(p.message)).join(' ')}</p>` : '') +
        (this.genSection === 'validator'
          ? `<div class="gen-card">
          <h3>JavaScript validator</h3>
          <p>One file for Node.js 18 or later. It also works in a browser as a plain script, or with <code>require()</code>.</p>
          <pre class="usage">node ${esc(stem)}-validator.js your-file.txt
node ${esc(stem)}-validator.js --tree your-file.txt
cat your-file.txt | node ${esc(stem)}-validator.js --start ${esc(startRule(this.grammar) ?? 'rule')}</pre>
          <p class="muted">Replace <code>your-file.txt</code> with the file you want to check, or leave it off and pipe text in.
          It prints <code>valid</code> and exits with status 0, or prints where the input went wrong and exits with status 1.
          A file that can't be read gives status 2. It uses the same matching engine as the Test panel.</p>
          <div class="view-actions"><button data-gen="js-download" ${problems.length ? 'disabled' : ''}>Download ${esc(stem)}-validator.js</button> <button data-gen="js-copy" ${problems.length ? 'disabled' : ''}>Copy</button></div>
        </div>`
          : this.genSection === 'parser'
            ? `<div class="gen-card" id="export-card"><h3>Parser generator export</h3><p class="muted">Loading...</p></div>`
            : `<div class="gen-card">
          <h3>Diagrams page</h3>
          <p>A single HTML page with every rule's diagram, for reading, printing or sharing. Rule boxes link to their rules, and a contents list helps find them. Readers can choose what to show: the diagrams, the rules as EBNF, ISO EBNF, BNF or ABNF, and any language notes. Each rule's card also has SVG and PNG downloads.</p>
          <div class="view-actions"><button data-gen="diagrams">Download ${esc(stem)}-diagrams.html</button></div>
        </div>`);
      if (this.genSection === 'validator') void loadGenerator();
      if (this.genSection === 'parser') void this.fillExportCard(problems.length > 0);
      return;
    }
    $('#notation-text').textContent = printNotation(this.grammar, this.notation);
    note.textContent =
      (info?.description ?? '') +
      ' Read-only: it is generated from the EBNF, so make changes there or in the diagrams.' +
      (this.parsed.errors.length ? ' (Showing the last version without errors.)' : '');
  }

  /** Scroll the side-by-side notation to the rule the editor cursor is in. */
  syncCompareToCursor(name = this.cursorRule()) {
    if (!this.compare || !name || $('#compare-view').hidden) return;
    const pre = $('#compare-text');
    const lines = (pre.textContent ?? '').split('\n');
    const re = new RegExp(`^<?${name.replace(/[-]/g, '[-_]?')}>?\\s*(::=|=)`, 'i');
    const i = lines.findIndex((l) => re.test(l));
    if (i < 0) return;
    const lh = parseFloat(getComputedStyle(pre).lineHeight) || 18;
    pre.scrollTo({ top: Math.max(0, i * lh - 8), behavior: 'smooth' });
  }

  async onGenerateClick(e: Event) {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-gen]');
    if (!b || !this.grammar) return;
    const name = this.store.current.name;
    const stem = safeFileStem(name);
    switch (b.dataset.gen) {
      case 'js-download':
        download(`${stem}-validator.js`, (await loadGenerator()).generateJavaScript(this.grammar, name), 'text/javascript');
        break;
      case 'js-copy':
        await navigator.clipboard.writeText((await loadGenerator()).generateJavaScript(this.grammar, name));
        toast('JavaScript validator copied');
        break;
      case 'diagrams':
        this.downloadDiagramsPage();
        break;
      case 'export-download':
      case 'export-copy': {
        const r = this.runExporter(await loadExporters());
        if (!r) return;
        if (b.dataset.gen === 'export-download') download(r.fileName, r.text, 'text/plain');
        else {
          await navigator.clipboard.writeText(r.text);
          toast(`${esc(r.fileName)} copied`);
        }
        break;
      }
    }
  }

  exportFormat = localStorage.getItem('sdw:export') ?? 'peggy';

  runExporter({ EXPORTERS }: ExportersModule) {
    const ex = EXPORTERS.find((x) => x.id === this.exportFormat) ?? EXPORTERS[0];
    if (!this.grammar) return null;
    try {
      return ex.run(this.grammar, this.store.current.name, this.store.current.notes);
    } catch (e) {
      toast(`The ${esc(ex.label)} export failed: ${esc((e as Error).message)}`);
      return null;
    }
  }

  /** The Generate card for Peggy / ANTLR / tree-sitter exports. */
  async fillExportCard(blocked: boolean) {
    const mod = await loadExporters();
    const card = document.getElementById('export-card');
    if (!card || this.view !== 'generate') return;
    const { EXPORTERS } = mod;
    const ex = EXPORTERS.find((x) => x.id === this.exportFormat) ?? EXPORTERS[0];
    const r = blocked ? null : this.runExporter(mod);
    const hasNotes = !!this.store.current.notes;
    card.innerHTML = `
      <h3>Parser generator export</h3>
      <p>A starting point for a real parser. <label>Format <select id="export-format">${EXPORTERS.map((x) => `<option value="${x.id}"${x.id === ex.id ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label></p>
      <p>${esc(ex.blurb)}</p>
      ${hasNotes ? '' : '<p class="muted small">This grammar has no language notes yet. Add a precedence table and syntax-tree names with Notes on a rule card, and the export uses them.</p>'}
      ${r && r.notes.length ? `<details class="export-notes" open><summary>${r.notes.length} thing${r.notes.length === 1 ? '' : 's'} to check</summary><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}
      <div class="view-actions"><button data-gen="export-download" ${r ? '' : 'disabled'}>Download ${esc(r?.fileName ?? '')}</button> <button data-gen="export-copy" ${r ? '' : 'disabled'}>Copy</button></div>
      ${r ? `<details class="export-preview"><summary>Preview</summary><pre>${esc(r.text)}</pre></details>` : ''}`;
  }

  /** Download every diagram as one HTML page (Generate tab, or Download page in the diagrams pane). */
  downloadDiagramsPage() {
    if (!this.grammar) {
      toast('Fix the errors in the grammar text first.');
      return;
    }
    download(`${safeFileStem(this.store.current.name)}-diagrams.html`, this.diagramsPage(), 'text/html');
  }

  diagramsPage(): string {
    return diagramsPage({ name: this.store.current.name, grammar: this.grammar!, notes: this.store.current.notes, scheme: pageScheme() });
  }

  renderProblems() {
    const el = $('#problems');
    const items: string[] = [];
    for (const e of this.parsed.errors) {
      const line = this.editor.view.state.doc.lineAt(Math.min(e.from, this.editor.view.state.doc.length)).number;
      items.push(`<li class="error"><button data-pos="${e.from}">Line ${line}</button> ${esc(e.message)}</li>`);
    }
    if (!this.parsed.errors.length && this.grammar) {
      const probs: Problem[] = checkGrammar(this.grammar);
      for (const n of staleNotes(this.grammar, this.store.current.notes)) {
        items.push(`<li class="warning"><button data-notes="${esc(n.rule)}">${esc(n.rule)}</button> ${esc(n.message)} <button data-drop-note="${esc(n.kind)}|${esc(n.rule)}|${esc(n.key ?? '')}">Remove note</button></li>`);
      }
      for (const p of probs) {
        const undef = /refers to undefined rule "(.+)"/.exec(p.message);
        const fix = undef ? ` <button data-create="${esc(undef[1])}">Create rule ${esc(undef[1])}</button>` : '';
        const where = p.rule ? `<button data-rule="${esc(p.rule)}">${esc(p.rule)}</button> ` : '';
        items.push(`<li class="${p.severity}">${where}${esc(p.message)}${fix}</li>`);
      }
    }
    el.innerHTML = items.length ? `<ul>${items.join('')}</ul>` : '';
    el.onclick = (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.pos) this.editor.reveal(Number(b.dataset.pos));
      if (b.dataset.rule) this.showRule(b.dataset.rule);
      if (b.dataset.notes && this.grammar?.rules.some((r) => r.name === b.dataset.notes)) this.notesEditor.open(b.dataset.notes);
      if (b.dataset.dropNote) {
        const [kind, rule, key] = b.dataset.dropNote.split('|');
        const a = structuredClone(this.store.current.notes ?? {});
        if (kind === 'precedence') a.precedence = a.precedence?.filter((t) => t.rule !== rule);
        else if (a.tree?.[rule]) delete a.tree[rule].alts[key];
        this.setNotes(tidyNotes(a));
      }
      if (b.dataset.create && this.grammar) {
        const g = cloneGrammar(this.grammar);
        g.rules.push({ name: b.dataset.create, expr: { k: 'lit', v: b.dataset.create } });
        this.commit(g, { rule: g.rules.length - 1, path: [] });
        this.showRule(b.dataset.create);
      }
    };
  }

  renderRuleJump() {
    const sel = $<HTMLSelectElement>('#rule-jump');
    const names = this.grammar?.rules.map((r) => r.name) ?? [];
    sel.innerHTML = `<option value="">rule...</option>` + names.map((n) => `<option>${esc(n)}</option>`).join('');
  }

  renderDiagrams() {
    const host = $('#diagrams');
    host.classList.toggle('stale', this.parsed.errors.length > 0);
    const g = this.grammar;
    if (!g) {
      host.innerHTML = '<p class="muted pad">Fix the errors in the grammar text to see diagrams.</p>';
      return;
    }
    const names = new Set(g.rules.map((r) => r.name));
    const lex = new Set(g.lexical);
    const start = startRule(g);
    const scroll = host.scrollTop;
    const callers = usedBy(g);
    const cards = g.rules.map((r, i) => {
      const sel = this.selected?.rule === i ? this.selected.path.join('.') : undefined;
      const svg = renderRule(r, { selected: sel, ruleNames: names, lexical: lex.has(r.name) }).replace(
        '<svg ',
        `<svg role="img" aria-label="${esc(`Diagram of ${r.name}: ${printExpr(r.expr)}`)}" `,
      );
      const users = callers.get(r.name) ?? [];
      const shown = users.slice(0, 8);
      const usedByHtml = users.length
        ? `<p class="used-by">Used by ${shown.map((u) => `<button class="link" data-goto="${esc(u)}">${esc(u)}</button>`).join(', ')}${users.length > shown.length ? ` and <button class="link" data-action="map">${users.length - shown.length} more</button>` : ''}</p>`
        : r.name === start
          ? ''
          : r.name === g.skip
            ? '<p class="used-by">Used between tokens (the @skip rule)</p>'
            : '<p class="used-by">Not used by any rule</p>';
      const badges = [
        r.name === start ? '<span class="badge start" title="Input must match this rule">start</span>' : '',
        r.name === g.skip ? '<span class="badge skip" title="Skipped between tokens">skip</span>' : '',
        lex.has(r.name) ? '<span class="badge lexical" title="Token rule: nothing is skipped inside it">lexical</span>' : '',
        g.noskip?.includes(r.name) ? '<span class="badge lexical" title="Used without skipping whitespace first">no skip</span>' : '',
        g.syntactic?.includes(r.name) ? '<span class="badge" title="Skips between tokens even inside a lexical rule">syntactic</span>' : '',
      ].join('');
      const nameHtml =
        this.renaming === i
          ? `<input class="rename-input" value="${esc(r.name)}" aria-label="New rule name" spellcheck="false" />`
          : `<button class="rule-name" data-action="goto-text" title="Show in the text">${esc(r.name)}</button>`;
      return `<article class="rule-card${this.selected?.rule === i ? ' active' : ''}" data-index="${i}" data-rule="${esc(r.name)}" tabindex="0" aria-label="Rule ${esc(r.name)}. Press Enter to select its diagram.">
        <header class="rule-head">${nameHtml}${badges}<span class="grow"></span>
          <div class="rule-actions">
            <button data-action="rename" title="Rename this rule everywhere">Rename</button>
            <button data-action="start" ${r.name === start ? 'disabled' : ''} title="Make this the rule a whole input must match">Make start</button>
            <button data-action="lexical" aria-pressed="${lex.has(r.name)}" title="Token rule: nothing is skipped inside it">Lexical</button>
            <button data-action="up" ${i === 0 ? 'disabled' : ''} title="Move up" aria-label="Move rule up">↑</button>
            <button data-action="down" ${i === g.rules.length - 1 ? 'disabled' : ''} title="Move down" aria-label="Move rule down">↓</button>
            <button data-action="inline" title="Replace every use of this rule with its definition, then remove it">Inline</button>
            <button data-action="map" title="See which rules use this one, and which it uses (M)">Map</button>
            <button data-action="notes" aria-pressed="${ruleHasNotes(this.store.current.notes, r.name)}" title="Language notes: syntax-tree names and operator precedence (kept outside the EBNF)">Notes</button>
            <button data-action="svg" title="Download this diagram as SVG">SVG</button>
            <button data-action="png" title="Download this diagram as a PNG image">PNG</button>
            <button data-action="delete-rule" class="danger" title="Delete this rule">Delete</button>
          </div>
        </header>
        ${r.comment ? `<p class="rule-comment">${esc(r.comment)}</p>` : ''}
        ${usedByHtml}
        <div class="svg-wrap" style="--zoom:${this.zoom}">${svg}</div>
      </article>`;
    });
    host.innerHTML =
      cards.join('') +
      `<form class="add-rule" id="add-rule-form">
        <input name="name" placeholder="new-rule-name" aria-label="New rule name" spellcheck="false" pattern="[A-Za-z_][A-Za-z0-9_\\-]*" required />
        <button>Add rule</button>
      </form>`;
    host.scrollTop = scroll;
    this.applyZoom();
    this.applyMarks();
    if (this.renaming !== null) {
      const inp = host.querySelector<HTMLInputElement>('.rename-input');
      inp?.focus();
      inp?.select();
    }
  }

  /**
   * Highlight parts of the diagrams: what the test input used (trace), where
   * it went wrong, and what no saved test uses (coverage). Done on the
   * rendered SVG so it doesn't need a full re-render.
   */
  applyMarks() {
    const host = $('#diagrams');
    const classes = ['traced', 'failed', 'uncovered', 'trace-focus'];
    host.querySelectorAll('.' + classes.join(',.')).forEach((el) => el.classList.remove(...classes));
    host.querySelectorAll('.rule-card').forEach((c) => c.classList.remove('has-failure', 'not-covered', 'traced-card'));
    host.querySelectorAll('.cov-badge').forEach((b) => b.remove());
    const card = (rule: string) => host.querySelector<HTMLElement>(`.rule-card[data-rule="${CSS.escape(rule)}"]`);
    const mark = (rule: string, path: string, cls: string) => card(rule)?.querySelector(`[data-path="${path}"]`)?.classList.add(cls);
    const badge = (rule: string, text: string, title: string) =>
      card(rule)?.querySelector('.rule-head .rule-name')?.insertAdjacentHTML('afterend', `<span class="badge cov-badge" title="${esc(title)}">${esc(text)}</span>`);

    if (this.trace) {
      for (const [rule, paths] of this.trace.used) {
        card(rule)?.classList.add('traced-card');
        for (const p of paths) mark(rule, p, 'traced');
      }
      for (const f of this.trace.failed) {
        card(f.rule)?.classList.add('has-failure');
        mark(f.rule, f.path, 'failed');
      }
    }
    if (this.traceFocus) for (const p of this.traceFocus.paths) mark(this.traceFocus.rule, p, 'trace-focus');

    const bar = $('#coverage-bar');
    bar.hidden = !this.coverageOn;
    if (this.coverageOn && this.grammar) {
      if (!this.coverage) {
        try {
          this.coverage = computeCoverage(this.grammar, createValidator(this.grammar), this.store.current.tests);
        } catch (e) {
          bar.textContent = 'Coverage needs a grammar without errors: ' + (e as Error).message;
          return;
        }
      }
      const c = this.coverage;
      const unreached: string[] = [];
      for (const [rule, parts] of c.parts) {
        const used = c.used.get(rule)!;
        if (!used.size) {
          unreached.push(rule);
          badge(rule, 'no test reaches this', 'None of the saved "should pass" tests uses this rule.');
          card(rule)?.classList.add('not-covered');
        }
        for (const p of parts) if (!used.has(p)) mark(rule, p, 'uncovered');
      }
      for (const [rule, why] of c.untracked) badge(rule, 'not counted', why);
      const pct = c.total ? Math.round((c.covered / c.total) * 100) : 100;
      bar.innerHTML =
        `<strong>${pct}%</strong> of the diagram parts are used by the ${c.tests} saved passing test${c.tests === 1 ? '' : 's'} (${c.covered} of ${c.total}). ` +
        `Parts no test uses are outlined in red.` +
        (unreached.length
          ? ` <span class="muted">Rules no test reaches:</span> ${unreached
              .slice(0, 12)
              .map((r) => `<button class="link" data-goto="${esc(r)}">${esc(r)}</button>`)
              .join(', ')}${unreached.length > 12 ? ` and ${unreached.length - 12} more` : ''}`
          : '') +
        (c.untracked.size ? ` <span class="muted">${c.untracked.size} rule${c.untracked.size === 1 ? ' is' : 's are'} not counted (whitespace, comments, and rules only used to exclude or look ahead).</span>` : '');
    }
  }

  applyZoom() {
    document.querySelectorAll<SVGSVGElement>('#diagrams svg.railroad').forEach((svg) => {
      const w = Number(svg.getAttribute('width'));
      const h = Number(svg.getAttribute('height'));
      svg.style.width = `${w * this.zoom}px`;
      svg.style.height = `${h * this.zoom}px`;
    });
  }

  showRule(name: string) {
    this.setMobileView('diagrams');
    const card = document.querySelector<HTMLElement>(`.rule-card[data-rule="${CSS.escape(name)}"]`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.flashCard(name);
  }

  /** Briefly highlight a rule's card, to show where a jump landed. */
  flashCard(name: string) {
    const card = document.querySelector<HTMLElement>(`.rule-card[data-rule="${CSS.escape(name)}"]`);
    if (!card) return;
    card.classList.remove('flash');
    void card.offsetWidth;
    card.classList.add('flash');
  }

  /** The rule whose definition the editor cursor is in. */
  cursorRule(): string | undefined {
    const pos = this.editor.view.state.selection.main.head;
    let best: string | undefined;
    let bestOff = -1;
    for (const [name, off] of Object.entries(this.parsed.ruleOffsets)) {
      if (off <= pos && off > bestOff) {
        best = name;
        bestOff = off;
      }
    }
    return best;
  }

  syncCardToCursor() {
    if (this.view !== 'grammar' || this.notation !== 'ebnf' || !this.grammar) return;
    const best = this.cursorRule();
    this.syncCompareToCursor(best);
    document.querySelectorAll('.rule-card.cursor').forEach((c) => c.classList.remove('cursor'));
    if (!best) return;
    const card = document.querySelector<HTMLElement>(`.rule-card[data-rule="${CSS.escape(best)}"]`);
    if (!card) return;
    card.classList.add('cursor');
    const host = $('#diagrams');
    const top = card.offsetTop - host.offsetTop;
    if (top < host.scrollTop || top > host.scrollTop + host.clientHeight - 60) card.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------------------
  // Diagram interaction

  bindDiagrams() {
    const host = $('#diagrams');
    host.addEventListener('click', (e) => {
      const target = e.target as Element;
      const goto = target.closest<HTMLElement>('[data-goto]');
      if (goto) {
        this.showRule(goto.dataset.goto!);
        return;
      }
      const action = target.closest<HTMLElement>('[data-action]');
      const card = target.closest<HTMLElement>('.rule-card');
      if (action && card) {
        this.ruleAction(action.dataset.action!, Number(card.dataset.index));
        return;
      }
      const node = target.closest<SVGGElement>('[data-path]');
      if (node && card) {
        const p = node.getAttribute('data-path')!;
        const sel = { rule: Number(card.dataset.index), path: p === '' ? [] : p.split('.').map(Number) };
        this.lastClick = { sel, time: e.timeStamp, x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY };
        this.select(sel);
        return;
      }
      if (target.closest('.rule-head') || target.closest('form')) return;
      // on a touch screen, tapping a card selects the rule, which shows its actions
      if (card && this.smallScreen.matches) this.select({ rule: Number(card.dataset.index), path: [] });
      else this.select(null);
    });
    // The second press of a double-click on a rule box opens that rule, wherever the box has moved to.
    // That press and its click are swallowed, so they can't land on a button that moved under the pointer.
    document.addEventListener(
      'mousedown',
      (e) => {
        const last = this.lastClick;
        this.lastClick = null;
        if (!last || e.button !== 0 || e.timeStamp - last.time > 500 || Math.hypot(e.clientX - last.x, e.clientY - last.y) > 6) return;
        if (!this.openRef(last.sel)) return;
        e.preventDefault();
        e.stopPropagation();
        const swallow = (ev: Event) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        document.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 1000);
      },
      { capture: true },
    );
    host.addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.target as HTMLFormElement;
      const input = form.querySelector('input')!;
      this.addRule(input.value.trim());
    });
    host.addEventListener('keydown', (e) => {
      const t = e.target as HTMLInputElement;
      if (!t.classList?.contains('rename-input')) return;
      if (e.key === 'Enter') this.finishRename(t.value.trim());
      if (e.key === 'Escape') {
        this.renaming = null;
        this.renderDiagrams();
      }
    });
    host.addEventListener('focusout', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.classList?.contains('rename-input') && this.renaming !== null) this.finishRename(t.value.trim());
    });
    $('#rule-jump').addEventListener('change', (e) => {
      const v = (e.target as HTMLSelectElement).value;
      if (v) this.showRule(v);
      (e.target as HTMLSelectElement).value = '';
    });
    $('#btn-coverage').addEventListener('click', () => {
      this.coverageOn = !this.coverageOn;
      $('#btn-coverage').setAttribute('aria-pressed', String(this.coverageOn));
      this.applyMarks();
    });
    $('#coverage-bar').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-goto]');
      if (b) this.showRule(b.dataset.goto!);
    });
    $('#btn-map').addEventListener('click', () => this.openMap());
    this.bindMap();
    this.bindImport();
    $('#zoom').addEventListener('input', (e) => {
      this.zoom = Number((e.target as HTMLInputElement).value) / 100;
      this.applyZoom();
    });
    $('#inspector').addEventListener('click', (e) => this.onInspectorClick(e));
    $('#inspector').addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Enter' && t.id === 'insp-expr') this.inspectorOp('replace');
      if (e.key === 'Enter' && t.id === 'insp-new') this.inspectorOp((e as KeyboardEvent).shiftKey ? 'before' : 'after');
      if (e.key === 'Enter' && t.id === 'insp-extract') this.inspectorOp('extract');
    });
    host.addEventListener('keydown', (e) => {
      // a focused card with nothing selected: Enter selects its whole diagram
      const t = e.target as HTMLElement;
      if (t.classList.contains('rule-card') && (e.key === 'Enter' || e.key === ' ') && this.selected?.rule !== Number(t.dataset.index)) {
        e.preventDefault();
        this.select({ rule: Number(t.dataset.index), path: [] });
      }
    });
    document.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, .cm-editor, dialog')) return;
      if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        this.openMap();
        return;
      }
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if ((e.key === 'b' || e.key === 'B') && plain && this.trail.length) {
        e.preventDefault();
        this.goBack();
        return;
      }
      if (!this.selected) return;
      if ((e.key === 'o' || e.key === 'O') && plain && this.openRef(this.selected)) {
        e.preventDefault();
        return;
      }
      const nav = this.navigate(e);
      if (nav) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        this.inspectorOp('delete');
      } else if (e.key === 'Escape') this.select(null);
      else if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('insp-expr')?.focus();
      }
    });
  }

  /**
   * Scroll so the selection can be seen. A whole rule (after Page Up/Down, or
   * Enter on a card) is brought fully into view, header included; if it is
   * taller than the pane, its top is shown. A part of a rule is scrolled to
   * only if it is off screen.
   */
  revealSelection(sel: Selection) {
    const host = $('#diagrams');
    const card = host.querySelector<HTMLElement>(`.rule-card[data-index="${sel.rule}"]`);
    if (!card) return;
    if (!sel.path.length) {
      const h = card.getBoundingClientRect().height;
      // a little breathing room when there is space for it
      const pad = Math.max(0, Math.min(8, (host.clientHeight - h) / 2));
      const top = card.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop - pad;
      const bottom = top + h + pad * 2;
      if (h > host.clientHeight || top < host.scrollTop) host.scrollTop = top;
      else if (bottom > host.scrollTop + host.clientHeight) host.scrollTop = bottom - host.clientHeight;
      card.querySelector('.svg-wrap')?.scrollTo({ left: 0 });
      return;
    }
    card.querySelector('.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /**
   * Keyboard movement around a diagram. Arrow keys move between neighbouring
   * parts (Up: the enclosing group, Down: into a group), Page Up/Down move to
   * the previous or next rule, and Alt+Left/Right move the selected part.
   */
  navigate(e: KeyboardEvent): boolean {
    const g = this.grammar;
    const sel = this.selected;
    if (!g || !sel) return false;
    const root = g.rules[sel.rule]?.expr;
    if (!root) return false;
    const path = sel.path;
    const go = (p: Path, rule = sel.rule) => {
      this.select({ rule, path: p });
      return true;
    };
    if (e.altKey) {
      if (e.key === 'ArrowLeft') return this.inspectorOp('left'), true;
      if (e.key === 'ArrowRight') return this.inspectorOp('right'), true;
      if (e.key === 'ArrowUp') return path.length ? go(path.slice(0, -1)) : false;
      return false;
    }
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        if (!path.length) return true;
        const parent = getAt(root, path.slice(0, -1));
        const n = parent ? edit.children(parent).length : 0;
        const j = path[path.length - 1] + (e.key === 'ArrowLeft' ? -1 : 1);
        return j >= 0 && j < n ? go([...path.slice(0, -1), j]) : true;
      }
      case 'ArrowUp':
        return path.length ? go(path.slice(0, -1)) : true;
      case 'ArrowDown': {
        const node = getAt(root, path);
        return node && edit.children(node).length ? go([...path, 0]) : true;
      }
      case 'PageUp':
      case 'PageDown': {
        const r = sel.rule + (e.key === 'PageUp' ? -1 : 1);
        return r >= 0 && r < g.rules.length ? go([], r) : true;
      }
      case 'Home':
        return go([]);
    }
    return false;
  }

  /** If the selection is a reference to a rule that exists, select that rule's whole diagram and remember where we were. */
  openRef(sel: Selection): boolean {
    const g = this.grammar;
    const from = g?.rules[sel.rule];
    const node = from && getAt(from.expr, sel.path);
    if (!g || !from || node?.k !== 'ref') return false;
    const to = g.rules.findIndex((r) => r.name === node.name);
    if (to < 0) return false;
    this.trail.push({ name: from.name, path: sel.path });
    if (this.trail.length > 50) this.trail.shift();
    this.select({ rule: to, path: [] });
    this.flashCard(node.name);
    return true;
  }

  /** Return to the reference that was last opened, or as close to it as still exists. */
  goBack(): void {
    const g = this.grammar;
    const back = this.trail.pop();
    if (!g || !back) return;
    const i = g.rules.findIndex((r) => r.name === back.name);
    if (i < 0) return this.goBack();
    this.select({ rule: i, path: getAt(g.rules[i].expr, back.path) ? back.path : [] });
    this.flashCard(back.name);
  }

  select(sel: Selection | null) {
    this.selected = sel;
    this.renaming = null;
    this.renderDiagrams();
    this.renderInspector();
    const g = this.grammar;
    if (sel && g?.rules[sel.rule]) {
      const node = getAt(g.rules[sel.rule].expr, sel.path);
      if (node) $('#announce').textContent = `${g.rules[sel.rule].name}: ${edit.describe(node)}, ${printExpr(node)}`;
      this.revealSelection(sel);
    }
  }

  ruleAction(action: string, i: number) {
    if (!this.grammar) return;
    const g = cloneGrammar(this.grammar);
    const r = g.rules[i];
    switch (action) {
      case 'goto-text':
        this.setMobileView('text');
        this.view = 'grammar';
        this.notation = 'ebnf';
        this.renderTab();
        this.editor.reveal(this.parsed.ruleOffsets[r.name] ?? 0);
        return;
      case 'rename':
        this.renaming = i;
        this.renderDiagrams();
        return;
      case 'start':
        g.start = r.name;
        break;
      case 'lexical':
        g.lexical = g.lexical.includes(r.name) ? g.lexical.filter((x) => x !== r.name) : [...g.lexical, r.name];
        break;
      case 'up':
      case 'down': {
        const j = action === 'up' ? i - 1 : i + 1;
        [g.rules[i], g.rules[j]] = [g.rules[j], g.rules[i]];
        this.commit(g, this.selected?.rule === i ? { ...this.selected, rule: j } : null);
        return;
      }
      case 'svg': {
        // in the colours chosen in Settings; a white background is left transparent, as before
        const names = new Set(g.rules.map((x) => x.name));
        const { colors, background } = schemeLook(pageScheme());
        const bg = /^#f{3}(f{3})?$/i.test(background) ? undefined : background;
        download(`${r.name}.svg`, standaloneSvg(r, { ruleNames: names, lexical: g.lexical.includes(r.name) }, { colors, background: bg }), 'image/svg+xml');
        return;
      }
      case 'png': {
        const names = new Set(g.rules.map((x) => x.name));
        const { colors, background } = schemeLook(pageScheme());
        svgToPng(standaloneSvg(r, { ruleNames: names, lexical: g.lexical.includes(r.name) }, { colors }), 2, background)
          .then((blob) => download(`${r.name}.png`, blob, 'image/png'))
          .catch((err) => toast(esc((err as Error).message)));
        return;
      }
      case 'map':
        this.openMap(r.name);
        return;
      case 'notes':
        this.notesEditor.open(r.name);
        return;
      case 'inline': {
        const res = inlineRule(g, r.name);
        if (res.error) return toast(esc(res.error));
        this.commit(res.grammar!, null);
        toast(`${esc(res.note ?? '')} <button id="undo-inline">Undo</button>`, 6000);
        document.getElementById('undo-inline')?.addEventListener('click', () => {
          this.editor.undo();
          $('#toast').hidden = true;
        });
        return;
      }
      case 'delete-rule':
        g.rules.splice(i, 1);
        if (g.start === r.name) g.start = undefined;
        if (g.skip === r.name) g.skip = undefined;
        g.lexical = g.lexical.filter((x) => x !== r.name);
        g.noskip = g.noskip?.filter((x) => x !== r.name);
        g.syntactic = g.syntactic?.filter((x) => x !== r.name);
        this.commit(g, null);
        toast(`Deleted rule ${esc(r.name)}. <button id="undo-rule">Undo</button>`, 6000);
        document.getElementById('undo-rule')?.addEventListener('click', () => {
          this.editor.undo();
          $('#toast').hidden = true;
        });
        return;
    }
    this.commit(g);
  }

  finishRename(name: string) {
    const i = this.renaming;
    this.renaming = null;
    if (i === null || !this.grammar) return;
    const old = this.grammar.rules[i].name;
    if (!name || name === old) {
      this.renderDiagrams();
      return;
    }
    const res = renameRule(this.grammar, old, name);
    if (res.error) {
      toast(esc(res.error));
      this.renderDiagrams();
      return;
    }
    // language notes follow the rule, including alternative texts that mention it
    const notes = this.store.current.notes;
    if (notes) {
      this.store.update({
        notes: renameInAnnotations(notes, old, name, (k) => {
          const e = parseExpr(k).expr;
          return e ? printExpr(renameRefs(e, old, name)) : k;
        }),
      });
    }
    // saved tests that start from the renamed rule follow it
    const tests = this.store.current.tests;
    if (tests.some((t) => t.start === old)) this.store.update({ tests: tests.map((t) => (t.start === old ? { ...t, start: name } : t)) });
    this.tester.renameStart(old, name);
    this.commit(res.grammar!);
  }

  addRule(name: string) {
    if (!this.grammar) return;
    if (!NAME_RE.test(name)) {
      toast('Rule names start with a letter or _, then letters, digits, _ or single hyphens.');
      return;
    }
    if (this.grammar.rules.some((r) => r.name === name)) {
      this.showRule(name);
      return;
    }
    const g = cloneGrammar(this.grammar);
    g.rules.push({ name, expr: { k: 'lit', v: name } });
    this.commit(g, { rule: g.rules.length - 1, path: [] });
    requestAnimationFrame(() => {
      this.showRule(name);
      document.getElementById('insp-expr')?.focus();
    });
  }

  // ---------------------------------------------------------------------------
  // Inspector

  /**
   * The editing panel sits above the diagrams, so when it grows or shrinks the diagrams would move up or
   * down under the pointer. Scrolling them by the same amount keeps them still on screen: the panel then
   * covers or uncovers the top of the pane instead.
   */
  renderInspector() {
    const el = $('#inspector');
    const host = $('#diagrams');
    const before = el.offsetHeight;
    this.fillInspector();
    const grew = el.offsetHeight - before;
    if (grew) host.scrollTop += grew;
  }

  fillInspector() {
    const el = $('#inspector');
    const g = this.grammar;
    const sel = this.selected;
    if (!g || !sel || !g.rules[sel.rule]) {
      el.className = 'inspector idle';
      el.innerHTML = this.smallScreen.matches
        ? 'Tap part of a diagram to edit it. To go to a rule, tap its box, then Open.'
        : 'Click part of a diagram to edit it. Double-click a rule box (or select it and press O) to go to that rule, and B to come back.';
      return;
    }
    const rule = g.rules[sel.rule];
    const node = getAt(rule.expr, sel.path);
    if (!node) {
      el.className = 'inspector idle';
      el.innerHTML = '';
      return;
    }
    const root = rule.expr;
    const dis = (b: boolean) => (b ? '' : ' disabled');
    const ruleOptions = g.rules.map((r) => `<option value="${esc(r.name)}"></option>`).join('');
    el.className = 'inspector';
    el.innerHTML = `
      <div class="insp-title">
        <strong>${esc(rule.name)}</strong> <span class="muted">› ${esc(edit.describe(node))}</span>
        <span class="grow"></span>
        <button data-op="parent"${dis(sel.path.length > 0)} title="Select the enclosing group (Alt+Up)">Select group</button>
        <button data-op="close" title="Clear the selection (Esc)" aria-label="Clear selection">✕</button>
      </div>
      <div class="insp-row">
        <label for="insp-expr">Selection</label>
        <input id="insp-expr" value="${esc(printExpr(node))}" spellcheck="false" list="rule-names" />
        <button data-op="replace" title="Replace the selection with this EBNF (Enter)">Replace</button>
      </div>
      <div class="insp-row">
        <label for="insp-new">Insert</label>
        <input id="insp-new" placeholder='"text", rule-name or [a-z]' spellcheck="false" list="rule-names" />
        <button data-op="before" title="Insert before the selection (Shift+Enter)">Before</button>
        <button data-op="after" title="Insert after the selection (Enter)">After</button>
        <button data-op="alt" title="Add as another choice next to the selection">As choice</button>
      </div>
      <div class="insp-row tools">
        <button data-op="opt" aria-pressed="${node.k === 'opt'}" title="Make it optional: x?">Optional ?</button>
        <button data-op="star" aria-pressed="${node.k === 'star'}" title="Zero or more: x*">Zero or more *</button>
        <button data-op="plus" aria-pressed="${node.k === 'plus'}" title="One or more: x+">One or more +</button>
        <button data-op="unwrap"${dis(edit.canUnwrap(root, sel.path))} title="Remove the optional/repeat wrapper">Unwrap</button>
        <span class="sep"></span>
        <button data-op="left"${dis(edit.canMove(root, sel.path, -1))} title="Move earlier (Alt+Left)">Move ◀</button>
        <button data-op="right"${dis(edit.canMove(root, sel.path, 1))} title="Move later (Alt+Right)">Move ▶</button>
        <span class="sep"></span>
        <button data-op="delete" class="danger" title="Delete (Del)">Delete</button>
        ${node.k === 'ref' && g.rules.some((r) => r.name === node.name) ? `<button data-op="open" title="Go to this rule (O, or double-click its box)">Open ${esc(node.name)}</button>` : ''}
        ${this.trail.length ? `<button data-op="back" title="Go back to where you opened this rule from (B)">Back to ${esc(this.trail[this.trail.length - 1].name)}</button>` : ''}
      </div>
      <div class="insp-row">
        <label for="insp-extract">Extract</label>
        <input id="insp-extract" placeholder="new-rule-name" spellcheck="false" />
        <button data-op="extract" title="Move the selection into a new rule and use that rule here">To new rule</button>
      </div>
      <datalist id="rule-names">${ruleOptions}</datalist>
      <p class="insp-error" id="insp-error" hidden></p>`;
  }

  onInspectorClick(e: Event) {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-op]');
    if (b) this.inspectorOp(b.dataset.op!);
  }

  inspectorError(msg: string) {
    const el = document.getElementById('insp-error');
    if (el) {
      el.textContent = msg;
      el.hidden = false;
    }
  }

  inspectorOp(op: string) {
    const sel = this.selected;
    if (!sel || !this.grammar) return;
    const path = sel.path;
    const readExpr = (id: string): ReturnType<typeof parseExpr> => {
      const v = (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';
      if (!v) return { error: 'Type some EBNF first, for example "text", rule-name or [a-z].' };
      return parseExpr(v);
    };
    switch (op) {
      case 'close':
        return this.select(null);
      case 'parent':
        return this.select({ rule: sel.rule, path: path.slice(0, -1) });
      case 'open':
        this.openRef(sel);
        return;
      case 'back':
        this.goBack();
        return;
      case 'replace': {
        const r = readExpr('insp-expr');
        if (r.error) return this.inspectorError(r.error);
        return this.editRule(sel.rule, (ru) => edit.replaceNode(ru.expr, path, r.expr!));
      }
      case 'before':
      case 'after':
      case 'alt': {
        const r = readExpr('insp-new');
        if (r.error) return this.inspectorError(r.error);
        this.editRule(sel.rule, (ru) => (op === 'alt' ? edit.addAlternative(ru.expr, path, r.expr!) : edit.insertNode(ru.expr, path, r.expr!, op)));
        document.getElementById('insp-new')?.focus();
        return;
      }
      case 'opt':
      case 'star':
      case 'plus':
        return this.editRule(sel.rule, (ru) => edit.wrap(ru.expr, path, op));
      case 'unwrap':
        return this.editRule(sel.rule, (ru) => edit.unwrap(ru.expr, path));
      case 'left':
      case 'right':
        return this.editRule(sel.rule, (ru) => edit.moveNode(ru.expr, path, op === 'left' ? -1 : 1));
      case 'delete':
        return this.editRule(sel.rule, (ru) => (path.length ? edit.deleteNode(ru.expr, path) : { expr: empty(), select: [] }));
      case 'extract': {
        const name = (document.getElementById('insp-extract') as HTMLInputElement | null)?.value.trim() ?? '';
        if (!name) return this.inspectorError('Type a name for the new rule.');
        const res = extractRule(this.grammar, sel.rule, path, name);
        if (res.error) return this.inspectorError(res.error);
        this.commit(res.grammar!, { rule: sel.rule + 1, path: [] });
        requestAnimationFrame(() => this.showRule(name));
        return;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Rule map

  bindMap() {
    $('#map-host').addEventListener('click', (e) => {
      const n = (e.target as Element).closest<SVGGElement>('[data-rule]');
      if (!n) return;
      const name = n.getAttribute('data-rule')!;
      if (name === this.mapFocus) this.showRuleFromMap(name);
      else this.focusMap(name);
    });
    $('#map-host').addEventListener('keydown', (e) => {
      const n = (e.target as Element).closest<SVGGElement>('[data-rule]');
      if (n && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        n.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    });
    $('#map-rule').addEventListener('change', (e) => this.focusMap((e.target as HTMLSelectElement).value));
    $('#btn-map-back').addEventListener('click', () => {
      const prev = this.mapHistory.pop();
      if (prev) this.focusMap(prev, false);
    });
    $('#btn-map-show').addEventListener('click', () => this.showRuleFromMap(this.mapFocus));
  }

  openMap(name?: string) {
    const g = this.grammar;
    if (!g || !g.rules.length) return;
    const pick = name ?? (this.selected ? g.rules[this.selected.rule]?.name : undefined) ?? this.cursorRule() ?? startRule(g)!;
    this.mapHistory = [];
    $<HTMLSelectElement>('#map-rule').innerHTML = g.rules.map((r) => `<option>${esc(r.name)}</option>`).join('');
    this.focusMap(pick, false);
    $<HTMLDialogElement>('#map-dialog').showModal();
    ($('#map-host').querySelector('.focus') as HTMLElement | null)?.focus();
  }

  focusMap(name: string, remember = true) {
    const g = this.grammar;
    if (!g) return;
    if (remember && this.mapFocus && this.mapFocus !== name) this.mapHistory.push(this.mapFocus);
    this.mapFocus = name;
    const names = new Set(g.rules.map((r) => r.name));
    const callees = uses(g).get(name) ?? [];
    $('#map-host').innerHTML = renderRuleMap({
      focus: name,
      callers: usedBy(g).get(name) ?? [],
      callees,
      undefinedNames: new Set(callees.filter((c) => !names.has(c))),
      start: startRule(g),
    });
    $<HTMLSelectElement>('#map-rule').value = name;
    ($('#btn-map-back') as HTMLButtonElement).disabled = !this.mapHistory.length;
  }

  showRuleFromMap(name: string) {
    $<HTMLDialogElement>('#map-dialog').close();
    this.showRule(name);
  }

  // ---------------------------------------------------------------------------
  // Import

  /** Load the importers, and list their formats in the Import dialog the first time. */
  async importers(): Promise<ImportModule> {
    const mod = await loadImporters();
    const sel = $<HTMLSelectElement>('#import-format');
    if (sel.options.length <= 2) {
      const v = sel.value;
      sel.insertAdjacentHTML('beforeend', mod.IMPORT_FORMATS.map((f) => `<option value="${f.id}">${esc(f.label)}</option>`).join(''));
      sel.value = v;
    }
    return mod;
  }

  bindImport() {
    const sel = $<HTMLSelectElement>('#import-format');
    sel.innerHTML = '<option value="auto">Detect automatically</option><option value="ebnf">W3C EBNF (this tool)</option>';
    $('#btn-import-file').addEventListener('click', () => $<HTMLInputElement>('#file-input').click());
    $('#btn-import-go').addEventListener('click', () => this.runImport());
    $('#import-text').addEventListener('input', () => ($('#import-messages').innerHTML = ''));
    $('#import-url-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.fetchFromGithub();
    });
    // a link typed by hand no longer matches the ready-made grammar picked
    $('#import-url').addEventListener('input', () => this.showCatalogEntry(null));
    $('#import-catalog').addEventListener('change', () => void this.pickFromCatalog());
  }

  /** Fill the Ready-made grammar list the first time the dialog opens. */
  async loadCatalog() {
    const sel = $<HTMLSelectElement>('#import-catalog');
    if (sel.options.length > 1) return;
    const { CATALOG, FORMAT_LABELS } = await import('./grammar/catalog');
    if (sel.options.length > 1) return;
    sel.insertAdjacentHTML(
      'beforeend',
      CATALOG.map(
        (g) =>
          `<optgroup label="${esc(g.section)}: ${esc(g.title)}">` +
          g.entries.map((e) => `<option value="${esc(e.url)}">${esc(e.name)} (${esc(FORMAT_LABELS[e.format])})</option>`).join('') +
          '</optgroup>',
      ).join(''),
    );
  }

  /** Show which ready-made grammar is chosen, and its note, or clear both. */
  showCatalogEntry(entry: { url: string; note?: string } | null) {
    $<HTMLSelectElement>('#import-catalog').value = entry?.url ?? '';
    const note = entry?.note ?? '';
    $('#import-catalog-note').textContent = note && note[0].toUpperCase() + note.slice(1) + '.';
  }

  /** Fetch the grammar chosen in the Ready-made grammar list. */
  async pickFromCatalog() {
    const url = $<HTMLSelectElement>('#import-catalog').value;
    if (!url) return this.showCatalogEntry(null);
    const { CATALOG } = await import('./grammar/catalog');
    const entry = CATALOG.flatMap((g) => g.entries).find((e) => e.url === url);
    if (!entry) return;
    this.showCatalogEntry(entry);
    $<HTMLInputElement>('#import-url').value = url;
    await this.fetchFromGithub(entry.name);
  }

  /** Counts fetches, so a slow answer from GitHub can't overwrite a later one or a reopened dialog. */
  private importFetch = 0;

  /** Fetch the grammar a GitHub link points at and show it in the Import dialog, ready to import. */
  async fetchFromGithub(name?: string) {
    const url = $<HTMLInputElement>('#import-url').value;
    const msgs = $('#import-messages');
    const btn = $<HTMLButtonElement>('#btn-import-fetch');
    const id = ++this.importFetch;
    msgs.innerHTML = '<p class="muted">Fetching from GitHub...</p>';
    btn.disabled = true;
    try {
      // the fetch code is loaded on first use, so allow for the app's own server not answering either
      const slow = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 15_000));
      const [{ fetchGithubGrammar }, { detectFormat }] = await Promise.race([Promise.all([import('./grammar/github'), this.importers()]), slow]);
      const res = await fetchGithubGrammar(url);
      if (id !== this.importFetch) return;
      if ('error' in res) {
        msgs.innerHTML = `<p class="error">${esc(res.error)}</p>`;
        return;
      }
      $<HTMLTextAreaElement>('#import-text').value = res.text;
      $<HTMLInputElement>('#import-name').value = name ?? res.fileName.replace(/\.[^.]+$/, '').replace(/\.(iso)$/i, '');
      $<HTMLSelectElement>('#import-format').value = detectFormat(res.fileName, res.text);
      const also = res.files.length > 1 ? ` with ${res.files.slice(1).map(esc).join(', ')} from the same folder` : '';
      const missing = res.missing.length ? ` It names ${res.missing.map(esc).join(', ')}, which couldn't be found, so rules from there will show as undefined.` : '';
      msgs.innerHTML = `<p class="muted">Fetched ${esc(res.fileName)}${also}. Check the format, then press Import.${missing}</p>`;
    } catch (e) {
      if (id === this.importFetch)
        msgs.innerHTML = (e as Error).message === 'timeout'
          ? "<p class=\"error\">The importer didn't load. If you're running the app with npm run dev, check that the server is still running, then reload the page.</p>"
          : '<p class="error">Something went wrong while fetching that file. Try again, or open it on GitHub and paste it below.</p>';
    } finally {
      if (id === this.importFetch) btn.disabled = false;
    }
  }

  openImport() {
    void this.importers();
    this.importFetch++;
    $<HTMLButtonElement>('#btn-import-fetch').disabled = false;
    $<HTMLInputElement>('#import-url').value = '';
    void this.loadCatalog();
    this.showCatalogEntry(null);
    $<HTMLTextAreaElement>('#import-text').value = '';
    $<HTMLInputElement>('#import-name').value = '';
    $<HTMLSelectElement>('#import-format').value = 'auto';
    $('#import-messages').innerHTML = '';
    $<HTMLDialogElement>('#import-dialog').showModal();
  }

  async importFile(file: File) {
    const text = await file.text();
    if (/\.json$/i.test(file.name) || /^\s*\{/.test(text)) {
      try {
        const shared = parseImported(file.name, text);
        $<HTMLDialogElement>('#import-dialog').close();
        this.addDoc({ id: newId(), ...shared, updated: Date.now() });
        toast(`Opened ${esc(file.name)}`);
      } catch (e) {
        $('#import-messages').innerHTML = `<p class="error">${esc((e as Error).message)}</p>`;
      }
      return;
    }
    $<HTMLTextAreaElement>('#import-text').value = text;
    $<HTMLInputElement>('#import-name').value = file.name.replace(/\.[^.]+$/, '').replace(/\.(iso)$/i, '');
    $<HTMLSelectElement>('#import-format').value = (await this.importers()).detectFormat(file.name, text);
    if (!$<HTMLDialogElement>('#import-dialog').open) $<HTMLDialogElement>('#import-dialog').showModal();
    $('#import-messages').innerHTML = `<p class="muted">Read ${esc(file.name)}. Check the format, then press Import.</p>`;
  }

  async runImport() {
    const { detectFormat, importGrammar, IMPORT_FORMATS } = await this.importers();
    const text = $<HTMLTextAreaElement>('#import-text').value;
    const msgs = $('#import-messages');
    if (!text.trim()) {
      msgs.innerHTML = $<HTMLInputElement>('#import-url').value.trim()
        ? '<p class="error">Press Fetch to load the grammar from that link first.</p>'
        : '<p class="error">Paste a grammar, fetch one from GitHub or choose a file first.</p>';
      return;
    }
    let fmt = $<HTMLSelectElement>('#import-format').value as ImportFormat | 'ebnf' | 'auto';
    if (fmt === 'auto') fmt = detectFormat('', text);
    const name = $<HTMLInputElement>('#import-name').value.trim() || 'Imported grammar';
    let source = text;
    if (fmt !== 'ebnf') {
      const res = importGrammar(text, fmt);
      const label = IMPORT_FORMATS.find((f) => f.id === fmt)?.label ?? fmt;
      if (!res.grammar) {
        msgs.innerHTML =
          `<p class="error">This doesn't read as ${esc(label)}. Check the format, or fix these:</p><ul>` +
          res.errors.map((er) => `<li>Line ${er.line}, column ${er.column}: ${esc(er.message)}</li>`).join('') +
          '</ul>';
        return;
      }
      const g = res.grammar;
      const notes = res.notes.length ? '\n\nNotes from the conversion:\n' + res.notes.map((n) => '- ' + n).join('\n') : '';
      g.header = (g.header || `Imported from ${label}.`) + notes;
      source = printGrammar(g);
    }
    $<HTMLDialogElement>('#import-dialog').close();
    this.addDoc({ id: newId(), name, source, tests: [], updated: Date.now() });
    toast(fmt === 'ebnf' ? `Imported ${esc(name)}` : `Converted ${esc(name)} to EBNF. Any notes from the conversion are at the top of the text.`);
  }

  // ---------------------------------------------------------------------------
  // Layout

  /** Open Help, optionally at a section (the id of one of its headings). */
  showHelp(section?: string) {
    const d = $<HTMLDialogElement>('#help-dialog');
    if (!d.open) d.showModal();
    const h = section ? document.getElementById(section) : null;
    if (h) h.scrollIntoView({ block: 'start' });
    else d.scrollTop = 0;
  }

  /** On small screens one view shows at a time: the grammar text, the diagrams or the Test panel. */
  readonly smallScreen = window.matchMedia('(max-width: 900px)');

  setMobileView(v: 'text' | 'diagrams' | 'test') {
    if (!this.smallScreen.matches && document.body.dataset.mview) return;
    document.body.dataset.mview = v;
    document.querySelectorAll<HTMLElement>('#mobile-nav [data-mview]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mview === v)));
    // CodeMirror needs a nudge when it becomes visible again
    requestAnimationFrame(() => {
      this.editor.view.requestMeasure();
      this.tester.editor.view.requestMeasure();
    });
  }

  bindMobile() {
    this.setMobileView('diagrams');
    $('#mobile-nav').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mview]');
      if (b) this.setMobileView(b.dataset.mview as 'text' | 'diagrams' | 'test');
    });
    const menu = $<HTMLButtonElement>('#btn-menu');
    const bar = $('.topbar');
    const setMenu = (open: boolean) => {
      bar.classList.toggle('menu-open', open);
      menu.setAttribute('aria-expanded', String(open));
    };
    menu.addEventListener('click', () => setMenu(!bar.classList.contains('menu-open')));
    // choosing something from the menu closes it
    $('#toolbar').addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) setMenu(false);
    });
    this.smallScreen.addEventListener('change', () => setMenu(false));
  }

  bindSplitter() {
    const ws = $('#workspace');
    const tester = $('#tester');
    const body = $('#tester .tester-body');
    const px = (el: HTMLElement, prop: string) => parseFloat(el.style.getPropertyValue(prop)) || 0;

    // editor | diagrams, as a percentage of the width
    makeSplitter({
      handle: $('#splitter'),
      axis: 'x',
      key: 'sdw:split',
      step: 2,
      growKey: 'ArrowRight',
      limits: () => [20, 75],
      fromPointer: (x) => {
        const r = ws.getBoundingClientRect();
        return ((x - r.left) / r.width) * 100;
      },
      get: () => parseFloat(ws.style.getPropertyValue('--left')) || 40,
      set: (v) => (v === undefined ? ws.style.removeProperty('--left') : ws.style.setProperty('--left', v.toFixed(1) + '%')),
    });

    // the Test panel's height, in pixels; dragging up makes it taller
    makeSplitter({
      handle: $('#tester-splitter'),
      axis: 'y',
      key: 'sdw:tester-height',
      step: 24,
      growKey: 'ArrowUp',
      // leave the editor and diagrams at least 280px
      limits: () => [120, window.innerHeight - ws.getBoundingClientRect().top - 280],
      fromPointer: (y) => tester.getBoundingClientRect().bottom - y,
      get: () => tester.getBoundingClientRect().height,
      set: (v) => (v === undefined ? tester.style.removeProperty('height') : (tester.style.height = v + 'px')),
    });

    // columns inside the Test panel, in pixels: saved tests | input | result
    const MIN_COL = 140;
    const inputWidth = () => (body.querySelector('.input-col') as HTMLElement).getBoundingClientRect().width;
    makeSplitter({
      handle: $('#cases-splitter'),
      axis: 'x',
      key: 'sdw:cases-width',
      step: 20,
      growKey: 'ArrowRight',
      limits: () => [215, body.clientWidth - inputWidth() - MIN_COL - 12],
      fromPointer: (x) => x - body.getBoundingClientRect().left,
      get: () => (body.querySelector('.cases') as HTMLElement).getBoundingClientRect().width,
      set: (v) => (v === undefined ? body.style.removeProperty('--cases-w') : body.style.setProperty('--cases-w', v + 'px')),
    });
    makeSplitter({
      handle: $('#input-splitter'),
      axis: 'x',
      key: 'sdw:input-width',
      step: 20,
      growKey: 'ArrowRight',
      limits: () => [MIN_COL, body.clientWidth - (px(body, '--cases-w') || (body.querySelector('.cases') as HTMLElement).getBoundingClientRect().width) - MIN_COL - 12],
      fromPointer: (x) => x - (body.querySelector('.input-col') as HTMLElement).getBoundingClientRect().left,
      get: inputWidth,
      set: (v) => (v === undefined ? body.style.removeProperty('--input-w') : body.style.setProperty('--input-w', v + 'px')),
    });
  }
}

initScheme();
new App();
