import type { Example } from './index';
import source from './javascript.ebnf?raw';
import { javascriptNotes } from './javascript-notes';

// JavaScript (ECMAScript 2023) as syntax diagrams. The grammar is in javascript.ebnf.

export const javascriptExample: Example = {
  id: 'javascript',
  name: 'JavaScript',
  description: 'JavaScript (ECMAScript 2023, scripts and modules) as syntax diagrams.',
  source,
  notes: javascriptNotes,
  tests: [
    {
      name: 'var with function',
      expect: 'pass',
      input: `var add = function (a, b) {
    return a + b;
};
var sum = add(3, 4);`,
    },
    {
      name: 'object literal and refinements',
      expect: 'pass',
      input: `var guide = {
    "page-count": 312,
    title: "Field Guide to Moths",
    shelf: 'B4'
};
guide.title = "Field Guide to Moths, 2nd edition";
guide["page-count"] = 340;`,
    },
    {
      name: 'loops and conditionals',
      expect: 'pass',
      input: `// count the odd numbers
var i, count = 0;
for (i = 0; i < 10; i += 1) {
    if (i % 2 === 1) {
        count += 1;
    } else {
        log("even");
    }
}
while (count > 0) {
    count -= 1;
}`,
    },
    {
      name: 'try, switch and labels',
      expect: 'pass',
      input: `try {
    risky();
} catch (e) {
    outer: switch (e.name) {
    case "TypeError":
        handle(e);
        break;
    default:
        throw e;
    }
}`,
    },
    {
      name: 'regexp literal',
      expect: 'pass',
      input: `var postcode = /^[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2}$/i;`,
    },
    {
      name: '==, ++, continue and the comma operator',
      expect: 'pass',
      input: `var i, j;
for (i = 0, j = 10; i < j; i++, j--) {
    if (i == 3 || j != 7) {
        continue;
    }
    ++count;
}`,
    },
    {
      name: 'bitwise operators and with',
      expect: 'pass',
      input: `var flags = (a & 15) | (b << 2) ^ ~c >>> 1;
flags |= 4;
with (Math) {
    area = PI * r * r;
}`,
    },
    {
      name: 'statements without braces',
      expect: 'pass',
      input: `if (ready) start();
else if (later) wait();
else stop();
for (var i = 0; i < 3; i++) total += i;
while (busy) tick();`,
    },
    {
      name: 'let, const, destructuring and spread',
      expect: 'pass',
      input: `const { title, tags: [first, ...rest] = [], size = 0 } = item;
let [a, , b = 2] = list;
[a, b] = [b, a];
const merged = { ...defaults, ...options, count: rest.length };
call(...args, last);`,
    },
    {
      name: 'arrow functions and template literals',
      expect: 'pass',
      input: `const double = x => x * 2;
const add = (a, b = 1) => { return a + b; };
const make = () => ({ ready: true });
const message = \`Total: \${items.map(i => i.price).reduce((a, b) => a + b, 0)} (\${\`nested \${n}\`})\`;
const html = tag\`<p>\${name}</p>\`;`,
    },
    {
      name: 'classes',
      expect: 'pass',
      input: `class Counter extends Base {
    #count = 0;
    static instances = 0;
    static { Counter.instances = 0; }
    constructor(start) {
        super(start);
        this.#count = start ?? 0;
    }
    get value() { return this.#count; }
    set value(v) { this.#count = v; }
    *[Symbol.iterator]() { yield this.#count; }
    #reset() { this.#count = 0; }
}`,
    },
    {
      name: 'async, await and generators',
      expect: 'pass',
      input: `async function load(url) {
    try {
        const response = await fetch(url);
        return await response.json();
    } catch {
        return null;
    } finally {
        done();
    }
}
function* ids() { let i = 0; while (true) yield i++; }
for await (const chunk of stream) process(chunk);`,
    },
    {
      name: 'modules',
      expect: 'pass',
      input: `import fs, { readFile as read } from "node:fs";
import * as path from 'node:path';
import config from "./config.json" with { type: "json" };
export const version = "1.0";
export default function main() {}
export { read, path as paths };
export * from "./helpers.js";`,
    },
    {
      name: 'no semicolons',
      expect: 'pass',
      input: `const a = 1
let b = a + 2
console.log(a, b)
if (a) { go() }
return`,
    },
    {
      name: 'numbers, operators and optional chaining',
      expect: 'pass',
      input: `const n = [0xFF, 0b1010, 0o777, 1_000_000, 10n, .5, 5., 1e-7];
x **= 2;
y ??= user?.profile?.["name"] ?? "anonymous";
ok = key in obj && obj instanceof Map && void 0 === undefined;
delete cache[key], typeof f === "function" && f?.();`,
    },
    { name: 'reserved word as a name', expect: 'fail', input: 'var class = 1;' },
    { name: 'unterminated string', expect: 'fail', input: 'var s = "hello;' },
    { name: 'two statements on one line', expect: 'fail', input: 'let x = 1 let y = 2' },
    { name: 'object literal as a statement', expect: 'fail', input: '{ a: 1, b: 2 };' },
    { name: 'function statement without a name', expect: 'fail', input: 'function () {}' },
    { name: 'unclosed template', expect: 'fail', input: 'const s = `total: ${n`;' },
  ],
};
