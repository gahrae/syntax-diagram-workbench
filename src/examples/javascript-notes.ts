// Language notes for the JavaScript example: operator precedence and the
// names of some syntax-tree nodes (loosely following ESTree). They live here,
// not in the grammar text, so javascript.ebnf stays plain EBNF.

import type { Annotations, AltNote } from '../grammar/annotations';
import { parseExpr, printExpr } from '../grammar/ebnf';

/** Alternative text written as EBNF, normalised to the key form. */
function alt(text: string): string {
  const r = parseExpr(text);
  if (!r.expr) throw new Error(`Bad alternative in JavaScript notes: ${text}`);
  return printExpr(r.expr);
}

function notes(list: [string, AltNote][]): { alts: Record<string, AltNote> } {
  return { alts: Object.fromEntries(list.map(([t, n]) => [alt(t), n])) };
}

export const javascriptNotes: Annotations = {
  precedence: [
    {
      rule: 'expression',
      levels: [
        { fixity: 'postfix', assoc: 'left', operators: ['++', '--'] },
        { fixity: 'prefix', assoc: 'right', operators: ['!', '~', '+', '-', '++', '--', 'typeof', 'void', 'delete', 'await'] },
        { fixity: 'infix', assoc: 'right', operators: ['**'] },
        { fixity: 'infix', assoc: 'left', operators: ['*', '/', '%'] },
        { fixity: 'infix', assoc: 'left', operators: ['+', '-'] },
        { fixity: 'infix', assoc: 'left', operators: ['<<', '>>', '>>>'] },
        { fixity: 'infix', assoc: 'left', operators: ['<', '<=', '>', '>=', 'in', 'instanceof'] },
        { fixity: 'infix', assoc: 'left', operators: ['==', '!=', '===', '!=='] },
        { fixity: 'infix', assoc: 'left', operators: ['&'] },
        { fixity: 'infix', assoc: 'left', operators: ['^'] },
        { fixity: 'infix', assoc: 'left', operators: ['|'] },
        { fixity: 'infix', assoc: 'left', operators: ['&&'] },
        { fixity: 'infix', assoc: 'left', operators: ['||', '??'] },
        { fixity: 'ternary', assoc: 'right', operators: ['?', ':'] },
        { fixity: 'infix', assoc: 'right', operators: ['=', '*=', '/=', '%=', '+=', '-=', '<<=', '>>=', '>>>=', '&=', '^=', '|=', '**=', '&&=', '||=', '??='] },
      ],
    },
  ],
  tree: {
    program: notes([['hashbang? module-item*', { node: 'Program', fields: { 1: 'body' } }]]),
    'variable-statement': notes([['variable-declaration statement-end', { node: 'VariableStatement', fields: { 0: 'declarations' } }]]),
    'variable-binding': notes([['binding-target ("=" expression)?', { node: 'VariableDeclarator', fields: { 0: 'id', 1: 'init' } }]]),
    'const-binding': notes([['binding-target "=" expression', { node: 'VariableDeclarator', fields: { 0: 'id', 2: 'init' } }]]),
    'for-statement': notes([
      ['"for" "(" for-init? ";" comma-expression? ";" comma-expression? ")" statement', { node: 'ForStatement', fields: { 2: 'init', 4: 'test', 6: 'update', 8: 'body' } }],
      ['"for" "await"? "(" for-binding ("in" comma-expression | "of" expression) ")" statement', { node: 'ForInOfStatement', fields: { 3: 'left', 4: 'right', 6: 'body' } }],
    ]),
    'class-declaration': notes([['"class" name class-tail', { node: 'ClassDeclaration', fields: { 1: 'id', 2: 'body' } }]]),
    'object-literal': notes([['"{" (property ("," property)* ","?)? "}"', { node: 'ObjectExpression', fields: { 1: 'properties' } }]]),
    property: notes([['property-name ":" expression', { node: 'Property', fields: { 0: 'key', 2: 'value' } }]]),
    block: notes([['"{" statement* "}"', { node: 'BlockStatement', fields: { 1: 'body' } }]]),
    'expression-statement': notes([
      ['!("{" | "function" | "class" | "let" "[" | "async" "function") comma-expression statement-end', { node: 'ExpressionStatement', fields: { 1: 'expression' } }],
    ]),
    'if-statement': notes([['"if" "(" comma-expression ")" statement ("else" statement)?', { node: 'IfStatement', fields: { 2: 'test', 4: 'consequent', 5: 'alternate' } }]]),
    'while-statement': notes([['"while" "(" comma-expression ")" statement', { node: 'WhileStatement', fields: { 2: 'test', 4: 'body' } }]]),
    'return-statement': notes([['"return" comma-expression? statement-end', { node: 'ReturnStatement', fields: { 1: 'argument' } }]]),
    'function-declaration': notes([
      ['"async"? "function" "*"? name parameters function-body', { node: 'FunctionDeclaration', fields: { 0: 'async', 2: 'generator', 3: 'id', 4: 'params', 5: 'body' } }],
    ]),
    'function-expression': notes([
      ['"async"? "function" "*"? name? parameters function-body', { node: 'FunctionExpression', fields: { 0: 'async', 2: 'generator', 3: 'id', 4: 'params', 5: 'body' } }],
    ]),
    parameter: notes([['"..."? binding-target ("=" expression)?', { node: 'Parameter', fields: { 0: 'rest', 1: 'target', 2: 'default' } }]]),
    'arrow-function': notes([['"async"? (name | parameters) "=>" (function-body !continues-on-same-line | !"{" expression !expression-continues)', { node: 'ArrowFunction', fields: { 0: 'async', 1: 'params', 3: 'body' } }]]),
    expression: notes([
      ['expression refinement', { node: 'MemberExpression', fields: { 0: 'object', 1: 'property' } }],
      ['expression arguments', { node: 'CallExpression', fields: { 0: 'callee', 1: 'arguments' } }],
      ['expression ("++" | "--")', { node: 'UpdateExpression', fields: { 0: 'argument', 1: 'operator' } }],
      ['prefix-operator expression', { node: 'UnaryExpression', fields: { 0: 'operator', 1: 'argument' } }],
      ['expression infix-operator expression', { node: 'BinaryExpression', fields: { 0: 'left', 1: 'operator', 2: 'right' } }],
      ['expression "?" expression ":" expression', { node: 'ConditionalExpression', fields: { 0: 'test', 2: 'consequent', 4: 'alternate' } }],
      ['expression assignment-operator expression', { node: 'AssignmentExpression', fields: { 0: 'left', 1: 'operator', 2: 'right' } }],
    ]),
  },
};
