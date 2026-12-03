// Calculator: a Peggy grammar exported from the Syntax Diagram Workbench.
//
// Generate a parser with:  npx peggy calculator.peggy
// parse() returns the same syntax tree as the Test panel.

{{
  // A terminal's position in the input, and a rule's value.
  class Tok { constructor(s, e) { this.s = s; this.e = e; } }
  class Val { constructor(v) { this.v = v; } }
}}

{
  // Ends of "a - b" matches being checked (see the rules that use them).
  const ends_ = [];

  function tok(loc) { return new Tok(loc.start.offset, loc.end.offset); }

  function collect_(x, out) {
    if (x instanceof Tok || x instanceof Val) out.push(x);
    else if (Array.isArray(x)) for (const y of x) collect_(y, out);
    return out;
  }

  // The value of a part of an alternative. n is how many rule references it
  // can hold: 0 gives its text (first token to last), 1 that rule's value or
  // null, more (or Infinity, for a repetition) a list of their values.
  function part(x, n) {
    const found = collect_(x, []);
    if (n === 0) {
      const t = found.filter((f) => f instanceof Tok);
      return t.length ? input.slice(t[0].s, t[t.length - 1].e) || null : null;
    }
    const vals = found.filter((f) => f instanceof Val).map((f) => f.v);
    if (n === 1) return vals.length ? vals[0] : null;
    return vals;
  }

  // The "x (sep x)*" pattern: one item passes through, several make a list.
  function list_(type, first, rest) {
    return rest.length ? { type, items: [first, ...rest] } : first;
  }

  // An operator node: named by a syntax-tree note if there is one, otherwise a default shape.
  function operator_(notes, kind, op, parts) {
    const note = notes[op];
    if (note) {
      const out = { type: note.type };
      for (const k in note.fields) out[note.fields[k]] = parts[k] === undefined ? null : parts[k];
      return out;
    }
    switch (kind) {
      case 'infix': return { type: 'Binary', operator: op, left: parts[0], right: parts[2] };
      case 'prefix': return { type: 'Unary', operator: op, operand: parts[1] };
      case 'postfix': return { type: 'Postfix', operator: op, operand: parts[0] };
      default: return { type: 'Conditional', test: parts[0], consequent: parts[2], alternate: parts[4] };
    }
  }

  // Syntax-tree notes for operators
  const notes_expression_0 = {  };
  const notes_expression_1 = {  };
  const notes_expression_2 = {  };
  const notes_expression_3 = {  };
}

start_
  = v:program _ { return v; }

// What is skipped before each token (the @skip rule).
_
  = whitespace*

program
  = e0:(r0:statement { return new Val(r0); }) e1:((_ @(";" { return tok(location()); })) (r1:statement { return new Val(r1); }))* { return list_("program", part(e0, 1), part(e1, Infinity)); }

// whitespace (lexical: its value is its text)
whitespace
  = ([\t-\n\r ])+

statement
  = (e0:(_ @(r0:$name { return new Val(r0); })) e1:(_ @("=" { return tok(location()); })) e2:(r1:expression { return new Val(r1); }) { return { type: "Assign", "name": part(e0, 1), "value": part(e2, 1) }; })
  / (e0:(r2:expression { return new Val(r2); }) { return part(e0, 1); })

// A letter or underscore, then letters, digits and underscores: x, price, sqrt
// name (lexical: its value is its text)
name
  = ([A-Z_a-z] [0-9A-Z_a-z]*)

expression
  = head:expression_p3 tail:((_ @$("+" / "-")) expression_p3)*
  { return tail.reduce((l, [o, r]) => operator_(notes_expression_3, "infix", o, { 0: l, 1: o, 2: r }), head); }

expression_atom
  = (e0:(_ @(r0:$name { return new Val(r0); })) e1:(_ @("(" { return tok(location()); })) e2:(r1:expression { return new Val(r1); }) e3:(_ @(")" { return tok(location()); })) { return { type: "Call", "function": part(e0, 1), "argument": part(e2, 1) }; })
  / (e0:(_ @("(" { return tok(location()); })) e1:(r2:expression { return new Val(r2); }) e2:(_ @(")" { return tok(location()); })) { return part(e1, 1); })
  / (e0:(_ @(r3:$number { return new Val(r3); })) { return part(e0, 1); })
  / (e0:(_ @(r4:$name { return new Val(r4); })) { return { type: "Variable", "name": part(e0, 1) }; })

// level 1: ^
expression_p1
  = head:expression_atom tail:((_ @$("^")) expression_p1)?
  { return tail ? operator_(notes_expression_0, "infix", tail[0], { 0: head, 1: tail[0], 2: tail[1] }) : head; }

// level 2: -
expression_p2
  = o:(_ @$("-")) a:expression_p2 { return operator_(notes_expression_1, "prefix", o, { 0: o, 1: a }); }
  / expression_p1

// level 3: * /
expression_p3
  = head:expression_p2 tail:((_ @$("*" / "/")) expression_p2)*
  { return tail.reduce((l, [o, r]) => operator_(notes_expression_2, "infix", o, { 0: l, 1: o, 2: r }), head); }

// Digits, with an optional decimal part: 42, 3.14
// number (lexical: its value is its text)
number
  = ([0-9]+ ("." [0-9]+)?)
