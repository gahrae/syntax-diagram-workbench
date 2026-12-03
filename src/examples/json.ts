import type { Example } from './index';

const source = `/*
 * JSON, as drawn with syntax diagrams on json.org and specified in RFC 8259.
 */

@start json
@skip ws
@lexical string number

json ::= value

value ::= object | array | string | number | "true" | "false" | "null"

object ::= "{" (member ("," member)*)? "}"

member ::= string ":" value

array ::= "[" (value ("," value)*)? "]"

string ::= '"' (character | escape)* '"'

/* Any character except a quote, a backslash or a control character (#x0 to #x1F, such as tab and line feed). */
character ::= [^"\\\\#x0-#x1F]

/* A backslash, then one of " \\ / b f n r t, or u and four hex digits such as \\u00e9. */
escape ::= "\\" (["\\\\/bfnrt] | "u" hex hex hex hex)

hex ::= [0-9A-Fa-f]

number ::= "-"? ("0" | [1-9] [0-9]*) ("." [0-9]+)? ([eE] [+-]? [0-9]+)?

/* Spaces, tabs (\\t), line feeds (\\n) and carriage returns (\\r). */
ws ::= [ \\t\\n\\r]*
`;

export const jsonExample: Example = {
  id: 'json',
  name: 'JSON',
  description: 'JSON, as drawn with syntax diagrams on json.org.',
  source,
  tests: [
    { name: 'object', expect: 'pass', input: '{\n  "name": "Ada",\n  "born": 1815,\n  "languages": ["English", "French"],\n  "machine": null\n}' },
    { name: 'numbers', expect: 'pass', input: '[0, -1, 3.14, 6.02e23, 1E-9]' },
    { name: 'escapes', expect: 'pass', input: '"tab\\there \\u00e9 \\"quoted\\""' },
    { name: 'trailing comma', expect: 'fail', input: '[1, 2, 3,]' },
    { name: 'leading zero', expect: 'fail', input: '[01]' },
    { name: 'single quotes', expect: 'fail', input: "{'a': 1}" },
  ],
};
