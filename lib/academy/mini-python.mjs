// A deliberately small, bounded Python-like function-body interpreter.
// This is NOT a Python sandbox: there is no Python/JS evaluator, process,
// filesystem, network, object property access or dynamic function dispatch.
const MAX_BODY_BYTES = 1600;
const MAX_LINES = 32;
const MAX_DEPTH = 3;
const MAX_EXPR_TOKENS = 80;
const MAX_STEPS = 1500;
const MAX_INTEGER = 1_000_000_000;
const MAX_LIST = 16;
const NAME = /^[a-z][a-z0-9_]{0,20}$/;
const RESERVED = new Set(['if', 'else', 'for', 'in', 'return', 'and', 'or', 'not', 'len', 'import', 'from', 'def', 'while', 'break', 'continue', 'class', 'try', 'raise', 'pass', 'global', 'nonlocal', 'del', 'lambda', 'yield', 'assert', 'with', 'as', 'except', 'finally', 'elif', 'is']);
export class ProgramError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new ProgramError(code); };
const syntax = () => fail('unsupported_syntax');
const nameValid = name => NAME.test(name) && !RESERVED.has(name);
const int = value => {
  if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_INTEGER) fail('integer_limit_or_type');
  return value === 0 ? 0 : value;
};
const bool = value => typeof value === 'boolean' ? value : fail('boolean_required');

function tokenize(source) {
  const pattern = / *(?:(\d+)|([a-zA-Z][a-zA-Z0-9_]{0,20})|(\/\/|==|!=|<=|>=|[()+*%<>-]))/y;
  const tokens = [];
  let pos = 0;
  source = source.trim();
  while (pos < source.length) {
    pattern.lastIndex = pos;
    const match = pattern.exec(source);
    if (!match || tokens.length >= MAX_EXPR_TOKENS) syntax();
    tokens.push(match[1] ?? match[2] ?? match[3]);
    pos = pattern.lastIndex;
  }
  return tokens;
}

function parseExpression(source) {
  const tokens = tokenize(source);
  let i = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];
  const accept = value => peek() === value && (++i, true);
  const require = value => { if (!accept(value)) syntax(); };
  const chain = (inner, ops) => {
    let node = inner();
    while (ops.includes(peek())) node = { kind: 'binary', op: take(), left: node, right: inner() };
    return node;
  };
  function primary() {
    const token = take();
    if (token === '(') { const result = or(); require(')'); return result; }
    if (token === 'True' || token === 'False') return { kind: 'literal', value: token === 'True' };
    if (token && /^\d+$/.test(token)) {
      if (!/^(0|[1-9]\d*)$/.test(token) || token.length > 10 || Number(token) > MAX_INTEGER) syntax();
      return { kind: 'literal', value: Number(token) };
    }
    if (token === 'len') { require('('); const arg = or(); require(')'); return { kind: 'len', arg }; }
    if (token && nameValid(token)) return { kind: 'name', name: token };
    syntax();
  }
  function unary() {
    if (['+', '-'].includes(peek())) return { kind: 'unary', op: take(), arg: unary() };
    return primary();
  }
  const mul = () => chain(unary, ['*', '//', '%']);
  const add = () => chain(mul, ['+', '-']);
  function compare() {
    const left = add();
    const op = peek();
    if (!['==', '!=', '<', '>', '<=', '>='].includes(op)) return left;
    take();
    // Reject chained comparisons rather than assigning different semantics.
    return { kind: 'binary', op, left, right: add() };
  }
  function not() { return accept('not') ? { kind: 'unary', op: 'not', arg: not() } : compare(); }
  const and = () => chain(not, ['and']);
  const or = () => chain(and, ['or']);
  const ast = or();
  if (i !== tokens.length) syntax();
  return ast;
}

