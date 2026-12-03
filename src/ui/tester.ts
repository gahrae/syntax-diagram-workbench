import { createValidator, Ambiguity, TreeNode, ValidationResult, Validator } from '../engine/runtime.js';
import type { TestCase } from '../examples';
import { Grammar, startRule } from '../grammar/model';
import type { Annotations } from '../grammar/annotations';
import { AstValue, buildAst } from '../grammar/ast';
import { createEditor, TextEditor } from './editors';
import { esc, $ } from './dom';

export interface TesterHost {
  grammar(): Grammar | undefined;
  tests(): TestCase[];
  setTests(tests: TestCase[]): void;
  input(): string;
  setInput(text: string): void;
  showRule(name: string): void;
  /** Highlight what the input used in the diagrams (or where it failed); null clears. */
  setTrace(t: TraceInfo | null): void;
  /** The grammar's language notes, used to shape the syntax tree. */
  notes(): Annotations | undefined;
  /** Emphasise the parts one parse-tree node used; null clears. */
  focusTrace(f: { rule: string; paths: string[] } | null): void;
}

export interface TraceInfo {
  used: Map<string, Set<string>>;
  failed: { rule: string; path: string }[];
}

const LIVE_AMBIGUITY_STEPS = 1_000_000;

const MAX_TREE_NODES = 4000;

export class Tester {
  editor: TextEditor;
  private validatorFor?: Grammar;
  private validator?: Validator;
  private validatorError?: string;
  private timer?: number;
  private allTimer?: number;
  private caseResults = new Map<number, 'pass' | 'fail' | 'error'>();
  private caseAmbiguity = new Map<number, Ambiguity>();
  private start?: string;
  private traceOn = localStorage.getItem('sdw:trace') === '1';
  private treeNodes: TreeNode[] = [];
  private treeMode: 'parse' | 'syntax' = localStorage.getItem('sdw:tree') === 'syntax' ? 'syntax' : 'parse';


