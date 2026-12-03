import type { Example } from './index';

const source = `/*
 * The arithmetic example from the Wikipedia article "Syntax diagram".
 * It has no @skip rule, so spaces are not allowed anywhere.
 */

@start expression

expression ::= term | term "+" expression

term ::= factor | factor "*" term

factor ::= constant | variable | "(" expression ")"

variable ::= "x" | "y" | "z"

constant ::= digit+

digit ::= "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"
`;

export const wikipediaExample: Example = {
  id: 'wikipedia',
  name: 'Arithmetic (Wikipedia)',
  description: 'The expression grammar used as the example in the Wikipedia article on syntax diagrams.',
  source,
  tests: [
    { name: 'simple sum', expect: 'pass', input: '1+x' },
    { name: 'nested', expect: 'pass', input: '(x+42)*y+(z*7)' },
    { name: 'spaces are not allowed', expect: 'fail', input: 'x + y' },
    { name: 'unknown variable', expect: 'fail', input: 'a*2' },
  ],
};