function parseBody(body) {
  if (typeof body !== 'string' || Buffer.byteLength(body) > MAX_BODY_BYTES) fail('source_limit');
  // Normalize CRLF only. Reject tabs, control characters, Unicode identifiers,
  // comments, semicolons and anything outside the grammar.
  body = body.replace(/\r\n/g, '\n');
  if (/[^\x20-\x7e\n]/.test(body)) syntax();
  const lines = body.split('\n').filter(line => line.trim()).map(line => {
    const spaces = line.match(/^ */)[0].length;
    if (spaces % 4) syntax();
    return { depth: spaces / 4, text: line.trim() };
  });
  if (!lines.length || lines.length > MAX_LINES) fail('source_limit');
  let i = 0;
  function block(depth) {
    if (depth > MAX_DEPTH) fail('nesting_limit');
    const result = [];
    while (i < lines.length && lines[i].depth >= depth) {
      if (lines[i].depth !== depth) syntax();
      const { text } = lines[i++];
      let match;
      if ((match = /^if (.+):$/.exec(text))) {
        const condition = parseExpression(match[1]);
        const yes = block(depth + 1);
        let no = [];
        if (lines[i]?.depth === depth && lines[i].text === 'else:') { i++; no = block(depth + 1); }
        result.push({ kind: 'if', condition, yes, no });
      } else if ((match = /^for ([a-z][a-z0-9_]{0,20}) in (.+):$/.exec(text))) {
        if (!nameValid(match[1])) syntax();
        result.push({ kind: 'for', name: match[1], iterable: parseExpression(match[2]), body: block(depth + 1) });
      } else if ((match = /^return (.+)$/.exec(text))) {
        result.push({ kind: 'return', value: parseExpression(match[1]) });
      } else if ((match = /^([a-z][a-z0-9_]{0,20}) *= *(.+)$/.exec(text))) {
        if (!nameValid(match[1])) syntax();
        result.push({ kind: 'assign', name: match[1], value: parseExpression(match[2]) });
      } else syntax();
    }
    if (!result.length) syntax();
    return result;
  }
  const ast = block(0);
  if (i !== lines.length) syntax();
  return ast;
}

function evaluate(ast, inputs) {
  const vars = new Map();
  for (const [name, value] of Object.entries(inputs)) {
    if (!nameValid(name)) fail('invalid_input');
    if (Array.isArray(value)) {
      if (value.length > MAX_LIST) fail('invalid_input');
      vars.set(name, value.map(int)); // no references to caller-owned mutable data
    } else vars.set(name, int(value));
  }
  let steps = 0;
  function tick() { if (++steps > MAX_STEPS) fail('step_limit'); }
  function expr(node) {
    tick();
    if (node.kind === 'literal') return node.value;
    if (node.kind === 'name') {
      if (!vars.has(node.name)) fail('undefined_variable');
      return vars.get(node.name);
    }
    if (node.kind === 'len') {
      const arg = expr(node.arg);
      if (!Array.isArray(arg)) fail('list_required');
      return arg.length;
    }
    if (node.kind === 'unary') {
      const value = expr(node.arg);
      if (node.op === 'not') return !bool(value);
      return int(node.op === '-' ? -int(value) : int(value));
    }
    const a = expr(node.left);
    if (node.op === 'and') return bool(a) && bool(expr(node.right));
    if (node.op === 'or') return bool(a) || bool(expr(node.right));
    const b = expr(node.right);
    if (node.op === '==' || node.op === '!=') {
      if (typeof a !== typeof b || !['number', 'boolean'].includes(typeof a)) fail('scalar_type_mismatch');
      return node.op === '==' ? a === b : a !== b;
    }
    const left = int(a), right = int(b);
    switch (node.op) {
      case '+': return int(left + right);
      case '-': return int(left - right);
      case '*': return int(left * right);
      case '//': if (right === 0) fail('division_by_zero'); return int(Math.floor(left / right));
      case '%': if (right === 0) fail('division_by_zero'); return int(left - Math.floor(left / right) * right);
      case '<': return left < right;
      case '>': return left > right;
      case '<=': return left <= right;
      case '>=': return left >= right;
      default: fail('unsupported_operator');
    }
  }
  function block(statements) {
    for (const statement of statements) {
      tick();
      if (statement.kind === 'assign') vars.set(statement.name, expr(statement.value));
      else if (statement.kind === 'return') return { value: int(expr(statement.value)) };
      else if (statement.kind === 'if') {
        const result = block(bool(expr(statement.condition)) ? statement.yes : statement.no);
        if (result) return result;
      } else if (statement.kind === 'for') {
        const items = expr(statement.iterable);
        if (!Array.isArray(items)) fail('list_required');
        for (const item of items) {
          tick(); vars.set(statement.name, item);
          const result = block(statement.body);
          if (result) return result;
        }
      }
    }
    return null;
  }
  const result = block(ast);
  if (!result) fail('missing_return');
  return result.value;
}

// The only entry point compiles the whitelisted syntax into private AST data.
// Each invocation gets a clean local environment and a fresh operation budget.
export function compileProgram(body) {
  const ast = parseBody(body);
  return inputs => evaluate(ast, inputs);
}