  constructor(private host: TesterHost) {
    this.editor = createEditor($('#input-editor'), {
      text: host.input(),
      label: 'Test input',
      onChange: (text) => {
        host.setInput(text);
        this.scheduleRun();
      },
    });

    $('#start-rule').addEventListener('change', (e) => {
      this.start = (e.target as HTMLSelectElement).value;
      this.run();
    });
    const chk = $<HTMLInputElement>('#chk-trace');
    chk.checked = this.traceOn;
    chk.addEventListener('change', () => {
      this.traceOn = chk.checked;
      localStorage.setItem('sdw:trace', this.traceOn ? '1' : '');
      this.run();
    });
    $('#btn-run-all').addEventListener('click', () => {
      this.runAll();
      // make it obvious the tests ran, even when nothing changed
      const st = $('#test-status');
      if (!this.host.tests().length) {
        st.textContent = 'No saved tests to run yet';
        st.className = 'status';
      }
      st.classList.remove('flash');
      void st.offsetWidth;
      st.classList.add('flash');
    });
    $('#tree-tabs').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tree]');
      if (!b) return;
      this.treeMode = b.dataset.tree as 'parse' | 'syntax';
      localStorage.setItem('sdw:tree', this.treeMode);
      this.run();
    });
    $('#save-case').addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveCase();
    });
    $('#btn-toggle-tester').addEventListener('click', (e) => {
      const tester = $('#tester');
      const collapsed = tester.classList.toggle('collapsed');
      const b = e.currentTarget as HTMLButtonElement;
      b.textContent = collapsed ? 'Show' : 'Hide';
      b.setAttribute('aria-expanded', String(!collapsed));
    });

    const list = $('#case-list');
    list.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      const li = (e.target as HTMLElement).closest('li');
      if (!btn || !li) return;
      const i = Number(li.dataset.i);
      const tests = this.host.tests().slice();
      if (btn.dataset.act === 'load') this.loadCase(tests[i]);
      if (btn.dataset.act === 'del') {
        tests.splice(i, 1);
        this.caseResults.clear();
        this.host.setTests(tests);
        this.renderCases();
        this.scheduleRunAll();
      }
    });
    list.addEventListener('change', (e) => {
      const el = e.target as HTMLInputElement | HTMLSelectElement;
      const li = el.closest('li');
      if (!li) return;
      const i = Number(li.dataset.i);
      const tests = this.host.tests().slice();
      if (el.classList.contains('case-name')) tests[i] = { ...tests[i], name: el.value };
      if (el.classList.contains('case-expect')) tests[i] = { ...tests[i], expect: el.value as 'pass' | 'fail' };
      this.host.setTests(tests);
      this.runAll();
    });

    const tree = $('#tree');
    tree.addEventListener('mouseover', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-s]');
      if (el) this.editor.highlight(Number(el.dataset.s), Number(el.dataset.e));
      const n = el?.dataset.n !== undefined ? this.treeNodes[Number(el.dataset.n)] : undefined;
      if (this.traceOn) this.host.focusTrace(n?.rule && n.used ? { rule: n.rule, paths: n.used } : null);
    });
    tree.addEventListener('mouseleave', () => {
      this.editor.clearHighlight();
      if (this.traceOn) this.host.focusTrace(null);
    });
    const ruleLinks = (e: Event) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-rule]');
      if (el) {
        e.preventDefault();
        this.host.showRule(el.dataset.rule!);
      }
    };
    tree.addEventListener('click', ruleLinks);
    $('#result').addEventListener('click', ruleLinks);
    $('#result').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-amb-s]');
      if (b) this.editor.highlight(Number(b.dataset.ambS), Number(b.dataset.ambE), 'cm-span-ambiguous');
    });
  }

  /** Call when a rule is renamed, so a chosen start rule follows it. */
  renameStart(from: string, to: string) {
    if (this.start === from) this.start = to;
  }

  /** Call when a different grammar document is opened. */
  reset() {
    this.start = undefined;
    this.caseResults.clear();
    this.editor.setText(this.host.input());
  }

  /** Call whenever the grammar changes. */
  grammarChanged() {
    const g = this.host.grammar();
    const sel = $<HTMLSelectElement>('#start-rule');
    if (g) {
      const names = g.rules.map((r) => r.name);
      if (this.start && !names.includes(this.start)) this.start = undefined;
      const def = startRule(g);
      sel.innerHTML = names.map((n) => `<option value="${esc(n)}">${esc(n)}${n === def ? ' (start)' : ''}</option>`).join('');
      sel.value = this.start ?? def ?? '';
    }
    this.scheduleRun();
    this.scheduleRunAll();
  }

  private getValidator(): Validator | undefined {
    const g = this.host.grammar();
    if (g !== this.validatorFor) {
      this.validatorFor = g;
      this.validator = undefined;
      this.validatorError = undefined;
      if (g) {
        try {
          this.validator = createValidator(g);
        } catch (e) {
          this.validatorError = (e as Error).message;
        }
      }
    }
    return this.validator;
  }

  scheduleRun() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.run(), 150);
  }

  private scheduleRunAll() {
    clearTimeout(this.allTimer);
    this.allTimer = window.setTimeout(() => this.runAll(), 400);
  }

  run() {
    const v = this.getValidator();
    const result = $('#result');
    const tree = $('#tree');
    this.editor.setDiagnostics([]);
    if (!v) {
      result.innerHTML = `<div class="verdict muted">${this.validatorError ? 'Cannot test yet: ' + esc(this.validatorError) : 'Fix the grammar errors to test input.'}</div>`;
      tree.innerHTML = '';
      this.host.setTrace(null);
      return;
    }
    const text = this.editor.getText();

    const start = this.currentStart();
    const t0 = performance.now();
    const r: ValidationResult = v.validate(text, start, { trace: this.traceOn || this.treeMode === 'syntax' });
    $('#tree-tabs').hidden = !r.ok;
    document.querySelectorAll<HTMLElement>('#tree-tabs [data-tree]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tree === this.treeMode)));
    const ms = performance.now() - t0;
    if (r.ok) {
      const amb = v.validate(text, start, { ambiguity: true, ambiguitySteps: LIVE_AMBIGUITY_STEPS }).ambiguity;
      result.innerHTML =
        `<div class="verdict ok">✓ Valid <span class="muted">matches <a href="#" data-rule="${esc(start ?? '')}">${esc(start ?? '')}</a> in ${ms.toFixed(0)} ms</span></div>` +
        (amb ? this.ambiguityHtml(amb) : '');
      tree.innerHTML = !r.tree ? '' : this.treeMode === 'syntax' ? this.syntaxTreeHtml(r.tree, text) : this.treeHtml(r.tree, text);
      if (this.traceOn && r.tree) {
        const used = new Map<string, Set<string>>();
        const visit = (n: TreeNode) => {
          if (n.rule && n.used) {
            if (!used.has(n.rule)) used.set(n.rule, new Set());
            n.used.forEach((p) => used.get(n.rule!)!.add(p));
          }
          n.children?.forEach(visit);
        };
        visit(r.tree);
        this.host.setTrace({ used, failed: [] });
      } else this.host.setTrace(null);
    } else {
      const e = r.error!;
      const lines = text.split('\n');
      const src = lines[e.line - 1] ?? '';
      const expected = e.expected
        .map((x) => (/^[A-Za-z_]/.test(x) && v.ruleNames.includes(x) ? `<a href="#" class="chip rule" data-rule="${esc(x)}">${esc(x)}</a>` : `<code class="chip">${esc(x)}</code>`))
        .join(' ');
      result.innerHTML =
        `<div class="verdict bad">✗ Not valid</div>` +
        `<p class="err-msg">${esc(e.message)}</p>` +
        (e.expected.length ? `<pre class="caret">${esc(src)}\n${' '.repeat(Math.max(0, e.column - 1))}^</pre><div class="expected">Expected: ${expected}</div>` : '') +
        (this.traceOn && e.sites?.length
          ? `<p class="muted">What it expected is outlined in red in the diagrams, in ${[...new Set(e.sites.map((x) => x.rule))]
              .slice(0, 6)
              .map((x) => `<a href="#" data-rule="${esc(x)}">${esc(x)}</a>`)
              .join(', ')}.</p>`
          : '');
      tree.innerHTML = '';
      this.host.setTrace(this.traceOn ? { used: new Map(), failed: e.sites ?? [] } : null);
      const from = Math.min(e.pos, text.length);
      this.editor.setDiagnostics([{ from, to: Math.min(from + 1, text.length), severity: 'error', message: e.message }]);
    }
  }

  private ambiguityHtml(a: Ambiguity): string {
    let t = a.text.replace(/\s+/g, ' ');
    if (t.length > 60) t = t.slice(0, 57) + '...';
    return `<div class="ambiguous" title="The grammar allows more than one parse tree for this text. The tree below shows one of them.">
      ⚠ Ambiguous: <a href="#" data-rule="${esc(a.rule)}">${esc(a.rule)}</a> can match <code>${esc(t)}</code> in more than one way.
      <button class="link" data-amb-s="${a.start}" data-amb-e="${a.end}">Show in input</button></div>`;
  }

  private currentStart(): string | undefined {
    const g = this.host.grammar();
    return this.start ?? (g ? startRule(g) : undefined);
  }

  private treeHtml(root: TreeNode, text: string): string {
    let count = 0;
    this.treeNodes = [];
    const hasSkip = !!this.host.grammar()?.skip;
    const snippet = (s: number, e: number) => {
      let t = text.slice(s, e);
      if (t.length > 48) t = t.slice(0, 45) + '...';
      return esc(t.replace(/\n/g, '⏎').replace(/\t/g, '⇥'));
    };
    const node = (n: TreeNode, depth: number): string => {
      if (++count > MAX_TREE_NODES) return count === MAX_TREE_NODES + 1 ? '<li class="muted">(tree truncated)</li>' : '';
      if (n.token !== undefined) return `<li class="tok" data-s="${n.start}" data-e="${n.end}"><code>${snippet(n.start, n.end)}</code></li>`;
      const label = `<a href="#" class="rn" data-rule="${esc(n.rule!)}" title="Show the ${esc(n.rule!)} diagram">${esc(n.rule!)}</a> <code class="snip">${snippet(n.start, n.end)}</code>`;
      const kids = n.children ?? [];
      const ni = this.treeNodes.push(n) - 1;
      if (!kids.length) return `<li class="rule-leaf${n.lexical ? ' lexical' : ''}" data-s="${n.start}" data-e="${n.end}" data-n="${ni}">${label}</li>`;
      const open = depth < 4 && (!n.lexical || !hasSkip) ? ' open' : '';
      return `<li><details${open}><summary data-s="${n.start}" data-e="${n.end}" data-n="${ni}" class="${n.lexical ? 'lexical' : ''}">${label}</summary><ul>${kids.map((k) => node(k, depth + 1)).join('')}</ul></details></li>`;
    };
    return `<h3>Parse tree</h3><ul class="tree-root">${node(root, 0)}</ul>`;
  }

  private syntaxTreeHtml(root: TreeNode, text: string): string {
    const g = this.host.grammar();
    if (!g) return '';
    let ast: AstValue;
    try {
      ast = buildAst(root, g, this.host.notes(), text);
    } catch (e) {
      return `<p class="muted">The syntax tree could not be built: ${esc((e as Error).message)}</p>`;
    }
    let count = 0;
    const val = (v: AstValue, depth: number): string => {
      if (++count > MAX_TREE_NODES) return '<span class="muted">...</span>';
      if (v === null) return '<span class="ast-null">null</span>';
      if (typeof v === 'string') return `<code class="ast-str">${esc(JSON.stringify(v))}</code>`;
      const open = depth < 5 ? ' open' : '';
      if (Array.isArray(v)) {
        if (!v.length) return '<span class="muted">[ ]</span>';
        return `<details${open}><summary class="muted">list of ${v.length}</summary><ul>${v.map((x) => `<li>${val(x, depth + 1)}</li>`).join('')}</ul></details>`;
      }
      const fields = Object.entries(v).filter(([k]) => k !== 'type');
      if (!fields.length) return `<span class="ast-type">${esc(v.type)}</span>`;
      return `<details${open}><summary><span class="ast-type">${esc(v.type)}</span></summary><ul>${fields
        .map(([k, x]) => `<li><span class="ast-field">${esc(k)}:</span> ${val(x, depth + 1)}</li>`)
        .join('')}</ul></details>`;
    };
    const hasNotes = !!this.host.notes();
    return `<h3>Syntax tree</h3>${hasNotes ? '' : '<p class="muted small">Shaped by default rules. Add language notes (Tree and Precedence on a rule card) to name nodes and fields and to group operators.</p>'}<div class="ast">${val(ast, 0)}</div>`;
  }

  private loadCase(t: TestCase) {
    this.editor.setText(t.input, { keepHistory: true });
    this.host.setInput(t.input);
    if (t.start) {
      this.start = t.start;
      $<HTMLSelectElement>('#start-rule').value = t.start;
    }
    this.run();
  }

  private saveCase() {
    const tests = this.host.tests().slice();
    const v = this.getValidator();
    const text = this.editor.getText();
    const start = this.currentStart();
    const g = this.host.grammar();
    const ok = v ? v.validate(text, start).ok : true;
    const nameInput = $<HTMLInputElement>('#case-name');
    const name = nameInput.value.trim();
    const tc: TestCase = { name: name || `Test ${tests.length + 1}`, input: text, expect: ok ? 'pass' : 'fail' };
    if (g && start && start !== startRule(g)) tc.start = start;
    tests.push(tc);
    this.host.setTests(tests);
    this.runAll();
    nameInput.value = '';
    const inputs = document.querySelectorAll<HTMLInputElement>('#case-list .case-name');
    const added = inputs[inputs.length - 1];
    added?.scrollIntoView({ block: 'nearest' });
    // with no name given, select the placeholder name so typing replaces it
    if (!name) added?.select();
  }

  runAll() {
    const v = this.getValidator();
    this.caseResults.clear();
    this.caseAmbiguity.clear();
    const tests = this.host.tests();
    if (v) {
      tests.forEach((t, i) => {
        try {
          const r = v.validate(t.input, t.start, { ambiguity: true, ambiguitySteps: LIVE_AMBIGUITY_STEPS });
          this.caseResults.set(i, r.ok === (t.expect === 'pass') ? 'pass' : 'fail');
          if (r.ambiguity) this.caseAmbiguity.set(i, r.ambiguity);
        } catch {
          this.caseResults.set(i, 'error');
        }
      });
    }
    this.renderCases();
  }

  renderCases() {
    const tests = this.host.tests();
    const list = $('#case-list');
    if (!tests.length) {
      list.innerHTML = '<li class="muted empty-note">No saved tests yet. Type some input, then save it as a test.</li>';
    } else {
      list.innerHTML = tests
        .map((t, i) => {
          const res = this.caseResults.get(i);
          const mark = res === 'pass' ? '✓' : res ? '✗' : '•';
          const title = res === 'pass' ? 'Behaves as expected' : res ? 'Does not behave as expected' : 'Not run';
          return `<li class="case ${res ?? ''}" data-i="${i}">
            <span class="mark" title="${title}">${mark}</span>
            ${this.caseAmbiguity.has(i) ? `<span class="amb-tag" title="Ambiguous: ${esc(this.caseAmbiguity.get(i)!.rule)} can match part of this input in more than one way">⚠</span>` : ''}
            <input class="case-name" value="${esc(t.name)}" aria-label="Test name" />
            <select class="case-expect" aria-label="Expected result">
              <option value="pass"${t.expect === 'pass' ? ' selected' : ''}>should pass</option>
              <option value="fail"${t.expect === 'fail' ? ' selected' : ''}>should fail</option>
            </select>
            <button data-act="load" title="Put this test's input in the editor">Load</button>
            <button data-act="del" title="Delete this test" aria-label="Delete test">✕</button>
          </li>`;
        })
        .join('');
    }
    const total = tests.length;
    const passed = [...this.caseResults.values()].filter((r) => r === 'pass').length;
    const status = $('#test-status');
    if (!total || !this.caseResults.size) status.textContent = '';
    else {
      status.textContent = `${passed} of ${total} saved tests behave as expected.`;
      status.className = 'status ' + (passed === total ? 'ok' : 'bad');
    }
  }
}
