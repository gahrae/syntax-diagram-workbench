// Grammar exporters: turn a grammar (and its language notes) into a grammar
// for a parser generator, as a starting point for a real parser.

import { Annotations } from '../grammar/annotations';
import { Grammar } from '../grammar/model';
import { exportAntlr } from './export-antlr';
import { ExportResult } from './export-common';
import { exportPeggy } from './export-peggy';
import { exportTreeSitter } from './export-treesitter';

export type { ExportResult };
export { exportAntlr, exportPeggy, exportTreeSitter };

export interface Exporter {
  id: 'peggy' | 'antlr' | 'tree-sitter';
  label: string;
  run: (g: Grammar, title: string, notes?: Annotations) => ExportResult;
  blurb: string;
}

export const EXPORTERS: Exporter[] = [
  {
    id: 'peggy',
    label: 'Peggy',
    run: exportPeggy,
    blurb: 'A PEG grammar for Peggy, which generates a JavaScript parser. The parser builds the same syntax tree as the Test panel, using the precedence table and syntax-tree notes.',
  },
  {
    id: 'antlr',
    label: 'ANTLR 4',
    run: exportAntlr,
    blurb: 'A .g4 grammar for ANTLR, which generates parsers for Java, C#, Python, JavaScript, Go and more. Operator precedence becomes ordered alternatives, and field names become labels.',
  },
  {
    id: 'tree-sitter',
    label: 'tree-sitter',
    run: exportTreeSitter,
    blurb: 'A grammar.js for tree-sitter, the incremental parser used by many editors for highlighting and code navigation. Field and node names come from the syntax-tree notes.',
  },
];
