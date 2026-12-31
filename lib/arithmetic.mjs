// Bounded calculator grammar, not JavaScript evaluation. Every non-space
// character is consumed; unsupported symbols cannot silently disappear.
export function evaluateArithmetic(expression) {
  if (typeof expression !== 'string' || expression.length > 512 || !expression.trim()) throw new Error('invalid or empty expression');
  const tokens = [];
  let i = 0;
  while (i < expression.length) {
    const rest = expression.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) { i += ws[0].length; continue; }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(rest);
    if (number) { tokens.push(number[0]); i += number[0].length; }
    else if ('+-*/()'.includes(expression[i])) tokens.push(expression[i++]);
    else throw new Error(`unexpected character at position ${i}`);
    if (tokens.length > 256) throw new Error('expression too complex');
  }
  let pos = 0;
  const peek = () => tokens[pos];
  function finite(n) { if (!Number.isFinite(n)) throw new Error('result is not finite'); return n; }
  function expr(depth) {
    let n = term(depth);
    while (peek() === '+' || peek() === '-') {
      const op = tokens[pos++];
      const rhs = term(depth);
      n = finite(op === '+' ? n + rhs : n - rhs);
    }
    return n;
  }
  function term(depth) {
    let n = factor(depth);
    while (peek() === '*' || peek() === '/') {
      const op = tokens[pos++];
      const rhs = factor(depth);
      n = finite(op === '*' ? n * rhs : n / rhs);
    }
    return n;
  }
  function factor(depth) {
    if (depth > 32) throw new Error('expression nesting too deep');
    const token = tokens[pos++];
    if (token === '(') {
      const n = expr(depth + 1);
      if (tokens[pos++] !== ')') throw new Error('expected closing parenthesis');
      return n;
    }
    if (token === '+' || token === '-') return finite((token === '-' ? -1 : 1) * factor(depth + 1));
    if (token !== undefined && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) return finite(Number(token));
    throw new Error('unexpected end or token');
  }
  const value = expr(0);
  if (pos !== tokens.length) throw new Error('trailing input');
  return value;
}
