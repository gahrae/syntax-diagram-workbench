import { EditorState, StateEffect, StateField, Extension } from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
} from '@codemirror/view';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, defaultHighlightStyle, indentOnInput, bracketMatching } from '@codemirror/language';
import { setDiagnostics, Diagnostic, lintGutter, lintKeymap } from '@codemirror/lint';
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo, undoDepth, redoDepth, isolateHistory } from '@codemirror/commands';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';

/** CodeMirror's basicSetup without autocompletion and folding, which these editors don't use. */
const basicSetup: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...lintKeymap]),
];
import { tags as t } from '@lezer/highlight';

// ---- EBNF highlighting -----------------------------------------------------

interface EbnfState {
  inComment: boolean;
}

const ebnfLanguage = StreamLanguage.define<EbnfState>({
  name: 'ebnf',
  startState: () => ({ inComment: false }),
  token(stream, state) {
    if (state.inComment) {
      if (stream.skipTo('*/')) {
        stream.match('*/');
        state.inComment = false;
      } else stream.skipToEnd();
      return 'comment';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('/*')) {
      state.inComment = true;
      return 'comment';
    }
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.sol() && stream.peek() === '@') {
      stream.skipToEnd();
      return 'meta';
    }
    if (stream.match('::=')) return 'definitionOperator';
    if (stream.match(/^"[^"\n]*"?/) || stream.match(/^'[^'\n]*'?/)) return 'string';
    if (stream.match(/^#x[0-9A-Fa-f]+/)) return 'string';
    if (stream.peek() === '[') {
      stream.next();
      while (!stream.eol()) {
        const c = stream.next();
        if (c === '\\') stream.next();
        else if (c === ']') break;
      }
      return 'regexp';
    }
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*/)) {
      // a name followed by ::= is a definition
      return stream.match(/^\s*::=/, false) ? 'definition' : 'variableName';
    }
    const c = stream.next();
    if (c && '|?*+-'.includes(c)) return 'operator';
    if (c && '()'.includes(c)) return 'paren';
    return null;
  },
  tokenTable: {
    definition: t.definition(t.variableName),
    definitionOperator: t.definitionOperator,
    meta: t.meta,
    regexp: t.regexp,
  },
});

const ebnfHighlight = HighlightStyle.define([
  { tag: t.comment, color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: t.string, color: 'var(--hl-string)' },
  { tag: t.regexp, color: 'var(--hl-class)' },
  { tag: t.definition(t.variableName), color: 'var(--hl-def)', fontWeight: 'bold' },
  { tag: t.variableName, color: 'var(--hl-ref)' },
  { tag: t.meta, color: 'var(--hl-meta)' },
  { tag: [t.operator, t.definitionOperator], color: 'var(--hl-op)' },
]);

// Editor chrome (gutter, cursor, selection, active line, search panel) in the app's
// colour variables, so it follows the colour scheme chosen in Settings. CodeMirror's
// own base theme is light-only.
const mix = (v: string, pct: number) => `color-mix(in srgb, var(${v}) ${pct}%, transparent)`;
const schemeTheme = EditorView.theme({
  '&': { color: 'var(--ink)', backgroundColor: 'var(--panel)' },
  '.cm-content': { caretColor: 'var(--ink)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--muted)', borderRight: '1px solid var(--line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--accent-soft)', color: 'var(--ink)' },
  '.cm-activeLine': { backgroundColor: mix('--accent-soft', 45) },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: mix('--accent', 28),
  },
  '.cm-selectionMatch': { backgroundColor: mix('--warn', 22) },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: mix('--ok', 30), outline: 'none' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: mix('--bad', 30) },
  '.cm-searchMatch': { backgroundColor: mix('--warn', 30), outline: `1px solid ${mix('--warn', 70)}` },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: mix('--select', 35) },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--ink)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
  '.cm-tooltip': { backgroundColor: 'var(--panel)', color: 'var(--ink)', border: '1px solid var(--line)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--bg)', color: 'var(--muted)', borderColor: 'var(--line)' },
  '.cm-specialChar': { color: 'var(--bad)' },
});

// ---- highlighting a span (tester) -----------------------------------------

const setSpan = StateEffect.define<{ from: number; to: number; cls: string } | null>();

const spanField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setSpan)) {
        if (!e.value || e.value.from >= e.value.to) deco = Decoration.none;
        else deco = Decoration.set([Decoration.mark({ class: e.value.cls }).range(e.value.from, Math.min(e.value.to, tr.state.doc.length))]);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---- factory -------------------------------------------------------------------

export interface TextEditor {
  view: EditorView;
  getText(): string;
  setText(text: string, opts?: { keepHistory?: boolean }): void;
  setDiagnostics(d: Diagnostic[]): void;
  highlight(from: number, to: number, cls?: string): void;
  clearHighlight(): void;
  reveal(pos: number): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
}

export function createEditor(parent: HTMLElement, opts: { text: string; onChange?: (text: string) => void; onHistory?: (canUndo: boolean, canRedo: boolean) => void; ebnf?: boolean; readOnly?: boolean; label: string }): TextEditor {
  let silent = false;
  const reportHistory = (state: EditorState) => opts.onHistory?.(undoDepth(state) > 0, redoDepth(state) > 0);
  const extensions: Extension[] = [
    basicSetup,
    schemeTheme,
    keymap.of([indentWithTab]),
    lintGutter(),
    spanField,
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': opts.label }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !silent) opts.onChange?.(u.state.doc.toString());
      if (u.transactions.length) reportHistory(u.state);
    }),
  ];
  if (opts.ebnf) extensions.push(ebnfLanguage, syntaxHighlighting(ebnfHighlight));
  if (opts.readOnly) extensions.push(EditorState.readOnly.of(true));
  const view = new EditorView({ parent, state: EditorState.create({ doc: opts.text, extensions }) });
  reportHistory(view.state);

  const fresh = (text: string) => EditorState.create({ doc: text, extensions });

  return {
    view,
    getText: () => view.state.doc.toString(),
    setText(text, o) {
      if (text === view.state.doc.toString()) return;
      silent = true;
      if (o?.keepHistory) {
        // minimal change keeps the cursor and scroll position mostly in place
        const old = view.state.doc.toString();
        let a = 0;
        while (a < old.length && a < text.length && old[a] === text[a]) a++;
        let b = 0;
        while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
        view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, annotations: isolateHistory.of('full') });
      } else {
        view.setState(fresh(text));
        reportHistory(view.state);
      }
      silent = false;
    },
    setDiagnostics(d) {
      view.dispatch(setDiagnostics(view.state, d));
    },
    highlight(from, to, cls = 'cm-span-highlight') {
      view.dispatch({ effects: setSpan.of({ from, to, cls }) });
    },
    clearHighlight() {
      view.dispatch({ effects: setSpan.of(null) });
    },
    reveal(pos) {
      const p = Math.min(pos, view.state.doc.length);
      view.dispatch({ selection: { anchor: p }, effects: EditorView.scrollIntoView(p, { y: 'start', yMargin: 40 }) });
      view.focus();
    },
    undo: () => void undo(view),
    redo: () => void redo(view),
    canUndo: () => undoDepth(view.state) > 0,
    canRedo: () => redoDepth(view.state) > 0,
  };
}
