import { parse } from './calculator.mjs';

const functions = { sqrt: Math.sqrt, abs: Math.abs, round: Math.round };

// Walk the syntax tree and work out its value. vars holds the variables.
function evaluate(node, vars) {
  // A number is just its text, such as "10" or "3.14".
  if (typeof node === 'string') return Number(node);

  switch (node.type) {
    case 'program': {
      // Several statements: run them in order, keep the last value.
      let value;
      for (const statement of node.items) value = evaluate(statement, vars);
      return value;
    }
    case 'Assign':
      vars[node.name] = evaluate(node.value, vars);
      return vars[node.name];
    case 'Variable':
      if (!Object.hasOwn(vars, node.name)) throw new Error(`Unknown variable: ${node.name}`);
      return vars[node.name];
    case 'Call':
      if (!Object.hasOwn(functions, node.function)) throw new Error(`Unknown function: ${node.function}`);
      return functions[node.function](evaluate(node.argument, vars));
    case 'Unary':
      return -evaluate(node.operand, vars);
    case 'Binary': {
      const left = evaluate(node.left, vars);
      const right = evaluate(node.right, vars);
      switch (node.operator) {
        case '+': return left + right;
        case '-': return left - right;
        case '*': return left * right;
        case '/':
          if (right === 0) throw new Error('Division by zero');
          return left / right;
        case '^': return left ** right;
      }
    }
  }
  throw new Error(`Unknown node: ${JSON.stringify(node)}`);
}

// Arguments such as price=2.5 set variables. The rest is the input.
const vars = {};
const words = [];
for (const arg of process.argv.slice(2)) {
  const m = /^([a-zA-Z_][a-zA-Z_0-9]*)=(-?[0-9.]+)$/.exec(arg);
  if (m) vars[m[1]] = Number(m[2]);
  else words.push(arg);
}

try {
  console.log(evaluate(parse(words.join(' ')), vars));
} catch (e) {
  // Peggy's syntax errors say where the input went wrong.
  const where = e.location ? ` (column ${e.location.start.column})` : '';
  console.error(`Error${where}: ${e.message}`);
  process.exit(1);
}
